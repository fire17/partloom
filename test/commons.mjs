// Run after npm run build. Use browser fixtures so CI never contacts Wikimedia.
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
const data = mkdtempSync(join(tmpdir(), 'partloom-commons-'))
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
  const requests = []
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const image = await page.screenshot({ clip: { x: 0, y: 0, width: 360, height: 300 } })
  const source = 'https://commons.wikimedia.org/wiki/File:Tug.png'
  const path = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/ff/Tug.png/'
  const file = (props) => ({
    title: 'File:Tug <starboard>.png',
    imageinfo: [
      {
        mime: 'image/png',
        width: 1400,
        height: 800,
        thumburl: path + '960px-Tug.png',
        thumbwidth: 960,
        thumbheight: 549,
        descriptionurl: source,
        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
        ...props,
      },
    ],
  })
  const video = {
    mime: 'video/webm',
    size: 7 * 1024 ** 2,
    url: 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Tug.webm',
  }
  const pages = [
    file(video),
    file({ ...video, size: 40 * 1024 ** 2, url: video.url.replace('Tug', 'Barge') }),
    file({ ...video, size: 40 * 1024 ** 2 + 1 }),
    file({ ...video, extmetadata: {} }),
    file({ ...video, url: 'https://example.com/Tug.webm' }),
    file({}),
    file({ mime: 'image/svg+xml' }),
    file({ descriptionurl: 'https://commons.wikimedia.org.example.com/wiki/File:Tug.png' }),
    file({ thumburl: 'https://upload.wikimedia.org/wikipedia/en/Logo.png' }),
    file({ thumburl: 'http://upload.wikimedia.org/wikipedia/commons/File.png' }),
    file({ thumbheight: 100000 }),
  ]
  await page.route(/^https:/, (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    if (url.pathname === '/w/api.php') {
      const matches = url.hostname === 'commons.wikimedia.org'
      return route.fulfill({ headers, json: { query: { pages: matches ? pages : [] } } })
    }
    if (url.href.startsWith(path))
      return route.fulfill({ headers, contentType: 'image/png', body: image })
    return route.abort()
  })
  await page.fill('#idea', 'private-draft')
  await page.click('#findRefs')
  assert.equal(await page.inputValue('#commonsQuery input'), '')
  assert.equal(requests.length, 0)
  await page.fill('#commonsQuery input', 'גוררת')
  await page.click('#commonsQuery button')
  await page.waitForSelector('#commonsResults img')
  const cards = page.locator('#commonsResults button')
  assert.equal(await cards.count(), 1)
  assert.equal(await cards.first().textContent(), 'Tug <starboard>')
  assert.equal(await page.getAttribute('#commonsResults a', 'href'), source)
  assert.equal(await page.textContent('#commonsResults a'), 'CC BY 4.0')
  await cards.first().click()
  assert.equal(await cards.first().getAttribute('aria-pressed'), 'true')
  assert(await page.locator('#dialog').evaluate((d) => d.scrollWidth <= d.clientWidth))
  await page.click('#commonsAdd')
  await page.waitForSelector('.ref-pick')
  assert.equal(await page.inputValue('#idea'), 'private-draft')
  assert.equal(requests[0].hostname, 'he.wikipedia.org')
  assert.equal(requests[0].searchParams.get('titles'), 'גוררת')
  assert.equal(requests[1].hostname, 'commons.wikimedia.org')
  assert.equal(requests[1].searchParams.get('gsrsearch'), 'גוררת')
  assert(requests.every((u) => !u.href.includes('private-draft')))
  assert(requests.some((u) => u.href === path + '960px-Tug.png'))
  await page.click('#findRefs')
  await page.click('#commonsKind button:last-child')
  await page.fill('#commonsQuery input', 'Tugboat')
  await page.click('#commonsQuery button')
  await page.waitForSelector('#commonsResults img')
  assert.equal(await cards.count(), 2)
  await cards.first().click()
  await cards.last().click()
  assert.equal(await cards.first().getAttribute('aria-pressed'), 'false')
  assert.equal(await cards.last().getAttribute('aria-pressed'), 'true')
  assert(requests.some((u) => u.searchParams.get('gsrsearch') === 'Tugboat filetype:video'))
  assert(!requests.some((u) => u.pathname.endsWith('.webm')))
  await page.click('#close')
  assert.equal(await page.locator('.ref-pick').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    'Reference search, fallback, source validation, photo attachment and WebM selection passed'
  )
} finally {
  await browser.close()
  host.kill()
  rmSync(data, { recursive: true, force: true })
}
