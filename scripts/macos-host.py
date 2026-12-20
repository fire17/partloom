"""Install or control the Partloom host for the current macOS login."""

import argparse
import json
import os
from pathlib import Path
import plistlib
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent.parent
APP = Path.home() / "Library/Application Support/Partloom"
DATA = APP / "data"
CURRENT = APP / "host"
LABEL = "io.akeyo.partloom.studio"
PLIST = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
DOMAIN = f"gui/{os.getuid()}"
SERVICE = DOMAIN + "/" + LABEL
LAUNCHCTL = "/bin/launchctl"


def loaded():
    return (
        subprocess.run([LAUNCHCTL, "print", SERVICE], capture_output=True).returncode
        == 0
    )


def in_use():
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", 4317)) == 0


def stop():
    if loaded():
        subprocess.run([LAUNCHCTL, "bootout", SERVICE], check=True)
        for _ in range(80):
            if not loaded() and not in_use():
                return
            time.sleep(0.15)
        raise SystemExit("The existing host has not stopped yet.")


def start():
    if (DATA / "remote-host").exists():
        raise SystemExit("This workshop is served remotely. Use the desktop connector.")
    if loaded():
        print("Partloom is already registered.")
        return
    if in_use():
        raise SystemExit("Port 4317 is busy. Stop the foreground host first.")
    if not (DATA / "endpoint.key").is_file():
        raise SystemExit("Missing workshop identity. Start the linked studio first.")
    subprocess.run([LAUNCHCTL, "bootstrap", DOMAIN, str(PLIST)], check=True)


def release(node, python, codex):
    APP.mkdir(parents=True, exist_ok=True, mode=0o700)
    if APP.is_symlink() or APP.stat().st_uid != os.getuid():
        raise SystemExit("Unexpected Partloom application directory.")
    if CURRENT.exists() and not CURRENT.is_symlink():
        raise SystemExit("Unexpected host directory.")
    stage = Path(tempfile.mkdtemp(prefix="build-", dir=APP))
    try:
        # Only code, the compiled studio and the catalog belong in a release.
        # The workshop itself stays outside the versioned directories.
        for folder in ("server", "shared", "dist", "research", "web"):
            shutil.copytree(
                ROOT / folder,
                stage / folder,
                ignore=shutil.ignore_patterns(
                    "__pycache__", "*.pyc", "android", "Partloom-Printer*"
                ),
            )
        shutil.copy2(ROOT / "package.json", stage)
        (stage / "scripts").mkdir()
        shutil.copy2(ROOT / "scripts/linked.js", stage / "scripts")
        packages = json.loads((ROOT / "package-lock.json").read_text())["packages"]
        for name, value in packages.items():
            if (
                name.startswith("node_modules/")
                and ".." not in Path(name).parts
                and not value.get("dev")
            ):
                shutil.copytree(ROOT / name, stage / name, dirs_exist_ok=True)
        subprocess.run([node, "--check", "scripts/linked.js"], cwd=stage, check=True)
        subprocess.run(
            [
                node,
                "--input-type=module",
                "-e",
                "import './server/cad.js'; import './server/workshop.js'; import './server/views.js'; import 'manifold-3d'",
            ],
            cwd=stage,
            check=True,
        )
        subprocess.run([python, "-c", "import iroh, websockets"], cwd=stage, check=True)
        if not (stage / "dist/index.html").is_file() or not codex:
            raise SystemExit("Build the studio and install Codex first.")
        return stage
    except BaseException:
        shutil.rmtree(stage)
        raise


def link_data():
    local = ROOT / ".data"
    if local.is_symlink():
        if local.resolve() != DATA or not DATA.is_dir():
            raise SystemExit("Unexpected workshop link.")
        return
    if DATA.exists() or not (local / "endpoint.key").is_file():
        raise SystemExit(
            "An existing linked studio is required. Refusing to merge workshops."
        )
    for name in ["genie.sqlite", "workspace.sqlite"]:
        db = sqlite3.connect((local / name).as_uri() + "?mode=ro", uri=True)
        try:
            if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise SystemExit("Workshop database needs attention.")
        finally:
            db.close()
    # Rename on the same volume. Never copy or split a live WAL database.
    local.rename(DATA)
    try:
        local.symlink_to(DATA, target_is_directory=True)
    except BaseException:
        DATA.rename(local)
        raise


def install():
    if (DATA / "remote-host").exists():
        raise SystemExit("This workshop is served remotely. Use the desktop connector.")
    node, python, codex = shutil.which("node"), sys.executable, shutil.which("codex")
    if not node or not codex:
        raise SystemExit("Install Node.js and Codex first.")
    if in_use() and not loaded():
        raise SystemExit("Stop the foreground host after current tasks have finished.")
    if PLIST.exists() and plistlib.loads(PLIST.read_bytes()).get(
        "WorkingDirectory"
    ) != str(CURRENT):
        raise SystemExit("A different service owns that label.")
    if loaded():
        db = sqlite3.connect(
            (DATA / "workspace.sqlite").as_uri() + "?mode=ro", uri=True
        )
        try:
            if db.execute("SELECT 1 FROM tasks WHERE active>0 LIMIT 1").fetchone():
                raise SystemExit("Wait for pending work before updating.")
        finally:
            db.close()
    stage = release(node, python, codex)
    path = ":".join(
        dict.fromkeys(
            [str(Path(p).parent) for p in (node, python, codex)]
            + [
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
            ]
        )
    )
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    spec = dict(
        Label=LABEL,
        ProgramArguments=[node, "scripts/linked.js"],
        WorkingDirectory=str(CURRENT),
        RunAtLoad=True,
        KeepAlive=True,
        ThrottleInterval=6,
        ExitTimeOut=12,
        # Interactive requests run CPU-bound CAD workers. Background QoS
        # can throttle them past their wall-clock deadlines on a busy Mac.
        ProcessType="Standard",
        EnvironmentVariables=dict(
            PATH=path,
            PARTLOOM_DATA=str(DATA),
            PARTLOOM_PYTHON=python,
            LANG="en_US.UTF-8",
        ),
        StandardOutPath=str(APP / "studio.log"),
        StandardErrorPath=str(APP / "service.log"),
    )
    if shutil.which("uv") and not os.environ.get("PARTLOOM_YTDLP"):
        spec["EnvironmentVariables"]["PARTLOOM_VIDEO_UV"] = shutil.which("uv")
    for name, key in (("yt-dlp", "YTDLP"), ("ffmpeg", "FFMPEG"), ("ffprobe", "FFPROBE")):
        binary = os.environ.get("PARTLOOM_" + key) or shutil.which(name)
        if binary:
            spec["EnvironmentVariables"]["PARTLOOM_" + key] = binary
    with tempfile.NamedTemporaryFile(dir=PLIST.parent, delete=False) as f:
        plistlib.dump(spec, f)
        config = Path(f.name)
    try:
        subprocess.run(["/usr/bin/plutil", "-lint", str(config)], check=True)
        stop()
        link_data()
        alias = APP / (stage.name + ".next")
        alias.symlink_to(stage, target_is_directory=True)
        alias.replace(CURRENT)
        config.replace(PLIST)
        start()
        print("Partloom registered for this login and future logins.")
    finally:
        config.unlink(missing_ok=True)


if __name__ == "__main__":
    if sys.platform != "darwin" or os.getuid() == 0:
        raise SystemExit("Run as the logged-in Mac user.")
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action", choices=["install", "status", "start", "stop", "uninstall"]
    )
    action = parser.parse_args().action
    if action == "status":
        print(
            "Login enabled",
            PLIST.is_file(),
            "Registered",
            loaded(),
            "Listening",
            in_use(),
        )
    elif action == "install":
        install()
    elif action == "start":
        start()
    else:
        stop()
        if action == "uninstall" and PLIST.is_file():
            if plistlib.loads(PLIST.read_bytes()).get("WorkingDirectory") == str(
                CURRENT
            ):
                PLIST.unlink()
            print("The login service was removed. Local designs are preserved.")
