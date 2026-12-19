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
      {
        ...detail,
        generator: 'images',
        titles: query === 'Michelangelo David statue' ? 'David (Michelangelo)' : query,
        redirects: '1',
        gimlimit: '45',
      },
      signal
    )
  // The article gallery omits these two perspectives. Look up their current
  // source and licence through Commons just like other search hits.
  if (method === 3 && query === 'Michelangelo David statue')
    return api(
      'commons.wikimedia.org',
      {
        ...detail,
        titles:
          "File:Michelangelo's David - right view 2.jpg|File:Michelangelo's David - right view.jpg|File:Cast of David by Michelangelo Buonarroti in the Victoria and Albert Museum - rear view.jpg",
      },
      signal
    )
  if (method === 1 || method === 3)
    return api(
      'commons.wikimedia.org',
      {
        ...detail,
        generator: 'search',
        gsrnamespace: '6',
        gsrsearch:
          (method === 3 ? query.replace(/\s+statue$/i, '') + ' intitle:view' : query) +
          ' filetype:bitmap',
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
    /(?:logo|wikipedia|flag of |map of | range( map)?$|distribution map|vector icon|pictogram|wikimedia|commons[- ]|signature|stamp of | stamps?\b|\bpostage\b|portrait of )/i.test(
      title
    )
  )
    return
  const terms = query.split(/\s+/).filter((w) => w.length >= 2)
  const hits = terms.filter((w) => norm(title).includes(norm(w))).length
  const score = Math.min(
    97,
    (method === 0 ? 62 : method === 1 || method === 3 ? 61 : 43) +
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
async function wikimedia({ query, signal, onItem, onStatus, limit = 6, angles = false }) {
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
      if (method === 3 && !/\b(?:rear|front|side|back|left|right) view/i.test(x.title)) continue
      seen.add(x.src)
      pool.push(x)
    }
  }
  const direct = fill(0),
    wide = fill(1)
  if (angles) {
    await Promise.all([direct, wide, fill(3)])
    // Prefer a few complementary views over a run of similarly named files.
    const included = new Set()
    for (const item of pool) {
      const view = item.title.match(/\b(rear|front|side|back|left|right) view/i)?.[1].toLowerCase()
      if (view && !included.has(view) && item.score >= 75) {
        included.add(view)
        item.score = 98
      }
      if (/^(?:moving |map |drawing |engraving )/i.test(item.title)) item.score -= 35
    }
  } else await direct
  const expand = !pool.length
  if (expand) await Promise.all([wide, fill(2)])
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
  if (!expand && n < 2 && !signal.aborted) {
    await fill(2)
    await drain()
  }
}

// The fallback uses the provider's thumbnail API. Never fetch an arbitrary
// original URL from metadata, even when it appears to be a public photo.
async function openverse({ query, signal, onStatus, onItem, limit }) {
  onStatus('מחפש תמונות נוספות ב־Openverse · ' + query)
  const params = new URLSearchParams({
    q: query,
    license: 'by,by-sa,cc0,pdm',
    page_size: '10',
    mature: 'false',
  })
  const url = 'https://api.openverse.org/v1/images/'
  const response = await get(url + '?' + params, signal, 400000, 4000)
  const results = JSON.parse(response.data).results
  if (!Array.isArray(results)) return
  const queue = []
  const seen = new Set()
  for (const row of results.slice(0, 10)) {
    const { id, license, license_version: version } = row
    const title = clean(row.title)
    if (
      !title ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      seen.has(id) ||
      row.mature ||
      !['cc0', 'pdm', 'by', 'by-sa'].includes(license) ||
      !/^[1-4]\.0$/.test(version)
    )
      continue
    seen.add(id)
    queue.push({
      src: url + id + '/thumb/',
      title,
      source: 'Openverse',
      kind: 'image',
      url: 'https://openverse.org/image/' + id + '/',
      author: clean(row.creator),
      license:
        { cc0: 'CC0', pdm: 'Public Domain Mark', by: 'CC BY', 'by-sa': 'CC BY-SA' }[license] +
        ' ' +
        version,
      licenseUrl: row.license_url,
      score: 60,
      reason: 'תוצאה מחיפוש תמונות',
      verified: false,
    })
  }
  let n = 0
  const fetchNext = async () => {
    while (queue.length && n < limit) {
      signal.throwIfAborted()
      const { src, ...item } = queue.shift()
      let file
      try {
        file = await get(src, signal, 1300000, 4000)
      } catch {
        signal.throwIfAborted()
        continue
      }
      if (n >= limit || !looksLikeImage(file)) continue
      n++
      await onItem({ ...item, bytes: file.data, mime: file.mime })
    }
  }
  await Promise.all([fetchNext(), fetchNext()])
}

export async function searchImages({ query, signal, onItem, onStatus, limit = 6, angles = false }) {
  if (!query || limit <= 0) return
  const budget = AbortSignal.any([signal, AbortSignal.timeout(9500)])
  let n = 0
  try {
    await wikimedia({
      query,
      signal: budget,
      onStatus,
      limit,
      angles,
      onItem: async (item) => {
        if (budget.aborted) return
        n++
        await onItem(item)
      },
    })
  } catch {
    signal.throwIfAborted()
  }
  signal.throwIfAborted()
  if (n < Math.min(limit, angles ? 4 : 2))
    await openverse({ query, signal, onItem, onStatus, limit: limit - n })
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

// Commons can generate safe bitmap previews of engineering SVGs. Never
// include SVG text in studio markup. Drawings are references, not dimensions.
export async function searchDrawings({ query, signal, onItem, limit = 4 }) {
  const found = new Map()
  const target = norm(query)
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2)
  await Promise.allSettled(
    ['drawing', 'diagram', 'blueprint'].map(async (word) => {
      const pages = await api(
        'commons.wikimedia.org',
        {
          ...detail,
          iiurlwidth: '500',
          generator: 'search',
          gsrnamespace: '6',
          gsrsearch: query + ' ' + word,
          gsrlimit: '14',
        },
        signal
      )
      for (let p of pages) {
        const info = p.imageinfo?.[0]
        if (
          !info ||
          /search.engine|software|engines HQ|p.v diagram|chart|graph|logo|emblem|thermodynamic|wiring/i.test(
            p.title
          ) ||
          !/drawing|diagram|schematic|blueprint|cross[ -]?section|sectional|orthographic|technical plan|exploded|cutaway|zeichnung|sketch/i.test(
            p.title
          )
        )
          continue
        if (info.mime === 'image/svg+xml' && info.thumburl && /\.png$/i.test(info.thumburl))
          p = { ...p, imageinfo: [{ ...info, mime: 'image/png' }] }
        const item = photo(p, query, 1)
        if (!item || !item.src) continue
        const cleanTitle = norm(item.title)
        if (!cleanTitle.includes(target) && !words.every((w) => cleanTitle.includes(norm(w)))) continue
        found.set(item.url, { ...item, drawing: true, reason: 'שרטוט ייחוס · קנה המידה לא אומת' })
      }
    })
  )
  for (const { src, ...item } of [...found.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(limit, 4))) {
    signal.throwIfAborted()
    try {
      const file = await get(src, signal, 1300000)
      if (looksLikeImage(file)) await onItem({ ...item, mime: file.mime, bytes: file.data })
    } catch {
      signal.throwIfAborted()
    }
  }
}
