// After npm run build. Use the actual CAD endpoint, STL worker and browser UI.
// Capture the review submission in Chromium so it can never start a model run.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
await new Promise((resolve) => socket.close(resolve))
const site = 'http://127.0.0.1:' + port + '/'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
const data = mkdtempSync(join(tmpdir(), 'partloom-code-'))
const host = spawn(process.execPath, ['server/index.js'], {
  env: { PATH: process.env.PATH, HOME: data, PARTLOOM_DATA: data, PARTLOOM_GENIE: '1', PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await once(host.stdout, 'data', { signal: AbortSignal.timeout(15000) })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(20000)
  const errors = []
  const builds = []
  let submission
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (response) => {
    if (response.url() === site + 'api/cad') builds.push(response.status())
  })
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (!req.url().startsWith(site)) return route.abort()
    if (
      req.method() === 'GET' ||
      ['api/cad', 'api/sculta-export'].includes(req.url().slice(site.length))
    )
      return route.continue()
    if (req.url() !== site + 'api/messages' || req.method() !== 'POST') return route.abort()
    submission = await new Response(req.postDataBuffer(), {
      headers: { 'content-type': req.headers()['content-type'] },
    }).formData()
    return route.fulfill({ json: { id: crypto.randomUUID() } })
  })
  const ready = () => page.waitForSelector('#codeStatus[data-state="ready"]')
  const size = () => page.textContent('#dims')
  await page.goto(site + '#sculta=handle')
  await ready()
  assert.match(await size(), /^111 × 19 × 36.5/)
  assert.equal(await page.getAttribute('#codeKernel', 'aria-checked'), 'true')
  await page.click('#codeBack')
  await page.goto(site)
  await page.waitForSelector('#scultaToggle')
  const toggle = page.locator('#scultaToggle')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await page.reload()
  await page.waitForSelector('#scultaToggle[aria-checked="true"]')
  await page.click('#openCode')
  await ready()
  assert.match(await page.textContent('#codeStatus'), /Sculta/)
  assert.equal(await page.getAttribute('#codeKernel', 'aria-checked'), 'true')
  await page.selectOption('#codeModel', { label: 'Sculta · עורך Pipe' })
  await ready()
  assert.equal(await page.getAttribute('#codeSource', 'data-language'), 'pipe')
  await page.fill('#codeSource', 'box(40,20,8) | bevel(vertical,2,6) | cut(cyl(3,12))')
  await page.press('#codeSource', 'Control+Enter')
  await ready()
  assert.equal(await size(), '40 × 20 × 8 mm')
  await page.click('#codeProbes summary')
  assert.match(await page.textContent('.scultaReport'), /Ø6/)
  await page.click('#codeProbes summary')
  await page.click('#codeCAD')
  for (const [id, ext] of [
    ['exportPipe', 'sculta'],
    ['export3MF', '3mf'],
    ['exportSVG', 'svg'],
    ['exportGLB', 'glb'],
  ]) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#' + id)])
    assert(file.suggestedFilename().endsWith('.' + ext))
    assert.equal(await file.failure(), null)
    if (ext === 'svg') {
      await page.waitForFunction(() => {
        const img = document.querySelector('#drawingView img')
        return img.naturalWidth && img.getBoundingClientRect().bottom < innerHeight
      })
    }
  }
  await page.keyboard.press('Escape')
  await page.click('#codeSave')
  await page.waitForSelector('#codeMode', { state: 'hidden' })
  assert.equal(submission.get('kernel'), 'sculta')
  assert.match(JSON.parse(submission.get('program')).operations[0].code, /add\(sculta\(/)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await page.setInputFiles('#stl', {
    name: 'cup.pipe',
    mimeType: 'text/plain',
    buffer: Buffer.from('box(41,27,16) | shell(2,open_top=true)'),
  })
  await ready()
  assert.equal(await size(), '41 × 27 × 16 mm')
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await page.click('#codeBack')
  await toggle.click()
  console.log('Sculta toggle, gear demo, Pipe editing, persistence, exports and review passed')
  await page.click('#openCode')
  await ready()
  await page.selectOption('#codeModel', { label: 'מודל חדש' })
  await ready()
  const original = await size()
  assert.match(original, /× 54 mm$/)
  assert(await page.isDisabled('#download'))
  assert(await page.isDisabled('#enqueue'))
  await page.click('#codeTune')
  await page.click('#codeProbes summary')
  const material = page.locator('#codeProbes tbody tr').first().locator('td').first()
  assert.equal(await material.textContent(), '3')
  const height = page.getByRole('spinbutton', { name: 'height', exact: true })
  await page.getByRole('slider', { name: 'height', exact: true }).press('ArrowRight')
  await ready()
  assert.equal(await height.inputValue(), '55')
  assert.match(await size(), /× 55 mm$/)
  await height.fill('')
  await page.waitForSelector('#codeStatus[data-state="error"]')
  assert(await page.isDisabled('#codeSave'))
  await height.fill('68')
  await ready()
  assert.match(await size(), /× 68 mm$/)
  await page.click('#codeCompare')
  assert.equal(await size(), original)
  assert(await page.isDisabled('#codeSave'))
  await page.click('#codeCompare')
  assert.match(await size(), /× 68 mm$/)

  await page.click('#codeEdit')
  await page.fill('#codeSource', 'add(')
  await page.waitForSelector('#codeStatus[data-state="error"]')
  assert(builds.includes(422))
  assert(await page.isDisabled('#codeSave'))
  assert(await page.isDisabled('#enqueue'))
  assert(await material.isHidden())

  // Test the same formula with an intentional miss, then fix the actual geometry.
  const program = (floor) => `const H = param("height", 54, 35, 110, 1)
add(box(30, 24, H), [0,0,H/2])
cut(box(22, 16, H), [0,0,H/2+${floor}])
probe("base", [1,2,-4], [1,2,H+4], 4)
detail("opening", 35, 40, 2, 0, -0.2)`
  await page.fill('#codeSource', program(2))
  await ready()
  assert.equal(await material.textContent(), '2')
  assert.equal(await page.getAttribute('#codeProbes', 'data-result'), 'miss')
  await page.fill('#codeSource', program(4))
  await page.press('#codeSource', 'Control+Enter')
  await ready()
  assert.equal(await size(), '30 × 24 × 68 mm')
  assert.equal(await material.textContent(), '4')
  assert.equal(await page.getAttribute('#codeProbes', 'data-result'), 'pass')
  await page.click('#codeCompare')
  assert.equal(await material.textContent(), '3')
  await page.click('#codeCompare')
  assert.equal(await material.textContent(), '4')
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))

  await page.click('#codeSave')
  await page.waitForSelector('#codeMode', { state: 'hidden' })
  assert.equal(submission.get('genie'), 'design')
  assert.equal(submission.get('kernel'), 'classic')
  assert(!submission.has('parent'))
  const saved = JSON.parse(submission.get('program'))
  assert.equal(saved.operations[0].code, program(4))
  assert.equal(saved.values.height, 68)
  const state = await (await fetch(site + 'api/state')).json()
  assert.deepEqual(state.messages, [])
  assert.deepEqual(state.jobs, [])
  assert(builds.filter((s) => s === 200).length >= 5)
  await page.reload()
  await page.click('nav [data-page=library]')
  await page.locator('.designCard[data-project^="code-"]').first().click()
  await page.waitForSelector('#versionOpen:enabled')
  assert.match(await page.textContent('#versionCaption'), /30 × 24 × 68 mm/)
  await page.click('#versionOpen')
  await ready()
  await page.click('#codeEdit')
  assert.equal(await page.inputValue('#codeSource'), program(4))
  assert.equal(await size(), '30 × 24 × 68 mm')
  assert.deepEqual(errors, [])
  console.log('Code Mode previews, measurements, comparison, errors and review submission passed')
} finally {
  await browser.close()
  if (host.exitCode === null && host.signalCode === null) {
    const done = once(host, 'exit')
    host.kill()
    await done
  }
  rmSync(data, { recursive: true, force: true })
}
