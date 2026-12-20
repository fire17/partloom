"""Optional Mac client of an always-on workshop. No local workshop process or data writer."""
import http.client
import json
import os
import select
import signal
import socket
import subprocess
import sys
import time
import uuid
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DATA = Path(os.environ["PARTLOOM_DATA"])
REMOTE = os.environ["PARTLOOM_SERVER"]
KEY = os.environ["PARTLOOM_SSH_KEY"]
HOST_SOCKET = os.environ.get("PARTLOOM_SOCKET", "/run/partloom/studio.sock")
PORT = int(os.environ.get("PORT", "4317"))
CLIENT_SOCKET = BASE / "desktop.sock"
THREAD = str(uuid.UUID((DATA / "thread.id").read_text().strip()))
AUTH = (DATA / "studio.key").read_text().strip()
ENV = {**os.environ, "PARTLOOM_THREAD_ID": THREAD}
DESKTOP = [sys.executable, str(BASE / "server/thread.py")]


class Client(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(str(CLIENT_SOCKET))


def exchange(action, **data):
    request = Client("127.0.0.1", PORT, timeout=28)
    try:
        request.request(
            "POST", "/api/desktop", json.dumps(dict(action=action, **data)),
            {"X-Partloom": "1", "Authorization": "Bearer " + AUTH, "Content-Type": "application/json"},
        )
        response = request.getresponse()
        if response.status != 200:
            raise ConnectionError("Desktop route unavailable")
        return json.loads(response.read())
    finally:
        request.close()


def available():
    probe = subprocess.run(
        DESKTOP,
        input=json.dumps(dict(id=str(uuid.uuid4()), body="", probe=True)),
        text=True, capture_output=True, env=ENV, timeout=12,
    )
    if probe.returncode:
        return False
    state = json.loads(probe.stdout)
    return state.get("stage") == "available" and state.get("label") in ("idle", "active")


def deliver(offer, ssh):
    lease = {key: str(uuid.UUID(offer[key])) for key in ("id", "token")}
    job = exchange("claim", **lease)
    if "body" not in job:
        return
    with subprocess.Popen(
        DESKTOP, env=ENV, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    ) as child:
        try:
            child.stdin.write(json.dumps(dict(id=lease["id"], body=job["body"])))
            child.stdin.close()
            next_ping = time.monotonic() + 10
            while ssh.poll() is None:
                if time.monotonic() >= next_ping:
                    if not exchange("ping", **lease).get("ok"):
                        return
                    next_ping = time.monotonic() + 10
                if not select.select([child.stdout], [], [], 2)[0]:
                    continue
                line = child.stdout.readline()
                if not line:
                    break
                event = json.loads(line)
                for attempt in range(5):
                    try:
                        result = exchange("event", **lease, event=event)
                        if not result.get("ok"):
                            return
                        break
                    except (OSError, http.client.HTTPException):
                        if attempt == 4:
                            raise
                        time.sleep(2)
                if "reply" in event or event.get("stage") == "error":
                    return
            exchange("event", **lease, event={"stage": "error"})
        finally:
            if child.poll() is None:
                child.terminate()


def main():
    os.umask(0o077)
    if not (DATA / "remote-host").exists():
        raise SystemExit("Remote mode not configured")
    # A separate private forward for long polls avoids trusting the origin
    # of any other process that might occupy the public localhost port.
    ssh = subprocess.Popen([
        "/usr/bin/ssh", "-N", "-T", "-F", "/dev/null",
        "-i", KEY, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
        "-o", "StrictHostKeyChecking=yes", "-o", "ExitOnForwardFailure=yes",
        "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=2",
        "-o", "ConnectTimeout=10", "-o", "StreamLocalBindUnlink=yes",
        "-L", f"127.0.0.1:{PORT}:{HOST_SOCKET}",
        "-L", f"{CLIENT_SOCKET}:{HOST_SOCKET}", REMOTE,
    ])
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        while ssh.poll() is None:
            try:
                if not CLIENT_SOCKET.exists() or not available():
                    time.sleep(5)
                    continue
                offer = exchange("wait")
                if offer.get("id"):
                    if available():
                        deliver(offer, ssh)
                elif offer.get("busy"):
                    time.sleep(1)
            except (OSError, ValueError, KeyError, http.client.HTTPException, subprocess.SubprocessError):
                time.sleep(3)
    finally:
        if ssh.poll() is None:
            ssh.terminate()
            ssh.wait(timeout=5)
        CLIENT_SOCKET.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
