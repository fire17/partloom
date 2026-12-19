import { chromium } from 'playwright'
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
  await p.waitForSelector('#outside .entry')
  await p.click('[data-group="vehicles"]')
  await p.fill('#query', 'corolla 2020')
  await p.waitForSelector('#results h3:has-text("COROLLA")')
  console.log('Cars', await p.textContent('#results p'))
  await p.click('[data-group="parts"]')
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
  assert.deepEqual(errors, [])
} finally {
  server.kill()
  await b.close()
  fs.rmSync(data, { recursive: true, force: true })
}
