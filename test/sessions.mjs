// Use a private temporary host, deterministic request completions and real STL
// files so no test prompts, device identities or print jobs leave this process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'

const temp = mkdtempSync(join(tmpdir(), 'partloom-sessions-'))
const socket = createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = String(socket.address().port)
await new Promise((r) => socket.close(r))
const url = 'http://127.0.0.1:' + port + '/'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
const host = spawn(process.execPath, ['server/index.js'], {
  env: { PATH: process.env.PATH, HOME: temp, PARTLOOM_DATA: temp, PARTLOOM_GENIE: '1', PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let db, page
try {
  await once(host.stdout, 'data', { signal: AbortSignal.timeout(15000) })
  db = new DatabaseSync(join(temp, 'workspace.sqlite'))
  const mesh = readFileSync('samples/test-20x3-hole5.stl')
  let time = Date.now() - 100000
  const add = (body, stage = 'designing', parent = null, privateChat = false) => {
    const id = randomUUID()
    db.prepare("INSERT INTO messages VALUES(?,?,?,?,'null',null,null)").run(
      id,
      ++time,
      body,
      stage === 'answered' ? 'reply ' + body : ''
    )
    db.prepare('INSERT INTO tasks(id,mode,parent,revision,progress,active) VALUES(?,?,?,?,?,?)').run(
      id,
      privateChat ? 'thread' : 'design',
      parent,
      parent ? 2 : 1,
      JSON.stringify({ stage, label: body, history: [] }),
      Number(stage === 'designing')
    )
    return id
  }
  const finish = (id, label) => {
    db.prepare('INSERT INTO results VALUES(?,?)').run(id, mesh)
    db.prepare('UPDATE tasks SET active=0,progress=? WHERE id=?').run(
      JSON.stringify({
        stage: 'ready',
        label,
        size: [20, 20, 3],
        volume: 881,
        triangles: 1024,
        history: [],
      }),
      id
    )
  }
  const past = add('archive spindle')
  finish(past, 'archived spindle')
  const secret = add('private', 'answered', null, true)
  const oldActive = add('old active')
  for (let i = 0; i < 101; i++) add('archived ' + i, 'answered')
  const get = async (path) => (await fetch(url + 'api/' + path)).json()
  const feed = (await get('state')).messages
  assert(feed.some((m) => m.id === oldActive))
  assert(!feed.some((m) => m.id === past))
  assert((await get('sessions/80')).items.some((m) => m.id === past))
  assert(!(await get('sessions/80')).items.some((m) => m.id === secret))
  assert.equal(
    (
      await fetch(url + 'api/messages/' + secret + '/lineage', {
        headers: { 'x-genie-role': 'studio', 'x-genie-device': 'guest' },
      })
    ).status,
    403
  )
  finish(oldActive, 'old done')
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const errors = [],
    sent = []
  ctx.on('page', (p) => {
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.message))
  })
  await ctx.route('**/api/messages', async (route) => {
    const req = route.request()
    const form = await new Response(req.postDataBuffer(), {
      headers: { 'content-type': req.headers()['content-type'] },
    }).formData()
    const id = add(form.get('body'), 'designing', form.get('parent'))
    db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(
      form.get('submission'),
      'host',
      id,
      'Test phone'
    )
    sent.push({ id, form })
    await route.fulfill({ json: { id } })
  })
  const refresh = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const selected = (p, id) =>
    p.waitForSelector('#workTabs [data-work="' + id + '"][aria-pressed="true"]')
  const model = (p, id) => p.waitForSelector('#review[data-version="' + id + '"]:not([hidden])')
  const select = (p, id) => p.click('#workTabs [data-work="' + id + '"]')
  page = await ctx.newPage()
  await page.goto(url)
  const send = async (p, text) => {
    await p.fill('#idea', text)
    await p.click('.send')
    await p.waitForFunction(
      () => !document.querySelector('.send').disabled && !document.querySelector('#idea').value
    )
    const r = sent.at(-1)
    await selected(p, r.id)
    return r
  }
  await page.click('#newWork')
  await page.fill('#idea', 'בנה בסיס https://youtube.com/shorts/dQw4w9WgXcQ?t=36')
  await page.waitForSelector('.video-recognition')
  assert.match(await page.textContent('.video-recognition'), /Shorts.*0:36/)
  await page.click('#attachment .ref-clear')
  assert.equal(await page.inputValue('#idea'), 'בנה בסיס')
  assert(await page.isHidden('#attachment'))
  const a = await send(page, 'תושבת לטלפון')
  await page.fill('#idea', 'להוסיף פתח לטעינה')
  await page.click('#newWork')
  assert.equal(await page.inputValue('#idea'), '')
  assert(await page.isHidden('#live'))
  const b = await send(page, 'גלגלי שיניים')
  for (const key of ['parent', 'baseFile', 'turn', 'sourceTask']) assert(!b.form.has(key))
  assert.equal(await page.textContent('#workCount'), '2')
  const other = await ctx.newPage()
  await other.goto(url + '#design=' + a.id)
  await selected(other, a.id)
  await selected(page, b.id)
  assert.equal(await other.inputValue('#idea'), '')
  await other.click('#newWork')
  const c = await send(other, 'ספינת קיטור')
  await refresh(page)
  await page.waitForSelector('#workCount:text-is("3")')
  await selected(page, b.id)
  if (process.env.SESSION_SHOTS) await page.screenshot({ path: '../../work/work-phone.png' })
  finish(a.id, 'תושבת מתכווננת')
  await refresh(page)
  await page.waitForSelector('#workCount:text-is("2")')
  assert(await page.isHidden('#review'))
  await selected(page, b.id)
  await select(page, a.id)
  await model(page, a.id)
  assert.equal(await page.inputValue('#idea'), 'להוסיף פתח לטעינה')
  await page.fill('#num-scale', '125')
  await page.press('#num-scale', 'Tab')
  await page.selectOption('#camera', { index: 2 })
  await page.click('#slicer')
  await page.fill('#cutValue', '2.1')
  await page.press('#cutValue', 'Enter')
  await select(page, b.id)
  assert.equal(await page.inputValue('#idea'), '')
  await select(page, a.id)
  await model(page, a.id)
  assert.equal(await page.textContent('#dims'), '25 × 25 × 3.75 mm')
  assert.equal(await page.locator('#camera').evaluate((el) => el.selectedIndex), 2)
  await page.waitForFunction(() => document.querySelector('#cutValue').value === '2.1')
  assert(await page.isVisible('#cutPanel'))
  await page.click('#closePlanes')
  await page.reload()
  await model(page, a.id)
  assert.equal(await page.inputValue('#idea'), 'להוסיף פתח לטעינה')
  assert.equal(await page.textContent('#dims'), '25 × 25 × 3.75 mm')
  const edit = await send(page, 'להוסיף פתח לטעינה')
  assert.equal(edit.form.get('parent'), a.id)
  assert.equal(edit.form.get('displayScale'), '125')
  const sibling = add('second branch', 'answered', a.id)
  const heads = (await get('sessions/0')).items.map((m) => m.id)
  assert(heads.includes(edit.id) && heads.includes(sibling) && !heads.includes(a.id))
  assert.deepEqual(
    (await get('messages/' + edit.id + '/lineage')).messages.map((m) => m.id),
    [edit.id, a.id]
  )
  await page.click('#newWork')
  const independent = await send(page, 'edit this circular part')
  for (const key of ['parent', 'turn', 'baseFile', 'sourceTask']) assert(!independent.form.has(key))
  await page.click('#allWork')
  await page.click('#onlyActive')
  assert.equal(await page.locator('#workList [data-work]').count(), 4)
  await page.click('#onlyActive')
  await page.fill('#workSearch', 'archived spindle')
  await page.click('#workMore')
  await page.click('#workList [data-work="' + past + '"]')
  await model(page, past)
  await page.click('#allWork')
  await page.fill('#workSearch', 'קיטור')
  assert.equal(await page.getAttribute('#workList a', 'href'), '/#design=' + c.id)
  if (process.env.SESSION_SHOTS) await page.screenshot({ path: '../../work/work-picker.png' })
  await page.click('#close')
  await page.setViewportSize({ width: 1420, height: 890 })
  if (process.env.SESSION_SHOTS) await page.screenshot({ path: '../../work/work-desktop.png' })
  await page.click('#newWork')
  await page.fill('#idea', 'a separate draft')
  await page.click('#newWork')
  await page.click('#allWork')
  await page.fill('#workSearch', 'a separate draft')
  await page.click('#workList [data-work]')
  assert.equal(await page.inputValue('#idea'), 'a separate draft')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const clip = [add('first clip'), add('middle clip'), add('last clip', 'queued')]
  finish(clip[0], 'first model')
  for (const [i, id] of clip.entries())
    db.prepare('INSERT INTO video_series VALUES(?,?,?,?,?,?,?)').run(
      id,
      clip[0],
      i + 1,
      3,
      'דגם ' + (i + 1),
      i * 6,
      i * 6 + 6
    )
  db.prepare('INSERT INTO video_refs VALUES(?,null,0,?,null)').run(
    clip[0],
    JSON.stringify({ youtube: 'a9-00000_Xa', times: [] })
  )
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto(url + '#design=' + clip[0])
  await model(page, clip[0])
  await page.click('#videoSeries')
  assert.equal(await page.locator('.seriesItem').count(), 3)
  assert.equal(await page.textContent('#videoSeries bdi'), '1/3')
  finish(clip[1], 'second model')
  await refresh(page)
  await page.waitForFunction(() => document.querySelector('#videoSeries bdi')?.textContent === '2/3')
  await page.click('.seriesItem[data-work="' + clip[1] + '"]')
  await model(page, clip[1])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.reload()
  await model(page, clip[1])
  await page.click('#videoSeries')
  assert.equal(await page.locator('.seriesItem.complete').count(), 2)
  await page.click('#close')
  await page.click('#newWork')
  await page.fill('#idea', 'https://youtube.com/shorts/a9-00000_Xa')
  await page.click('#attachment .ref-open')
  assert.equal(await page.locator('.seriesItem').count(), 3)
  await page.click('#close')
  assert.equal(await page.inputValue('#idea'), 'https://youtube.com/shorts/a9-00000_Xa')
  assert.deepEqual(errors, [])
  console.log(
    'Parallel jobs, isolated drafts, cross-tab selection, branches, archived history, camera and scale restored'
  )
} catch (e) {
  if (page)
    console.log(
      await page.evaluate(() => ({
        headline: document.querySelector('#workHeadline')?.textContent,
        work: document.querySelector('#workTabs')?.textContent,
        toast: document.querySelector('#toast')?.textContent,
      }))
    )
  throw e
} finally {
  db?.close()
  await browser.close()
  host.kill()
  await once(host, 'exit')
  rmSync(temp, { recursive: true, force: true })
}
