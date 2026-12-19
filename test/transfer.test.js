import test from 'node:test'
import { execFileSync } from 'node:child_process'

test('Genie relay validates permission first, reuses identical files and preserves source bytes', () => {
  execFileSync('python3', [
    '-B',
    '-c',
    `
from server.transfer import transfer
import gzip
data = b"  solid exact\\r\\n" * 5000
meta = {"mime":"model/stl","status":200}
assert transfer(meta, data, None)==(meta,data)
assert transfer(meta, data, ["x"]*13)==(meta,data)
tagged,packed=transfer(meta,data,[])
assert tagged["compressed"] and len(packed)<len(data)
assert gzip.decompress(packed)==data
known=[tagged["contentTag"]]
hit,empty=transfer(meta,data,known)
assert hit["status"]==304 and not empty
denied={"mime":"model/stl","status":403}
assert transfer(denied,b"denied",known)==(denied,b"denied")
assert transfer({**meta,"mime":"application/gzip"},data,known)[0]["status"]==200
assert transfer(meta,data+b" ",known)[0]["status"]==200
`,
  ])
})

test('CAD originals use lossless negotiated compression and preserve older clients', () => {
  execFileSync('python3', [
    '-B',
    '-c',
    String.raw`
from server.transfer import transfer
import gzip
cad = b"ISO-10303-21;\r\n" + b"#98765 = VERTEX_POINT('test',#234);\r\n" * 8000
meta = {"mime":"application/octet-stream","status":200}
assert transfer(meta, cad, []) == (meta,cad)
info,data=transfer(meta, cad, [],cad=True)
assert info["compressed"] and len(data)<len(cad) and gzip.decompress(data)==cad
known=[info["contentTag"]]
assert transfer(meta, cad, known,cad=True)[0]["status"]==304
denied={**meta,"status":403}
assert transfer(denied, b"denied", known,cad=True)==(denied,b"denied")
`,
  ])
})
