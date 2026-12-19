import index from './engineering-index.json' with { type: 'json' }
import library from './freecad-index.json' with { type: 'json' }
import { fileLabel, githubFile } from './stl-catalogs.js'
import { checkSTL, getBytes } from './stl-http.js'
import { digest } from './assets.js'
import { MAX_BASE_BYTES } from './base.js'

export function formatOf(path) {
  if (/\.st(e)?p$/i.test(path)) return 'STEP'
  if (/\.ig(e)?s$/i.test(path)) return 'IGES'
}
const terms = (s) =>
  s
    .toLowerCase()
    .replace(/crank[ -]shaft/g, 'crankshaft')
    .replace(/centre/g, 'center')
    .replace(
      /\b(?:four|six|eight)[ -]cylinder/g,
      (s) => ({ f: '4', s: '6', e: '8' })[s[0]] + ' cylinder'
    )
    .replace(
      /\b(?:cylinders|bearings|screws|pistons|washers|mounts|gears|bolts|motors|wheels|engines|parts)\b/g,
      (w) => w.slice(0, -1)
    )
    .replace(
      /\b(?:full|existing|complete|3d|a|the|model|assembled|assembly|part|cad|stp|step|iges|igs|stl|files?|of|for|and|with|blueprints?|drawings?)\b/g,
      ' '
    )
    .match(/[a-z0-9]+/g) || []
const paths = library.paths.map((path) => ({
  path,
  tokens: new Set(terms(path)),
  name: new Set(terms(fileLabel(path))),
}))
export function catalogMatches(query) {
  const wanted = terms(query)
  if (!wanted.length) return []
  const results = []
  const whole =
    wanted.includes('engine') &&
    !wanted.some((t) =>
      /^(?:block|rod|pin|crankshaft|bearing|piston|manifold|mount|cover|cap|pan|valve|head|sump|camshaft|filter|filler|neck)$/.test(
        t
      )
    )
  for (const item of index) {
    const words = new Set(terms(item.tags))
    if (!wanted.every((t) => words.has(t))) continue
    if (
      item.role === 'part' &&
      !whole &&
      ((item.title.includes('Bearing') && !wanted.includes('bearing')) ||
        (item.title.includes('Rod') && !wanted.some((t) => ['rod', 'pin', 'cap'].includes(t))) ||
        (item.title.includes('Cap') && !wanted.includes('cap')))
    )
      continue
    const sourceOnly = ['project', 'drawing'].includes(item.role)
    const sub = item.role === 'subassembly'
    if (whole && item.role === 'part' && !item.title.includes('Engine Block')) continue
    if (
      whole &&
      (item.role === 'part' || sub) &&
      wanted.every((t) => ['engine', 'car', 'automotive', 'internal', 'combustion'].includes(t))
    )
      continue
    if (
      !whole &&
      item.role === 'engine' &&
      !wanted.some((t) => ['steam', 'radial', 'aircraft'].includes(t))
    )
      continue
    if (!whole && sub && !wanted.some((t) => ['honda', 'b16a1', 'civic', 'crx', '4', 'i4'].includes(t)))
      continue
    if (!whole && sourceOnly && !wanted.some((t) => terms(item.title).includes(t))) continue
    if (sourceOnly && item.role === 'drawing' && words.has('pin') && !wanted.includes('pin')) continue
    const primary = terms(item.title)
    const exact = whole
      ? item.role === 'engine'
      : item.role === 'part' &&
        wanted.some((t) => primary.includes(t) || t === 'crankshaft' || t === 'connecting')
    const score =
      whole && !sourceOnly && (sub || item.role === 'part')
        ? 54
        : item.role === 'engine'
          ? item.tags.includes('car')
            ? 99
            : wanted.length > 1
              ? 98
              : 94
          : sub
            ? 84
            : 92 + Math.min(6, wanted.filter((t) => primary.includes(t)).length * 2)
    results.push({
      ...item,
      exact,
      score,
      sourceOnly,
      source: 'GitHub',
      ...githubFile(item.repo, item.revision, item.path),
    })
  }
  if (!whole) {
    const hits = []
    for (const { path, tokens, name } of paths) {
      if (
        !wanted.every(
          (t) => tokens.has(t) || [...tokens].some((x) => /^m\d+$/.test(t) && x.startsWith(t + 'x'))
        )
      )
        continue
      const direct = wanted.filter((t) => name.has(t)).length
      const score = Math.min(
        96,
        70 + Math.round((22 * direct) / wanted.length) + (formatOf(path) ? 4 : 0)
      )
      hits.push({ path, score })
    }
    for (const { path, score } of hits.sort((a, b) => b.score - a.score).slice(0, 5))
      results.push({
        path,
        score,
        title: fileLabel(path).replace(/\.(?:step|stp|igs|iges)$/i, ''),
        role: 'part',
        source: 'FreeCAD Library',
        repo: library.repo,
        license: 'CC BY 3.0',
        author: 'FreeCAD Library · יוצר בהיסטוריית הקובץ',
        ...githubFile(library.repo, library.revision, path),
      })
  }
  return results.sort((a, b) => b.score - a.score)
}
// Cache only immutable public catalog files and successfully inspected meshes.
// This never holds user inputs, task IDs, votes or active abort signals.
const recent = new Map()
function reuse(file) {
  const hit = recent.get(file.url)
  if (hit && hit.expires > Date.now()) return hit
  recent.delete(file.url)
}
function remember(file, bytes, mesh) {
  const weight = bytes.length + mesh.bytes.length + mesh.thumb.length + mesh.sheet.length
  recent.delete(file.url)
  let total = weight
  for (const hit of recent.values()) total += hit.weight
  for (const [key, hit] of recent) {
    if (total <= 60000000 && recent.size < 20) break
    recent.delete(key)
    total -= hit.weight
  }
  recent.set(file.url, { weight, bytes, mesh, expires: Date.now() + 600000 })
}
export async function searchEngineering({ query, signal, onStatus, onItem, onSource, limit, route }) {
  const matches = catalogMatches(query)
  const only = route.drawingsOnly
  const files = []
  for (const item of matches) {
    const format = formatOf(item.path)
    if (item.sourceOnly || only) {
      if (item.role === 'drawing' || (!only && item.sourceOnly))
        onSource?.({
          url: item.url,
          title: item.title,
          site: 'GitHub',
          type: item.role === 'drawing' ? 'PDF' : item.path.split('.').at(-1).toUpperCase(),
          score: item.score,
        })
    } else if (!route.cadOnly || format) files.push({ ...item, format })
  }
  if (!files.length) return
  onStatus('בודק קבצים בספריות ההנדסה · ' + query)
  let n = 0
  async function worker() {
    while (files.length && n < Math.min(limit, 4)) {
      signal.throwIfAborted()
      const file = files.shift()
      const { title, source, url, license, format, score, exact, repo, role } = file
      try {
        const hit = reuse(file)
        const bytes = hit?.bytes || (await getBytes(file.download, signal, MAX_BASE_BYTES))
        if ((file.size && file.size !== bytes.length) || (file.digest && digest(bytes) !== file.digest))
          throw Error('Source mismatch')
        if (!format) checkSTL(bytes)
        if (n >= Math.min(limit, 4)) return
        n++
        const mesh = await onItem({
          cached: hit?.mesh,
          title,
          source,
          url,
          license: license || 'זכויות שימוש לא צוינו',
          format,
          score,
          exact,
          partial: score < 65,
          verified: !!file.digest,
          author: file.author || repo.split('/')[0],
          licenseUrl: license ? 'https://github.com/' + repo : '',
          reason:
            role === 'subassembly'
              ? 'תת־מכלול · בדקו אילו חלקים כלולים'
              : role === 'engine'
                ? 'מכלול מנוע'
                : 'רכיב מהקטלוג',
          bytes,
        })
        if (!hit && mesh?.bytes && mesh.thumb && mesh.sheet && !signal.aborted)
          remember(file, bytes, mesh)
      } catch {
        signal.throwIfAborted()
        onSource?.({ url, title, site: source, type: format || 'STL', score })
      }
    }
  }
  await Promise.all([worker(), worker()])
}
