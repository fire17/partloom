"""Genie Link room transport. The host controls automatic studio access and owner invitations."""

import asyncio
import hashlib
import http.client
import json
import os
import re
import secrets
import socket
import sqlite3
import struct
import time
from pathlib import Path

import iroh
from transfer import transfer
from syncframe import encode

ROOT = Path(os.environ.get("PARTLOOM_DATA", ".data"))
PORT = int(os.environ.get("PORT", "4317"))
LOCAL_SOCKET = os.environ.get("PARTLOOM_SOCKET")


class WorkshopConnection(http.client.HTTPConnection):
    """Connect over the private Unix socket on a shared host."""
    def connect(self):
        if not LOCAL_SOCKET:
            return super().connect()
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(LOCAL_SOCKET)


ALPN = b"genie/partloom/1"
LIMIT = 48 * 1024**2
ROOT.mkdir(mode=0o700, exist_ok=True, parents=True)
keyfile = ROOT / "endpoint.key"
if not keyfile.exists():
    with open(keyfile, "xb", opener=lambda p, f: os.open(p, f, 0o600)) as stream:
        stream.write(secrets.token_bytes(32))
db = sqlite3.connect(ROOT / "genie.sqlite")
db.executescript("""
CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,expires INTEGER,role TEXT);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);
""")
endpoint_id = None


def pair(peer, code):
    if not isinstance(code, str) or not re.fullmatch(r"[a-f0-9]{48}", code):
        return False
    with db:
        row = db.execute(
            "DELETE FROM invites WHERE hash=? AND expires>? RETURNING role",
            (hashlib.sha256(code.encode()).hexdigest(), int(time.time())),
        ).fetchone()
        if not row:
            return False
        db.execute(
            "INSERT OR REPLACE INTO devices VALUES(?,?,?)",
            (peer, row[0], int(time.time())),
        )
        return True


def role(peer):
    row = db.execute("SELECT role FROM devices WHERE id=?", (peer,)).fetchone()
    return row[0] if row else None


def call(header, payload, scope, peer):
    verb = header["method"]
    path = header["path"]
    if scope == "printer":
        allow = (r"printer/(?:report|end|claim|ack|release|help)" if verb == "POST"
                 else r"jobs/[0-9a-f-]{36}/file" if verb == "GET" else r"(?!)")
    elif verb == "GET":
        allow = r"(?:state|sessions/[0-9]{1,7}|library(?:/[0-9]{1,7})?|sources|vehicles\?q=[%a-zA-Z0-9._~!()*'+-]{0,1500}|messages/[\da-f-]{36}/(?:media|result|preview|cover|history(?:/[0-9]{1,6})?|program|origin|lineage|(?:original|asset|candidate)/[\da-f-]{36}|transcript|overview|frames/[0-7]|views/[1-3])|jobs/[\da-f-]{36}/file)"
    elif verb == "POST":
        allow = r"(?:room|printer/control|messages|cad|sculta-export|export|jobs|jobs/[\da-f-]{36}/cancel|messages/[\da-f-]{36}/(?:reply|remove|result|stop|stop-series|retry-part|vote|pick))"
    else:
        raise ValueError()
    if scope != "printer" and verb == "GET":
        allow += r"|projects/(?:[a-f0-9-]{36}/[0-9]{1,12}|files/[a-f0-9]{64})"
    if scope != "printer" and verb == "POST":
        allow += r"|projects"
    if not re.fullmatch(allow, path):
        raise ValueError()
    content = header.get("mime", "application/json")
    if not re.fullmatch(
        r"(application/json|multipart/form-data; boundary=[-a-zA-Z0-9]{1,120})", content
    ):
        raise ValueError()
    client = WorkshopConnection("127.0.0.1", PORT, timeout=40)
    try:
        client.request(
            verb,
            "/api/" + path,
            body=payload,
            headers={
                "content-type": content,
                "x-partloom": "1",
                "x-genie-pack": "1" if header.get("pack") is True else "0",
                "x-genie-role": scope,
                "x-genie-device": peer,
            },
        )
        response = client.getresponse()
        value = response.read(LIMIT + 1)
        if len(value) > LIMIT:
            raise ValueError()
        meta = {"status": response.status, "mime": response.getheader("Content-Type")}
        if path == "state" and response.status == 200:
            digest = hashlib.sha256(value).hexdigest()
            if digest == header.get("since"):
                return {"status": 304}, b""
            meta["etag"] = digest
        # Resolve access and the current representation before acknowledging
        # any cache hit. An expired membership never gets a file from this path.
        if verb == "GET" and (path.startswith("messages/") or scope == "printer"):
            return transfer(
                meta, value, header.get("reuse"),
                cad=header.get("cadGzip") is True and "/original/" in path,
            )
        return meta, value
    finally:
        client.close()


listeners = set()


async def watch():
    """Fan out changes only. Each client obtains its own authorized state."""
    while True:
        writer = None
        try:
            reader, writer = (await asyncio.open_unix_connection(LOCAL_SOCKET) if LOCAL_SOCKET
                              else await asyncio.open_connection("127.0.0.1", PORT))
            writer.write(
                f"GET /api/events HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\n\r\n".encode()
            )
            await writer.drain()
            while line := await asyncio.wait_for(reader.readline(), 40):
                if line.startswith(b"data: updated"):
                    for event in listeners:
                        event.set()
        except (OSError, asyncio.TimeoutError):
            pass
        finally:
            if writer:
                writer.close()
        await asyncio.sleep(1)


def arrive(peer, label, passcode):
    client = WorkshopConnection("127.0.0.1", PORT, timeout=5)
    try:
        payload = json.dumps({"id": peer, "label": label, "pass": passcode})
        client.request(
            "POST", "/api/arrival", body=payload, headers={"x-partloom": "1"}
        )
        response = client.getresponse()
        if response.status != 200:
            raise ValueError()
        return json.loads(response.read())
    finally:
        client.close()


async def serve(incoming):
    conn = None
    event = asyncio.Event()
    notifier = None
    downloads = set()
    lock = asyncio.Lock()
    try:
        accepting = await asyncio.wait_for(incoming.accept(), 6)
        conn = await asyncio.wait_for(accepting.connect(), 8)
        peer = str(conn.remote_id())
        stream = await asyncio.wait_for(conn.accept_bi(), 8)
        read, write = stream.recv().read_exact, stream.send().write_all

        async def recv(timeout):
            size = struct.unpack(">I", await asyncio.wait_for(read(4), timeout))[0]
            if size > 4096:
                raise ValueError()
            return json.loads(await asyncio.wait_for(read(size), 6))

        async def transmit(header, data=b""):
            raw = json.dumps(
                {**header, "length": len(data)}, separators=(",", ":")
            ).encode()
            await write(struct.pack(">I", len(raw)) + raw)
            for i in range(0, len(data), 65536):
                await asyncio.wait_for(write(data[i : i + 65536]), 20)

        async def send(header, data=b""):
            async with lock:
                await transmit(header, data)

        auth = await recv(10)
        if auth.get("printer") is True:
            # Ephemeral channel. Never enroll a helper as a browser.
            def admitted():
                return db.execute(
                    "SELECT 1 FROM admission WHERE id=1 AND enabled=1"
                ).fetchone() and not db.execute(
                    "SELECT 1 FROM visitors WHERE id=? AND blocked=1", (peer,)
                ).fetchone()

            if not admitted():
                await send({"status": 403})
                return
            await send({"status": 200, "scope": "printer"})
            while True:
                header = await recv(90)
                length = header.get("length", 0)
                if not isinstance(length, int) or not 0 <= length <= 2048:
                    return
                data = await asyncio.wait_for(read(length), 6) if length else b""
                if not admitted():
                    await send({"status": 403}, b'{"error":"Room closed"}')
                    return
                try:
                    meta, response = await asyncio.to_thread(call, header, data, "printer", peer)
                except Exception:
                    meta, response = {"status": 503}, b'{"error":"Bridge unavailable"}'
                await send(meta, response)
                if header["path"] == "printer/end":
                    return
        if auth.get("invite"):
            pair(peer, auth["invite"])
        discover = auth.get("discover") is True
        if not discover and not role(peer):
            await send({"status": 403})
            await asyncio.sleep(0.3)
            return
        label = auth.get("label", "")
        guest = await asyncio.to_thread(arrive, peer, label, auth.get("pass"))
        if guest.get("blocked"):
            await send({"status": 403})
            await asyncio.sleep(0.3)
            return
        pending = guest["role"] == "waiting"
        push = auth.get("push") is True
        fast = push and auth.get("fast") is True
        previous = {}

        def fetch(header, data, scope):
            meta, raw = call(header, data, scope, peer)
            if not fast:
                return meta, raw
            return encode(meta, raw, previous if header["path"] == "state" else None,
                          header.get("since"))

        async def answer(header, data, scope):
            try:
                meta, response = await asyncio.to_thread(fetch, header, data, scope)
            except Exception:
                meta, response = {"status": 503}, b'{"error":"Studio unavailable"}'
            async with lock:
                if role(peer) != scope:
                    meta, response = {"status": 403}, b'{"error":"Role changed"}'
                if fast:
                    meta["request"] = header["request"]
                await transmit(meta, response)

        hello = {"status": 200, "scope": guest["role"], "push": push, "fast": fast}
        initial = b""
        if push:
            listeners.add(event)
        if fast and not pending and auth.get("initial") is True and role(peer) == guest["role"]:
            header = {"method": "GET", "path": "state", "since": auth.get("since")}
            meta, raw = await asyncio.to_thread(fetch, header, b"", guest["role"])
            if role(peer) != guest["role"]:
                return
            if meta["status"] in (200, 304):
                hello["initial"], initial = meta, raw
        await send(hello, initial)

        async def notify():
            while True:
                await event.wait()
                event.clear()
                if not pending or role(peer):
                    await send({"change": True})
                await asyncio.sleep(0.07)

        if push:
            notifier = asyncio.create_task(notify())
        last = time.monotonic()
        while True:
            header = await recv(90)
            if fast and type(header.get("request")) is not int:
                raise ValueError()
            reply = {"request": header["request"]} if fast else {}
            scope = role(peer)
            length = header.get("length", 0)
            if not isinstance(length, int) or not 0 <= length <= LIMIT:
                raise ValueError()
            if (not scope and not pending) or time.monotonic() - last > 4:
                guest = await asyncio.to_thread(arrive, peer, label, None)
                last = time.monotonic()
                scope = role(peer)
            if not scope:
                if guest.get("blocked"):
                    await send({**reply, "status": 403}, b'{"error":"Device revoked"}')
                    await asyncio.sleep(0.4)
                    return
                if (
                    header.get("path") != "state"
                    or header.get("method") != "GET"
                    or length
                ):
                    raise ValueError()
                # Closing automatic admission returns guests to discovery.
                pending = True
                await send({**reply, "status": 202, "waiting": True, "name": guest.get("name")})
                continue
            pending = False
            data = await asyncio.wait_for(read(length), 120) if length else b""
            if role(peer) != scope:
                return
            # Only independent reads can overlap. Writes and state transitions stay ordered.
            if fast and header["method"] == "GET" and header["path"] != "state":
                for task in list(downloads):
                    if task.done():
                        downloads.remove(task)
                        task.result()
                if len(downloads) >= 4:
                    done, downloads = await asyncio.wait(downloads, return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                downloads.add(asyncio.create_task(answer(header, data, scope)))
            else:
                await answer(header, data, scope)
    except Exception as exc:
        if os.environ.get("PARTLOOM_DEBUG"):
            print(type(exc).__name__, flush=True)
    finally:
        listeners.discard(event)
        for task in downloads:
            task.cancel()
        if downloads:
            await asyncio.gather(*downloads, return_exceptions=True)
        if notifier:
            notifier.cancel()
            await asyncio.gather(notifier, return_exceptions=True)
        if conn:
            conn.close(0, b"")


async def main():
    global endpoint_id
    iroh.iroh_ffi.uniffi_set_event_loop(asyncio.get_running_loop())
    ep = await iroh.Endpoint.bind(
        iroh.EndpointOptions(
            secret_key=keyfile.read_bytes(), preset=iroh.preset_n0(), alpns=[ALPN]
        )
    )
    endpoint_id = str(ep.id())

    async def heartbeat():
        # A bound endpoint can outlive its network. Only report a usable
        # relay, and let the supervisor recover if discovery stops progressing.
        await ep.online()
        while not ep.is_closed():
            connected = bool(ep.addr().relay_url())
            if os.environ.get("PARTLOOM_SUPERVISED") == "1":
                print("partloom-up" if connected else "partloom-down", flush=True)
            if not connected:
                await asyncio.sleep(5)
                continue
            tmp = ROOT / "endpoint.tmp"
            try:
                tmp.write_text(json.dumps({"peer": endpoint_id, "time": int(time.time())}))
                tmp.replace(ROOT / "endpoint.json")
            except OSError:
                # A short write failure should not permanently disable discovery.
                pass
            await asyncio.sleep(5)

    live = asyncio.create_task(heartbeat())
    events = asyncio.create_task(watch())
    tasks = set()
    try:
        while True:
            incoming = await ep.accept_next()
            if not incoming:
                break
            if len(tasks) >= 48:
                continue
            task = asyncio.create_task(serve(incoming))
            tasks.add(task)
            task.add_done_callback(tasks.discard)
    finally:
        live.cancel()
        events.cancel()
        await ep.close()


if __name__ == "__main__":
    asyncio.run(main())
