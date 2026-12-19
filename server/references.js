// Explicit and fallback lookups stay on fixed public hosts. Candidate URLs
// come from the relevant API, never directly from chat, scripts or clients.
const commonSites = new Set(['en.wikipedia.org', 'he.wikipedia.org', 'commons.wikimedia.org'])
const uploads = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org'])
const types = ['image/png', 'image/jpeg', 'image/webp']
const UA = 'Partloom/1.0 (https://github.com/fire17/partloom)'
async function get(url, signal, limit, ms = 7000) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
  })
  if (!res.ok || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel()
    throw Error('Unavailable')
  }
  const chunks = []
  let total = 0
  for await (const chunk of res.body) {
    total += chunk.byteLength
    if (total > limit) throw Error('Too large')
    chunks.push(chunk)
  }
  return { data: Buffer.concat(chunks), mime: res.headers.get('content-type')?.split(';')[0] }
}
async function api(host, params, signal) {
  if (!commonSites.has(host)) throw Error('Unexpected host')
  const response = await get(
    'https://' +
      host +
      '/w/api.php?' +
      new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params }),
    signal,
    1400000
  )
  const data = JSON.parse(response.data)
  return data.query?.pages || []
}
function safe(raw, hosts, path) {
  try {
    const u = new URL(raw)
    if (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      hosts.has(u.hostname) &&
      u.pathname.startsWith(path)
    )
      return u
  } catch {}
}
function clean(s) {
  return String(s || '')
    .replace(/<[^>]*>|&[\w#]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}
const detail = {
  prop: 'imageinfo',
  iiprop: 'url|mime|size|extmetadata',
  iiurlwidth: '800',
  iiextmetadatafilter: 'LicenseShortName|Artist|LicenseUrl',
}
async function wiki(query, signal, method) {
  const site = /[\u0590-\u05ff]/.test(query) ? 'he.wikipedia.org' : 'en.wikipedia.org'
  if (method === 0)
    return api(
      site,
      { ...detail, generator: 'images', titles: query, redirects: '1', gimlimit: '45' },
      signal
    )
  if (method === 1)
    return api(
      'commons.wikimedia.org',
      {
        ...detail,
        generator: 'search',
        gsrnamespace: '6',
        gsrsearch: query + ' filetype:bitmap',
        gsrlimit: '20',
      },
      signal
    )
  const found = await api(
    site,
    { generator: 'search', gsrsearch: query, gsrnamespace: '0', gsrlimit: '3' },
    signal
  )
  const titles = found
    .slice(0, 2)
    .map((x) => x.title)
    .join('|')
  return titles
    ? api(site, { ...detail, generator: 'images', titles, redirects: '1', gimlimit: '44' }, signal)
    : []
}
const norm = (s) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}0-9]/gu, '')
function photo(page, query, method) {
  const f = page.imageinfo?.[0],
    ext = f?.extmetadata
  if (
    !f ||
    !types.includes(f.mime) ||
    f.width < 240 ||
    f.height < 200 ||
    (f.thumbwidth || f.width) * (f.thumbheight || f.height) > 3000000
  )
    return
  const thumb = safe(f.thumburl || f.url, uploads, '/wikipedia/commons/'),
    url = safe(f.descriptionurl, commonSites, '/wiki/')
  if (!thumb || !url) return
  const title = clean(page.title.replace(/^[^:]+:/, '').replace(/\.(jpg|jpeg|webp|png)$/i, ''))
  const license = clean(ext?.LicenseShortName?.value)
  if (
    !/^(?:CC( BY(-SA)? [1-4]\.0|0)|Public domain|Attribution)/i.test(license) ||
    /(?:logo|wikipedia|flag of |map of | range( map)?$|distribution map|vector icon|pictogram|wikimedia|commons[- ]|signature|stamp of |portrait of )/i.test(
      title
    )
  )
    return
  const terms = query.split(/\s+/).filter((w) => w.length >= 2)
  const hits = terms.filter((w) => norm(title).includes(norm(w))).length
  const score = Math.min(
    97,
    (method === 0 ? 62 : method === 1 ? 61 : 43) +
      Math.round((30 * hits) / Math.max(1, terms.length)) +
      (f.width >= 800 ? 4 : 0)
  )
  const licenseUrl = ext?.LicenseUrl?.value
  return {
    kind: 'image',
    source: 'Wikimedia Commons',
    url: url.href,
    title,
    author: clean(ext.Artist?.value),
    license,
    licenseUrl: licenseUrl?.replace(/^http:/, 'https:'),
    score,
    reason: hits ? 'שם הקובץ תואם לנושא' : 'תמונה מתוך הערך',
    verified: true,
    src: thumb.href,
  }
}
function looksLikeImage({ mime, data }) {
  return (
    (mime === 'image/jpeg' && data[0] === 255 && data[1] === 216) ||
    (mime === 'image/png' && data.subarray(1, 4).toString() === 'PNG') ||
    (mime === 'image/webp' && data.subarray(8, 12).toString() === 'WEBP')
  )
}
export async function searchImages({ query, signal, onItem, onStatus, limit = 6 }) {
  if (!query) return
  onStatus('חיפוש תמונות בוויקימדיה · ' + query)
  const pool = [],
    seen = new Set()
  let n = 0
  const fill = async (method) => {
    const pages = await wiki(query, signal, method).catch(() => [])
    for (const p of pages) {
      const x = photo(p, query, method)
      if (!x || seen.has(x.src)) continue
      seen.add(x.src)
      pool.push(x)
    }
  }
  const direct = fill(0),
    wide = fill(1)
  await direct
  if (!pool.length) await Promise.all([wide, fill(2)])
  const next = async () => {
    while (n < limit && pool.length) {
      signal.throwIfAborted()
      const { src, ...item } = pool.shift()
      try {
        const file = await get(src, signal, 1300000)
        if (n >= limit || !looksLikeImage(file)) continue
        n++
        await onItem({ ...item, mime: file.mime, bytes: file.data })
      } catch {
        signal.throwIfAborted()
      }
    }
  }
  const drain = () => {
    pool.sort((a, b) => b.score - a.score)
    return Promise.all([next(), next(), next()])
  }
  await drain()
  if (n < limit) {
    await wide
    await drain()
  }
  if (n < 2 && !signal.aborted) {
    await fill(2)
    await drain()
  }
}

// The Smithsonian publishes its own printable models through the Open Access
// API. Most museum scans are GLB files or too large for the studio.
export async function searchMuseum({ query, signal, onItem, onStatus }) {
  const term = /crab claw|claw charm|potamon/i.test(query) ? 'Potamon' : query
  if (!term || /benchy/i.test(term)) return
  const args = new URLSearchParams({ file_type: 'stl', q: term })
  const result = await get(
    'https://3d-api.si.edu/api/v1.0/content/file/search?' + args,
    signal,
    500000,
    4500
  )
  const rows = JSON.parse(result.data).rows || []
  for (const { content: f, title } of rows.slice(0, 8)) {
    if (f?.usage !== 'Download3D' || f.file_type !== 'stl' || f.file_size > 12500084) continue
    const file = safe(f.uri, new Set(['3d-api.si.edu']), '/content/document/3d_package:')
    if (!file || !file.pathname.toLowerCase().endsWith('.stl')) continue
    onStatus('בודק קובץ פתוח של הסמית׳סוניאן')
    const { data } = await get(file, signal, 12500084, 14000)
    await onItem({
      title: clean(title) + ' · ' + file.pathname.split('/').pop().replace(/[_.-]/g, ' '),
      source: 'Smithsonian',
      url: file.href,
      license: 'Smithsonian Open Access',
      licenseUrl: 'https://www.si.edu/openaccess',
      author: 'Smithsonian Institution',
      score: 76,
      verified: true,
      exact: false,
      reason: 'קובץ הדפסה של המוזיאון',
      bytes: data,
    })
  }
}
