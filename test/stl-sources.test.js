import test from 'node:test'
import assert from 'node:assert/strict'
import { stl } from '../shared/geometry.js'
import { searchSTLs } from '../server/stl-sources.js'
import { benchyOptions, nasa } from '../server/stl-catalogs.js'
import { checkSTL, DATASET, getBytes, MAX_STL } from '../server/stl-http.js'

const tetra = (height = 1) =>
  stl({
    pos: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, height],
    faces: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
  })
const raw =
  'https://huggingface.co/datasets/Thingi10K/Thingi10K/resolve/' + DATASET + '/raw_meshes/123.stl'
const cdn =
  'https://us.aws.cdn.hf.co/xet-bridge-us/6759a6cf8e373cdf39fd16c1/' +
  'a'.repeat(64) +
  '?temporary=example'
const abort = () => AbortSignal.timeout(3000)

test('only the requested original or its explicitly named component can be exact', () => {
  const boats = benchyOptions(['benchy', 'boat'])
  const model = boats.find((x) => x.exact)
  assert.equal(model.title, '#3DBenchy')
  assert.equal(model.score, 100)
  assert.equal(model.verified, true)
  assert.match(model.author, /Daniel Norée/)
  assert.match(model.licenseUrl, /^https:\/\/www\.nti-group\.com\//)
  assert.match(model.download, /\/Single-part\/3DBenchy\.stl$/)
  assert.equal(model.digest, '6ab57f1c3f8e86bc3cbd302c6fa6270acf06277c6335454e922419c25d42e97e')
  assert.equal(boats.filter((m) => !m.exact && m.score < 65).length, 3)
  for (const query of ['hull', 'roof', 'steering wheel']) {
    const results = benchyOptions(['benchy', ...query.split(' ')])
    assert.equal(results.filter((m) => m.exact).length, 1)
    const part = results.find((m) => m.exact)
    assert(part.title.toLowerCase().includes(query.split(' ').at(-1)))
    assert.match(part.download, /Multi-part\/%233DBenchy/)
    assert(results.find((m) => m.title === '#3DBenchy').score < part.score)
  }
  assert(!benchyOptions(['boat']).some((m) => m.exact))
  assert(!benchyOptions(['benchy', 'holder']).some((m) => m.exact))
  assert.deepEqual(benchyOptions(['cat']), [])
})

test('an otherwise valid substitution at the original URL fails the content check', async (t) => {
  const calls = [],
    status = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([url, opts])
    return new Response(tetra())
  })
  await searchSTLs({
    query: "סירת בנצ'י המקורית",
    limit: 1,
    onItem: assert.fail,
    onStatus: (s) => status.push(s),
  })
  assert.equal(calls.length, 1)
  assert.match(calls[0][0].href, /CreativeTools\/3DBenchy\/.+\/Single-part\/3DBenchy.stl$/)
  assert.equal(calls[0][1].credentials, 'omit')
  assert.equal(calls[0][1].redirect, 'manual')
  assert(status.some((s) => s.includes('אינו זמין')))
})

test('only the dataset-specific storage redirect is permitted and only for a single hop', async (t) => {
  const calls = []
  let target
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url.href)
    assert.equal(options.redirect, 'manual')
    return Response.redirect(target, 302)
  })
  for (const input of [
    'https://127.0.0.1/path',
    'http://commons.wikimedia.org/w/api.php',
    'https://commons.wikimedia.org:3456/w/api.php',
    'https://user@commons.wikimedia.org/w/api.php',
    'https://upload.wikimedia.org.example.org/wikipedia/commons/b/bb/cat.stl',
    'https://api.github.com/user',
    cdn,
  ])
    await assert.rejects(getBytes(input, abort()), /endpoint/)
  assert.equal(calls.length, 0)
  for (target of ['https://example.org/file', cdn.replace('6759a6cf', '00770077'), raw]) {
    await assert.rejects(getBytes(raw, abort()), /endpoint/)
  }
  assert.deepEqual(calls, [raw, raw, raw])
  target = cdn
  await assert.rejects(getBytes(raw, abort()), /redirect/)
  assert.deepEqual(calls.slice(-2), [raw, cdn])
  await assert.rejects(getBytes('https://commons.wikimedia.org/w/api.php', abort()), /redirect/)
})

test('reject oversized downloads even when content-length is false or omitted', async (t) => {
  const headers = new Headers()
  t.mock.method(globalThis, 'fetch', async () => new Response(tetra(), { headers }))
  for (const size of [null, '1', '999']) {
    if (size) headers.set('Content-Length', size)
    await assert.rejects(getBytes(raw, abort(), 120), /too large/)
  }
})
test('binary and ASCII envelopes require finite, three-dimensional geometry', () => {
  const bytes = tetra()
  assert.doesNotThrow(() => checkSTL(bytes))
  const ascii = new TextEncoder().encode(
    'solid test\n' +
      [
        [0, 2, 1],
        [0, 1, 3],
        [0, 3, 2],
        [1, 2, 3],
      ]
        .map(
          (face) =>
            'facet normal 0 0 1\nouter loop\n' +
            face.map((i) => 'vertex ' + ['0 0 0', '1 0 0', '0 1 0', '0 0 1'][i]).join('\n') +
            '\nendloop\nendfacet'
        )
        .join('\n') +
      '\nendsolid test'
  )
  assert.doesNotThrow(() => checkSTL(ascii))
  assert.throws(
    () =>
      checkSTL(new TextEncoder().encode(new TextDecoder().decode(ascii).replace('endfacet', 'invalid'))),
    /facet count/
  )
  assert.throws(() => checkSTL(ascii.subarray(0, ascii.length - 15)))
  assert.throws(() => checkSTL(tetra(0)))
  assert.throws(() => checkSTL(bytes.subarray(0, -1)))
  assert.throws(() => checkSTL(new Uint8Array(MAX_STL + 1)))
  new DataView(bytes.buffer).setFloat32(112, NaN, true)
  assert.throws(() => checkSTL(bytes))
})
test('NASA print index only contains pinned public STL paths within budget', async () => {
  const models = await nasa(abort())
  assert(models.length > 250)
  for (const m of models) {
    assert.match(
      m.download,
      /^https:\/\/raw\.githubusercontent\.com\/nasa\/NASA-3D-Resources\/[a-f0-9]{40}\/3D%20Printing\/.+\.stl$/i
    )
    assert(m.size > 84 && m.size <= MAX_STL)
    assert.equal(m.verified, true)
    assert.equal(m.exact, false)
  }
})
test('cancellation before and during a request does not deliver items', async (t) => {
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    controller.abort()
    opts.signal.throwIfAborted()
  })
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      searchSTLs({ query: '3d benchy boat', limit: 1, signal: controller.signal, onItem: assert.fail }),
      { name: 'AbortError' }
    )
  assert.equal(fetch.mock.callCount(), 1)
})

test('real search flow reads metadata, filters unsafe results and delivers only original file bytes', async (t) => {
  const license = 'Creative Commons - Attribution'
  const other = license + ' - Non-Commercial'
  const data = {
    'contextual_data.csv': [
      'Thing ID,Date,Category,Sub-category,Name,Author,License',
      '77,,household,decor,"Ocean vase, small",Artist,' + license,
      '78,,household,decor,Vase copy,Someone,' + other,
    ],
    'tag_data.csv': ['Thing ID,Tag', '77,vase'],
    'input_summary.csv': [
      'ID,Thing ID,License,Link,No duplicated faces,Closed,Edge manifold,No degenerate faces,Vertex manifold,Single Component,PWN',
      '123,77,' + license + ',https://example.org/vase.stl,TRUE,TRUE,TRUE,TRUE,TRUE,TRUE,TRUE',
      '124,78,' + other + ',https://example.org/vase.stl,TRUE,TRUE,TRUE,TRUE,TRUE,TRUE,TRUE',
      '125,77,' + license + ',https://example.org/vase.stl,TRUE,FALSE,TRUE,TRUE,TRUE,TRUE,TRUE',
    ],
  }
  const repo = {
    private: false,
    visibility: 'public',
    full_name: 'public/ceramics',
    owner: { login: 'public' },
    default_branch: 'main',
    license: { spdx_id: 'CC0-1.0' },
  }
  const file = { mode: '100644', type: 'blob', path: 'Vase.stl', size: tetra().length }
  const descriptionurl = 'https://commons.wikimedia.org/wiki/File:Round_vase.stl'
  const item = {
    mime: 'application/sla',
    size: tetra().length,
    descriptionurl,
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/aa/Round_vase.stl',
    extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a>Designer</a>' } },
  }
  const status = [],
    calls = [],
    results = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(url)
    if (url.href === raw) return Response.redirect(cdn, 302)
    if (url.href === cdn) return new Response(tetra())
    if (url.hostname === 'huggingface.co' && url.pathname.includes('/metadata/'))
      return new Response(data[url.pathname.split('/').pop()].join('\r\n'))
    if (url.pathname === '/search/repositories')
      return Response.json({
        items: [
          repo,
          { ...repo, private: true, full_name: 'public/private' },
          { ...repo, full_name: 'public/nonfree', license: { spdx_id: 'NOASSERTION' } },
        ],
      })
    if (url.pathname === '/repos/public/ceramics/git/trees/main')
      return Response.json({
        sha: '0'.repeat(40),
        tree: [{ ...file, path: '../escape.stl' }, { ...file, mode: '120000' }, file],
      })
    if (url.hostname === 'raw.githubusercontent.com' && url.pathname.endsWith('/Vase.stl'))
      return new Response(tetra(2))
    if (url.hostname === 'commons.wikimedia.org') {
      if (url.searchParams.get('list') === 'search')
        return Response.json({ error: { code: 'cirrussearch-too-busy-error' } })
      if (url.searchParams.get('list') === 'categorymembers')
        return Response.json({
          query: { categorymembers: [{ ns: 6, title: 'File:Round vase.stl', pageid: 1 }] },
        })
      const wiki = (overrides) => ({
        title: 'File:Round vase.stl',
        imageinfo: [{ ...item, ...overrides }],
      })
      return Response.json({
        query: {
          pages: [
            wiki({}),
            wiki({ descriptionurl: 'https://evil.example/wiki/File:Vase.stl' }),
            wiki({ url: 'http://127.0.0.1/stolen.stl' }),
            wiki({ extmetadata: {} }),
          ],
        },
      })
    }
    if (url.href === item.url) return new Response(tetra(3))
    return new Response(null, { status: 404 })
  })
  let active = 0
  await searchSTLs({
    query: 'אגרטל',
    signal: abort(),
    onStatus: (msg) => status.push(msg),
    onItem: async (item) => {
      assert.equal(++active, 1)
      await new Promise((res) => setTimeout(res, 5))
      results.push(item)
      active--
    },
  })
  assert.equal(results.length, 3)
  assert.deepEqual(results.map((r) => r.source).sort(), [
    'GitHub',
    'Thingi10K · Thingiverse',
    'Wikimedia Commons',
  ])
  assert(results.every((m) => m.score >= 80 && !m.exact && m.bytes instanceof Uint8Array))
  assert(results.every((m) => !m.download && !JSON.stringify(m).includes('temporary')))
  const thing = results.find((m) => m.author === 'Artist')
  assert.equal(thing.title, 'Ocean vase, small')
  assert.equal(thing.url, 'https://www.thingiverse.com/thing:77')
  assert.equal(thing.license, 'CC BY')
  assert.deepEqual(thing.bytes, tetra())
  const wikimedia = results.find((m) => m.author === 'Designer')
  assert.equal(wikimedia.licenseUrl, 'https://creativecommons.org/licenses/by-sa/4.0/')
  assert.deepEqual(wikimedia.bytes, tetra(3))
  const gh = results.find((m) => m.source === 'GitHub')
  assert.equal(gh.verified, false)
  assert.equal(gh.url, 'https://github.com/public/ceramics/blob/' + '0'.repeat(40) + '/Vase.stl')
  assert.deepEqual(gh.bytes, tetra(2))
  assert.equal(calls.filter((u) => u.pathname.includes('/git/trees/')).length, 1)
  assert.equal(
    calls.filter((u) => u.pathname.endsWith('.stl') && !u.pathname.endsWith('/hexvahl.stl')).length,
    3
  )
  assert(calls.every((u) => !u.hostname.endsWith('example.org')))
  assert(status.every((s) => typeof s === 'string' && !s.includes('https://')))
  let count = 0
  await searchSTLs({
    query: 'vase',
    limit: 1,
    onItem: () => {
      count++
    },
  })
  assert.equal(count, 1)
  assert.equal(calls.filter((u) => u.pathname.includes('/metadata/')).length, 3)
})

test('GitHub limits back off without exposing the response or stopping the other sources', async (t) => {
  let githubCalls = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.hostname === 'api.github.com') {
      githubCalls++
      return new Response('private details', { status: 429, headers: { 'Retry-After': '45' } })
    }
    return new Response(null, { status: 503 })
  })
  const messages = []
  for (const query of ['sampleunavailable', 'othersampleunavailable']) {
    await searchSTLs({ query, signal: abort(), onStatus: (m) => messages.push(m), onItem: assert.fail })
  }
  assert.equal(githubCalls, 1)
  assert(messages.some((x) => x.includes('GitHub') && x.includes('אינו זמין')))
  assert(messages.some((x) => x.includes('Wikimedia Commons')))
  assert(!messages.some((x) => x.includes('private details')))
})
