// Deliberately narrow public endpoints. Nobody can supply a download URL to
// the catalog, and neither redirects nor provider metadata grant new origins.
import { MAX_FACES } from '../shared/geometry.js'

export const MAX_STL = 12_500_000
export const DATASET = '2d5d3b2f3cd3711028ad75b12788c13b25559ec6'
const HF = '/datasets/Thingi10K/Thingi10K/'
const rawFile = new RegExp('^' + HF + 'resolve/' + DATASET + '/raw_meshes/[0-9]{1,10}\\.stl$')
const catalog = new RegExp(
  '^' + HF + 'raw/' + DATASET + '/metadata/(contextual_data|input_summary|tag_data)\\.csv$'
)

function trusted(url, redirected) {
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false
  const path = url.pathname
  if (redirected) {
    // HF issues a short-lived download URL for an individual public object.
    // Do not log, persist, reuse or pass this query string to the client.
    return (
      (url.hostname === 'us.aws.cdn.hf.co' || url.hostname === 'cas-bridge.xethub.hf.co') &&
      /^\/xet-bridge-us\/6759a6cf8e373cdf39fd16c1\/[a-f0-9]{64}$/.test(path)
    )
  }
  switch (url.hostname) {
    case 'huggingface.co':
      return !url.search && (catalog.test(path) || rawFile.test(path))
    case 'api.github.com':
      return (
        path === '/search/repositories' || /^\/repos\/[\w.-]+\/[\w.-]+\/git\/trees\/[\w.-]+$/.test(path)
      )
    case 'raw.githubusercontent.com':
      return (
        !url.search && /^\/[\w.-]+\/[\w.-]+\/[a-f0-9]{40}\/.+\.(?:stl|step|stp|iges|igs)$/i.test(path)
      )
    case 'commons.wikimedia.org':
      return path === '/w/api.php'
    case 'upload.wikimedia.org':
      return /^\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/[^/]+\.stl$/i.test(path)
    default:
      return false
  }
}
async function bounded(response, max, signal) {
  const declared = Number(response.headers.get('content-length')) || 0
  if (!response.ok || !response.body || declared > max) {
    await response.body?.cancel().catch(() => {})
    throw Error('Provider unavailable or file too large')
  }
  // Bound decoded bytes too, even for chunked or compressed responses.
  let data = new Uint8Array(declared > 0 ? declared : Math.min(65536, max))
  let length = 0
  for await (const chunk of response.body) {
    signal.throwIfAborted()
    const end = length + chunk.byteLength
    if (end > max) throw Error('Response too large')
    if (end > data.length) {
      const larger = new Uint8Array(Math.min(max, Math.max(data.length * 2, end)))
      larger.set(data)
      data = larger
    }
    data.set(chunk, length)
    length = end
  }
  return length === data.length ? data : data.slice(0, length)
}

let githubReset = 0
export async function getBytes(input, signal, limit = MAX_STL) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(limit >= MAX_STL ? 13500 : 6300)])
  let url = new URL(input)
  for (let hop = 0; hop <= 1; ++hop) {
    deadline.throwIfAborted()
    if (!trusted(url, hop)) throw Error('Unexpected endpoint')
    const api = url.hostname === 'api.github.com'
    if (api && githubReset > Date.now()) throw Error('GitHub temporarily limited')
    const res = await fetch(url, {
      signal: deadline,
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      headers: { 'User-Agent': 'Partloom/1.0 (+https://3d.akeyo.io/)' },
    })
    if (api && (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0')) {
      const until = Number(res.headers.get('x-ratelimit-reset')) * 1000
      const retry = (Number(res.headers.get('retry-after')) || 60) * 1000
      githubReset = Math.min(Date.now() + 3600000, until > Date.now() ? until : Date.now() + retry)
    }
    if (res.status < 300 || res.status >= 400) return bounded(res, limit, deadline)
    await res.body?.cancel().catch(() => {})
    if (
      hop ||
      url.hostname !== 'huggingface.co' ||
      !rawFile.test(url.pathname) ||
      res.status !== 302 ||
      !res.headers.has('location')
    )
      throw Error('Unexpected redirect')
    url = new URL(res.headers.get('location'))
  }
}

export async function getJSON(url, signal) {
  return JSON.parse(new TextDecoder().decode(await getBytes(url, signal, 1_500_000)))
}

// Reject malformed triangle data before an untrusted file enters the studio.
// This is a structural check. Printability and real-world scale are separate.
export function checkSTL(bytes) {
  if (bytes.length > MAX_STL || bytes.length < 84) throw Error('Invalid STL length')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(80, true)
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  function accept(axis, v) {
    if (!Number.isFinite(v) || Math.abs(v) > 1e6) throw Error('Invalid STL coordinates')
    lo[axis] = Math.min(lo[axis], v)
    hi[axis] = Math.max(hi[axis], v)
  }
  if (count * 50 + 84 === bytes.length) {
    if (count < 4 || count > MAX_FACES) throw Error('Invalid triangle count')
    for (let offset = 84; offset < bytes.length; offset += 50) {
      for (let i = 0; i < 12; ++i) {
        const v = view.getFloat32(offset + i * 4, true)
        if (i < 3) {
          if (!Number.isFinite(v)) throw Error('Invalid normal')
        } else accept(i % 3, v)
      }
    }
  } else {
    const start = new TextDecoder().decode(bytes.subarray(0, 64))
    if (!/^\s*solid\b/i.test(start) || bytes.includes(0)) throw Error('Unknown format')
    const text = new TextDecoder().decode(bytes)
    if (!/\bendsolid\b/i.test(text) || /[<>]/.test(text)) throw Error('Invalid ASCII STL')
    const pattern =
      /\bvertex[ \t]+([-+.\de]{1,40})[ \t]+([-+.\de]{1,40})[ \t]+([-+.\de]{1,40})(?=\s|$)/gi
    let vertices = 0
    for (const m of text.matchAll(pattern)) {
      if (++vertices > MAX_FACES * 3) throw Error('Too many vertices')
      for (let i = 0; i < 3; i++) accept(i, Number(m[i + 1]))
    }
    if (vertices < 12 || vertices % 3) throw Error('Invalid vertex count')
    let facets = 0
    for (const _ of text.matchAll(/\bendfacet\b/gi)) {
      if (++facets > vertices / 3) throw Error('Invalid facet count')
    }
    if (facets * 3 !== vertices) throw Error('Invalid facet count')
  }
  if (lo.some((v, i) => hi[i] - v < 0.001)) throw Error('Empty or flat mesh')
}
