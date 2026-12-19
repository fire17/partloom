// Isolated Studio picker. The page and all assets are served by route fixtures.
// No account, relay, external source, model call or printer connection.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { build } from 'esbuild'

const site = 'http://127.0.0.1:5988/'
const styles = readFileSync('dist/style.css', 'utf8')
const {
  outputFiles: [fixture],
} = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
    import {initDiscovery} from './web/discovery.js'
    import {$, icon} from './web/ui.js'
    import {render, home} from './web/render.js'
    import {models, defaults} from './shared/models.js'
    import {generate} from './shared/geometry.js'
    document.querySelectorAll('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i))
    const meshes=models.slice(0,5).map(m=>generate(m.id,defaults(m),true))
    window.thumbs=meshes.map((mesh,i)=>{
      const canvas=document.createElement('canvas')
      canvas.width=320
      canvas.height=180
      render(canvas,mesh,['#f58a54','#76bdb2','#dbb276','#b0a0ef','#b6bbc8'][i],home(),true)
      return canvas.toDataURL()
    })
    const canvas=$('#model')
    let index=0
    function draw() {
      canvas.width=canvas.clientWidth
      canvas.height=canvas.clientHeight
      render(canvas,meshes[index],'#ff803c',home())
    }
    new ResizeObserver(draw).observe(canvas)
    $('#modeBox').hidden=false
    $('#live').hidden=false
    $('#live').textContent='Genie · בדיקת קובצי תלת־ממד'
    window.calls=[]
    window.photoEvents=[]
    window.addEventListener('studio-photo',e=>photoEvents.push(e.detail))
    window.picker=initDiscovery({
      preview: async (m,item)=>{
        calls.push(['preview',item.id])
        $('#studio').classList.add('previewing')
        index=item.mesh
        $('#modelName').textContent=item.title
        $('#dims').textContent='112 × 113 × 148 mm'
        draw()
      },
      clear:()=>{ calls.push(['clear']); $('#studio').classList.remove('previewing'); $('#modelName').textContent='מודל נוכחי' },
      choose:async (m,item)=>{calls.push(['choose',item.id])},
      vote:async (m,item,v)=>{calls.push(['vote',item.id,v]); if(window.offline)throw Error('offline')},
    })
  `,
  },
  bundle: true,
  write: false,
  format: 'esm',
})
const message = { id: crypto.randomUUID(), submission: crypto.randomUUID(), body: 'אגרטל עם פסים' }
const items = Array.from({ length: 8 }, (_, i) => ({
  id: crypto.randomUUID(),
  mesh: i % 5,
  kind: i % 3 === 2 ? 'image' : 'stl',
  score: 94 - i * 4,
  title: [
    'אגרטל ספירלי',
    'Fluted vase · 130 mm',
    '<tag> Vase reference',
    'כלי קרמי לגינה',
    'Contour No. 8',
  ][i % 5],
  author: 'Maker <test>',
  source: i % 3 === 2 ? 'Commons' : 'Printables',
  url: 'https://example.org/model',
  license: 'CC BY 4.0',
  licenseUrl: i === 2 ? 'javascript:alert(1)' : 'https://example.org/license',
  reason: 'הפרופיל מתאים לבקשה. הקובץ כולל בסיס שטוח.',
  vote: 0,
  editable: i !== 4,
}))
const [a, b, photo] = items
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
try {
  for (const width of [1366, 390, 320]) {
    const height = width === 1366 ? 890 : width === 390 ? 844 : 640
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 861,
      hasTouch: width < 861,
    })
    page.setDefaultTimeout(6000)
    const errors = [],
      loads = []
    let thumbs, failOnce
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (!url.startsWith(site)) {
        errors.push(url)
        return route.abort()
      }
      const path = url.slice(site.length)
      if (path === '') return route.fulfill({ path: 'web/index.html' })
      if (path === 'icon.svg') return route.fulfill({ path: 'web/icon.svg' })
      if (path === 'style.css') return route.fulfill({ body: styles, contentType: 'text/css' })
      if (path === 'main.js')
        return route.fulfill({ body: fixture.text, contentType: 'text/javascript' })
      if (/^(hebrew|latin)\.woff2$/.test(path))
        return route.fulfill({
          path:
            'node_modules/@fontsource-variable/heebo/files/heebo-' +
            path.slice(0, -6) +
            '-wght-normal.woff2',
        })
      if (path.startsWith('api/messages/' + message.id + '/asset/')) {
        const id = path.split('/').at(-1)
        loads.push(id)
        if (failOnce === id) {
          failOnce = undefined
          return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
        }
        const i = items.find((item) => item.id === id).mesh
        return route.fulfill({ body: thumbs[i], contentType: 'image/png' })
      }
      if (path.startsWith('api/messages/' + message.id + '/original/'))
        return route.fulfill({ body: 'original', contentType: 'model/stl' })
      return route.fulfill({ status: 204 })
    })
    await page.goto(site)
    thumbs = (await page.evaluate(() => window.thumbs)).map((src) =>
      Buffer.from(src.split(',')[1], 'base64')
    )
    const update = async (
      list,
      stage = 'searching',
      taskStage = stage,
      selected = null,
      frame = null,
      references = undefined,
      links = []
    ) => {
      const discovery = {
        stage,
        mode: 'auto',
        query: message.body,
        label: stage === 'searching' ? 'חיפוש דגמים להדפסה' : 'תוצאות החיפוש',
        selected,
        references,
        links,
        items: list,
      }
      const snapshot = {
        ...message,
        hasFile: taskStage === 'ready',
        task: { progress: { stage: taskStage }, discovery, frame },
      }
      await page.evaluate((m) => picker.refresh([m]), snapshot)
    }
    const entry = (item) => page.locator('#discoveryItems [data-id="' + item.id + '"]')
    const latest = () => page.evaluate(() => calls.at(-1))
    await page.evaluate((id) => picker.watch(id), message.submission)
    await update([])
    assert(await page.isVisible('#discoveryEmpty'))
    await update([a])
    assert.deepEqual(await latest(), ['preview', a.id])
    await update(items)
    await page.waitForFunction(
      () => document.querySelectorAll('#discoveryItems [data-asset=ready]').length === 8
    )
    assert.equal(await page.isVisible('.shelf'), false)
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    const rect = await page.locator('#discoveryChoose').boundingBox()
    assert(rect.y + rect.height <= height, 'The action must be visible with the model')
    await entry(b).locator('[data-preview]').click()
    assert.deepEqual(await latest(), ['preview', b.id])
    const up = entry(b).locator('[data-vote="1"]')
    const held = await up.elementHandle()
    await up.click()
    assert.deepEqual(await latest(), ['vote', b.id, 1])
    await update([{ ...b, vote: 1 }, a, ...items.slice(2)])
    assert(await held.evaluate((el) => el.isConnected && el.getAttribute('aria-pressed') === 'true'))
    assert.equal(await page.locator('#discoveryItems article').first().getAttribute('data-id'), b.id)
    assert.equal(loads.length, items.length)
    await update([a, { ...b, vote: 1 }, ...items.slice(2)], 'ranking')
    assert.deepEqual(await latest(), ['vote', b.id, 1], 'Reranking cannot replace a manual preview')
    assert.equal(await entry(b).locator('[data-preview]').getAttribute('aria-pressed'), 'true')
    await up.click()
    assert.deepEqual(await latest(), ['vote', b.id, 0])
    await page.evaluate(() => (window.offline = true))
    const down = entry(b).locator('[data-vote="-1"]')
    await down.click()
    assert.deepEqual(await latest(), ['vote', b.id, -1])
    assert.equal(await down.getAttribute('aria-pressed'), 'false')
    await update(items, 'selected', 'ready', a.id)
    assert.deepEqual(await latest(), ['clear'])
    await entry(b).locator('[data-preview]').click()
    assert.deepEqual(await latest(), ['preview', b.id])
    await page.click('#discoveryRestore')
    assert.deepEqual(await latest(), ['clear'])
    assert.equal(await entry(a).locator('[data-preview]').getAttribute('aria-pressed'), 'true')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#discoveryOriginal'),
    ])
    assert.equal(readFileSync(await download.path(), 'utf8'), 'original')
    const cad = { ...a, format: 'STEP', components: 5, referenceOnly: true }
    const sources = [
      {
        site: 'GitHub',
        type: 'PDF',
        title: 'Assembly drawing',
        url: 'https://github.com/public/parts/blob/main/view.pdf',
      },
    ]
    await update([cad, ...items.slice(1)], 'selected', 'ready', cad.id, null, undefined, sources)
    assert.equal(await page.textContent('#discoveryOriginal span'), 'STEP')
    await page.click('#discoverySources')
    assert.equal(await page.getAttribute('#sourcePages a', 'href'), sources[0].url)
    await page.keyboard.press('Escape')
    const [originalCAD] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#discoveryOriginal'),
    ])
    assert.match(originalCAD.suggestedFilename(), /\.step$/)
    await update(items, 'selected', 'ready', a.id)
    await entry(photo).locator('[data-preview]').click()
    await page.waitForSelector('#discoveryViewer img')
    assert.equal(await page.locator('#discoveryViewer .ds-credit a').count(), 1)
    assert.equal(await page.textContent('#discoveryFullTitle'), photo.title)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.textContent('#discoveryFullTitle'), items[5].title)
    await page.click('#discoveryGallery [data-step="-1"]')
    assert.equal(await page.textContent('#discoveryFullTitle'), photo.title)
    await page.click('#discoveryViewer [data-zoom]')
    assert.equal(await page.getAttribute('#discoveryViewer [data-zoom]', 'aria-pressed'), 'true')
    await page.click('#discoveryViewer [data-choose]')
    assert.deepEqual(await latest(), ['choose', photo.id])
    await page.click('#discoveryDismiss')
    await update(items)
    assert(await page.isHidden('#discovery'))
    assert(await page.isVisible('.shelf'))
    await update([], 'empty')
    await page.evaluate((id) => picker.watch(id), message.id)
    assert(await page.isVisible('#discoveryEmpty'))
    await update([a, photo], 'images')
    const scene = page.locator('#discoveryScene')
    await scene.locator('img').waitFor()
    assert.equal(
      await entry(photo)
        .locator('img')
        .evaluate((img) => getComputedStyle(img).objectFit),
      'contain'
    )
    assert.equal(
      await scene.locator('img').getAttribute('src'),
      await entry(photo).locator('img').getAttribute('src')
    )
    assert.equal(await scene.locator('a').getAttribute('href'), photo.url)
    const box = await scene.boundingBox()
    const title = await page.locator('.title').boundingBox()
    const bar = await page.locator('#live').boundingBox()
    assert(
      box.y >= title.y + title.height && box.y + box.height <= bar.y,
      'Photo must fit between the model name and progress'
    )
    const alternatePhoto = items[5]
    await update([photo, alternatePhoto], 'selected', 'sketching', photo.id, null, [
      photo.id,
      alternatePhoto.id,
    ])
    assert.equal(await page.locator('#discoveryItems .ds-selected:visible').count(), 2)
    assert.match(await page.textContent('#discoveryLabel'), /2 תמונות/)
    await update([a, photo], 'selected', 'designing', photo.id)
    assert(await scene.isVisible())
    await scene.locator('[data-open-photo]').click()
    await page.waitForSelector('#discoveryViewer img')
    await page.keyboard.press('Escape')
    assert(await scene.isVisible())
    await update([a, photo], 'selected', 'building', photo.id)
    assert(await scene.isVisible())
    await update([a, photo], 'selected', 'building', photo.id, 1)
    assert(await scene.isHidden())
    await update([a, photo], 'selected', 'designing', photo.id)
    assert(await scene.isHidden())
    assert.deepEqual(await page.evaluate(() => photoEvents), [true, false])
    await page.evaluate((id) => {
      picker.hide()
      picker.watch(id)
    }, message.id)
    await scene.locator('img').waitFor()
    await scene.locator('[data-hide-photo]').click()
    await update([photo], 'images')
    assert(await scene.isHidden())
    assert.deepEqual(await page.evaluate(() => photoEvents), [true, false, true, false])
    await update([photo], 'selected', 'ready', photo.id)
    await page.evaluate((id) => {
      picker.hide()
      picker.watch(id)
    }, message.id)
    await entry(photo).locator('img').waitFor()
    assert(await scene.isHidden())
    assert.deepEqual(await page.evaluate(() => photoEvents), [true, false, true, false])
    await update([], 'empty')
    failOnce = photo.id
    await update([photo], 'images')
    await page.waitForSelector('#discoveryItems [data-asset="error"]')
    await entry(photo).locator('[data-preview]').click()
    await page.waitForSelector('#discoveryViewer img')
    await page.keyboard.press('Escape')
    await update([items[4]], 'selected', 'ready', items[4].id)
    assert.equal(await page.textContent('#discoveryChoose'), 'פתיחת המקור')
    await page.click('#discoveryChoose')
    assert.deepEqual(await latest(), ['choose', items[4].id])
    await page.evaluate(() => picker.refresh([]))
    assert(await page.isHidden('#discovery'))
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Discovery streaming, focus, votes, restoration, attribution and choice passed')
} finally {
  await browser.close()
}
