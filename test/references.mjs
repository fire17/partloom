// Run after npm run build. Uses the real browser codecs and local message storage.
// The host account, relay and printer are deliberately absent from this test.
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
socket.close()
const site = 'http://127.0.0.1:' + port + '/'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
const data = mkdtempSync(join(tmpdir(), 'partloom-references-'))
const host = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: port, PARTLOOM_DATA: data, PARTLOOM_GENIE: '0', PARTLOOM_AI_MODEL: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const errors = []
try {
  await once(host.stdout, 'data')
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12000)
  await page.goto(site)
  await page.waitForSelector('#num-h')
  const count = () => page.locator('.ref-pick').count()
  const snapshot = async () => {
    const { messages } = await (await fetch(site + 'api/state')).json()
    return messages[0]
  }
  for (const kind of ['drop', 'paste']) {
    await page.evaluate(async (kind) => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = kind === 'drop' ? 'blue' : 'red'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const transfer = new DataTransfer()
      transfer.items.add(
        new File([await new Promise((r) => canvas.toBlob(r))], kind + '.png', { type: 'image/png' })
      )
      document.dispatchEvent(
        kind === 'drop'
          ? new DragEvent('drop', { dataTransfer: transfer })
          : new ClipboardEvent('paste', { clipboardData: transfer })
      )
    }, kind)
    await page.waitForSelector('.ref-pick')
  }
  assert.equal(await count(), 2)
  const thumbs = page.locator('.ref-pick img')
  const pinned = await thumbs.nth(1).getAttribute('src')
  await thumbs.nth(1).click()
  assert.equal(await thumbs.first().getAttribute('src'), pinned)
  await page.click('.send')
  await page.waitForSelector('[data-gallery]')
  const photos = await snapshot()
  assert.equal(photos.frameCount, 1)
  await page.click('[data-gallery]')
  for (let i = 0; i < 2; i++) {
    await page.locator('.ref-nav button').nth(i).click()
    await page.waitForSelector('#refGallery img[src]')
    const red = await page.locator('#refGallery img').evaluate(async (img) => {
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, 1, 1).data[0]
    })
    assert.equal(red, i ? 0 : 255)
  }
  await page.click('#close')
  await page.click('nav [data-page="studio"]')
  for (const moving of [false, true]) {
    await page.evaluate(async (moving) => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const stream = canvas.captureStream(15)
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
      const parts = []
      recorder.ondataavailable = (e) => parts.push(e.data)
      const stopped = new Promise((resolve) => (recorder.onstop = resolve))
      recorder.start()
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = '#333'
        ctx.fillRect(0, 0, 300, 150)
        ctx.fillStyle = '#fff'
        ctx.fillRect(moving ? i * 20 : 100, 30, 60, 90)
        await new Promise((resolve) => setTimeout(resolve, 80))
      }
      recorder.stop()
      await stopped
      stream.getTracks().forEach((t) => t.stop())
      const transfer = new DataTransfer()
      transfer.items.add(new File(parts, 'test.webm', { type: 'video/webm' }))
      const input = document.querySelector('#media')
      input.files = transfer.files
      input.dispatchEvent(new Event('change'))
    }, moving)
    await page.waitForSelector('.ref-pick')
    if (!moving) {
      assert.equal(await count(), 1)
      await page.click('.ref-clear')
    }
  }
  const n = await count()
  assert(n >= 2 && n <= 8)
  await page.locator('.ref-remove').last().click()
  assert.equal(await count(), n - 1)
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  await page.click('.send')
  await page.waitForSelector('article video')
  const movie = await snapshot()
  assert.equal(movie.frameCount, n - 1)
  assert.equal(movie.mime, 'video/webm')
  for (let i = 0; i < movie.frameCount; i++) {
    const frame = await fetch(site + 'api/messages/' + movie.id + '/frames/' + i)
    assert.equal(frame.headers.get('content-type'), 'image/jpeg')
    const size = (await frame.arrayBuffer()).byteLength
    assert(size > 0 && size <= 2 * 1024 ** 2)
  }
  assert.deepEqual(errors, [])
  console.log('Reference upload, primary selection, reopening and video keyframes passed')
} finally {
  await browser.close()
  host.kill()
  rmSync(data, { recursive: true, force: true })
}
