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
import threading
import re
import shutil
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


def video_loop(ssh):
    # The private socket accepts only tasks from this workshop. The child
    # additionally strips credentials and validates the ID before invoking yt-dlp.
    path = os.pathsep.join([str(Path.home() / ".local/bin"), "/opt/homebrew/bin",
                            "/usr/local/bin", "/usr/bin", "/bin"])
    node = shutil.which("node", path=path)
    if not node or not shutil.which("yt-dlp", path=path) or not shutil.which("ffmpeg", path=path):
        return
    headers = {"X-Partloom": "1", "Authorization": "Bearer " + AUTH,
               "Content-Type": "application/octet-stream"}

    def post(endpoint, data=b"", timeout=28):
        conn = Client("127.0.0.1", PORT, timeout=timeout)
        try:
            conn.request("POST", "/api/video-helper/" + endpoint, data, headers)
            response = conn.getresponse()
            if response.status != 200:
                raise ConnectionError("Video service unavailable")
            return json.loads(response.read(4096))
        finally:
            conn.close()

    while ssh.poll() is None:
        try:
            job = post("wait")
            if not job.get("token"):
                if job.get("busy"):
                    time.sleep(1)
                continue
            token = str(uuid.UUID(job["token"]))
            vid, mb = job["id"], job["mb"]
            if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid) or type(mb) is not int or not 1 <= mb <= 36:
                continue
            child = subprocess.run([node, str(BASE / "server/video-download.js"), vid, str(mb)],
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   env={"PATH": path, "HOME": str(Path.home())}, timeout=90)
            data = child.stdout if child.returncode == 0 else b""
            post(token, data, 30)
        except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException, subprocess.SubprocessError):
            time.sleep(3)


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
    paths = os.pathsep.join([str(Path.home() / ".bun/bin"), str(Path.home() / ".local/bin"),
                             "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"])
    node = shutil.which("node", path=paths)
    worker = None
    threading.Thread(target=video_loop, args=(ssh,), daemon=True).start()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        while ssh.poll() is None:
            try:
                if node and CLIENT_SOCKET.exists() and (worker is None or worker.poll() is not None):
                    worker = subprocess.Popen(
                        [node, str(BASE / "scripts/video-agent.mjs")],
                        env={**os.environ, "PATH": paths, "PARTLOOM_CLIENT_SOCKET": str(CLIENT_SOCKET)})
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
        if worker is not None and worker.poll() is None:
            worker.terminate()
        if ssh.poll() is None:
            ssh.terminate()
            ssh.wait(timeout=5)
        CLIENT_SOCKET.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
