import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { assetInfo } from './assets.js'
import { inspectBase } from './base.js'
import { discover, baseProgram } from './discover.js'
import { routeIntent } from './intent.js'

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
  const selected = sourceTask && assets.resource(sourceTask, choice, true)
  if (sourceTask && !selected) throw Error('Selection is gone')
  const current = previous || upload
  const explicit = program || recheck || !strategy
  if (!explicit)
    emit({ stage: 'routing', label: current ? 'בודק את הבקשה ביחס לדגם הפתוח' : 'בודק מה מתאים לבקשה' })
  const route = selected
    ? { mode: strategy === 'hybrid' ? 'hybrid' : 'search' }
    : explicit
      ? { mode: 'edit' }
      : await routeIntent({ body, strategy, current, context, images, signal }, deps.classify)
  signal.throwIfAborted()
  if (route.mode !== 'edit') {
    if (parent) reset()
    previous = previousSheet = undefined
    if (parent || !turn) context = []
  } else if (parent) {
    assets.inherit(parent, id)
    if (!images.length) images = priorImages
  }
  let match = selected ? { resource: selected, picked: true } : null
  if (!match && ['search', 'images', 'auto', 'hybrid', 'inspiration'].includes(route.mode)) {
    if (!route.query)
      return { reply: 'כתבו את שם הדגם או החפץ בלבד, בלי קישור או פרטים אישיים.', label: 'מה לחפש?' }
    match = await discover({ id, route, body, assets, ctrl, emit }, deps)
  }
  signal.throwIfAborted()
  let raw = match?.resource
  const isImage = raw?.item.kind === 'image'
  if (match && !match.picked) {
    if (
      route.mode === 'images' ||
      (route.mode === 'search' && (!raw || isImage)) ||
      (route.exact && (!raw || isImage) && route.mode !== 'inspiration')
    ) {
      const count = assets.items(id).filter((i) => i.kind === 'image').length
      return {
        label: count ? 'תמונות לבחירה' : 'החיפוש הסתיים',
        reply:
          (route.mode === 'images' ? '' : 'לא נמצא קובץ STL מתאים במקורות שנבדקו. ') +
          (count
            ? 'מוצגות ' + count + ' תמונות. בחרו תמונה כבסיס לבנייה או נסו חיפוש אחר.'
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
      match?.built || (await (deps.inspect || inspectBase)(raw.data, signal, { allowAssembly: !!match }))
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
    previous = baseProgram(source.title, source.size)
    if (built.editable === false || !['hybrid', 'edit'].includes(route.mode)) {
      const plan = previous
      if (!built.editable)
        plan.reply = built.reason || 'הרכבה לתצוגה ולהורדה. עריכה מחייבת גוף מחובר אחד.'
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
    const key = assets.store(raw.data, raw.data, raw.mime)
    assets.remember(id, 'image', key, { ...raw.item, discoveryId: sourceTask || id })
    if (match.picked) body = 'השתמש בתמונה שנבחרה כייחוס ליצירת דגם תלת ממדי. הבקשה המקורית: ' + body
  }
  const base = assets.input(id)
  const reference = assets.input(id, 'image')
  if (reference && images.length < 8)
    images = [...images, { mime: reference.mime, data: reference.bytes }]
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
  const source = base ? assetInfo(base.info) : reference?.info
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
      reference: reference?.info,
      baseBytes: base?.bytes,
    },
  }
}
