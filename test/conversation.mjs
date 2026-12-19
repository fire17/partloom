// Test the production UI and HTTP API without internet lookups, model calls
// or an actual printer. Only the external source catalog is prepopulated.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { createAssets } from '../server/assets.js'
import { inspectBase } from '../server/base.js'
import { gunzipSync } from 'node:zlib'
import { unpackSTL } from '../shared/packed.js'

const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
await new Promise((resolve) => socket.close(resolve))
const site = 'http://127.0.0.1:' + port + '/'
const data = mkdtempSync(join(tmpdir(), 'partloom-turns-'))
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
const host = spawn(process.execPath, ['server/index.js'], {
  env: { PATH: process.env.PATH, HOME: data, PARTLOOM_DATA: data, PARTLOOM_GENIE: '1', PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await once(host.stdout, 'data', { signal: AbortSignal.timeout(15000) })
  const db = new DatabaseSync(join(data, 'workspace.sqlite'))
  const id = randomUUID(),
    assets = createAssets(db, () => {})
  const bytes = readFileSync('samples/test-20x3-hole5.stl')
  const shape = await inspectBase(bytes)
  const seed = { stage: 'answered', label: 'Candidates', history: [] }
  db.prepare("INSERT INTO messages VALUES(?,?,?,'','null',null,null)").run(id, Date.now(), 'washer')
  db.prepare("INSERT INTO tasks(id,mode,revision,progress,active) VALUES(?,'design',1,?,0)").run(
    id,
    JSON.stringify(seed)
  )
  assets.set(id, { mode: 'search', query: 'washer', stage: 'selected', label: 'washer' })
  const item = assets.add(
    id,
    {
      kind: 'stl',
      editable: true,
      title: 'Test washer',
      source: 'Maker',
      url: 'https://github.com/test/test',
      reason: 'washer',
      score: 90,
      size: shape.size,
      triangles: shape.triangles,
    },
    bytes,
    shape.thumb,
    'image/png'
  )
  const otherFile = Buffer.from(bytes)
  otherFile.write('Alternative', 0)
  const second = assets.add(
    id,
    { ...item, id: randomUUID(), title: 'Alternate washer', score: 79 },
    otherFile,
    shape.thumb,
    'image/png'
  )
  const failed = randomUUID()
  db.prepare("INSERT INTO messages VALUES(?,?,?,'','null',null,null)").run(
    failed,
    Date.now(),
    'unfinished request'
  )
  db.prepare("INSERT INTO tasks(id,mode,revision,progress,active) VALUES(?,'design',1,?,0)").run(
    failed,
    JSON.stringify({ ...seed, stage: 'error' })
  )
  db.close()
  const path = 'api/messages/' + id + '/'
  const json = (body, device) => ({
    method: 'POST',
    headers: {
      'x-partloom': '1',
      'content-type': 'application/json',
      'x-genie-role': 'studio',
      'x-genie-device': device,
    },
    body: JSON.stringify(body),
  })
  const assertStatus = async (path, status, options) =>
    assert.equal((await fetch(site + path, options)).status, status)
  await assertStatus(path + 'vote', 400, json({ item: item.id, value: 4 }, 'wrong'))
  await assertStatus(path + 'original/' + randomUUID(), 404)
  const packed = await fetch(site + path + 'candidate/' + item.id, { headers: { 'x-genie-pack': '1' } })
  assert.equal(packed.headers.get('content-type'), 'application/x-partloom-mesh')
  assert.deepEqual(
    Buffer.from(unpackSTL(gunzipSync(await packed.arrayBuffer()))),
    Buffer.from(shape.bytes)
  )
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(13000)
  await page.goto(site)
  await page.click('nav [data-page="requests"]')
  await page.click('[data-discover]')
  await page.click('#discoveryItems [data-vote="1"]')
  await page.waitForSelector('#discoveryItems [data-vote="1"][aria-pressed=true]')
  const other = async () =>
    (
      await (
        await fetch(site + 'api/state', {
          headers: { 'x-genie-role': 'studio', 'x-genie-device': 'deviceB' },
        })
      ).json()
    ).messages.find((x) => x.id === id).task.discovery.items[0]
  assert.equal((await other()).vote, 0)
  assert.equal((await other()).support, 1)
  await assertStatus(path + 'vote', 200, json({ item: item.id, value: -1 }, 'deviceB'))
  assert.equal((await other()).vote, -1)
  assert.equal((await other()).support, 0)
  await page.click('#discoveryItems [data-preview]')
  await page.waitForSelector('#studio.previewing')
  assert(await page.isDisabled('#enqueue'))
  await page.click('#discoveryChoose')
  await page.waitForSelector('#review a[download]')
  const version = await page.getAttribute('#review', 'data-version')
  assert.notEqual(version, id)
  const state = async () =>
    (await (await fetch(site + 'api/state')).json()).messages.find((x) => x.id === version)
  assert.equal((await state()).task.progress.stage, 'sourced')
  assert.equal((await state()).task.progress.reports.length, 0)
  assert.equal(await page.textContent('#dims'), '20 × 20 × 3 mm')
  await page.fill('#num-scale', '125')
  await page.press('#num-scale', 'Tab')
  await page.reload()
  await page.waitForSelector('#review a[download]')
  assert.equal(await page.textContent('#dims'), '25 × 25 × 3.75 mm')
  await page.click('#chatHistory')
  assert.match(await page.textContent('#dialogue'), /washer/)
  await page.click('#continueChat')
  await page.click('#openCode')
  await page.waitForSelector('#cadNum0')
  await page.fill('#cadNum0', '150')
  await page.waitForFunction(() => document.querySelector('#dims').textContent.startsWith('30 × 30'))
  await page.click('#codeBack')
  const captured = []
  await page.route('**/api/messages', async (route) => {
    const r = route.request()
    const form = await new Response(r.postDataBuffer(), {
      headers: { 'content-type': r.headers()['content-type'] },
    }).formData()
    captured.push(form)
    await route.fulfill({ json: { id: randomUUID() } })
  })
  async function send(text) {
    await page.fill('#idea', text)
    await page.click('.send')
    await page.waitForFunction(() => document.querySelector('#idea').value === '')
    return captured.at(-1)
  }
  const f = await send('תגדיל את החור')
  assert.equal(f.get('parent'), version)
  assert.equal(f.get('strategy'), 'auto')
  assert.equal(f.get('displayScale'), '125')
  const fresh = await send(
    "find an image of david's statue, and recreate it (dont look for an stl of it)"
  )
  assert.equal(fresh.has('parent'), false)
  assert.equal(fresh.has('displayScale'), false)
  await page.getByText('תוצאות החיפוש', { exact: true }).click()
  const chosen = await send('קח את הדגם השני ותוסיף תושבת')
  assert.equal(chosen.get('choice'), second.id)
  assert.equal(chosen.get('sourceTask'), id)
  assert.equal(chosen.get('strategy'), 'hybrid')
  await assertStatus(path + 'remove', 200, json({}, 'deviceB'))
  const source = await fetch(site + 'api/messages/' + version + '/origin')
  assert.deepEqual(Buffer.from(await source.arrayBuffer()), bytes)
  await assertStatus(path + 'original/' + item.id, 404)

  await page.selectOption('#strategy', 'create')
  assert.equal((await send('צור מודל אחר')).has('parent'), false)
  await page.setInputFiles('#stl', 'samples/test-20x3-hole5.stl')
  await page.waitForSelector('#review[hidden]', { state: 'attached' })
  const retryPhoto = await send(
    "look for an image of david's statue and without finding stls online for it - based on the images alone create it"
  )
  assert.equal(retryPhoto.get('strategy'), 'auto')
  for (const field of ['baseFile', 'parent', 'turn', 'sourceTask'])
    assert.equal(retryPhoto.has(field), false, field)
  await page.selectOption('#strategy', 'inspiration')
  const directPhoto = await send('פסל דוד')
  assert.equal(directPhoto.get('strategy'), 'inspiration')
  assert.equal(directPhoto.has('baseFile'), false)
  const local = await send('הוסף חור בצד')
  assert(local.get('baseFile').size > 84)
  assert.equal(local.has('parent'), false)
  await page.click('nav [data-page="requests"]')
  await page.click('[data-retry]')
  assert.equal(await page.inputValue('#retryDesign textarea'), 'unfinished request')
  await page.fill('#retryDesign textarea', 'finish my design')
  await page.click('#retryDesign button')
  await page.waitForSelector('#studio:visible')
  assert.equal(captured.at(-1).get('body'), 'finish my design')
  assert.equal(captured.at(-1).has('parent'), false)
  assert.deepEqual(errors, [])
  console.log(
    'Device feedback, selection, exact origin, Code Mode, refresh, scale, context and local imports passed'
  )
} finally {
  await browser.close()
  host.kill()
  await once(host, 'exit')
  rmSync(data, { recursive: true, force: true })
}
