import { createHash } from 'node:crypto'
import { benchyOptions, thingi10k, nasa, featured } from './stl-catalogs.js'
import { github, commons } from './stl-search.js'
import { checkSTL, getBytes } from './stl-http.js'

const hebrew = {
  __proto__: null,
  בנצי: 'benchy',
  בנשי: 'benchy',
  באנצי: 'benchy',
  גג: 'roof',
  הגה: 'wheel',
  גוף: 'hull',
  סירה: 'boat',
  סירות: 'boat',
  סירת: 'boat',
  ספינה: 'ship',
  גוררת: 'tugboat',
  גלגל: 'wheel',
  אגרטל: 'vase',
  ואזה: 'vase',
  ואזות: 'vase',
  כד: 'vase',
  גרטל: 'vase',
  עציץ: 'planter',
  פרחים: 'flower',
  מחזיק: 'holder',
  מעמד: 'stand',
  טלפון: 'phone',
  לטלפון: 'phone',
  נייד: 'mobile',
  פלאפון: 'phone',
  רכב: 'car',
  לרכב: 'car',
  מכונית: 'car',
  מכוניות: 'car',
  מנוע: 'engine',
  קליפס: 'clip',
  תפס: 'clip',
  צינור: 'pipe',
  מחבר: 'connector',
  מתאם: 'adapter',
  דודג: 'dodge',
  נאון: 'neon',
  סוכך: 'visor',
  שמש: 'sun',
  עפרון: 'pencil',
  עפרונות: 'pencil',
  מחשב: 'computer',
  משטח: 'panel',
  בורג: 'screw',
  אום: 'nut',
  בובה: 'doll',
  כלב: 'dog',
  חתול: 'cat',
  דרקון: 'dragon',
  אריה: 'lion',
  פיל: 'elephant',
  צעצוע: 'toy',
  סוס: 'horse',
  שחמט: 'chess',
  פרש: 'knight',
  מלך: 'king',
  מלכה: 'queen',
  בית: 'house',
  גינה: 'garden',
  מכסה: 'lid',
  קופסה: 'box',
  קופסא: 'box',
  תיק: 'bag',
  וו: 'hook',
  כוס: 'cup',
  צלחת: 'plate',
  פנס: 'lantern',
  מנורה: 'lamp',
  אהיל: 'lampshade',
  רובוט: 'robot',
  מטוס: 'airplane',
  טיל: 'rocket',
  חללית: 'spacecraft',
  ירח: 'moon',
  מאדים: 'mars',
  אסטרואיד: 'asteroid',
  מקורי: 'original',
  המקורי: 'original',
  מקורית: 'original',
  המקורית: 'original',
  כיול: 'calibration',
}
const filler = new Set(
  'a an the and for of to me my please download find print printable printing stl file 3d existing model get search show make want i דגם מודל תלת ממד להדפסה לי מצא תמצא חפש תן את קובץ של עם אני רוצה'.split(
    ' '
  )
)
function words(text) {
  return (
    text
      .normalize('NFKD')
      .replace(/\p{Mark}/gu, '')
      .toLowerCase()
      .replace(/(?:3d[ _-]*)?benchie\b/g, 'benchy')
      .replace(/3d[ _-]*benchy/g, 'benchy')
      .replace(/['׳״]/g, '')
      .replace(/גלגל\s+שיניים/g, 'gear')
      .replace(/שח\s+מט/g, 'chess')
      .replace(/סירת\s+גוררת/g, 'tugboat')
      .replace(/tug[ -]+boat/g, 'tugboat')
      .match(/[a-z0-9\u05d0-\u05ea]+/g)
      ?.map((t) => hebrew[t] || t) || []
  )
}
function queryTerms(text) {
  return [...new Set(words(text).filter((t) => !filler.has(t)))].slice(0, 9)
}
function stem(t) {
  if (/^(?:boxes|watches|wrenches)$/.test(t)) return t.slice(0, -2)
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y'
  return t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t
}
const related = {
  __proto__: null,
  boat: ['tugboat', 'sailboat', 'ship'],
  tugboat: ['boat'],
  flower: ['floral', 'blossom'],
  vase: ['planter', 'flowerpot'],
  planter: ['vase', 'flowerpot', 'pot'],
  holder: ['stand', 'mount'],
  stand: ['holder', 'dock'],
  phone: ['smartphone', 'iphone', 'mobile'],
  car: ['automotive', 'vehicle'],
  gear: ['cog', 'sprocket'],
  lamp: ['lantern', 'lampshade'],
  box: ['container', 'case'],
}
// Avoid substring false positives such as “rocket” in “sprocket”.
function compound(word, term) {
  if (term.length < 3) return false
  if (word.startsWith(term) && /^\d+$/.test(word.slice(term.length))) return true
  return (
    word.endsWith(term) &&
    /^(smart|toy|fire|race|tug|sail|speed|space|air|mini|lowpoly|motor|i)$/.test(
      word.slice(0, -term.length)
    )
  )
}
const index = new WeakMap()
function termsOf(item) {
  let match = index.get(item)
  if (!match) {
    const title = words(item.title).map(stem)
    const file = item.name ? words(item.name).map(stem) : title
    const primary = [...new Set([...title, ...file])]
    const tags = words(item.tags || '').map(stem)
    match = { primary, title, file, tags }
    index.set(item, match)
  }
  return match
}
// An assembly title can be a perfect keyword match while the chosen file
// is only an axle or a lid. Prefer standalone designs and expose file names.
const components = new Set(
  'arm axle base bearing body bottom bracket chassis clip cover door engine fixture frame front handle head hinge hub insert joint left leg lid motor pin plate rear right roof screw shaft side spring stand tail top torso track wheel wing'.split(
    ' '
  )
)
function rank(item, terms) {
  const { primary, title, tags, file } = termsOf(item)
  let hits = 0,
    direct = 0,
    close = 0
  for (const token of terms) {
    const t = stem(token)
    if (primary.includes(t)) {
      hits++
      direct++
      continue
    }
    if (primary.some((x) => compound(x, t))) {
      hits++
      close++
      continue
    }
    if (tags.includes(t) || related[t]?.some((x) => primary.includes(x))) {
      hits++
      continue
    }
  }
  if (!hits || hits / terms.length < 0.5 || (hits < terms.length && !direct)) return
  const all = hits === terms.length
  const target = terms.map(stem)
  if (!all && !target.some((t) => primary.includes(t) && /[a-zא-ת]/.test(t))) return
  if (!all && target.some((t) => /^\d+$/.test(t) && !primary.includes(t))) return
  let score = all
    ? direct === hits
      ? 93 - Math.min(9, Math.floor(primary.length / 3))
      : direct + close === hits
        ? 83
        : direct
          ? 80
          : 69
    : Math.round(36 + (30 * hits) / terms.length)
  const byName = target.some((t) => file.some((w) => w === t || compound(w, t)))
  const assembly =
    item.collection && !file.some((t) => ['complete', 'whole', 'assembled', 'full'].includes(t))
  const part = assembly && file.some((t) => components.has(t) && !target.includes(t))
  const accessory = primary.some(
    (t) =>
      [
        'fan',
        'clip',
        'feeder',
        'keychain',
        'bowl',
        'fixture',
        'mirror',
        'mount',
        'track',
        'ornament',
        'holder',
        'stand',
        'cap',
        'pond',
        'screw',
      ].includes(t) && !target.includes(t)
  )
  // A component often contains the parent assembly name. It is not a
  // candidate for the whole motor, even if that name is the only keyword.
  const fragment =
    target.includes('engine') &&
    (assembly ||
      primary.some(
        (t) =>
          [
            'holder',
            'bracket',
            'mount',
            'support',
            'cam',
            'stand',
            'block',
            'crank',
            'cover',
            'mounting',
            'piston',
            'valve',
            'keychain',
            'gear',
          ].includes(t) && !target.includes(t)
      ))
  if (fragment) score = Math.min(47, score)
  else if (part) score = Math.min(62, score)
  else if (accessory && file.length > target.length) score = Math.min(68, score)
  else if (
    all &&
    target.length > 1 &&
    !target.every((t) => title.includes(t) || related[t]?.some((s) => title.includes(s))) &&
    !target.every((t) => file.includes(t) || related[t]?.some((s) => file.includes(s))) &&
    !target.includes('chess')
  )
    score = Math.min(76, score)
  else if (assembly && !byName) score = Math.min(74, score)
  else if (all && byName && item.single) score += 2
  const label =
    item.collection && item.group && item.name && !item.title.includes(item.name)
      ? item.title.slice(0, 80) + ' · ' + item.name
      : item.title
  return {
    ...item,
    title: label,
    partial: fragment || part,
    score,
    reason: part
      ? 'רכיב מתוך ערכה הכוללת כמה קבצים'
      : all
        ? direct === hits
          ? 'מילות החיפוש מופיעות בשם הדגם או הקובץ'
          : 'התאמה לשם או לתגיות הדגם'
        : 'התאמה חלקית לחיפוש',
  }
}
function candidates(list, terms) {
  const benchy = terms.includes('benchy')
  const target = benchy ? ['tugboat'] : terms
  const ranked = []
  for (const item of list) {
    const result = rank(item, target)
    if (!result) continue
    if (benchy) {
      if (result.score < 82) continue
      result.score = 59
      result.reason = 'סירת גוררת דומה, בעיצוב אחר'
    }
    ranked.push(result)
  }
  ranked.sort((a, b) => b.score - a.score)
  const seen = new Set()
  return ranked
    .filter((m) => {
      const id = m.group || m.url
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .slice(0, 8)
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
let original
async function download(item, signal) {
  const bytes =
    item.digest && item.digest === original?.digest
      ? original.bytes.slice()
      : await getBytes(item.download, signal)
  if (item.size && bytes.length !== item.size) throw Error('Unexpected file size')
  const digest = hash(bytes)
  if (item.digest && item.digest !== digest) throw Error('Unexpected revision')
  if (!item.format) checkSTL(bytes)
  if (item.digest && item.title === '#3DBenchy') original = { digest, bytes: Uint8Array.from(bytes) }
  return { bytes, digest }
}

function record(item, bytes) {
  const {
    title,
    source,
    url,
    author,
    license,
    licenseUrl,
    score,
    verified,
    exact,
    description,
    reason,
  } = item
  return {
    title: title.slice(0, 150),
    format: item.format,
    partial: item.partial,
    source,
    url,
    author: author.slice(0, 100),
    license,
    licenseUrl,
    score,
    verified,
    exact,
    description: description.slice(0, 300),
    reason,
    bytes,
  }
}

// The caller owns query sanitization and decides whether to act on a match.
// Provider failure only removes that source. Caller cancellation still rejects.
export async function searchSTLs({ query, signal, onItem, onStatus, route = {}, limit = 8 }) {
  signal?.throwIfAborted()
  const terms = queryTerms(String(query || '').slice(0, 120))
  const maximum = Number.isInteger(limit) ? Math.min(8, limit) : 8
  if (!terms.length || maximum <= 0) return
  const deadline = AbortSignal.timeout(23000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  const transfer = new AbortController()
  const network = AbortSignal.any([stop, transfer.signal])
  const status = (text) => {
    if (!network.aborted) onStatus?.(text)
  }
  const delivered = new Set()
  let bytesUsed = 0,
    attempts = 0,
    sink = Promise.resolve()
  async function deliver(item) {
    if (
      network.aborted ||
      attempts >= 12 ||
      (route.cadOnly && !item.format) ||
      (route.engineering && item.partial && item.score < 60)
    )
      return
    attempts++
    let value
    try {
      value = await download(item, network)
    } catch {
      if (item.exact) status('הקובץ המקורי אינו זמין כרגע')
      return
    }
    if (network.aborted || delivered.has(value.digest) || bytesUsed + value.bytes.length > 36_000_000)
      return
    delivered.add(value.digest)
    bytesUsed += value.bytes.length
    if (delivered.size >= maximum) transfer.abort()
    // Serialize callbacks even when several network responses finish together.
    sink = sink.then(() => (stop.aborted ? undefined : onItem(record(item, value.bytes))))
    await sink
  }
  const queue = [
    ...benchyOptions(terms),
    ...candidates(featured, terms).filter((m) => m.score >= 80),
  ].sort((a, b) => b.score - a.score)
  const first = queue[0]?.exact ? queue.shift() : null
  const pending = new Set(),
    represented = new Set()
  function source(name, get) {
    status('חיפוש ב־' + name)
    const task = get(network, terms, rank)
      .then((items) => {
        if (!network.aborted) queue.push(...candidates(items, terms))
        queue.sort((a, b) => b.score - a.score)
      })
      .catch(() => status(name + ' אינו זמין כרגע'))
      .finally(() => pending.delete(task))
    pending.add(task)
  }
  // Start the first strong match from each provider as soon as it arrives.
  // Hold weaker alternatives until slower catalogs have had a chance to reply.
  async function worker() {
    while (!network.aborted && attempts < 12) {
      if (!pending.size && !queue.length) return
      const next = pending.size
        ? queue.findIndex((item) => item.score >= 80 && !represented.has(item.source))
        : 0
      if (next === -1) {
        await Promise.race(pending)
        continue
      }
      const [item] = queue.splice(next, 1)
      represented.add(item.source)
      await deliver(item)
    }
  }
  try {
    if (!first || maximum > 1) source('Thingi10K', thingi10k)
    if (!terms.includes('benchy')) {
      source('NASA', nasa)
      source('GitHub', github)
      source('Wikimedia Commons', commons)
    }
    if (first) {
      status('אימות הדגם המקורי של Creative Tools')
      await deliver(first)
    }
    if (!first || maximum > 1) await Promise.all(Array.from({ length: Math.min(3, maximum) }, worker))
    signal?.throwIfAborted()
    if (deadline.aborted) onStatus?.('החיפוש הסתיים עם התוצאות שהתקבלו בזמן')
  } finally {
    transfer.abort()
  }
}
