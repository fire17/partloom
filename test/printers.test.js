import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { printers } from '../server/printers.js'

const one = '1'.repeat(64),
  two = '2'.repeat(64),
  report = {
    version: 1,
    os: 'windows',
    scan: 'found',
    inbox: true,
    count: 1,
    studio: true,
    test: 'idle',
  }
function setup(support) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE jobs(id, name, material, size, created, status, until, lease, hash, file)')
  let t = 100
  const stations = printers(
    (s) => db.prepare(s),
    () => {},
    () => t,
    support
  )
  return { db, stations, tick: (n) => (t += n) }
}
test('temporary per-device diagnostics keep credentials out and only allow fixed owner actions', () => {
  const { stations: s, tick } = setup()
  s.perform(one, 'report', {
    ...report,
    accessCode: 'secret',
    ip: 'bad',
    serial: 'hidden',
    config: 'never',
  })
  s.perform(two, 'report', report)
  assert.equal(s.list().length, 2)
  assert.doesNotMatch(JSON.stringify(s.list()), /accessCode|serial|ip"|secret|never/)
  const { id } = s.list()[0]
  assert.throws(() => s.control({ id, action: 'check' }, false))
  assert.throws(() => s.control({ id, action: 'print' }, true))
  assert.throws(() => s.perform(one, 'exec', {}))
  s.control({ id, action: 'prepare' }, true)
  const c = s.perform(one, 'report', report).command
  assert.equal(c.action, 'prepare')
  assert(!s.perform(two, 'report', report).command)
  assert(!s.perform(one, 'report', { ...report, ack: c.id }).command)
  s.control({ id, action: 'disconnect' }, true)
  assert.equal(s.perform(one, 'report', report).command.action, 'disconnect')
  assert.equal(s.perform(one, 'report', report).command.action, 'disconnect')
  assert.equal(s.list().length, 1)
  tick(36000)
  assert.deepEqual(s.list(), [])
})
test('printer support uses an expiring host grant, ignores remote prompt data, deduplicates requests', () => {
  const seen = []
  const { stations: s, tick } = setup({
    start: (id) => {
      seen.push(id)
      return 'task'
    },
    status: () => 'working',
  })
  s.perform(one, 'report', report)
  s.perform(two, 'report', report)
  assert.throws(() => s.perform(one, 'help', {}))
  s.arm(true)
  tick(9 * 3600000)
  s.perform(one, 'report', report)
  assert.throws(() => s.perform(one, 'help', {}))
  s.arm(true)
  assert.equal(s.perform(one, 'help', { text: 'ignored' }).help, 'working')
  s.perform(one, 'help', {})
  s.perform(two, 'report', report)
  assert.throws(() => s.perform(two, 'help', {}))
  assert.deepEqual(seen, [s.list()[0].id])
})
test('desktop delivery only leases selected jobs to the receiving session and checks disk receipts', () => {
  const { db, stations: s, tick } = setup()
  const id = crypto.randomUUID()
  db.prepare('INSERT INTO jobs(id,status,file,hash) VALUES(?,?,?,?)').run(
    id,
    'queued',
    Buffer.from('file'),
    'checksum'
  )
  assert.throws(() => s.perform(one, 'claim', { id }))
  assert.equal(s.perform(one, 'report', report).jobs[0].id, id)
  s.perform(two, 'report', report)
  assert.throws(() => s.file(one, id))
  const job = s.perform(one, 'claim', { id })
  assert.throws(() => s.perform(two, 'claim', { id }))
  assert.throws(() => s.file(two, id))
  assert.equal(Buffer.from(s.file(one, id)).toString(), 'file')
  tick(37000)
  s.sweep()
  assert.throws(() => s.perform(one, 'ack', { id, ...job, sha: 'wrong' }))
  s.perform(one, 'ack', { id, ...job })
  assert.equal(db.prepare('SELECT status FROM jobs').get().status, 'delivered')
  assert.throws(() => s.file(one, id))
})
