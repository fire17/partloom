// Smoke-test the published Windows GUI executable on Windows without a
// printer, LAN discovery, workshop connection or slicer launch.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const app = spawn('docs/Partloom-Printer-Windows.exe', ['--headless'], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
try {
  const line = (await once(app.stdout, 'data', { signal: AbortSignal.timeout(15000) }))[0]
    .toString()
    .trim()
  const url = new URL(line)
  assert.equal(url.hostname, '127.0.0.1')
  const base = url.origin
  const headers = { 'X-Session': url.hash.slice(1), Origin: base }
  const call = async (path) => (await fetch(base + '/local/' + path, { method: 'POST', headers })).json()
  const page = await fetch(base)
  assert((await page.text()).includes('data-printer-session'))
  assert.equal((await fetch(base + '/local/status', { method: 'POST' })).status, 403)
  assert.equal(
    (await fetch(base + '/link/irohman_web_bg.wasm')).headers.get('content-type'),
    'application/wasm'
  )
  const s = await call('status')
  assert.equal(s.os, 'windows')
  assert.equal(s.inbox, true)
  assert.equal(
    (await call('test')).sha,
    createHash('sha256').update(readFileSync('samples/test-20x3-hole5.stl')).digest('hex')
  )
  const ended = once(app, 'exit', { signal: AbortSignal.timeout(5000) })
  await call('stop')
  assert.equal((await ended)[0], 0)
  console.log('Windows companion dashboard, loopback access, Documents, receipt and exit passed')
} finally {
  if (app.exitCode === null) app.kill()
}
