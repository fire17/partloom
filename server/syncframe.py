"""Connection-local deltas. No state is shared between identities or roles."""
import gzip
import json


def changed_rows(old, rows):
    previous = {row["id"]: row for row in old}
    return {
        "order": [row["id"] for row in rows],
        "changed": [row for row in rows if row != previous.get(row["id"])],
    }


def encode(meta, raw, previous=None, since=None):
    if meta["status"] != 200 or not (meta.get("mime") or "").startswith("application/json"):
        return meta, raw
    if previous is not None:
        current = json.loads(raw)
        if since and previous.get("etag") == since:
            old = previous["value"]
            delta = {k: v for k, v in current.items() if k not in ("messages", "gallery")}
            delta["messages"] = changed_rows(old["messages"], current["messages"])
            gallery = current["gallery"]
            delta["gallery"] = {"workspace": gallery["workspace"]}
            for field in ("designs", "projects"):
                delta["gallery"][field] = changed_rows(old["gallery"][field], gallery[field])
            patch = json.dumps(delta, ensure_ascii=False, separators=(",", ":")).encode()
            if len(patch) < len(raw):
                raw = patch
                meta = {**meta, "base": since}
        previous.update(etag=meta["etag"], value=current)
    if len(raw) >= 1024:
        packed = gzip.compress(raw, compresslevel=3, mtime=0)
        if len(packed) < len(raw):
            return {**meta, "jsonGzip": True}, packed
    return meta, raw
