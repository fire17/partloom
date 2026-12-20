import { referenceIntent } from '../shared/reference-intent.js'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { assetInfo } from './assets.js'
import { inspectBase } from './base.js'
import { discover, baseProgram } from './discover.js'
import { routeIntent } from './intent.js'

const photoKey = (index) => (index ? 'image' + (index + 1) : 'image')

// Resolve a source once per turn. A follow-up should never need the network
// to reacquire its base, even after a newer upload replaces the original URL.
export async function resolveDesign(input, deps = {}) {
  let {
    id,
    parent,
    ctrl,
    assets,
    emit,
    body,
    previous,
    context = [],
    images = [],
    priorImages = [],
    strategy,
    sourceTask,
    choice,
    upload,
    program,
    recheck,
    previousSheet,
    reset,
    preview,
    scale = 100,
    turn,
  } = input
  const { signal } = ctrl
  // Cached clients may attach the previous selection even on a new subject.
  const video = input.video && !program && !recheck
  const visual = video || (!program && !recheck && referenceIntent(body, strategy, !!images.length))
  let selected = sourceTask && assets.resource(sourceTask, choice, true)
  if (video || (visual && selected?.item.kind !== 'image')) {
    sourceTask = selected = undefined
  }
  if (sourceTask && !selected) throw Error('Selection is gone')
  const current = previous || upload
  const explicit = program || recheck || (!strategy && !visual)
  if (!explicit && !video)
    emit({ stage: 'routing', label: current ? 'בודק את הבקשה ביחס לדגם הפתוח' : 'בודק מה מתאים לבקשה' })
  const route = video
    ? {
        mode:
          current && (strategy === 'edit' || (strategy === 'auto' && !input.youtube))
            ? 'edit'
            : 'create',
      }
    : selected
      ? { mode: strategy === 'hybrid' ? 'hybrid' : 'search' }
      : explicit
        ? { mode: 'edit' }
        : await routeIntent({ body, strategy, current, context, images, signal }, deps.classify)
  signal.throwIfAborted()
  if (route.mode !== 'edit') {
    if (parent || (turn && visual)) reset()
    previous = previousSheet = undefined
    if (parent || !turn || visual) context = []
  } else if (parent) {
    assets.inherit(parent, id)
    if (!images.length) images = priorImages
  }
  let match = selected ? { resource: selected, picked: true } : null
  if (!match && ['search', 'images', 'auto', 'hybrid', 'inspiration'].includes(route.mode)) {
    if (!route.query)
      return {
        reply: ['images', 'inspiration'].includes(route.mode)
          ? 'לא זוהה נושא בטוח לחיפוש תמונות. נסו שם קצר של החפץ או היצירה, בלי קישור או פרטים אישיים.'
          : 'כתבו את שם הדגם או החפץ בלבד, בלי קישור או פרטים אישיים.',
        label: 'מה לחפש?',
      }
    match = await discover({ id, route, body, assets, ctrl, emit }, deps)
  }
  signal.throwIfAborted()
  let raw = match?.resource
  const isImage = raw?.item.kind === 'image'
  if (match && !match.picked) {
    if (match.drawingsOnly && !['images', 'inspiration'].includes(route.mode)) {
      const drawings = assets.items(id).filter((i) => i.drawing).length
      return {
        label: 'שרטוטים ומקורות',
        reply:
          drawings || match.links
            ? 'מוצגים שרטוטים ומקורות לעיון. יש לבדוק קנה מידה ומידות מול המקור.'
            : 'לא נמצא שרטוט מתאים. נסו לציין דגם מדויק, דור או מק״ט.',
      }
    }
    if (
      route.mode === 'images' ||
      (route.mode === 'inspiration' && !isImage) ||
      (route.mode === 'search' && (!raw || isImage)) ||
      (route.exact && (!raw || isImage) && route.mode !== 'inspiration')
    ) {
      const results = assets.items(id)
      const count = results.filter((i) => i.kind === 'image').length
      if (match.links || (match.engineering && !['images', 'inspiration'].includes(route.mode))) {
        const files = results.some((i) => i.kind === 'stl')
        return {
          label: match.links ? 'קבצים ומקורות' : 'תוצאות לפי התאמה',
          reply: [
            files ? 'נמצאו קבצים שדורשים בחירה ידנית.' : 'לא נמצא קובץ תלת־ממד תואם לפתיחה אוטומטית.',
            match.links ? 'אפשר לפתוח את דפי המקור בתוצאות ולבדוק את הקבצים והרישיון.' : '',
            count ? 'התמונות והשרטוטים מיועדים לייחוס בלבד.' : '',
            match.engineering
              ? 'לחלק רכב כדאי לציין יצרן, דגם, שנתון, צד או מק״ט. התאמה לרכב לא אומתה.'
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        }
      }
      return {
        label: count ? 'תמונות לבחירה' : 'החיפוש הסתיים',
        reply:
          (route.mode === 'inspiration'
            ? count
              ? 'לא נמצאה התאמה ברורה לבנייה אוטומטית. '
              : 'חיפוש התמונות לא החזיר תמונות מתאימות. לא נבנה דגם. '
            : route.mode === 'images'
              ? ''
              : 'לא נמצא קובץ STL או CAD מתאים במקורות שנבדקו. ') +
          (count
            ? 'מוצגות ' + count + ' תמונות. בחרו תמונה כבסיס לבנייה או נסו חיפוש אחר.'
            : route.mode === 'inspiration'
              ? 'נסו שם אחר או צרפו תמונה.'
              : route.mode === 'images'
                ? 'לא נמצאו תמונות מתאימות. נסו שם אחר.'
                : 'אפשר לנסות שם אחר, לצרף קובץ או לבקש לבנות מאפס.'),
      }
    }
  }
  if (route.mode === 'edit' && upload && !parent) {
    const { bytes, title } = upload
    raw = { data: bytes, item: assetInfo({ kind: 'stl', title, source: 'הסטודיו שלי', editable: true }) }
  }
  if (raw && !isImage) {
    emit({ stage: 'sourcing', label: 'טוען את הגאומטריה המקורית · ' + raw.item.title })
    const built =
      match?.built ||
      (await (deps.inspect || inspectBase)(raw.data, signal, {
        allowAssembly: !!match,
        referenceOnly: raw.item.referenceOnly,
      }))
    signal.throwIfAborted()
    const source = {
      ...raw.item,
      discoveryId: match ? sourceTask || id : undefined,
      size: built.size,
      triangles: built.triangles,
      editable: built.editable,
      shells: built.shells,
    }
    const key = assets.store(raw.data, built.thumb, 'image/png')
    assets.remember(id, 'stl', key, { ...source, anchors: built.anchors })
    if (source.format && sourceTask) {
      const original = assets.input(sourceTask, 'cad:' + source.id)
      if (original)
        assets.remember(
          id,
          'cad:' + source.id,
          assets.store(original.bytes, original.bytes, original.mime),
          original.info
        )
    }
    previous = baseProgram(source.title, source.size)
    if (built.editable === false || !['hybrid', 'edit'].includes(route.mode)) {
      const plan = previous
      if (!built.editable)
        plan.reply = built.reason || 'הרכבה לתצוגה ולהורדה. עריכה מחייבת גוף מחובר אחד.'
      if (source.format)
        plan.reply =
          'קובץ ' +
          source.format +
          ' פתוח בסטודיו' +
          (source.components ? ' · ' + source.components + ' רכיבים' : '') +
          '. המקור זמין להורדה בתוצאות. ' +
          (built.editable ? 'אפשר לערוך את הרשת שהומרה.' : plan.reply)
      if (source.license?.includes('-NC')) plan.reply += ' רישיון לשימוש לא מסחרי בלבד.'
      if (source.license === 'זכויות שימוש לא צוינו') plan.reply += ' אין אישור לשימוש מסחרי.'
      return {
        source,
        result: {
          plan,
          built: { ...built, params: plan.params },
          reports: [],
          sheets: [{ pass: 1, png: built.sheet }],
          sourced: true,
        },
      }
    }
    if (sourceTask)
      context = [
        ...context,
        {
          note: 'An explicit selection in the visible ranked results chose this exact STL. Any ordinal description refers to the chosen mesh. It is already loaded. Apply only the requested edits.',
        },
      ]
    previousSheet = built.sheet
    if (match && preview) {
      preview(await promisify(gzip)(built.bytes, { level: 1 }))
      signal.throwIfAborted()
      emit({
        stage: 'sourcing',
        title: source.title,
        label: 'מכין את דגם המקור לעריכה · ' + source.title,
      })
    }
  } else if (isImage) {
    const views = [raw]
    if (route.mode === 'inspiration' && !match.picked) {
      const angles = new Set([raw.item.view])
      for (const item of assets.items(id)) {
        if (views.length >= 4) break
        if (
          item.id === raw.item.id ||
          item.kind !== 'image' ||
          item.support < 0 ||
          item.score < 72 ||
          item.view === 'other'
        )
          continue
        if (item.view && angles.has(item.view)) continue
        const next = assets.resource(id, item.id, true)
        if (!next) continue
        views.push(next)
        angles.add(item.view)
      }
    }
    for (const [i, view] of views.entries())
      assets.remember(id, photoKey(i), view.digest, { ...view.item, discoveryId: sourceTask || id })
    if (!sourceTask) assets.set(id, { references: views.map((v) => v.item.id) })
    if (match.picked) body = 'השתמש בתמונה שנבחרה כייחוס ליצירת דגם תלת ממדי. הבקשה המקורית: ' + body
  }
  const base = assets.input(id)
  const web = []
  for (let i = 0; i < 4; i++) {
    const photo = assets.input(id, photoKey(i))
    if (!photo) break
    web.push(photo)
  }
  const reference = web.length
    ? { ...web[0].info, otherViews: web.slice(1).map((photo) => photo.info) }
    : undefined
  if (reference) {
    images = [
      ...images.slice(0, 8 - web.length),
      ...web.map((photo) => ({ mime: photo.mime, data: photo.bytes })),
    ]
    emit({
      stage: 'sourcing',
      label:
        web.length === 1 ? 'מעביר תמונת ייחוס ל־Astra' : 'מעביר ל־Astra ' + web.length + ' תמונות ייחוס',
    })
  }
  if (parent && previous && !program && !recheck && scale !== 100) {
    const scaled =
      base &&
      previous.operations.length === 1 &&
      previous.operations[0].code === baseProgram(previous.title, base.info.size).operations[0].code
    const combined = ((previous.values?.scale || 100) * scale) / 100
    if (scaled && combined >= 1 && combined <= previous.params?.[0]?.max) {
      previous = {
        ...previous,
        values: { ...previous.values, scale: combined },
        params: previous.params.map((p) => (p.name === 'scale' ? { ...p, value: combined } : p)),
      }
      context = [
        ...context,
        {
          note:
            'The prior scale now includes a manual resize to ' +
            combined +
            '%. Keep it unless requested otherwise.',
        },
      ]
    } else
      context = [
        ...context,
        {
          displayScalePercent: scale,
          note: 'The displayed version has this uniform scale relative to the prior program. Preserve the visible scale while applying changes.',
        },
      ]
  }
  const source = base ? assetInfo(base.info) : reference
  if (match && !raw)
    body = 'לא נמצא קובץ מתאים. עצב דגם חדש לבקשה הבאה, בלי לטעון שמצאת קובץ או מידות מקוריות. ' + body
  return {
    source,
    args: {
      previous,
      previousSheet,
      images,
      context,
      body,
      origin: base?.info,
      reference,
      baseBytes: base?.bytes,
    },
  }
}
