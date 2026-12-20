import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { desktopConnector, cloudAnswer } from '../server/desktop.js'

const controller = () => new AbortController()
const wait = (pipe, res = new EventEmitter()) => pipe.exchange({ action: 'wait' }, res)

test('offline, disconnected and unclaimed offers fall back without releasing the prompt', async () => {
  const pipe = desktopConnector({ claimMs: 25 })
  const send = () => pipe.offer('x', 'private', controller().signal, () => {})
  assert.equal(await send(), null)
  const res = new EventEmitter()
  const pending = wait(pipe, res)
  res.emit('close')
  assert.deepEqual(await pending, {})
  assert.equal(pipe.available(), false)
  const poll = wait(pipe)
  const job = send()
  const offer = await poll
  assert.deepEqual(Object.keys(offer), ['id', 'token'])
  assert.deepEqual(pipe.exchange({ ...offer, action: 'claim', token: 'wrong' }), { expired: true })
  assert.equal(await job, null)
  assert.deepEqual(pipe.exchange({ ...offer, action: 'claim' }), { expired: true })
})
test('only one Desktop accepts a private request and streams matching public events', async () => {
  const pipe = desktopConnector()
  const poll = wait(pipe)
  assert.deepEqual(await wait(pipe), { busy: true })
  const seen = []
  const job = pipe.offer('x', 'private', controller().signal, (e) => seen.push(e))
  const offer = await poll
  const call = (action, event) => pipe.exchange({ ...offer, action, event })
  assert.deepEqual(call('event', { reply: 'early' }), { expired: true })
  assert.deepEqual(call('claim'), { body: 'private' })
  assert.deepEqual(call('claim'), { expired: true })
  assert.deepEqual(call('ping'), { ok: true })
  call('event', { stage: 'working', label: 'drawing', private: true })
  call('event', { reply: 'done' })
  assert.deepEqual(await job, { reply: 'done', label: 'Codex Desktop' })
  assert.deepEqual(seen, [{ stage: 'working', label: 'drawing' }])
  assert.deepEqual(call('event', { reply: 'late' }), { expired: true })
  assert.equal(pipe.available(), false)
})
test('losing Desktop after claim frees the private queue without replaying the task', async () => {
  for (const cancel of [true, false]) {
    const pipe = desktopConnector({ leaseMs: 25 })
    const ctrl = controller()
    const poll = wait(pipe)
    const job = pipe.offer('x', 'private', ctrl.signal, () => {})
    pipe.exchange({ ...(await poll), action: 'claim' })
    if (cancel) ctrl.abort()
    await assert.rejects(job, cancel ? /aborted/i : /disconnected/)
    assert.equal(pipe.available(), false)
  }
})
test('server can answer from private history and return reviewed geometry without Desktop', async () => {
  const history = [{ body: 'washer', reply: '8 mm' }]
  const base = { signal: controller().signal, body: 'size?', history, emit: () => {} }
  const answer = await cloudAnswer({
    ...base,
    ask: async ({ prompt }) => {
      assert.deepEqual(prompt, { history, request: base.body })
      return { action: 'answer', text: '8 mm' }
    },
  })
  assert.equal(answer.reply, '8 mm')
  const build = { ...base, ask: async () => ({ action: 'build', text: 'washer' }) }
  const plan = { operations: [{}], title: 'ring' }
  await assert.rejects(cloudAnswer({ ...build, worker: async () => ({ plan }) }), /visual review/)
  const result = await cloudAnswer({
    ...build,
    worker: async ({ body }) => {
      assert.equal(body, 'washer')
      return { plan, built: { bytes: Buffer.from('stl'), sheet: true }, reports: [{}] }
    },
  })
  assert.equal(result.file.toString(), 'stl')
})
