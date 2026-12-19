"""Genie Link for Partloom. A paired Iroh connection carries only studio RPCs."""

import asyncio
import hashlib
import http.client
import json
import os
import re
import secrets
import sqlite3
import struct
import time
from pathlib import Path

import iroh

ROOT = Path(os.environ.get("PARTLOOM_DATA", ".data"))
PORT = int(os.environ.get("PORT", "4317"))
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


def call(header, payload, scope):
    verb = header["method"]
    path = header["path"]
    if verb == "GET":
        allow = r"(?:state|sources|vehicles\?q=[%a-zA-Z0-9._~!()*'+-]{0,1500}|messages/[\da-f-]{36}/(?:media|result)|jobs/[\da-f-]{36}/file)"
    elif verb == "POST":
        allow = r"(?:messages|export|jobs|jobs/[\da-f-]{36}/cancel|messages/[\da-f-]{36}/(?:reply|remove|result|stop))"
    else:
        raise ValueError()
    if not re.fullmatch(allow, path):
        raise ValueError()
    content = header.get("mime", "application/json")
    if not re.fullmatch(
        r"(application/json|multipart/form-data; boundary=[-a-zA-Z0-9]{1,120})", content
    ):
        raise ValueError()
    client = http.client.HTTPConnection("127.0.0.1", PORT, timeout=40)
    try:
        client.request(
            verb,
            "/api/" + path,
            body=payload,
            headers={"content-type": content, "x-partloom": "1", "x-genie-role": scope},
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
        return meta, value
    finally:
        client.close()


async def serve(incoming):
    conn = None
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

        async def send(header, data=b""):
            raw = json.dumps(
                {**header, "length": len(data)}, separators=(",", ":")
            ).encode()
            await write(struct.pack(">I", len(raw)) + raw)
            for i in range(0, len(data), 65536):
                await asyncio.wait_for(write(data[i : i + 65536]), 20)

        auth = await recv(10)
        if auth.get("invite"):
            if not pair(peer, auth["invite"]) and not role(peer):
                await send({"status": 403})
                await asyncio.sleep(0.4)
                return
        if not role(peer):
            await send({"status": 403})
            await asyncio.sleep(0.4)
            return
        await send({"status": 200, "scope": role(peer)})
        while True:
            header = await recv(90)
            scope = role(peer)
            if not scope:
                await send({"status": 403}, b'{"error":"Device revoked"}')
                await asyncio.sleep(0.5)
                return
            length = header.get("length", 0)
            if not isinstance(length, int) or not 0 <= length <= LIMIT:
                raise ValueError()
            data = await asyncio.wait_for(read(length), 120) if length else b""
            try:
                meta, response = await asyncio.to_thread(call, header, data, scope)
            except Exception:
                meta, response = {"status": 503}, b'{"error":"Studio unavailable"}'
            await send(meta, response)
    except Exception as exc:
        if os.environ.get("PARTLOOM_DEBUG"):
            print(type(exc).__name__, flush=True)
    finally:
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
        await ep.online()
        while True:
            tmp = ROOT / "endpoint.tmp"
            tmp.write_text(json.dumps({"peer": endpoint_id, "time": int(time.time())}))
            tmp.replace(ROOT / "endpoint.json")
            await asyncio.sleep(5)

    live = asyncio.create_task(heartbeat())
    tasks = set()
    try:
        while True:
            incoming = await ep.accept_next()
            if not incoming:
                break
            if len(tasks) >= 24:
                continue
            task = asyncio.create_task(serve(incoming))
            tasks.add(task)
            task.add_done_callback(tasks.discard)
    finally:
        live.cancel()
        await ep.close()


if __name__ == "__main__":
    asyncio.run(main())
