import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { assetInfo, createAssets } from '../server/assets.js'
import { discover } from '../server/discover.js'
import { routeIntent, publicTopic } from '../server/intent.js'
import { resolveDesign } from '../server/workflow.js'
import { buildModel } from '../server/design.js'

const washer = readFileSync(new URL('../samples/test-20x3-hole5.stl', import.meta.url))
function input() {
  const db = new DatabaseSync(':memory:')
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY);INSERT INTO tasks VALUES('a'),('b'),('c')")
  const ctrl = new AbortController()
  const assets = createAssets(db, () => {})
  const events = []
  return {
    db,
    id: 'a',
    strategy: 'auto',
    route: { mode: 'auto', query: 'vase' },
    body: 'vase',
    ctrl,
    assets,
    events,
    emit: (x) => events.push(x),
    reset: () => {},
  }
}
const raw = (title, score = 85, bytes = Buffer.from(title)) => ({
  title,
  score,
  bytes,
  kind: 'stl',
  url: 'https://github.com/models/stl',
  source: 'gallery',
  verified: true,
})
const inspect = async (bytes) => ({
  size: [1, 2, 3],
  triangles: 16,
  thumb: Buffer.from('render'),
  editable: true,
  bytes,
  sheet: Buffer.from('sheet'),
})
const no = async () => {
  throw Error('unexpected network operation')
}
const choice =
  (score = 92) =>
  async ({ items }) =>
    items.map((i, index) => ({ index, score, reason: i.title }))

test('bilingual routing respects known objects, components, edits, questions and manual modes', async () => {
  const current = { title: 'My design' }
  const data = [
    ['בנצ׳י בוט', 'search', '3DBenchy'],
    ['3d benchy', 'search', '3DBenchy'],
    ['make the original Benchy', 'search', '3DBenchy'],
    ["בנצ'י עם חור בצד ושני דגלים", 'hybrid', '3DBenchy'],
    ['3DBenchy with an eyelet on its roof', 'hybrid', '3DBenchy'],
    ['תחפש רק את ההגה של בנצ׳י', 'search', '3DBenchy steering wheel'],
    ['3DBenchy hull', 'search', '3DBenchy hull'],
    ['תבנה בנצ׳י מאפס', 'create', ''],
    ['בנצ׳י', 'create', '', 'create'],
    ['find 3DBenchy pictures', 'images', '3DBenchy'],
    ['מעמד לטלפון', 'auto', 'phone stand'],
    ['חפש לי אגרטל', 'search', 'vase'],
    ['vase', 'hybrid', 'vase', 'hybrid'],
    ['what size is it?', 'answer', ''],
    ['מה המידות שלו?', 'edit', '', undefined, current],
    ['תוסיף לו עינית', 'edit', '', undefined, current],
    ['תוריד את התורן', 'edit', '', undefined, current],
    ['הגדל ב־10 אחוז', 'edit', '', undefined, current],
    ['keep the original shape and add a loop', 'edit', '', undefined, current],
    ['בנצ׳י', 'search', '3DBenchy', undefined, current],
    ['אגרטל', 'auto', 'vase', undefined, current],
    ['גליל בקוטר 19 מ״מ', 'create', ''],
    ['build from scratch without internet', 'create', ''],
  ]
  for (const [body, mode, query, strategy, current] of data) {
    const r = await routeIntent({ body, strategy, current }, no)
    assert.deepEqual([r.mode, r.query], [mode, query], body)
  }
})
test('classification only passes short public subjects to search providers', async () => {
  for (const t of [
    'https://example.com',
    'http:abc',
    'www.google.com',
    'account secret',
    'john@example.org',
    '127.0.0.1',
    '1234567890123',
    'a/b',
    'token',
    'A B C D E F G H',
  ])
    assert.equal(publicTopic(t), '', t)
  for (const t of ['gear', 'F-150', '3DBenchy', 'מגדלור']) assert.equal(publicTopic(t), t)
  assert.equal(assetInfo({ url: 'https://github.com.evil.test/path', title: 'thing' }).url, '')
  let calls = 0
  const model = async () => {
    calls++
    return { mode: 'hybrid', query: 'Phone holder', visualQuery: 'https://example.net', exact: false }
  }
  const r = await routeIntent({ body: 'תבנה לי מעמד נייד עם חריץ לכבל' }, model)
  assert.equal(r.mode, 'hybrid')
  assert.equal(r.visualQuery, 'Phone holder')
  assert.equal(
    (await routeIntent({ body: 'customer adam@example.com', strategy: 'search' }, model)).query,
    ''
  )
  assert.equal(calls, 1)
})

test('each distinct file streams before ranking, personal votes aggregate and rerank across devices', async () => {
  const s = input()
  const sources = [
    async ({ onItem }) => {
      await onItem(raw('first', 97))
      assert.equal(s.assets.state('a', 'host').items.length, 1)
      await onItem(raw('duplicate', 95, Buffer.from('first')))
      await onItem(raw('second', 71))
    },
  ]
  let photos = 0
  const res = await discover(s, {
    sources,
    inspect,
    photos: () => photos++,
    judge: async ({ items }) => {
      assert.equal(items[0].data.length, 6)
      const b = items[1]
      assert.equal(s.assets.vote('b', b.id, 'device1', 1), false)
      assert.equal(s.assets.vote('a', b.id, 'device1', 0.1), false)
      assert(s.assets.vote('a', b.id, 'device1', 1))
      assert.equal(s.assets.items('a', 'device1')[0].vote, 1)
      assert.equal(s.assets.items('a', 'device2')[0].vote, 0)
      assert.equal(s.assets.items('a', 'device2')[0].support, 1)
      return [
        { index: 1, score: 62, reason: 'alternate' },
        { index: 0, score: 97, reason: 'first' },
      ]
    },
  })
  assert.equal(photos, 0)
  assert.equal(res.resource.item.title, 'second')
  assert.equal(s.assets.items('a').length, 2)
  assert.equal(s.assets.current('a').selected, res.resource.item.id)
  assert(s.assets.vote('a', res.resource.item.id, 'device1', 0))
  assert.equal(s.assets.items('a')[0].title, 'first')
})
test('low relevance and failed sources proceed to images only after the complete STL phase', async () => {
  const s = input(),
    order = []
  const sources = [
    no,
    async ({ onItem }) => {
      order.push('meshes')
      await onItem(raw('unrelated'))
      order.push('done')
    },
  ]
  const photos = async ({ onItem }) => {
    order.push('photos')
    await onItem({ ...raw('visual'), mime: 'image/jpeg' })
  }
  const judge = async ({ items }) => {
    const kind = items[0].kind
    order.push(kind)
    return [{ index: 0, score: kind === 'stl' ? 38 : 91, reason: kind }]
  }
  const { args, source } = await resolveDesign(s, { sources, inspect, photos, judge })
  assert.deepEqual(order, ['meshes', 'done', 'stl', 'photos', 'image'])
  assert.equal(source.kind, 'image')
  assert.equal(Buffer.from(args.images[0].data).toString(), 'visual')
  assert.equal(args.baseBytes, undefined)
  assert.equal(s.assets.items('a').length, 2)
})
test('explicit image-only or missing exact STL search does not start a fake reconstruction', async () => {
  for (const mode of ['images', 'search']) {
    let attempts = 0
    const s = input()
    const r = await resolveDesign(
      { ...s, body: '3DBenchy', strategy: mode },
      {
        sources: [async () => attempts++],
        photos: async ({ onItem }) => onItem({ ...raw('photo'), mime: 'image/jpeg' }),
        judge: choice(),
      }
    )
    assert.equal(attempts, mode === 'images' ? 0 : 1)
    assert.match(r.reply, /תמונ/)
    assert(!r.args)
  }
})
test('manual pick interrupts pending providers without cancelling the build or accepting late results', async () => {
  const s = input()
  const r = await discover(s, {
    inspect,
    sources: [
      async ({ onItem, signal }) => {
        await onItem(raw('pick'))
        assert.equal(s.ctrl.pick('not-a-candidate'), false)
        assert.equal(s.ctrl.pick(s.assets.items('a')[0].id), true)
        assert(signal.aborted)
        await onItem(raw('late'))
      },
    ],
    judge: no,
    photos: no,
  })
  assert.equal(r.resource.item.title, 'pick')
  assert(r.picked)
  assert(!s.ctrl.signal.aborted)
  assert.equal(s.assets.items('a').length, 1)
  assert.equal(s.ctrl.pick, undefined)
})
test('job cancellation stops writes and discards stale network callbacks', async () => {
  const s = input()
  await assert.rejects(
    discover(s, {
      sources: [
        async ({ onItem }) => {
          s.ctrl.abort()
          await onItem(raw('late'))
        },
      ],
      inspect,
      photos: no,
    })
  )
  assert.equal(s.assets.current('a').stage, 'stopped')
  assert.equal(s.assets.items('a').length, 0)
})
test('choice preserves original geometry across natural revisions, scaled context, removal and export', async () => {
  const s = input()
  const sources = [async ({ onItem }) => onItem({ ...raw('source', 100, washer), exact: true })]
  const a = await resolveDesign({ ...s, body: '3DBenchy' }, { sources, photos: no, judge: no })
  assert(a.result.sourced)
  assert.equal(a.result.reports.length, 0)
  const b = await resolveDesign(
    {
      ...s,
      id: 'b',
      body: 'תגדיל אותו ב־10%',
      scale: 120,
      parent: 'a',
      previous: a.result.plan,
      previousSheet: a.result.built.sheet,
      context: [{ request: '3DBenchy' }],
    },
    { sources: [no] }
  )
  assert.equal(b.args.previous.values.scale, 120)
  assert(b.args.origin.anchors.top.length)
  assert.deepEqual(Buffer.from(b.args.baseBytes), washer)
  s.assets.forget('a')
  const { bytes } = s.assets.input('b')
  assert.deepEqual(Buffer.from(bytes), washer)
  const built = await buildModel(
    { ...b.args.previous, baseBytes: bytes },
    AbortSignal.timeout(10000),
    () => {}
  )
  assert.equal(Math.round(built.size[0]), 24)
  s.assets.forget('b')
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM library_files').get().n, 0)
})
test('a hybrid passes a measured STL, its real views and the edit to the worker, never base bytes in the plan', async () => {
  const s = input(),
    frames = []
  const sources = [async ({ onItem }) => onItem({ ...raw('part', 100, washer), exact: true })]
  const r = await resolveDesign(
    { ...s, body: '3DBenchy with a mast', preview: (f) => frames.push(f) },
    { sources, photos: no }
  )
  assert.equal(r.args.origin.kind, 'stl')
  assert.deepEqual(Buffer.from(r.args.baseBytes), washer)
  assert(r.args.previousSheet.length > 1000)
  assert.equal(frames.length, 1)
  assert(!JSON.stringify(r.args.previous).includes('baseBytes'))
  assert.match(r.args.previous.operations[0].code, /add\(base\(/)
  assert.equal(r.args.body, '3DBenchy with a mast')
})
test('a new object resets the previous version, its references and its CAD plan', async () => {
  const s = input()
  let reset = false
  const r = await resolveDesign(
    {
      ...s,
      parent: 'b',
      body: 'make a ring from scratch',
      context: ['prev'],
      previous: { title: 'Boat' },
      priorImages: [{ mime: 'image/png' }],
      reset: () => (reset = true),
    },
    { sources: [no] }
  )
  assert(reset)
  assert.deepEqual(r.args.images, [])
  assert.deepEqual(r.args.context, [])
  assert(!r.args.previous)
})

const photoRequests = [
  "find an image of david's statue, and recreate it (dont look for an stl of it)",
  "look for an image of david's statue and without finding stls online for it - based on the images alone create it",
  'חפש לי תמונות של פסל דוד ותבנה אותו מתמונות בלבד בלי קבצי STL',
]
test('photo reconstruction detaches a prior design or stale local mesh and never queries STL providers', async () => {
  for (const body of photoRequests) {
    const s = input()
    let reset = 0,
      meshCalls = 0
    const queries = []
    const result = await resolveDesign(
      {
        ...s,
        body,
        upload: { title: 'Spiral vase', bytes: washer },
        parent: 'c',
        previous: { title: 'vase' },
        previousSheet: Buffer.from('old'),
        priorImages: [{ mime: 'image/jpeg', data: Buffer.from('old photo') }],
        context: [{ reply: 'vase' }],
        reset: () => reset++,
      },
      {
        classify: async () => ({ mode: 'edit', query: 'vase' }),
        sources: [() => meshCalls++],
        inspect: () => meshCalls++,
        photos: async ({ query, onItem }) => {
          queries.push(query)
          for (const title of ['primary', 'second', 'near duplicate', 'bad', 'downvoted', 'third'])
            await onItem({ ...raw(title), mime: 'image/jpeg' })
          s.assets.vote('a', s.assets.items('a').find((i) => i.title === 'downvoted').id, 'friend', -1)
        },
        judge: async ({ items }) =>
          items.map((i, index) => ({
            index,
            score: i.title === 'bad' ? 30 : 99 - index,
            reason: i.title,
            view: ['front', 'side', 'side', 'other', 'back'][index],
          })),
      }
    )
    assert.deepEqual(queries, ['Michelangelo David statue'], body)
    assert.equal(meshCalls, 0)
    assert.equal(reset, 1)
    assert.equal(result.source.kind, 'image')
    assert.equal(result.source.otherViews.length, 2)
    assert.equal(s.assets.current('a').mode, 'inspiration')
    assert.equal(s.assets.current('a').references.length, 3)
    assert.equal(result.args.previous, undefined)
    assert.equal(result.args.previousSheet, undefined)
    assert.equal(result.args.baseBytes, undefined)
    assert.deepEqual(result.args.context, [])
    const names = (args) => args.images.map((image) => Buffer.from(image.data).toString())
    assert.deepEqual(names(result.args), ['primary', 'second', 'third'])
    assert(!s.events.some((e) => e.stage === 'searching'))
    const edit = await resolveDesign(
      { ...s, id: 'b', parent: 'a', body: 'make it taller', previous: { title: 'David' } },
      { classify: no, photos: no, sources: [no] }
    )
    s.assets.forget('a')
    assert.deepEqual(names(edit.args), names(result.args))
    assert.equal(s.assets.input('b', 'image3').info.title, 'third')
    assert(!s.assets.input('b', 'stl'))
  }
})
test('photo requests override model suggestions, respect private attachments and protect search terms', async () => {
  const classifier = async () => ({ mode: 'edit', query: 'locomotive', visualQuery: 'Steam locomotive' })
  const current = { title: 'vase' }
  for (const [body, mode, query, strategy, images] of [
    ['Look for pictures of a steam locomotive and recreate it', 'inspiration', 'Steam locomotive'],
    [
      'Create a steam engine from scratch using photos only. No STL files.',
      'inspiration',
      'Steam locomotive',
    ],
    ['steam engine', 'inspiration', 'Steam locomotive', 'inspiration'],
    ['הצג לי תמונות של קטר קיטור ברשת', 'images', 'Steam locomotive'],
    ['find photographs of a steam locomotive', 'images', 'Steam locomotive'],
    ['Use photos from the web and recreate a Benchy, no STL', 'inspiration', '3DBenchy'],
    ['Recreate a Benchy, no STLs', 'create', ''],
    ['Find images of Benchy and build it from those. No online STLs.', 'inspiration', '3DBenchy'],
    ['Build a Benchy from a photo, no downloaded mesh', 'inspiration', '3DBenchy'],
    ['ערוך את זה לפי התמונה שהעליתי בלי STL', 'create', '', undefined, [{}]],
    ['Use the attached images alone to recreate it', 'create', '', undefined, [{}]],
    ['Build it from photos offline', 'create', ''],
    ['Find images of customer adam@example.com and recreate it', 'inspiration', ''],
  ]) {
    const route = await routeIntent({ body, strategy, images, current }, classifier)
    assert.deepEqual([route.mode, route.query], [mode, query], body)
  }
  const failed = await routeIntent(
    { body: 'Find pictures of a steam locomotive and rebuild it', current },
    no
  )
  assert.equal(failed.mode, 'inspiration')
  assert.equal(failed.query, '')
})
test('missing or rejected photo search never becomes a blind design and manual selection uses one image', async () => {
  for (const missing of [true, false]) {
    const s = input()
    let stls = 0
    const result = await resolveDesign(
      { ...s, body: photoRequests[0] },
      {
        sources: [() => stls++],
        photos: missing ? no : async ({ onItem }) => onItem({ ...raw('unrelated'), mime: 'image/jpeg' }),
        judge: choice(12),
      }
    )
    assert.equal(stls, 0)
    assert.match(result.reply, /תמונ/)
    assert(!result.args)
    assert.equal(s.assets.current('a').stage, 'empty')
    if (!missing) {
      const picked = await resolveDesign(
        {
          ...s,
          id: 'b',
          body: photoRequests[0],
          sourceTask: 'a',
          choice: s.assets.items('a')[0].id,
          strategy: 'search',
        },
        { sources: [no], photos: no, judge: no }
      )
      assert.equal(picked.args.images.length, 1)
      assert.equal(picked.args.reference.title, 'unrelated')
    }
  }
})
