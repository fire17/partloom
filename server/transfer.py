"""Lossless transfer of already-authorized immutable workshop files."""

import gzip
import hashlib


def transfer(meta, value, known, *, cad=False):
    # Older studio tabs expect CAD to be transferred verbatim. Only a
    # negotiated download of an original can use the compressed variant.
    original = cad and meta["mime"] == "application/octet-stream"
    if (
        meta["status"] != 200
        or not isinstance(known, list)
        or len(known) > 12
        or (not original and meta["mime"] not in (
            "model/stl", "application/x-partloom-mesh", "application/gzip",
            "image/png", "image/jpeg", "image/webp",
        ))
    ):
        return meta, value

    tag = hashlib.sha256(meta["mime"].encode() + b"\0")
    tag.update(value)
    meta = {**meta, "contentTag": tag.hexdigest()}
    if meta["contentTag"] in known:
        return {**meta, "status": 304}, b""

    # Keep the source header, binary normals, attributes and even ASCII
    # formatting. The indexed mesh format is only for generated STL files.
    if (original or meta["mime"] == "model/stl") and len(value) > 65536:
        encoded = gzip.compress(value, compresslevel=4, mtime=0)
        if len(encoded) < len(value):
            return {**meta, "compressed": True}, encoded
    return meta, value
