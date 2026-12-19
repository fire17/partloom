import { chromium } from 'playwright'
import { gzipSync } from 'node:zlib'
import { views } from '../server/views.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'

const serverSocket = createServer().listen(0, '127.0.0.1')
await once(serverSocket, 'listening')
const port = String(serverSocket.address().port)
serverSocket.close()
const site = 'http://127.0.0.1:' + port + '/'
const dir = '.'
const data = fs.mkdtempSync(join(tmpdir(), 'partloom-browser-'))
const env = {
  ...process.env,
  PORT: port,
  PARTLOOM_DATA: data,
  PARTLOOM_URL: site,
  PARTLOOM_AI_MODEL: '',
  PARTLOOM_BRIDGE_KEY: '',
  PARTLOOM_KEY_FILE: join(data, 'bridge.key'),
  PARTLOOM_INBOX: join(data, 'arrivals'),
}
const b = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined, headless: true })
const server = spawn(process.execPath, ['server/index.js'], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const cli = (...args) => execFileSync(process.execPath, args, { env, encoding: 'utf8' })
const errors = []
try {
  await once(server.stdout, 'data')
  const p = await b.newPage({ viewport: { width: 1366, height: 880 } })
  const m = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  for (const w of [m, p]) {
    w.setDefaultTimeout(15000)
    w.on('pageerror', (e) => {
      errors.push(e.message)
      console.log('error', e.message)
    })
    w.on('console', (res) => {
      if (res.type() === 'error') console.log('log', res.text())
    })
    await w.goto(site)
    await w.waitForSelector('#num-h')
  }
  await p.fill('#num-h', '160')
  assert.match(await p.textContent('#dims'), /160/)
  await p.fill('#num-d', '92.35')
  await p.press('#num-d', 'Tab')
  assert.match(await p.textContent('#dims'), /92.35/)
  await p.click('#reset')
  await p.click('#strip .tile[data-id="gear"]')
  assert.equal(await p.textContent('#modelName'), 'גלגל שיניים')
  await p.selectOption('#camera', { index: 2 })
  await p.click('#wire')
  await p.click('#wire')
  await p.click('#fit')
  await p.click('nav [data-page="catalog"]')
  await p.waitForSelector('#searchSTL')
  assert.equal(await p.getAttribute('.tabs .selected', 'data-group'), 'stl')
  await p.click('[data-group="models"]')
  await p.waitForSelector('#outside .entry')
  await p.click('[data-group="vehicles"]')
  await p.fill('#query', 'corolla 2020')
  const vehicles = p.locator('#results .entry')
  await p.waitForFunction(() => {
    const titles = [...document.querySelectorAll('#results h3')]
    return titles.length > 0 && titles.every((el) => /COROLLA.*2020/i.test(el.textContent))
  })
  console.log('Cars', await p.textContent('#results p'))
  await vehicles.first().locator('[data-ref]').click()
  await p.waitForSelector('[data-group="parts"].selected')
  assert.match(await p.inputValue('#query'), /COROLLA.*2020/i)
  await p.fill('#query', '67491-14111')
  await p.waitForFunction(() => document.querySelectorAll('[data-part]').length === 1)
  await p.click('[data-group="online"]')
  await p.fill('#query', 'hello & world')
  await p.waitForSelector('#results a[href*="hello"]')
  assert.match(await p.locator('#results a').first().getAttribute('href'), /hello%20%26%20world/)
  await p.click('nav [data-page="requests"]')
  await m.fill('#idea', 'אגרטל בגובה 105 בקוטר 60 בצבע כחול')
  await m.click('.send')
  await m.waitForFunction(() => document.querySelector('#num-h').value === '105')
  await p.waitForSelector('[data-reply]')
  const id = await p.locator('[data-reply]').first().getAttribute('data-reply')
  console.log('SSE received', id)
  await m.click('nav [data-page="requests"]')
  cli('scripts/desk.js', 'deliver', id, 'samples/test-20x3-hole5.stl', 'מוכן לבדיקה')
  await m.waitForSelector('[data-result="' + id + '"]')
  await m.click('[data-result="' + id + '"]')
  await m.waitForFunction(() => document.querySelector('#modelName').textContent === 'design.stl')
  console.log('custom reply', await m.textContent('#dims'))
  await m.fill('#num-scale', '125')
  const [dl] = await Promise.all([m.waitForEvent('download'), m.click('#download')])
  assert.equal(fs.statSync(await dl.path()).size, 51284)
  console.log('export', dl.suggestedFilename())
  await m.setInputFiles('#media', dir + '/docs/studio.png')
  await m.fill('#idea', 'בדיקת תמונה')
  await m.click('.send')
  await m.waitForSelector('[data-measure]')
  await m
    .locator('.message img')
    .first()
    .evaluate((el) => el.decode())
  await m.locator('[data-measure]').first().click()
  for (const x of [10, 110, 20, 70]) await m.locator('#measure').click({ position: { x, y: 44 } })
  console.log(await m.textContent('#hint'))
  assert.match(await m.textContent('#hint'), /25.0/)
  await m.click('#close')
  await m.click('nav [data-page="queue"]')
  await m.click('#test')
  assert.equal(await m.textContent('#dims'), '20 × 20 × 3 mm')
  await m.click('#enqueue')
  await m.click('#confirmQueue')
  await m.waitForSelector('#jobs [data-cancel]')
  console.log(cli('bridge/client.js', '--once'))
  await m.waitForSelector('#jobs strong:has-text("נמסר למחשב")')
  await p.click('nav [data-page="studio"]')
  await p.setInputFiles('#stl', dir + '/samples/test-20x3-hole5.stl')
  await p.waitForSelector('#num-scale')
  assert.equal(await p.textContent('#dims'), '20 × 20 × 3 mm')
  console.log('import, enqueue, transfer passed')
  // Keep CI independent of the host account. Exercise the actual browser decoder,
  // follow state, camera, native import worker, review controls and revision path.
  const w = await b.newPage({ viewport: { width: 390, height: 844 } })
  w.on('pageerror', (e) => errors.push(e.message))
  w.setDefaultTimeout(6000)
  const bytes = fs.readFileSync('samples/test-20x3-hole5.stl')
  const requests = []
  const refresh = () => w.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await w.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/state')
      return route.fulfill({ json: { genie: { enabled: true }, messages: requests, jobs: [] } })
    if (path === '/api/messages') {
      const form = await new Response(route.request().postDataBuffer(), {
        headers: { 'content-type': route.request().headers()['content-type'] },
      }).formData()
      const id = crypto.randomUUID()
      requests.unshift({
        id,
        created: Date.now(),
        submission: form.get('submission'),
        body: form.get('body'),
        task: {
          mode: 'design',
          revision: requests.length + 1,
          parent: form.get('parent'),
          frame: 1,
          title: 'Test disk',
          progress: { stage: 'building', label: 'Through hole', done: 2, total: 5, history: [] },
        },
      })
      return route.fulfill({ json: { id } })
    }
    if (path.endsWith('/preview')) return route.fulfill({ body: gzipSync(bytes) })
    if (path.endsWith('/result')) return route.fulfill({ body: bytes })
    if (path.includes('/views/')) return route.fulfill({ body: views(bytes), contentType: 'image/png' })
    return route.continue()
  })
  await w.goto(site)
  await w.waitForSelector('#modeBox:not([hidden])')
  await w.fill('#idea', 'Design a disk')
  await w.click('.send')
  await w.waitForSelector('#studio.previewing')
  assert.equal(await w.isVisible('#requests'), false)
  assert.ok(await w.isDisabled('#download'))
  assert.ok(await w.isDisabled('#enqueue'))
  await w.selectOption('#camera', { index: 2 })
  const first = requests[0]
  first.task.progress = { stage: 'reviewing', label: 'Test disk', pass: 1, history: [] }
  await refresh()
  await w.waitForSelector('#watchPass:has-text("בדיקה חזותית")')
  first.hasFile = 1
  first.task.progress = {
    stage: 'ready',
    label: 'Test disk',
    size: [20, 20, 3],
    volume: 881,
    triangles: 1024,
    history: [],
    reports: [
      { pass: 1, note: 'Revising', accepted: false },
      { pass: 2, note: 'Hole visible', accepted: true },
    ],
  }
  await refresh()
  await w.waitForSelector('#review .verdict')
  assert.equal(await w.locator('#camera').evaluate((el) => el.selectedIndex), 2)
  assert.equal(await w.isDisabled('#enqueue'), false)
  assert.equal(await w.textContent('#dims'), '20 × 20 × 3 mm')
  await w.getByText('ארבע זוויות', { exact: true }).click()
  await w.waitForSelector('#sheet[src]')
  await w.locator('#sheet').evaluate((img) => img.decode())
  assert.equal(await w.textContent('#viewNote'), 'Hole visible')
  await w.locator('#passes button').first().click()
  assert.equal(await w.textContent('#viewNote'), 'Revising')
  await w.click('#close')
  await w.click('#editDesign')
  await w.fill('#revision textarea', 'Larger hole')
  await w.click('#revision button')
  await w.waitForSelector('#studio.previewing')
  assert.equal(requests[0].task.parent, first.id)
  await w.click('#detach')
  await w.waitForSelector('#studio:not(.previewing)')
  assert.equal(await w.textContent('#modelName'), 'Test disk')
  await w.click('#strip .tile[data-id="gear"]')
  await w.goto(site + '#design=' + first.id)
  await w.waitForSelector('#review .verdict')
  assert.equal(await w.textContent('#modelName'), 'Test disk')
  await w.close()
  console.log('stream, review, revision and restore passed')
  assert.deepEqual(errors, [])
} finally {
  await b.close()
  server.kill()
  fs.rmSync(data, { recursive: true, force: true })
}
