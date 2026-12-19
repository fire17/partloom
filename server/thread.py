"""Owner-only Genie route into a single preconfigured Desktop conversation."""

import asyncio
import json
import os
import stat
import sys
import uuid
from pathlib import Path

import websockets


def emit(stage, label, **extra):
    print(json.dumps({"stage": stage, "label": label[:360], **extra}), flush=True)


async def route():
    request = json.load(sys.stdin)
    target = str(uuid.UUID(os.environ["PARTLOOM_THREAD_ID"]))
    key = str(uuid.UUID(request["id"]))
    marker = "[Partloom · " + key + "]"
    text = (
        marker
        + "\n"
        + request["body"]
        + "\n\nThis owner message came through Genie Link. Respond to this task in this conversation. For a model, return your STL for review via npm run desk -- deliver "
        + key
        + " PATH TEXT in the partloom project. Do not enqueue a print as part of review."
    )
    home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))
    socket = home / "app-server-control/app-server-control.sock"
    entry = socket.stat()
    if not stat.S_ISSOCK(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError("Unexpected control socket")
    async with websockets.unix_connect(
        str(socket), open_timeout=5, close_timeout=1, max_size=16 * 1024 * 1024
    ) as ws:
        serial = 0

        async def call(method, **params):
            nonlocal serial
            serial += 1
            if method != "initialize":
                params["threadId"] = target
            await ws.send(json.dumps(dict(id=serial, method=method, params=params)))
            async with asyncio.timeout(12):
                while True:
                    result = json.loads(await ws.recv())
                    if result.get("id") != serial or "method" in result:
                        continue
                    if "error" in result:
                        raise RuntimeError(method)
                    return result["result"]

        await call(
            "initialize",
            clientInfo=dict(name="genie_chat", version="1"),
            capabilities=dict(experimentalApi=True),
        )
        await ws.send('{"method":"initialized"}')

        async def status():
            thread = (await call("thread/read", includeTurns=False))["thread"]
            if thread["id"] != target:
                raise ValueError()
            return thread["status"]["type"]

        state = await status()
        if request.get("probe"):
            await call("thread/queue/list", limit=1)
            emit("available", state)
            return
        if state not in ("idle", "active", "notLoaded"):
            raise RuntimeError("unavailable")
        params = dict(
            clientUserMessageId=key,
            input=[dict(type="text", text=text, text_elements=[])],
        )
        waiting = (await call("thread/queue/list", limit=100))["data"]
        turn = None
        if state == "idle" and not waiting:
            turn = (await call("turn/start", **params))["turn"]["id"]
            emit("working", "Codex Desktop")
        else:
            receipt = (await call("thread/queue/add", **params))["queuedSubmission"]
            if receipt["clientUserMessageId"] != key:
                raise ValueError()
            emit(
                "inbox",
                "ההודעה בתור. פתחו את השיחה ב־Codex במחשב אם היא סגורה."
                if state == "notLoaded"
                else "ההודעה בתור ב־Codex",
            )
            while True:
                await asyncio.sleep(2)
                state = await status()
                waiting = (await call("thread/queue/list", limit=100))["data"]
                if not any(x["id"] == receipt["id"] for x in waiting):
                    break
                if state == "idle" and waiting[0]["id"] == receipt["id"]:
                    turn = (
                        await call(
                            "thread/queue/start", queuedSubmissionId=receipt["id"]
                        )
                    )["turn"]["id"]
                    emit("working", "Codex Desktop")
                    break
        last = ""
        interrupted = 0
        for _ in range(1800):
            turns = (
                await call(
                    "thread/turns/list", limit=8, itemsView="summary", deferImages=True
                )
            )["data"]
            items = (
                await call(
                    "thread/items/list",
                    limit=48,
                    sortDirection="desc",
                    deferImages=True,
                )
            )["data"]
            if not turn:
                for entry in items:
                    item = entry["item"]
                    if item["type"] == "userMessage" and (
                        item.get("clientId") == key
                        or any(
                            part.get("text") == text for part in item.get("content", [])
                        )
                    ):
                        turn = entry["turnId"]
                        emit("working", "Codex Desktop")
                        break
            t = next((t for t in turns if t["id"] == turn), None)
            if t:
                visible = [row["item"] for row in items if row["turnId"] == turn]
                if sum(x["type"] == "userMessage" for x in visible) > 1:
                    emit(
                        "answered",
                        "Codex Desktop",
                        reply="המשך השיחה זמין ב־Codex במחשב.",
                    )
                    return
                updates = [
                    x
                    for x in visible
                    if x["type"] == "agentMessage"
                    and x.get("phase") in ("commentary", "final_answer")
                ]
                if updates and updates[0]["id"] != last:
                    last = updates[0]["id"]
                    emit("working", updates[0]["text"])
                if t["status"] == "completed":
                    final = next(
                        (x["text"] for x in updates if x["phase"] == "final_answer"),
                        "התשובה זמינה בשיחה במחשב.",
                    )
                    emit("answered", "Codex Desktop", reply=final[:6000])
                    return
                # A different app-server instance can report an unfinished persisted
                # turn as interrupted between writes. Only the owner knows its live state.
                if t["status"] == "failed":
                    raise RuntimeError("stopped")
                if t["status"] == "interrupted" and await status() == "idle":
                    interrupted += 1
                    if interrupted >= 4:
                        raise RuntimeError("stopped")
                else:
                    interrupted = 0
            await asyncio.sleep(1.5)
        raise RuntimeError("timeout")


if __name__ == "__main__":
    try:
        asyncio.run(route())
    except Exception:
        emit("error", "Codex Desktop")
        sys.exit(1)
