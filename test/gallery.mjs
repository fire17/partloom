// Default: two independent devices, real HTTP/SSE and IndexedDB. With
// GENIE_LOOPBACK=1, use an isolated, disposable room and the real Iroh relay.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
const linked = !!process.env.GENIE_LOOPBACK
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
socket.close()
const data = mkdtempSync(join(tmpdir(), 'partloom-gallery-'))
const url = 'http://127.0.0.1:' + port + '/'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
const server = spawn(process.execPath, [linked ? 'scripts/linked.js' : 'server/index.js'], {
  env: {
    ...process.env,
    PORT: String(port),
    PARTLOOM_GENIE: '1',
    PARTLOOM_THREAD_ID: '',
    PARTLOOM_DATA: data,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const failures = []
const state = async () => (await (await fetch(url + 'api/state')).json()).gallery
const selector = '[data-page="library"]'
const card = '.designCard[data-project^="shared-"]'
try {
  await once(server.stdout, 'data')
  if (linked) {
    const response = await fetch(url + 'api/room', {
      method: 'POST',
      headers: { 'X-Partloom': '1' },
      body: JSON.stringify({ action: 'autoAccept', enabled: true }),
    })
    assert.equal(response.status, 200)
    for (let i = 0; i < 100 && !existsSync(join(data, 'endpoint.json')); i++) await delay(200)
    assert(existsSync(join(data, 'endpoint.json')))
  }
  const a = await browser.newPage({ serviceWorkers: 'block' })
  const b = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const hits = []
  let offline = false
  for (const page of [a, b]) {
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => {
      failures.push(e.message)
      console.error(e.message)
    })
    page.on('response', (r) => {
      if (r.url().includes('/api/projects') && r.status() >= 400)
        console.error('project status', r.status())
    })
    if (linked) {
      await page.route(url, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: readFileSync('dist/index.html', 'utf8').replace('<html ', '<html data-hosted '),
        })
      )
      await page.route(url + 'room.json', (route) =>
        route.fulfill({ json: JSON.parse(readFileSync(join(data, 'endpoint.json'))) })
      )
      await page.route(url + 'link/*', (route) =>
        route.fulfill({ path: 'docs/' + new URL(route.request().url()).pathname.slice(1) })
      )
    } else {
      await page.route(url + 'api/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (page === b && path.startsWith('/api/projects/')) hits.push(path)
        if (page === a && offline && path === '/api/projects') return route.abort()
        return route.continue()
      })
    }
    await page.goto(url)
    await page.waitForSelector(linked ? '#link.online' : '#workBar:not([hidden])', { state: 'attached' })
  }
  await b.click(selector)
  await a.setInputFiles('#stl', {
    name: 'washer.stl',
    mimeType: 'model/stl',
    buffer: readFileSync('samples/test-20x3-hole5.stl'),
  })
  await a.waitForSelector('#num-scale')
  await b.waitForSelector(card)
  await b.waitForFunction(() => document.querySelector('.designCard img')?.naturalWidth > 0)
  const shared = (await state()).projects[0]
  assert.equal(shared.kind, 'import')
  assert.equal(shared.count, 1)
  await a.fill('#num-scale', '125')
  await b.waitForFunction(() =>
    document.querySelector('.designCard bdi')?.textContent.includes('25 × 25 × 3.75')
  )
  await b.click(card)
  await b.waitForSelector('#versionOpen:enabled')
  assert.match(await b.textContent('#versionCaption'), /25 × 25 × 3.75/)
  await b.click('#versionPrev')
  await b.waitForSelector('#versionOpen:enabled')
  assert.match(await b.textContent('#versionCaption'), /20 × 20 × 3/)
  await b.click('#libraryBack')
  await b.waitForFunction(() => document.querySelector('.designCard img')?.naturalWidth > 0)
  const cold = hits.length
  if (!linked) assert(cold >= 3)
  await b.reload()
  await b.click(selector)
  await b.waitForFunction(() => document.querySelector('.designCard img')?.naturalWidth > 0)
  await b.click('.itemActions button:nth-child(2)')
  await b.waitForSelector('#studio:not([hidden]) #num-scale')
  assert.equal(await b.inputValue('#num-scale'), '125')
  assert.equal(hits.length, cold, 'a warm reload and open require zero asset requests')
  assert.equal(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await b.waitForSelector(linked ? '#link.online' : '#workBar:not([hidden])', { state: 'attached' })
  await b.fill('#num-scale', '150')
  await a.click(selector)
  await a.waitForFunction(() =>
    Array.from(document.querySelectorAll('.designCard bdi')).some((el) =>
      el.textContent.includes('30 × 30 × 4.5')
    )
  )
  assert.equal((await state()).projects.length, 2, 'editing a shared model preserves the source')
  assert.equal((await state()).projects.find((x) => x.id === shared.id).count, 2)
  if (!linked) {
    offline = true
    await a.click('nav [data-page=studio]')
    await a.fill('#num-scale', '140')
    await a.waitForFunction(() => document.querySelector('#saved').textContent.includes('ננסה שוב'))
    offline = false
    await a.reload()
    await b.click(selector)
    await b.waitForFunction(() =>
      Array.from(document.querySelectorAll('.designCard bdi')).some((el) =>
        el.textContent.includes('28 × 28 × 4.2')
      )
    )
    assert.equal((await state()).projects.find((x) => x.id === shared.id).count, 3)
  }
  assert.deepEqual(failures, [])
  console.log(
    'Gallery: two profiles, live edits, version history, persistent cache, isolated fork and retry passed',
    linked ? 'Iroh' : 'HTTP'
  )
} finally {
  await browser.close()
  if (server.exitCode === null) {
    const done = once(server, 'exit')
    server.kill()
    await done
  }
  rmSync(data, { recursive: true, force: true })
}
