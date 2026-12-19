import test from 'node:test'
import assert from 'node:assert/strict'
import { buildModel } from '../server/design.js'
import { parseSTL } from '../shared/geometry.js'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { workshop } from '../server/workshop.js'

const plate = {
  shape: 'box',
  op: 'add',
  size: [70, 30, 4],
  label: 'Plate',
  center: [0, 0, 2],
  rotate: [0, 0, 0],
}
const hole = (x) => ({
  ...plate,
  shape: 'cylinder',
  op: 'cut',
  size: [6, 6, 7],
  center: [x, 0, 2],
  label: 'Hole ' + x,
})
function make(operations, events = []) {
  return buildModel({ operations }, new AbortController().signal, (e) => events.push(e))
}
test('real solid, feature-specific activity and final STL dimensions', async () => {
  const events = []
  const result = await make([plate, hole(-25), hole(25)], events)
  assert.deepEqual(
    events.map((e) => e.done),
    [3, 4, 5, 6]
  )
  assert(events.every((e) => e.total === 7))
  assert.deepEqual(
    events.slice(0, 3).map((e) => e.label),
    ['Plate', 'Hole -25', 'Hole 25']
  )
  assert.equal(events[3].stage, 'checking')
  assert.deepEqual(parseSTL(result.bytes).size, [70, 30, 4])
  assert.ok(Math.abs(result.volume - (70 * 30 * 4 - 2 * Math.PI * 9 * 4)) < 1)
  const one = []
  await make([plate], one)
  assert.equal(one[0].total, 3)
})
test('missing cuts, disconnected objects, overlarge parts and invalid inputs fail', async () => {
  await assert.rejects(make([plate, hole(70)]), /misses/)
  await assert.rejects(make([plate, { ...plate, center: [150, 0, 0] }]), /connected/)
  await assert.rejects(make([{ ...plate, size: [280, 50, 3] }]), /volume/)
  await assert.rejects(make([{ ...plate, size: [5, NaN, 3] }]), /dimension/)
  await assert.rejects(make(Array(49).fill(plate)), /count/)
})
test('pairing stores only a short-lived hash, reset revokes keys, old tasks are not replayed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'partloom-genie-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const w = workshop(db, dir, () => {})
  assert.ok(w.local('owner').error)
  writeFileSync(
    join(dir, 'endpoint.json'),
    JSON.stringify({ peer: '1'.repeat(64), time: Date.now() / 1000 })
  )
  const url = new URL(w.local('studio').url)
  assert.equal(url.origin, 'https://3d.akeyo.io')
  assert.equal(url.search, '')
  const key = url.hash.split('.')[1]
  assert.equal(key.length, 48)
  const other = new DatabaseSync(join(dir, 'genie.sqlite'))
  const row = other.prepare('select * from invites').get()
  assert.notEqual(row.hash, key)
  assert.equal(row.hash, createHash('sha256').update(key).digest('hex'))
  assert.equal(row.role, 'studio')
  assert(row.expires > Date.now() / 1000 + 280 && row.expires <= Date.now() / 1000 + 300)
  other.prepare('INSERT INTO devices VALUES(?,?,0)').run('device', 'owner')
  w.local('reset')
  assert.equal(other.prepare('select count(*) as n from devices').get().n, 0)
  assert.equal(other.prepare('select count(*) as n from invites').get().n, 0)
  other.close()
  db.exec("INSERT INTO tasks(id,mode,active,progress) VALUES ('draft','thread',1,'{}')")
  const after = workshop(db, dir, () => {})
  assert.equal(after.task('draft').progress.stage, 'interrupted')
  assert.equal(after.isPrivate('draft'), true)
})
