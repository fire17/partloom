"""Install or remove the optional Mac connector after retiring the local host."""
import argparse
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent.parent
APP = Path.home() / "Library/Application Support/Partloom"
BASE = APP / "client"
DATA = APP / "data"
LABEL = "io.akeyo.partloom.client"
PLIST = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
DOMAIN = f"gui/{os.getuid()}"
SERVICE = DOMAIN + "/" + LABEL
CTL = "/bin/launchctl"
CLIENT_FILES = (
    "scripts/desktop-client.py", "server/thread.py", "server/video-download.js",
    "scripts/video-agent.mjs", "server/astra.js", "server/model-id.js",
    "server/video-input.js", "server/youtube.js", "server/video-runtime.js",
)


def loaded():
    return subprocess.run([CTL, "print", SERVICE], capture_output=True).returncode == 0


def stop():
    if loaded():
        subprocess.run([CTL, "bootout", SERVICE], check=True)


def install(server, identity):
    if not server or not re.fullmatch(r"[a-zA-Z0-9_.]+(?:-[a-zA-Z0-9_.]+)*@[a-zA-Z0-9.\-]+", server):
        raise SystemExit("Supply --server USER@HOST.")
    if not identity or not identity.is_file():
        raise SystemExit("Supply --identity PATH for a trusted SSH connection.")
    if not all((DATA / name).is_file() for name in ("remote-host", "thread.id", "studio.key")):
        raise SystemExit("Migrate the workshop and mark the local data retired first.")
    if (PLIST.parent / "io.akeyo.partloom.studio.plist").exists():
        raise SystemExit("Disable the local host before installing the connector.")
    subprocess.run([sys.executable, "-c", "import websockets"], check=True)
    BASE.mkdir(mode=0o700, exist_ok=True)
    if any(d.is_symlink() or d.stat().st_uid != os.getuid() for d in (BASE, APP)):
        raise SystemExit("Unexpected application directory.")
    BASE.chmod(0o700)
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    config = {
        "Label": LABEL,
        "WorkingDirectory": str(BASE),
        "ProgramArguments": [sys.executable, str(BASE / "scripts/desktop-client.py")],
        "EnvironmentVariables": {
            "PARTLOOM_SERVER": server,
            "PARTLOOM_DATA": str(DATA),
            "PARTLOOM_SSH_KEY": str(identity.resolve()),
        },
        "StandardErrorPath": str(BASE / "connector.log"),
        "KeepAlive": True,
        "RunAtLoad": True,
        "ThrottleInterval": 6,
    }
    with tempfile.TemporaryDirectory(dir=BASE) as temp:
        stage = Path(temp)
        for name in CLIENT_FILES:
            (BASE / name).parent.mkdir(mode=0o700, exist_ok=True)
            shutil.copyfile(ROOT / name, stage / Path(name).name)
        (stage / PLIST.name).write_bytes(plistlib.dumps(config))
        stop()
        for name in CLIENT_FILES:
            (stage / Path(name).name).replace(BASE / name)
        (stage / PLIST.name).replace(PLIST)
    # bootout can return before launchd releases the previous label.
    for delay in (0.2, 0.5, 1, 2):
        time.sleep(delay)
        result = subprocess.run([CTL, "bootstrap", DOMAIN, str(PLIST)], capture_output=True)
        if result.returncode == 0 or loaded():
            return
        if result.returncode != 5:
            break
    raise SystemExit(result.stderr.decode(errors="replace").strip() or "Connector startup failed")


if __name__ == "__main__":
    if sys.platform != "darwin" or os.getuid() == 0:
        raise SystemExit("Run as the logged-in Mac user.")
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "status", "uninstall"])
    parser.add_argument("--server")
    parser.add_argument("--identity", type=Path)
    args = parser.parse_args()
    if PLIST.exists() and plistlib.loads(PLIST.read_bytes()).get("WorkingDirectory") != str(BASE):
        raise SystemExit("A different service owns that label.")
    if args.action == "install":
        install(args.server, args.identity)
    elif args.action == "uninstall":
        stop()
        PLIST.unlink(missing_ok=True)
    print("Login enabled", PLIST.is_file(), "Registered", loaded())
