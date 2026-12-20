// Exercise a real service worker and navigation POST with Chromium. The OS
// install event and file launch handles are the only simulated browser APIs.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { once } from 'node:events'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

const types = {
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.html': 'text/html',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}
const posts = []
const site = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (req.method === 'POST') posts.push(path)
  const f = (process.env.STATIC_DIR || 'dist') + (path === '/' ? '/index.html' : path)
  const send = (v, status = 200, mime = 'application/json') => {
    res.writeHead(status, { 'Content-Type': mime })
    res.end(v)
  }
  if (path === '/api/state')
    return send(JSON.stringify({ messages: [], jobs: [], genie: { enabled: false } }))
  if (!types[extname(f)] || !existsSync(f)) return send('{}', 404)
  send(readFileSync(f), 200, types[extname(f)])
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const root = 'http://127.0.0.1:' + site.address().port + '/'
const sample = readFileSync('samples/test-20x3-hole5.stl')
const context = await chromium.launchPersistentContext('', {
  channel: process.env.CHROME_CHANNEL || undefined,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
})
try {
  // Android gets the standalone APK first even if the browser offers a web install.
  const android = await context.newPage()
  await android.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15)' })
  })
  await android.goto(root)
  await android.waitForFunction(() => !document.querySelector('#install').hidden)
  await android.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = async () => {
      window.prompted = true
    }
    event.userChoice = Promise.resolve({ outcome: 'dismissed' })
    dispatchEvent(event)
  })
  await android.click('#install')
  const apk = android.locator('#installGuide a[download="Partloom-STL.apk"]')
  await apk.waitFor({ state: 'visible', timeout: 10000 })
  assert.equal(await apk.getAttribute('href'), 'https://3d.akeyo.io/Partloom-STL.apk')
  assert.equal(await android.evaluate(() => !!window.prompted), false)
  await android.click('#installWeb')
  assert.equal(await android.evaluate(() => window.prompted), true)
  await android.close()
  const p = await context.newPage()
  p.setDefaultTimeout(10000)
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  await p.addInitScript(() => {
    Object.defineProperty(window, 'launchQueue', {
      value: {
        setConsumer: (cb) => {
          window.launch = cb
        },
      },
    })
  })
  await p.goto(root)
  await p.waitForFunction(() => navigator.serviceWorker?.controller && window.launch)
  const cdp = await context.newCDPSession(p)
  const manifest = await cdp.send('Page.getAppManifest')
  assert.deepEqual(manifest.errors, [])
  const issues = await cdp.send('Page.getInstallabilityErrors')
  assert.deepEqual(issues.installabilityErrors, [])
  console.log('Browser reports a valid installable manifest')
  await p.evaluate(() => {
    let e = new Event('beforeinstallprompt', { cancelable: true })
    e.prompt = async () => {
      window.prompted = true
    }
    e.userChoice = Promise.resolve({ outcome: 'accepted' })
    dispatchEvent(e)
  })
  await p.click('#install')
  assert.equal(await p.evaluate(() => window.prompted), true)
  assert(await p.isHidden('#install'))
  await p.evaluate(
    (bytes) =>
      window.launch({
        files: [{ getFile: async () => new File([new Uint8Array(bytes)], 'from-desktop.STL') }],
      }),
    [...sample]
  )
  await p.waitForFunction(() => document.querySelector('#modelName').textContent === 'from-desktop.STL')
  await p.reload()
  for (const width of [320, 360, 375, 390, 414, 440, 768, 861, 970, 1130, 1180, 1400]) {
    await p.setViewportSize({ width, height: 844 })
    const overflow = await p.evaluate(() => {
      const tools = document.querySelector('.tools').getBoundingClientRect()
      const brand = document.querySelector('.brand').getBoundingClientRect()
      return (
        document.documentElement.scrollWidth > innerWidth ||
        Math.abs(brand.y - tools.y) > 15 ||
        tools.x < 0
      )
    })
    assert(!overflow, 'Install header overflow at ' + width)
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await p.click('#help')
  await p.click('#helpInstall')
  await p.waitForSelector('#installGuide')
  await p.click('#close')
  await context.setOffline(true)
  await p.reload()
  await p.waitForSelector('#model')
  await p.setInputFiles('#stl', { buffer: sample, name: 'offline.stl', mimeType: 'model/stl' })
  await p.waitForFunction(() => document.querySelector('#modelName').textContent === 'offline.stl')
  await p.click('#slicer')
  assert.equal(await p.inputValue('#cutValue'), '1.5')
  const pos = () =>
    p.locator('#planeGuide circle').evaluate((e) => [+e.getAttribute('cx'), +e.getAttribute('cy')])
  await p.waitForSelector('#planeGrip')
  const saved = await pos()
  const grip = await p.locator('#planeGrip').boundingBox()
  await p.mouse.move(grip.x + 20, grip.y + 20)
  await p.mouse.down()
  await p.mouse.move(grip.x + 20, grip.y + 5, { steps: 3 })
  await p.mouse.up()
  assert(+(await p.inputValue('#cutValue')) > 1.5)
  await p.fill('#cutValue', '1.5')
  await p.press('#cutValue', 'Enter')
  await p.click('#addPlane')
  await p.selectOption('#planeAxis', { label: 'מבט' })
  await p.click('#flipPlane')
  await p.click('#togglePlane')
  await p.waitForSelector('#planeGrip', { state: 'hidden' })
  await p.click('#deletePlane')
  await p.waitForSelector('#planeGrip')
  assert.deepEqual(await pos(), saved)
  const bounds = await p.locator('#model').boundingBox()
  const y = bounds.y + bounds.height * 0.54
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map((x, id) => ({ x, y, id: id + 1 })),
    })
  await touch('touchStart', [90, 170])
  await touch('touchMove', [130, 210])
  await touch('touchEnd', [])
  await p.waitForFunction(
    (x) => +document.querySelector('#planeGuide circle').getAttribute('cx') > x + 30,
    saved[0]
  )
  assert.equal(await p.textContent('#magnification'), '100%')
  await touch('touchStart', [90, 170])
  await touch('touchMove', [50, 290])
  await touch('touchEnd', [])
  await p.waitForFunction(() => document.querySelector('#magnification').textContent === '300%')
  await p.locator('#model').press('+')
  await p.locator('#model').press('+')
  await p.locator('#model').press('+')
  await p.waitForFunction(() => parseInt(document.querySelector('#magnification').textContent) > 400)
  await p.click('#fit')
  await p.waitForFunction(() => document.querySelector('#magnification').textContent === '100%')
  assert.deepEqual(await pos(), saved)
  await p.click('#measureLayer')
  await p.waitForFunction(() => document.querySelector('#sliceMeasure').textContent.includes('5 mm'))
  assert.equal(await p.inputValue('#layerNumber'), '8')
  await p.click('#sliceNext')
  assert.equal(await p.inputValue('#layerNumber'), '9')
  await p.click('[data-axis="0"]')
  await p.selectOption('#gauge', 'point')
  await p.click('#close')
  await p.click('#closePlanes')
  await p.click('#xray')
  assert(await p.isVisible('#opacity'))
  await p.fill('#num-scale', '125')
  await p.press('#num-scale', 'Enter')
  await p.waitForFunction(() => document.querySelector('#saved').textContent.includes('במכשיר'))
  await p.reload()
  await p.click('nav [data-page=library]')
  await p.locator('.designCard').filter({ hasText: 'offline.stl' }).click()
  await p.waitForSelector('#versionOpen:enabled')
  assert.match(await p.textContent('#versionCaption'), /25 × 25 × 3.75/)
  await p.click('#versionPrev')
  await p.waitForSelector('#versionOpen:enabled')
  assert.match(await p.textContent('#versionCaption'), /20 × 20 × 3/)
  await p.click('#versionOpen')
  assert.equal(await p.inputValue('#num-scale'), '100')
  await p.click('#saved')
  await p.waitForSelector('#versionOpen:enabled')
  assert.match(await p.textContent('#versionCaption'), /25 × 25 × 3.75/)
  await p.click('#versionOpen')
  // Motion tools and CAD generation work from the installed shell offline.
  await p.click('#cadDownload')
  const cadDownload = p.waitForEvent('download')
  await p.click('#exportStep')
  const cad = await cadDownload
  assert.match(readFileSync(await cad.path(), 'utf8'), /=FACETED_BREP\(/)
  await p.click('#close')
  await p.click('#assemblyButton')
  await p.waitForSelector('#clash[data-kind=clear]')
  await p.click('#sampleGears')
  await p.waitForSelector('#clash[data-kind=tight]')
  await p.click('#lash')
  await p.waitForSelector('#lashResult[data-kind=ok]')
  await p.click('#motor')
  await p.waitForFunction(() => Number(document.querySelector('#angle').value) > 2)
  await p.click('#motor')
  await p.click('#separate')
  await p.waitForFunction(() => document.querySelector('#explode').value === '100')
  await p.click('#reassemble')
  await p.waitForFunction(() => document.querySelector('#explode').value === '0')
  const offset = p.locator('[data-list=offset][data-i="0"]')
  await offset.fill('1')
  await offset.blur()
  await p.waitForSelector('#clash[data-kind=bad]')
  await p.click('#motor')
  await p.waitForSelector('#sweepInfo[data-kind=error]')
  await p.click('#exitLab')
  const share = async (name, bytes) => {
    const nav = p.waitForEvent('domcontentloaded')
    await p.evaluate(
      ({ name, bytes }) => {
        const form = document.createElement('form')
        form.method = 'POST'
        form.action = '/share-stl'
        form.enctype = 'multipart/form-data'
        const field = document.createElement('input')
        field.type = 'file'
        field.name = 'model'
        const input = new DataTransfer()
        input.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' }))
        field.files = input.files
        form.append(field)
        document.body.append(form)
        form.submit()
      },
      { name, bytes: [...bytes] }
    )
    await nav
  }
  {
    const navigation = p.waitForEvent('domcontentloaded')
    await p.evaluate(() => {
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = '/share-stl'
      form.enctype = 'multipart/form-data'
      const field = document.createElement('input')
      field.name = 'text'
      field.value = 'https://youtube.com/shorts/dQw4w9WgXcQ?t=34&si=tracking'
      form.append(field)
      document.body.append(form)
      form.submit()
    })
    await navigation
    await p.waitForFunction(
      () => document.querySelector('#idea').value === 'https://youtu.be/dQw4w9WgXcQ?t=34'
    )
    assert.equal(p.url(), root)
  }
  await share('דגם shared.STL', sample)
  await p.waitForFunction(() => document.querySelector('#modelName').textContent === 'דגם shared.STL')
  assert.equal(await p.textContent('#dims'), '20 × 20 × 3 mm')
  assert.equal(p.url(), root)
  assert.equal(
    await p.evaluate(
      async () =>
        new Promise((resolve) => {
          const req = indexedDB.open('partloom.incoming')
          req.onsuccess = () => {
            const count = req.result.transaction('files').objectStore('files').count()
            count.onsuccess = () => resolve(count.result)
          }
        })
    ),
    0
  )
  const keys = await p.evaluate(async () =>
    Promise.all(
      (await (await caches.open((await caches.keys())[0])).keys()).map((r) => new URL(r.url).pathname)
    )
  )
  assert(keys.includes('/importer.js') && !keys.some((k) => /api|share|\.stl/i.test(k)))
  await share('fake.txt', sample)
  await p.waitForSelector('#openLocal')
  assert.match(await p.textContent('#dialogBody'), /STL/)
  await p.click('#close')
  await share('broken.stl', Buffer.from('invalid geometry'))
  await p.waitForSelector('#toast:visible')
  assert.match(await p.textContent('#toast'), /STL/)
  assert.deepEqual(posts, [])
  assert.deepEqual(errors, [])
  console.log(
    'Offline viewer, install event, launch handler, share, cleanup, invalid files and device widths passed'
  )
} finally {
  await context.close()
  site.close()
}
