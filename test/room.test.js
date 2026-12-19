import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRoom } from '../server/room.js'

test('public discovery, code-free entry, scoped presence and revocation', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);CREATE TABLE invites(hash TEXT PRIMARY KEY);'
  )
  const room = createRoom(
    db,
    () => 'a'.repeat(64),
    () => {}
  )
  const [owner, a, b, c] = ['1', '2', '3', '4'].map((n) => n.repeat(64))
  db.prepare("INSERT INTO devices VALUES(?,'owner',1)").run(owner)
  const manage = (action, target) => room.act(true, owner, { action, target })
  room.visit(owner, 'Mac')
  assert.equal(room.visit(a, 'Phone').role, 'waiting')
  assert.equal(room.status(a, false).list.length, 1)
  assert.equal(room.status(owner, true).list[1].role, 'waiting')
  assert.throws(() => room.act(false, a, { action: 'allow', target: a }))
  assert.throws(() => room.act(false, a, { action: 'share' }))
  const pass = manage('share').url.split('.')[3]
  assert.equal(pass.length, 48)
  assert.equal(room.visit(owner, 'Mac', pass).role, 'owner')
  assert.equal(room.visit(a, 'Phone', pass).role, 'studio')
  assert.equal(room.visit(a, 'Phone', pass).role, 'studio')
  assert.equal(room.visit(b, 'Tablet', pass).role, 'studio')
  assert.equal(room.visit(c, 'Laptop', pass).role, 'waiting')
  assert.equal(room.status(a, false).list.length, 3)
  assert.ok(room.status(a, false).list.every((x) => !x.id))
  room.act(false, b, { action: 'rename', label: 'My tablet' })
  assert.equal(room.name(b), 'My tablet')
  manage('allow', c)
  assert.equal(room.visit(c, 'Laptop').role, 'studio')
  manage('remove', a)
  assert.equal(room.visit(a, 'Phone', pass).blocked, true)
  const another = manage('share').url.split('.')[3]
  assert.equal(room.visit(a, 'Phone', another).blocked, true)
  manage('close')
  assert.equal(room.visit('5'.repeat(64), 'Guest', another).role, 'waiting')
  assert.throws(() => manage('remove', owner))
  room.clear()
  assert.equal(room.status(null, true).list.length, 0)
})

test('automatic admission persists, stays studio-only, and can be closed without losing trusted devices', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);CREATE TABLE invites(hash TEXT PRIMARY KEY);'
  )
  const open = () =>
    createRoom(
      db,
      () => 'a'.repeat(64),
      () => {}
    )
  let room = open()
  const [owner, trusted, waiting, fresh, blocked, invited, personal] = '1234567'
    .split('')
    .map((n) => n.repeat(64))
  db.prepare("INSERT INTO devices VALUES(?,'owner',1)").run(owner)
  const toggle = (enabled) => room.act(true, owner, { action: 'autoAccept', enabled })
  assert.equal(room.status(owner, true).autoAccept, false)
  room.visit(trusted, 'Laptop')
  room.act(true, owner, { action: 'allow', target: trusted })
  room.visit(blocked, 'Blocked')
  room.act(true, owner, { action: 'remove', target: blocked })
  assert.equal(room.visit(waiting, 'Phone').role, 'waiting')
  assert.throws(() => room.act(false, trusted, { action: 'autoAccept', enabled: true }))
  assert.throws(() => toggle('true'))
  toggle(true)
  assert.equal(room.status(owner, true).list.find((x) => x.id === waiting).automatic, true)
  room = open()
  assert.equal(room.status(owner, true).autoAccept, true)
  assert.equal(room.visit(blocked, 'Blocked').blocked, true)
  assert.equal(room.visit(fresh, 'Android').role, 'studio')
  assert.equal(room.visit(waiting, 'Phone').role, 'studio')
  assert.equal(room.status(fresh, false).autoAccept, undefined)
  assert.ok(room.status(fresh, false).list.every((x) => !('automatic' in x)))
  assert.throws(() => room.act(false, fresh, { action: 'autoAccept', enabled: false }))
  room.act(true, owner, { action: 'remove', target: fresh })
  assert.equal(room.visit(fresh, 'Android').blocked, true)
  const pass = room.act(true, owner, { action: 'share' }).url.split('.')[3]
  assert.equal(room.visit(invited, 'Teammate', pass).role, 'studio')
  room.visit(personal, 'Personal')
  room.act(true, undefined, { action: 'personal', target: personal })
  toggle(false)
  assert.equal(room.visit(waiting, 'Phone').role, 'waiting')
  assert.equal(room.visit(owner, 'Host').role, 'owner')
  assert.equal(room.visit(personal, 'Personal').role, 'owner')
  assert.equal(room.visit(invited, 'Teammate').role, 'studio')
  assert.equal(room.visit(trusted, 'Laptop').role, 'studio')
  toggle(true)
  assert.equal(room.visit(waiting, 'Phone').role, 'studio')
  assert.equal(room.visit(fresh, 'Android').blocked, true)
  room.clear()
  assert.equal(room.status(owner, true).autoAccept, false)
  assert.equal(room.visit(waiting, 'Phone').role, 'waiting')
})

test('returning devices keep their roles and refresh presence on a read-only disk', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);CREATE TABLE invites(hash TEXT PRIMARY KEY);'
  )
  const open = () =>
    createRoom(
      db,
      () => 'a'.repeat(64),
      () => {}
    )
  const owner = '1'.repeat(64),
    phone = '2'.repeat(64),
    denied = '3'.repeat(64)
  db.prepare("INSERT INTO devices VALUES(?,'owner',1)").run(owner)
  let room = open()
  room.act(true, owner, { action: 'autoAccept', enabled: true })
  room.visit(owner, 'Mac')
  room.visit(phone, 'Android')
  room.visit(denied, 'Blocked')
  room.act(true, owner, { action: 'remove', target: denied })
  room = open()
  assert(room.status(owner, true).list.every((item) => !item.online))
  db.exec('PRAGMA query_only=ON')
  assert.equal(room.visit(phone, 'Changed').role, 'studio')
  assert.equal(room.visit(owner, 'Mac').role, 'owner')
  assert.equal(room.visit(denied, 'Blocked').blocked, true)
  assert.equal(room.name(phone), 'Android')
  assert.equal(room.visit(phone, 'Android').role, 'studio')
  assert.equal(room.status(owner, true).list.filter((item) => item.online).length, 2)
})

test('concurrent jobs run three at a time and the next starts automatically', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'partloom-room-'))
  const db = new DatabaseSync(':memory:')
  const old = process.env.PARTLOOM_GENIE
  process.env.PARTLOOM_GENIE = '1'
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    if (old === undefined) delete process.env.PARTLOOM_GENIE
    else process.env.PARTLOOM_GENIE = old
  })
  db.exec('CREATE TABLE messages(id TEXT PRIMARY KEY,reply TEXT)')
  const { workshop } = await import('../server/workshop.js')
  const runs = []
  const worker = ({ body }) =>
    new Promise((done) =>
      runs.push({ body, finish: () => done({ plan: { title: 'ok', reply: 'done', operations: [] } }) })
    )
  const w = workshop(db, dir, () => {}, worker)
  for (const id of ['one', 'two', 'three', 'four', 'cancel']) {
    db.prepare("INSERT INTO messages VALUES(?,'')").run(id)
    w.enqueue({ id, mode: 'design', body: id, images: [] })
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  await tick()
  assert.deepEqual(
    runs.map((r) => r.body),
    ['one', 'two', 'three']
  )
  assert.equal(w.task('four').progress.stage, 'queued')
  assert.equal(w.cancel('cancel'), true)
  runs[1].finish()
  await tick()
  assert.equal(runs[3].body, 'four')
  for (const r of runs) r.finish()
  await tick()
  assert.equal(w.task('cancel').progress.stage, 'stopped')
  assert.equal(w.task('four').progress.stage, 'answered')
  assert.equal(db.prepare('SELECT count(*) AS n FROM waiting').get().n, 0)
})
