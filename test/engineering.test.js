import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createAssets } from '../server/assets.js'
import { routeIntent } from '../server/intent.js'
import { inspectBase } from '../server/base.js'
import { catalogMatches, formatOf } from '../server/engineering.js'
import { preferences } from '../server/engineering-query.js'
import { evidence } from '../server/public-search.js'
import { resolveDesign } from '../server/workflow.js'
import { discover } from '../server/discover.js'
import { checkSTL } from '../server/stl-http.js'
import { searchDrawings } from '../server/references.js'
const unused = async () => {
  throw Error('not available')
}
const fixture = (s) =>
  readFileSync(
    new URL(
      '../node_modules/occt-import-js/test/testfiles/cube-10x10mm/Cube 10x10.' + s,
      import.meta.url
    )
  )
function request(body) {
  const db = new DatabaseSync(':memory:')
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY);INSERT INTO tasks VALUES('a'),('b'),('c')")
  const assets = createAssets(db, () => {})
  const ctrl = new AbortController()
  const events = []
  return {
    body,
    id: 'a',
    strategy: 'auto',
    ctrl,
    assets,
    db,
    emit: (e) => events.push(e),
    events,
    reset: () => {},
  }
}
test('search for an engine in Hebrew and English works when the model router is offline', async () => {
  for (const [body, query] of [
    ['Find file for an engine', 'engine'],
    ['find engine STEP, no STL', 'engine'],
    ['תמצא קובץ CAD של מנוע בלי STL', 'engine'],
    ['תמצא לי קובץ של מנוע', 'engine'],
    ['תמצא לי CAD של בלוק מנוע V8', 'V8 engine block'],
    ['חפש מיסב 6201', 'bearing 6201'],
    ['שרטוט גל ארכובה', 'crankshaft'],
    ['מנוע לרכב', 'car engine'],
    ['חפש מק״ט 67491-14111', 'OEM 67491-14111'],
    ['חפש מק״ט 6749114H01', 'OEM 67491-14111'],
    ['OEM 90915-YZZD1', 'OEM 90915-YZZD1'],
  ]) {
    const r = await routeIntent({ body }, unused)
    assert.equal(r.query, query, body)
  }
  assert.equal((await routeIntent({ body: 'תבנה מנוע מאפס' }, unused)).mode, 'create')
  assert.equal(
    (await routeIntent({ body: 'תמצא תמונות של מנוע בלי STL', strategy: 'images' }, unused)).mode,
    'images'
  )
  for (const body of [
    'מספר רכב 67491-14111',
    '050-1234567',
    'OEM 1234567890',
    'VIN JH4KA8260MC000000',
    'customer test@example.com OEM 90915-YZZD1',
  ])
    assert.equal((await routeIntent({ body, strategy: 'search' }, unused)).query, '')
  assert(preferences('שרטוט של מנוע', 'engine').drawingsOnly)
  assert(preferences('get CAD only', 'engine').cadOnly)
})
test('retrieval separates complete engines from subassemblies, variants and documentation', () => {
  const direct = (q) => catalogMatches(q).filter((x) => !x.sourceOnly)
  const engines = direct('engine')
  assert(engines.length >= 2)
  assert(engines.every((x) => x.role === 'engine' && x.digest && x.exact && formatOf(x.path) === 'STEP'))
  assert.match(engines[0].title, /Six-cylinder/)
  assert(catalogMatches('engine').some((x) => x.role === 'drawing' && x.path.endsWith('.pdf')))
  assert.equal(direct('car engine').length, 1)
  assert.equal(
    direct('V8 engine').some((x) => x.exact),
    false
  )
  assert.equal(direct('V8 engine block')[0].path, 'Print Folder/Engine Block_.step')
  assert.equal(direct('crankshaft')[0].path, 'Print Folder/Crank Shaft_.step')
  assert.match(direct('bearing 6201')[0].path, /6201/)
  assert.equal(direct('Peugeot 205 oil filler neck')[0].license, 'CC BY-NC-SA 4.0')
  assert.equal(direct('Peugeot 206 oil filler neck').length, 0)
  assert.equal(direct('Honda B16A1 engine')[0].role, 'subassembly')
})
test('STEP / IGES workers recover dimensions and a validated mesh without trusting disguised input', async () => {
  for (const [ext, format] of [
    ['stp', 'STEP'],
    ['igs', 'IGES'],
  ]) {
    const b = await inspectBase(fixture(ext), undefined, { format, allowAssembly: true })
    assert.equal(b.editable, true)
    assert.deepEqual(b.size, [10, 10, 10])
    checkSTL(b.bytes)
    assert.equal(b.components, 1)
    assert(b.sheet.length && b.thumb.length)
  }
  await assert.rejects(
    inspectBase(Buffer.from('<html>Not a model</html>'), undefined, {
      format: 'STEP',
      allowAssembly: true,
    })
  )
  await assert.rejects(inspectBase(fixture('stp'), undefined, { format: 'STEP' }))
})
test('full engine request opens converted CAD and preserves the original across selection and deletion', async () => {
  const s = request('Find file for an engine')
  const bytes = fixture('stp')
  const url = 'https://github.com/public/example'
  const mock = async ({ onItem }) =>
    onItem({
      bytes,
      url,
      title: 'Engine assembly',
      format: 'STEP',
      score: 98,
      verified: true,
      exact: true,
    })
  const out = await resolveDesign(s, {
    sources: [mock],
    classify: unused,
    photos: unused,
    judge: unused,
  })
  const [i] = s.assets.items('a')
  assert.equal(i.format, 'STEP')
  assert(out.result.sourced)
  assert.equal(i.components, 1)
  assert(Buffer.from(s.assets.input('a', 'cad:' + i.id).bytes).equals(bytes))
  checkSTL(s.assets.resource('a', i.id, true).data)
  assert(s.events.some((e) => e.label.includes('STEP')))
  const chosen = await resolveDesign(
    { ...s, id: 'b', sourceTask: 'a', choice: i.id },
    { sources: [], classify: unused }
  )
  assert.equal(chosen.source.format, 'STEP')
  s.assets.inherit('b', 'c')
  s.assets.forget('a')
  s.assets.forget('b')
  assert(Buffer.from(s.assets.input('c', 'cad:' + i.id).bytes).equals(bytes))
  s.assets.forget('c')
  assert.equal(s.db.prepare('SELECT count(*) n FROM library_files').get().n, 0)
})
test('partial components never silently replace an engine and photo-only never calls files or search tools', async () => {
  const s = request('find engine')
  let called = 0
  const files = async ({ onItem }) => {
    called++
    await onItem({
      bytes: fixture('stl'),
      title: 'mount',
      url: 'https://github.com/public/mount',
      partial: true,
      score: 91,
    })
  }
  const judge = async () => [{ index: 0, score: 99 }]
  const pages = async () => {
    called++
  }
  const r = await discover(
    { ...s, route: { query: 'engine', mode: 'search' } },
    { sources: [files], photos: unused, judge, pages }
  )
  assert(!r.resource)
  assert(s.assets.items('a')[0].score < 60)
  assert.equal(called, 2)
  await discover(
    { ...s, id: 'b', route: { query: 'engine', mode: 'images' } },
    { sources: [files], photos: unused, judge, pages }
  )
  assert.equal(called, 2)
})
test('source links require relevant structured search evidence on allowed item-page URLs', () => {
  const row = {
    type: 'text_result',
    title: '2010 Toyota Corolla front door handle',
    url: 'https://www.toyotapartsdeal.com/oem-2010-toyota-corolla-door_handle.html',
  }
  const route = { query: 'Toyota Corolla door handle 2010' }
  assert.equal(evidence(row, route).type, 'קטלוג')
  assert(!evidence({ ...row, type: 'generated' }, route))
  for (const url of [
    'http://www.toyotapartsdeal.com/oem-1',
    'https://github.com.evil.test/a/b',
    'https://github.com/u/p?redirect=x',
    'https://user@github.com/a/b',
    'https://partsouq.com/en/catalog/toyota/diagram/vin/ABC123',
    'https://printables.com/search?q=car',
  ])
    assert(!evidence({ ...row, url }, route))
  assert(!evidence(row, { query: 'OEM 90915-YZZD1', part: '90915-YZZD1' }))
})
test('drawing-only lookup skips file download and aggregates duplicate discovery URLs', async () => {
  const s = request('שרטוט של מנוע')
  let files = 0
  const pages = async ({ onSource }) => {
    for (const locale of ['', 'pl/'])
      onSource({
        title: 'Engine drawing',
        site: 'printables.com',
        type: 'שרטוט',
        score: 84,
        url: 'https://www.printables.com/' + locale + 'model/120-engine',
      })
  }
  const out = await resolveDesign(s, {
    pages,
    sources: [async () => files++],
    photos: unused,
    drawings: async () => {},
    classify: unused,
  })
  assert.equal(files, 0)
  assert.match(out.reply, /שרטוט/)
  const links = s.assets.state('a').links
  assert.equal(links.filter((x) => x.site === 'printables.com').length, 1)
  assert(links.some((x) => x.type === 'PDF'))
})
test('Commons drawing previews use bitmap thumbnails, not raw SVG or unrelated photos', async (t) => {
  const rows = []
  const src = 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/00/Engine.svg/500px-Engine.svg.png'
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url) === src)
      return new Response(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), {
        headers: { 'content-type': 'image/png' },
      })
    const info = {
      thumburl: src,
      url: 'https://upload.wikimedia.org/wikipedia/commons/0/00/Engine.svg',
      mime: 'image/svg+xml',
      width: 800,
      height: 600,
      thumbwidth: 500,
      thumbheight: 375,
      descriptionurl: 'https://commons.wikimedia.org/wiki/File:Engine.svg',
      extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, Artist: { value: 'Author' } },
    }
    return Response.json({
      query: {
        pages: [
          { title: 'File:Engine diagram.svg', imageinfo: [info] },
          { title: 'File:Car.jpg', imageinfo: [info] },
        ],
      },
    })
  })
  await searchDrawings({
    query: 'engine',
    signal: AbortSignal.timeout(1000),
    onItem: (i) => rows.push(i),
  })
  assert.equal(rows.length, 1)
  assert(rows[0].drawing)
  assert.equal(rows[0].mime, 'image/png')
})
