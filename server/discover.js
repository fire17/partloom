import { searchPublicPages } from './public-search.js'
import { searchEngineering } from './engineering.js'
import { preferences, partNumber } from './engineering-query.js'
import { digest } from './assets.js'
import { inspectBase, MAX_BASE_BYTES } from './base.js'
import { judgeMatches } from './intent.js'
import { searchSTLs } from './stl-sources.js'
import { searchImages, searchMuseum, searchDrawings } from './references.js'

// A manual choice cancels only outstanding lookups. The design job stays
// alive with its original request, the chosen mesh, and all previous votes.
export async function discover(
  { id, route, body, assets, ctrl, emit },
  {
    sources,
    pages = sources ? null : searchPublicPages,
    drawings = sources ? null : searchDrawings,
    photos = searchImages,
    inspect = inspectBase,
    judge = judgeMatches,
  } = {}
) {
  route = { ...preferences(body, route.query), ...route }
  sources ??= [searchEngineering, searchSTLs, searchMuseum]
  const stop = new AbortController()
  const signal = AbortSignal.any([ctrl.signal, stop.signal])
  const explicitImages = ['images', 'inspiration'].includes(route.mode)
  let picked,
    cache,
    used = 0,
    total = 0,
    skipped = 0
  const seen = new Set()
  const links = new Map()
  const onSource = (entry) => {
    if (signal.aborted || !entry?.url) return
    const modelId = entry.url.match(
      /(?:printables.com|makerworld.com)\/(?:[a-z-]+\/)?models?\/(\d+)/i
    )?.[1]
    const key = modelId ? entry.site + '/' + modelId : entry.url
    if ((links.get(key)?.score ?? -1) >= entry.score) return
    links.set(key, entry)
    const sorted = [...links.values()].sort((a, b) => b.score - a.score)
    // Keep space for distinct sources and both models and drawings.
    const shown = sorted
      .filter(
        (x, i) => sorted.slice(0, i).filter((y) => x.site === y.site && x.type === y.type).length < 3
      )
      .slice(0, 10)
    assets.set(id, { links: shown })
  }
  function stage(stage, label) {
    if (!signal.aborted) {
      assets.set(id, { stage, label, skipped })
      emit({ stage, label })
    }
  }
  assets.set(id, {
    mode: route.mode,
    links: [],
    engineering: route.engineering && !explicitImages,
    query: route.query,
    selected: null,
    stage: explicitImages ? 'images' : 'searching',
  })
  ctrl.pick = (itemId) => {
    if (signal.aborted || !assets.items(id).some((x) => x.id === itemId)) return false
    picked = itemId
    stop.abort()
    return true
  }
  async function collect(type) {
    const isMesh = type === 'stl',
      isDrawing = type === 'drawing',
      kind = isMesh ? 'stl' : 'image',
      query =
        isMesh || isDrawing || (route.engineering && !explicitImages)
          ? route.query
          : route.visualQuery || route.query
    const phase = isMesh ? 'searching' : 'images'
    const meshBudget = route.engineering || route.cadOnly ? 75000 : 30000
    const timeout = AbortSignal.timeout(isMesh ? meshBudget : isDrawing ? 8500 : 16000)
    const scope = AbortSignal.any([signal, timeout])
    if (signal.aborted || !query) return
    stage(
      phase,
      isMesh
        ? 'חיפוש קובצי STL ו־CAD · ' + query
        : isDrawing
          ? 'מחפש שרטוטים טכניים · ' + query
          : explicitImages
            ? 'מחפש תמונות · ' + query
            : 'מחפש תמונות ייחוס של ' + query
    )
    const onStatus = (label) => {
      if (!scope.aborted) stage(phase, label)
    }
    const onItem = async (raw) => {
      if (
        scope.aborted ||
        !raw.bytes?.length ||
        raw.bytes.length > (isMesh ? MAX_BASE_BYTES : 1300000) ||
        used + raw.bytes.length > 52000000 ||
        total >= 12
      )
        return
      if (isMesh && route.cadOnly && !raw.format) return
      if (isMesh && route.engineering && total >= 5 && !raw.format) return
      const key = digest(raw.bytes)
      if (seen.has(key)) return
      seen.add(key)
      used += raw.bytes.length
      let built
      if (isMesh) {
        onStatus('בודק את הגאומטריה · ' + String(raw.title).slice(0, 75))
        try {
          if (raw.format && !raw.cached)
            onStatus('המרת ' + raw.format + ' לתצוגה · ' + raw.title.slice(0, 70))
          built =
            raw.cached || (await inspect(raw.bytes, scope, { allowAssembly: true, format: raw.format }))
          if (raw.format) {
            if (used + built.bytes.length > 52000000) throw Error('Preview budget exceeded')
            used += built.bytes.length
          }
        } catch {
          if (raw.format && !scope.aborted && raw.url?.startsWith('https://github.com/'))
            onSource({
              url: raw.url,
              title: raw.title,
              type: raw.format,
              site: 'GitHub',
              score: raw.score || 70,
            })
          skipped++
          return
        }
      }
      if (scope.aborted || total >= 12) return
      if (!isMesh && route.engineering && !explicitImages && !raw.drawing) {
        // Avoid car portraits masquerading as a specific clip or door handle.
        const target = route.query.toLowerCase()
        const title = raw.title.toLowerCase().replace(/[-_]/g, ' ')
        const required = target.match(
          /\b(?:cap|handle|clip|bracket|holder|lamp|headlight|fender|bumper|mount|knob|grille|mirror|filter|cover|switch|housing|panel|trim)\b/g
        )
        if (required && !required.every((w) => title.includes(w))) return
        const words = target.split(/\s+/).filter((t) => t.length > 1 && !/^(?:19|20)\d{2}$/.test(t))
        const simplified = title.replace(/[^a-z0-9]/g, '')
        if (words.some((w) => !simplified.includes(w.replace(/[^a-z0-9]/g, '')))) return
      }
      const item = assets.add(
        id,
        {
          ...raw,
          kind,
          editable: isMesh && built.editable,
          shells: built?.shells,
          components: built?.components,
          referenceOnly: built?.referenceOnly,
          reason: built?.reason || raw.reason,
          size: built?.size,
          triangles: built?.triangles,
        },
        raw.format ? built.bytes : raw.bytes,
        built?.thumb || raw.bytes,
        built ? 'image/png' : raw.mime,
        raw.format ? raw.bytes : undefined
      )
      if (!item) return
      total++
      if (isMesh && (!cache || item.score > cache.score))
        cache = { id: item.id, score: item.score, built }
      onStatus((isMesh ? 'נמצא דגם · ' : raw.drawing ? 'נמצא שרטוט · ' : 'נמצאה תמונה · ') + item.title)
      return built
    }
    await Promise.allSettled(
      (isMesh ? sources : isDrawing ? [drawings] : [photos]).map(async (search) =>
        search({
          query,
          route,
          onSource,
          signal: scope,
          onItem,
          onStatus,
          angles: route.mode === 'inspiration',
          limit: Math.min(route.mode === 'inspiration' ? 8 : 6, 12 - total),
        })
      )
    )
    if (timeout.aborted) stage(phase, 'זמן החיפוש הסתיים · מסדר את התוצאות שהתקבלו')
  }
  async function best(kind) {
    const list = () =>
      assets
        .items(id)
        .filter(
          (i) =>
            i.kind === kind &&
            i.support >= 0 &&
            !(kind === 'stl' && route.mode === 'hybrid' && !i.editable)
        )
    const items = list()
    if (!items.length || signal.aborted) return
    if (!items.some((i) => i.exact && i.score >= 94 && i.verified && (!route.preferCAD || i.format))) {
      stage(
        'ranking',
        kind === 'stl' ? 'משווה את צורת הדגמים לבקשה' : 'בודק אילו תמונות מראות את הצורה שביקשתם'
      )
      const candidates = items.slice(0, 8).map((item) => {
        const { data, mime } = assets.resource(id, item.id)
        return { ...item, data, mime }
      })
      try {
        const scores = await judge({ signal, body, route, items: candidates })
        if (signal.aborted) return
        const checked = new Set()
        for (const { index, score, reason, view } of scores) {
          if (
            !Number.isInteger(index) ||
            !candidates[index] ||
            checked.has(index) ||
            !Number.isFinite(score)
          )
            continue
          checked.add(index)
          const item = candidates[index]
          // Component files cannot silently replace a requested benchmark.
          const rating =
            kind === 'stl' && (item.partial || (route.exact && !item.exact && item.score < 65))
              ? Math.min(score, 55)
              : score
          assets.rate(id, item.id, rating, item.shells > 1 ? item.reason : reason || item.reason, view)
        }
      } catch {
        if (signal.aborted) return
      }
    }
    const threshold = kind === 'image' ? 65 : route.exact ? 92 : route.mode === 'hybrid' ? 70 : 80
    const valid = list().filter((i) => i.support > 0 || (!i.partial && i.score >= threshold))
    return (
      valid.find((i) => i.support > 0) || (route.preferCAD && valid.find((i) => i.format)) || valid[0]
    )
  }
  try {
    let chosen, pendingPages
    function research() {
      if (!pages || pendingPages || signal.aborted) return
      const web = AbortSignal.any([signal, AbortSignal.timeout(18000)])
      pendingPages = Promise.resolve()
        .then(() =>
          pages({
            route,
            signal: web,
            onSource,
            onStatus: (label) => {
              if (!web.aborted) stage('searching', label)
            },
          })
        )
        .catch(() => {
          if (!signal.aborted && !links.size) assets.set(id, { webUnavailable: true })
        })
    }
    if (!explicitImages) {
      if (route.part) {
        const ref = partNumber(route.query)?.reference
        if (ref)
          onSource({
            title: [
              ref.vehicle.make,
              ref.vehicle.model,
              ref.nameHe,
              ref.originalOeNumber,
              ref.reissueOeNumber,
            ]
              .filter(Boolean)
              .join(' · '),
            type: 'קטלוג',
            score: 100,
            site: ref.sourceId === 'toyota-gr' ? 'Toyota GR' : 'Auveco',
            url:
              ref.sourceId === 'toyota-gr'
                ? 'https://toyotagazooracing.com/-/media/TMC/tgr/global/contents/gr/heritage/pdf/2025/A70Supra_en.pdf#page=2'
                : 'https://www.auveco.com/toyota-cowl-pnl-luggage-comp-retainer-16mm-hd-dia-19552',
          })
      }
      if (route.engineering) research()
      if (route.drawingsOnly) {
        if (!signal.aborted)
          await searchEngineering({
            query: route.query,
            route,
            signal,
            onSource,
            onStatus: () => {},
            limit: 0,
          })
      } else {
        await collect('stl')
        chosen = await best('stl')
      }
      if (!chosen) research()
      if (
        drawings &&
        route.engineering &&
        (!chosen || route.drawings) &&
        !route.part &&
        !route.cadOnly &&
        !signal.aborted
      ) {
        await collect('drawing')
      }
    }
    if (
      !signal.aborted &&
      !chosen &&
      ((!route.part && !route.cadOnly) || explicitImages) &&
      (!route.drawingsOnly || explicitImages)
    ) {
      if (!assets.items(id).some((i) => i.drawing)) await collect('image')
      chosen = await best('image')
    }
    if (pendingPages && (!chosen || chosen.kind === 'image') && !signal.aborted) await pendingPages
    if (!signal.aborted && chosen && pendingPages && !links.size && route.engineering)
      await Promise.race([pendingPages, new Promise((resolve) => setTimeout(resolve, 1800))])
    ctrl.signal.throwIfAborted()
    if (
      !explicitImages &&
      route.mode === 'search' &&
      route.engineering &&
      chosen?.kind === 'image' &&
      assets.items(id).some((x) => x.kind === 'stl')
    )
      chosen = undefined
    const selected = picked || chosen?.id
    const resource = selected && assets.resource(id, selected, true)
    const label = resource
      ? (picked ? 'בחרתם · ' : 'ההתאמה המובילה · ') + resource.item.title
      : links.size
        ? 'מקורות לעיון'
        : total
          ? 'אפשר לבחור חלופה או לדייק את החיפוש'
          : 'לא נמצאו קבצים מתאימים'
    assets.set(id, {
      stage: resource || links.size ? 'selected' : 'empty',
      selected: resource?.item.id || null,
      label,
      skipped,
    })
    return {
      resource,
      drawingsOnly: route.drawingsOnly,
      links: links.size,
      engineering: route.engineering,
      picked: !!picked,
      built: cache && cache.id === selected ? cache.built : undefined,
    }
  } finally {
    delete ctrl.pick
    stop.abort()
    if (ctrl.signal.aborted && assets.current(id))
      assets.set(id, { stage: 'stopped', label: 'החיפוש נעצר' })
  }
}

export function baseProgram(title, size = []) {
  const max = Math.max(...size) < 10 && size.length ? 10000 : 500
  const label = 'דגם המקור · קנה מידה באחוזים'
  return {
    title,
    count: 1,
    operations: [
      { label, code: 'const scale = param("scale", 100, 1, ' + max + ', 1) / 100;\nadd(base(scale));' },
    ],
    values: {},
    params: [{ name: 'scale', value: 100, min: 1, max, step: 1 }],
    reply: 'הדגם המקורי פתוח בסטודיו. אפשר לבקש שינוי כאן או לערוך את קנה המידה בקוד.',
  }
}
