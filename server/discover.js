import { digest } from './assets.js'
import { inspectBase, MAX_BASE_BYTES } from './base.js'
import { judgeMatches } from './intent.js'
import { searchSTLs } from './stl-sources.js'
import { searchImages, searchMuseum } from './references.js'

// A manual choice cancels only outstanding lookups. The design job stays
// alive with its original request, the chosen mesh, and all previous votes.
export async function discover(
  { id, route, body, assets, ctrl, emit },
  {
    sources = [searchSTLs, searchMuseum],
    photos = searchImages,
    inspect = inspectBase,
    judge = judgeMatches,
  } = {}
) {
  const stop = new AbortController()
  const signal = AbortSignal.any([ctrl.signal, stop.signal])
  const explicitImages = ['images', 'inspiration'].includes(route.mode)
  let picked,
    cache,
    used = 0,
    total = 0,
    skipped = 0
  const seen = new Set()
  function stage(stage, label) {
    if (!signal.aborted) {
      assets.set(id, { stage, label, skipped })
      emit({ stage, label })
    }
  }
  assets.set(id, {
    mode: route.mode,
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
  async function collect(kind) {
    const isMesh = kind === 'stl',
      query = isMesh ? route.query : route.visualQuery || route.query
    const phase = isMesh ? 'searching' : 'images'
    const timeout = AbortSignal.timeout(isMesh ? 24500 : 16000)
    const scope = AbortSignal.any([signal, timeout])
    if (signal.aborted || !query) return
    stage(
      phase,
      isMesh
        ? 'חיפוש קובצי STL · ' + query
        : explicitImages
          ? 'מחפש תמונות · ' + query
          : 'אין התאמה טובה ב־STL · מחפש תמונות של ' + query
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
      const key = digest(raw.bytes)
      if (seen.has(key)) return
      seen.add(key)
      used += raw.bytes.length
      let built
      if (isMesh) {
        onStatus('בודק את הגאומטריה · ' + String(raw.title).slice(0, 75))
        try {
          built = await inspect(raw.bytes, scope, { allowAssembly: true })
        } catch {
          skipped++
          return
        }
      }
      if (scope.aborted || total >= 12) return
      const item = assets.add(
        id,
        {
          ...raw,
          kind,
          editable: isMesh && built.editable,
          shells: built?.shells,
          reason: built?.reason || raw.reason,
          size: built?.size,
          triangles: built?.triangles,
        },
        raw.bytes,
        built?.thumb || raw.bytes,
        built ? 'image/png' : raw.mime
      )
      if (!item) return
      total++
      if (isMesh && (!cache || item.score > cache.score))
        cache = { id: item.id, score: item.score, built }
      onStatus((isMesh ? 'נמצא דגם · ' : 'נמצאה תמונה · ') + item.title)
    }
    await Promise.allSettled(
      (isMesh ? sources : [photos]).map(async (search) =>
        search({
          query,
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
    if (!items.some((i) => i.exact && i.score === 100 && i.verified)) {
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
            route.exact && kind === 'stl' && !item.exact && item.score < 65 ? Math.min(score, 55) : score
          assets.rate(id, item.id, rating, item.shells > 1 ? item.reason : reason || item.reason, view)
        }
      } catch {
        if (signal.aborted) return
      }
    }
    const threshold = kind === 'image' ? 65 : route.exact ? 92 : route.mode === 'hybrid' ? 70 : 80
    return list().find((i) => i.support > 0 || i.score >= threshold)
  }
  try {
    let chosen
    if (!explicitImages) {
      await collect('stl')
      chosen = await best('stl')
    }
    if (!signal.aborted && !chosen) {
      await collect('image')
      chosen = await best('image')
    }
    ctrl.signal.throwIfAborted()
    const selected = picked || chosen?.id
    const resource = selected && assets.resource(id, selected, true)
    const label = resource
      ? (picked ? 'בחרתם · ' : 'ההתאמה המובילה · ') + resource.item.title
      : total
        ? 'אפשר לבחור חלופה או לדייק את החיפוש'
        : 'לא נמצאו קבצים מתאימים'
    assets.set(id, {
      stage: resource ? 'selected' : 'empty',
      selected: resource?.item.id || null,
      label,
      skipped,
    })
    return {
      resource,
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
