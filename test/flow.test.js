import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { parseSTL } from '../shared/geometry.js'

test('private workspace integration', async (t) => {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  socket.close()
  const base = 'http://127.0.0.1:' + port,
    dir = mkdtempSync(join(tmpdir(), 'partloom-'))
  const env = {
    ...process.env,
    PORT: String(port),
    PARTLOOM_DATA: dir,
    PARTLOOM_URL: base,
    PARTLOOM_INBOX: join(dir, 'arrivals'),
    PARTLOOM_BRIDGE_KEY: '',
    PARTLOOM_KEY_FILE: join(dir, 'bridge.key'),
    PARTLOOM_ORIGIN: 'https://studio.test',
    PARTLOOM_AI_MODEL: '',
    PARTLOOM_GENIE: '1',
    PARTLOOM_THREAD_ID: '',
  }
  const start = async () => {
    const p = spawn(process.execPath, ['server/index.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
    await Promise.race([
      once(p.stdout, 'data'),
      once(p, 'exit').then(() => {
        throw Error('Server failed to start')
      }),
    ])
    return p
  }
  let server = await start()
  t.after(async () => {
    if (server.exitCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const call = (path, body, headers = {}) =>
    fetch(base + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Partloom': '1', ...headers },
      body: body instanceof FormData ? body : JSON.stringify(body),
    })
  const get = async (path) => (await call(path)).json()
  const key = readFileSync(join(dir, 'bridge.key'), 'utf8')
  const auth = { Authorization: 'Bearer ' + key }
  const disk = { id: 'test', p: { d: 20, h: 3, hole: 5 }, material: 'PLA' }
  const remote = (host, token) =>
    new Promise((resolve, reject) => {
      const req = request(
        base + '/api/state',
        { headers: { host, 'X-Forwarded-For': '100.64.0.2', Authorization: 'Bearer ' + token } },
        (r) => {
          r.resume()
          resolve(r.statusCode)
        }
      )
      req.on('error', reject)
      req.end()
    })
  await t.test('denies unexpected hosts, cross-origin writes and wrong roles', async () => {
    assert.equal(await remote('studio.test', key), 401)
    assert.equal(await remote('studio.test', readFileSync(join(dir, 'studio.key'), 'utf8')), 200)
    assert.equal(await remote('127.0.0.1:' + port, key), 403)
    assert.equal(await remote('other.test', key), 403)
    assert.equal((await call('jobs', disk, { Origin: 'https://other.test' })).status, 403)
    assert.equal((await call('bridge/next', {})).status, 401)
    assert.equal((await call('export', { id: 'missing', p: {} })).status, 422)
  })
  await t.test('shared devices cannot issue invites or message the owner conversation', async () => {
    const role = { 'X-Genie-Role': 'studio' }
    const state = await (await call('state', undefined, role)).json()
    assert.equal(state.hostOnly, false)
    assert.equal(state.genie.owner, false)
    assert.equal(state.genie.direct, false)
    assert.equal((await call('link', { role: 'owner' }, role)).status, 403)
    assert.equal((await call('link', { role: 'owner' }, { 'X-Genie-Role': 'owner' })).status, 403)
    const f = new FormData()
    f.set('genie', 'thread')
    f.set('body', 'do not route')
    assert.equal((await call('messages', f, role)).status, 403)
  })
  await t.test('a lost acknowledgment can be retried without duplicating a submission', async () => {
    const key = 'e'.repeat(64)
    const headers = { 'X-Genie-Role': 'studio', 'X-Genie-Device': key }
    await call('arrival', { id: key, label: 'Family Mac' })
    assert.equal((await call('room', { action: 'allow', target: key }, headers)).status, 403)
    assert.equal((await call('room', { action: 'allow', target: key })).status, 200)
    const f = new FormData()
    f.set('body', 'workshop test')
    f.set('submission', crypto.randomUUID())
    const [a, b] = await Promise.all([call('messages', f, headers), call('messages', f, headers)])
    const ids = await Promise.all([a.json(), b.json()])
    assert.equal(ids[0].id, ids[1].id)
    assert.equal(ids.filter((x) => x.duplicate).length, 1)
    const messages = (await get('state')).messages
    assert.equal(messages.length, 1)
    assert.equal(messages[0].author, 'Family Mac')
    await call('messages/' + ids[0].id + '/remove', {})
    assert.equal((await (await call('messages', f, headers)).json()).duplicate, true)
    assert.equal((await get('state')).messages.length, 0)
  })
  await t.test('catalog evidence and searches', async () => {
    const { total, results } = await get('vehicles?q=corolla%202020')
    assert(total >= 169)
    assert(results.length >= 36 && results.length <= 50)
    const { parts, references, models } = await get('sources')
    assert(parts.sources.length >= 17 && models.length >= 8)
    assert(references.parts.every((p) => !p.printReady))
  })
  await t.test('media, byte ranges, replies and removing a request', async () => {
    const form = new FormData()
    form.set('body', 'דיסק בדיקה')
    form.set('media', new Blob(['abc123'], { type: 'video/mp4' }), 'test.mp4')
    const { id, draft } = await (await call('messages', form)).json()
    assert.equal(draft.id, 'test')
    const url = 'messages/' + id
    const part = await call(url + '/media', undefined, { range: 'bytes=1-2' })
    assert.equal(part.status, 206)
    assert.equal(await part.text(), 'bc')
    const file = new FormData()
    file.set('file', new Blob([readFileSync('samples/test-20x3-hole5.stl')]), 'reply.stl')
    file.set('reply', 'OK')
    assert((await call(url + '/result', file)).ok)
    assert.equal((await get('state')).messages[0].hasFile, 1)
    assert((await call(url + '/remove', {})).ok)
    assert.equal((await call(url + '/result')).status, 404)
  })
  await t.test('cancel, lease, verification, persistence and actual client delivery', async () => {
    const add = async () => (await (await call('jobs', disk)).json()).id
    const cancelled = await add()
    assert((await call('jobs/' + cancelled + '/cancel', {})).ok)
    assert.equal((await call('bridge/next', {}, auth)).status, 204)
    const id = await add()
    const work = await call('bridge/next', {}, auth)
    const lease = work.headers.get('x-lease'),
      sha = work.headers.get('x-sha256')
    assert.equal(work.headers.get('x-job'), id)
    await work.arrayBuffer()
    assert.equal((await call('bridge/next', {}, auth)).status, 204)
    assert.equal((await call('jobs/' + id + '/cancel', {})).status, 409)
    assert.equal((await call('bridge/ack', { id, lease, sha: 'wrong' }, auth)).status, 409)
    assert((await call('bridge/ack', { id, lease, sha }, auth)).ok)
    const next = await add()
    server.kill()
    await once(server, 'exit')
    server = await start()
    await promisify(execFile)(process.execPath, ['bridge/client.js', '--once'], { env })
    const out = readFileSync(join(dir, 'arrivals', next + '.stl'))
    assert.deepEqual(out, readFileSync('samples/test-20x3-hole5.stl'))
    assert.deepEqual(parseSTL(out).size, [20, 20, 3])
    assert.equal((await get('state')).jobs.find((j) => j.id === next).status, 'delivered')
  })
})
