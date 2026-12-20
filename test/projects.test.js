import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { bundle, unbundle } from '../shared/bundle.js'
import { generate } from '../shared/geometry.js'
import { defaults, modelById } from '../shared/models.js'
import { projectStore } from '../server/projects.js'
import { bodyConfig } from '../shared/motion.js'

const recipe = defaults(modelById('gear'))
const mesh = generate('gear', recipe)
const edit = (options = {}) => ({
  uid: randomUUID(),
  created: Date.now(),
  kind: 'import',
  p: { scale: 100 },
  title: 'Gear',
  color: 1,
  size: mesh.size,
  ...options,
})
function workshop(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const store = projectStore(db)
  const id = randomUUID()
  async function push(rows, data, owner = 'a', source = 'base') {
    const form = new FormData()
    form.append('workspace', store.workspace)
    form.append('project', id)
    form.append('rows', JSON.stringify(rows))
    if (source) form.append('source', source)
    if (data) form.append('mesh', new Blob([gzipSync(await bundle(data).arrayBuffer())]), 'asset.gz')
    return store.append(form, owner)
  }
  return { id, store, db, push }
}
test('retries, cursor pagination, owner isolation and atomic rollback for shared edits', async (t) => {
  const { id, store, db, push } = workshop(t)
  const first = edit()
  assert.equal((await push([first], mesh)).added, 1)
  assert.equal((await push([first], mesh)).added, 0)
  await assert.rejects(push([edit()], null, 'b'), { status: 403 })
  await assert.rejects(push([edit()], null, 'a', 'missing'), { status: 409 })
  await assert.rejects(push([edit(), edit({ p: { scale: -10 } })]), { status: 400 })
  assert.equal(store.steps(id, 0).length, 1)
  const more = Array.from({ length: 30 }, () => edit())
  await push(more)
  const recent = store.steps(id, 0)
  assert.equal(recent.length, 20)
  assert.deepEqual(
    [...recent, ...store.steps(id, recent.at(-1).seq)].map((x) => x.uid),
    [first, ...more].reverse().map((x) => x.uid)
  )
  assert.equal(store.list()[0].count, 31)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gallery_files').get().n, 1)
  assert.equal(store.file(recent[0].meshKey).mime, 'application/gzip')
})
test('assembly origin, indices and support geometry survive a binary round trip', async (t) => {
  const { push, store, id } = workshop(t)
  const second = structuredClone(mesh)
  for (let i = 0; i < second.pos.length; i += 3) second.pos[i] += 42.125
  const parts = [mesh, second]
  const data = { parts, printMesh: mesh }
  const geometry = unbundle(await bundle(data).arrayBuffer())
  assert.deepEqual(geometry.parts[1].pos, second.pos)
  assert.deepEqual(geometry.parts[0].faces, mesh.faces)
  assert.deepEqual(geometry.printMesh.size, mesh.size)
  const pose = {
    state: {
      driver: 0,
      axis: 2,
      mate: 1,
      ratio: 1,
      parts: parts.map((m, i) => bodyConfig(m, String(i))),
    },
    angle: 45,
  }
  await push([edit({ kind: 'assembly', pose })], data)
  assert.deepEqual(store.steps(id, 0)[0].pose, pose)
  const bad = await bundle(mesh).arrayBuffer()
  new Uint32Array(bad).fill(0xffffffff, -1)
  assert.throws(() => unbundle(bad))
  assert.throws(() => unbundle(bad.slice(0, -1)))
})
test('templates and code revisions are data only and require no original file', async (t) => {
  const { push, id, store } = workshop(t)
  await push([edit({ kind: 'gear', p: recipe })], null, 'a', null)
  assert.deepEqual(store.steps(id, 0)[0].p, recipe)
  const other = workshop(t)
  const program = { operations: [{ code: 'opaque source' }] }
  await other.push([edit({ kind: 'code', program })], null, 'b', null)
  assert.deepEqual(other.store.steps(other.id, 0)[0].program, program)
})
test('an authenticated state delta sends changed rows, preserves ordering and falls back on a mismatched base', () => {
  execFileSync('python3', [
    '-B',
    '-c',
    `
import gzip, json
from server.syncframe import encode
cache={}
meta={"status":200,"mime":"application/json","etag":"one"}
s={"messages":[{"id":"a","text":"x"*10000},{"id":"gone"}],"gallery":{"designs":[],"workspace":"room","projects":[{"id":"p"}]}}
info,data=encode(meta,json.dumps(s).encode(),cache)
assert info["jsonGzip"] and json.loads(gzip.decompress(data))==s
s["messages"]=[{"id":"new"},s["messages"][0]]
s["gallery"]["projects"]=[]
raw=json.dumps(s).encode()
info,data=encode(dict(meta,etag="two"),raw,cache,"one")
d=json.loads(data)
assert info["base"]=="one" and d["messages"]=={"order":["new","a"],"changed":[{"id":"new"}]}
assert d["gallery"]["projects"]["order"]==[]
info,data=encode(meta,raw,cache,"stale")
assert "base" not in info and json.loads(gzip.decompress(data))==s
`,
  ])
})
