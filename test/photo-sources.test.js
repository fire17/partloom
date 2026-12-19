import test from 'node:test'
import assert from 'node:assert/strict'
import { searchImages } from '../server/references.js'
import { assetInfo } from '../server/assets.js'
test('a Wikimedia outage falls back to licensed Openverse previews only on a fixed host', async (t) => {
  const calls = [],
    results = []
  const id = '01234567-abcd-0000-abcd-0123456789ab'
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    url = new URL(url)
    calls.push([url.host, url.pathname, opts.redirect, opts.credentials])
    if (url.hostname !== 'api.openverse.org') return new Response(null, { status: 503 })
    if (url.pathname.endsWith('thumb/'))
      return new Response(new Uint8Array([255, 216, 255, 217]), {
        headers: { 'content-type': 'image/jpeg' },
      })
    const item = {
      id,
      license: 'by-sa',
      license_version: '4.0',
      title: 'Steam locomotive',
      creator: 'Museum',
      url: 'https://untrusted.invalid/a',
      thumbnail: 'https://untrusted.invalid/b',
      license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    }
    return Response.json({
      results: [
        item,
        item,
        { ...item, id: '../invalid' },
        { ...item, id: id.replace('0', 'f'), license: 'by-nd' },
        { ...item, id: id.replace('0', 'c'), mature: true },
      ],
    })
  })
  await searchImages({
    query: 'Steam locomotive',
    signal: AbortSignal.timeout(2500),
    angles: true,
    onStatus: () => {},
    onItem: (item) => results.push(item),
  })
  assert.deepEqual(
    calls.filter(([host]) => host === 'api.openverse.org').map((c) => c[1]),
    ['/v1/images/', '/v1/images/' + id + '/thumb/']
  )
  assert(
    calls.every(
      ([host, , redirect, credentials]) =>
        ['api.openverse.org', 'commons.wikimedia.org', 'en.wikipedia.org'].includes(host) &&
        redirect === 'error' &&
        credentials === 'omit'
    )
  )
  assert.equal(results.length, 1)
  assert.equal(results[0].mime, 'image/jpeg')
  const item = assetInfo(results[0])
  assert.equal(item.license, 'CC BY-SA 4.0')
  assert.equal(item.url, 'https://openverse.org/image/' + id + '/')
})
