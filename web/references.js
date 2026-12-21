import { youtubeReference, videoTime } from '../shared/youtube.js'
import { $, api, close, icon, modal, toast } from './ui.js'

const MiB = 1024 ** 2
const maxImages = 8
const video = (f) => /^video\/(mp4|quicktime|webm)$/.test(f.type)
const image = (f) => /^image\/(jpeg|png|webp|avif|heic|heif)$/.test(f.type)
const total = (files) => files.reduce((sum, file) => sum + file.size, 0)
const fail = (message) => {
  throw Error(message)
}
function sampleCanvas(w, h) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// Score edge definition and exposure on a tiny raster. Block averages give
// a compact colour signature for rejecting near-identical frames.
function describe(source) {
  const side = 80
  const ctx = sampleCanvas(side, side).getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, side, side)
  ctx.drawImage(source, 0, 0, side, side)
  const pixels = ctx.getImageData(0, 0, side, side).data
  const luma = new Float32Array(side * side)
  const signature = new Float32Array(16 * 16 * 3)
  let exposed = 0,
    detail = 0
  for (let y = 0, i = 0; y < side; y++)
    for (let x = 0; x < side; x++, i++) {
      const j = 4 * i,
        k = 3 * (16 * Math.floor(y / 5) + Math.floor(x / 5))
      luma[i] = (pixels[j] + 2 * pixels[j + 1] + pixels[j + 2]) / 4
      if (luma[i] > 12 && luma[i] < 245) exposed++
      for (let c = 0; c < 3; c++) signature[k + c] += pixels[j + c] / 25
    }
  for (let y = 1; y < side - 1; y++)
    for (let x = 1; x < side - 1; x++) {
      const i = y * side + x
      const lap = 4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - side] - luma[i + side]
      detail += Math.min(10000, lap * lap)
    }
  const quality = 0.7 * Math.min(1, Math.log1p(detail / luma.length) / 8) + (0.3 * exposed) / luma.length
  return { signature, quality }
}
function difference(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}
function choose(candidates, count) {
  const ranked = []
  while (ranked.length < count) {
    let best,
      score = -Infinity
    for (const c of candidates) {
      if (ranked.includes(c)) continue
      const novelty = Math.min(...ranked.map((r) => difference(r.signature, c.signature)))
      if (novelty < 3.5 || (ranked.length && c.quality < ranked[0].quality * 0.32)) continue
      const separation = Math.min(...ranked.map((r) => Math.abs(r.position - c.position)))
      const value = c.quality + Math.min(1, novelty / 34) + Math.min(0.3, separation)
      if (value > score) {
        best = c
        score = value
      }
    }
    if (!best) break
    best.rank = ranked.length
    ranked.push(best)
  }
  return ranked.sort((a, b) => a.position - b.position)
}

async function encode(source, budget, png = false) {
  const w = source.videoWidth || source.naturalWidth,
    h = source.videoHeight || source.naturalHeight
  if (!w || !h) fail('לא ניתן לקרוא את התמונה')
  let scale = Math.min(1, (source.videoWidth ? 1440 : 1920) / Math.max(w, h))
  const canvas = sampleCanvas(1, 1)
  const blob = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q))
  try {
    for (let i = 0; i < 4; i++) {
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
      if (i === 0 && png) {
        const data = await blob('image/png')
        if (data?.size && data.size <= budget) return data
      }
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const data = await blob('image/jpeg', i === 0 ? 0.92 : 0.82)
      if (data?.size && data.size <= budget) return data
      scale *= 0.76
    }
    fail('לא ניתן להקטין את התמונה. נסו קובץ אחר.')
  } finally {
    canvas.width = canvas.height = 1
  }
}
// Keep full-size rasters out of the strip. On a phone even eight 1920 px
// references can otherwise occupy over 100 MiB once decoded.
function thumbnail(source) {
  const w = source.videoWidth || source.naturalWidth
  const h = source.videoHeight || source.naturalHeight
  const size = Math.min(w, h)
  const canvas = sampleCanvas(110, 110)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 110, 110)
  ctx.drawImage(source, (w - size) / 2, (h - size) / 2, size, size, 0, 0, 110, 110)
  return canvas.toDataURL('image/jpeg', 0.82)
}
async function photo(file, signal) {
  const img = new Image()
  const url = URL.createObjectURL(file)
  try {
    img.src = url
    await img.decode().catch(() => fail('לא ניתן לפתוח את התמונה. נסו JPEG או PNG.'))
    signal.throwIfAborted()
    // Re-encoding also removes the camera's EXIF coordinates. Limit expansion
    // so a mixed batch plus its original video fits under the relay ceiling.
    const data = await encode(img, Math.min(2 * MiB, file.size + 720 * 1024), file.type === 'image/png')
    return { file: data, bytes: file.size, thumb: thumbnail(img), ...describe(img) }
  } finally {
    URL.revokeObjectURL(url)
    img.removeAttribute('src')
  }
}
async function keyframes(file, count, signal, progress) {
  const el = document.createElement('video')
  const url = URL.createObjectURL(file)
  el.muted = true
  el.playsInline = true
  el.preload = 'auto'
  function wait(event, set) {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => finish(Error('טעינת הסרטון נמשכת זמן רב. נסו קטע קצר יותר.')),
        10000
      )
      const cancel = () => finish(signal.reason)
      function finish(err) {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        el['on' + event] = el.onerror = null
        if (err) reject(err)
        else resolve()
      }
      signal.addEventListener('abort', cancel)
      el['on' + event] = () => finish()
      el.onerror = () => finish(Error('הדפדפן לא הצליח לפתוח את הסרטון. נסו MP4 או תמונות.'))
      try {
        set()
      } catch (e) {
        finish(e)
      }
    })
  }
  const seek = (t) =>
    wait('seeked', () => {
      el.currentTime = t
    })
  try {
    await wait('loadeddata', () => {
      el.src = url
    })
    // Some browser recordings omit duration until the first end seek.
    if (el.duration === Infinity) await seek(1e7)
    if (!Number.isFinite(el.duration) || !el.duration) fail('לא נמצא משך סרטון תקין')
    const n = Math.min(24, Math.max(8, Math.ceil(el.duration * 4)))
    const candidates = []
    for (let i = 0; i < n; i++) {
      const position = (i + 0.5) / n,
        time = position * el.duration
      await seek(time)
      candidates.push({ time, position, ...describe(el) })
      progress('איתור זוויות חדות', i + 1, n)
    }
    // Only encode full-sized stills for the views worth sending.
    const selected = choose(candidates, count)
    for (const [i, item] of selected.entries()) {
      await seek(item.time)
      item.file = await encode(el, 720 * 1024)
      item.thumb = thumbnail(el)
      progress('הכנת תמונות מהסרטון', i + 1, selected.length)
    }
    return selected
  } finally {
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(url)
  }
}

function button(label, content, action, cls = '') {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls
  b.title = label
  b.setAttribute('aria-label', label)
  b.innerHTML = content
  b.onclick = action
  return b
}

// Reopen the exact files sent to Genie, loading one angle at a time over Iroh.
function gallery(count, get, options = {}) {
  if ($('#dialog').open || !count) return
  modal(
    'תמונות ייחוס',
    '<div id="refGallery"><img alt=""><div class="ref-nav"></div><p role="status"></p><div class="buttons"></div></div>'
  )
  const root = $('#refGallery'),
    main = root.querySelector('img'),
    nav = root.querySelector('.ref-nav'),
    status = root.querySelector('p')
  let index = -1,
    closed = false
  const urls = new Map()
  async function show(i) {
    index = i
    main.removeAttribute('src')
    status.textContent = 'טוען תמונה…'
    for (const [j, b] of [...nav.children].entries()) b.setAttribute('aria-pressed', String(j === i))
    try {
      if (!urls.has(i)) {
        const data = await get(i)
        if (closed) return
        if (!urls.has(i)) urls.set(i, URL.createObjectURL(data))
      }
      if (index !== i || closed) return
      main.alt = 'תמונת ייחוס ' + (i + 1)
      main.src = urls.get(i)
      status.textContent =
        options.caption?.(i) ||
        (i === 0 ? 'תמונה ראשית' : 'תמונה ' + (i + 1) + ' מתוך ' + count) + (options.detail?.(i) || '')
    } catch (e) {
      if (index === i) status.textContent = e.message
    }
  }
  for (let i = 0; i < count; i++) {
    const label = options.label?.(i)
    nav.append(button(label || 'תמונה ' + (i + 1), label || String(i + 1), () => show(i)))
  }
  if (options.youtube) {
    const a = document.createElement('a')
    a.href =
      'https://www.youtube.com/watch?v=' +
      options.youtube.youtube +
      '&t=' +
      Math.floor(options.youtube.start) +
      's'
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = 'צפייה במקור ב־YouTube'
    a.className = 'outline'
    root.querySelector('.buttons').append(a)
  }
  root.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      show((index + count + (e.key === 'ArrowLeft' ? 1 : -1)) % count)
      nav.children[index].focus()
    }
  }
  if (options.pick) {
    const row = root.querySelector('.buttons')
    if (count > 1)
      row.append(
        button(
          'בחירה כתמונה ראשית',
          icon('Check') + 'בחירה כראשית',
          () => {
            close()
            options.pick(index)
          },
          'outline'
        )
      )
    row.append(
      button(
        'הסרת התמונה',
        'הסרת תמונה',
        () => {
          close()
          options.remove(index)
        },
        'outline'
      )
    )
    if (options.dropVideo)
      row.append(
        button(
          'הסרת הסרטון',
          'הסרת הסרטון',
          () => {
            close()
            options.dropVideo()
          },
          'outline'
        )
      )
  }
  $('#dialog').addEventListener(
    'close',
    () => {
      closed = true
      for (const url of urls.values()) URL.revokeObjectURL(url)
    },
    { once: true }
  )
  show(0)
  nav.firstChild?.focus({ preventScroll: true })
}
export function showReferences(m) {
  const cover = m.mime?.startsWith('image/') ? 1 : 0
  const video = m.task?.video,
    skip = video?.overview ? 1 : 0
  gallery(
    skip + Math.min(maxImages, cover + m.frameCount),
    (i) =>
      api(
        'messages/' +
          m.id +
          '/' +
          (i < skip ? 'overview' : cover && i === 0 ? 'media' : 'frames/' + (i - cover - skip)),
        null,
        true
      ),
    {
      label: (i) => (i < skip ? 'רצף' : video ? String(i + 1 - skip) : undefined),
      caption: (i) =>
        i < skip
          ? video.overview.frames + ' רגעים · משמאל לימין · ' + video.width + '×' + video.height
          : Number.isFinite(video?.times[i - skip])
            ? 'תמונה ' + (i + 1 - skip) + ' · ' + video.times[i - skip].toFixed(2) + ' שניות'
            : undefined,
      youtube: video?.youtube ? video : null,
    }
  )
}

export function initReferences(savedVideo = () => null) {
  const tray = $('#attachment'),
    picker = $('#media')
  picker.multiple = true
  $('#attach').title = 'הוספת תמונות או סרטון · עד 40MB ביחד'
  $('#attach').setAttribute('aria-label', $('#attach').title)
  picker.accept += ',image/avif,image/heic,image/heif'
  let items = [],
    movie,
    primary,
    pending
  const lock = () => $('.send').disabled
  const lead = () =>
    primary || items.reduce((best, x) => (!best || x.quality > best.quality ? x : best), null)
  const ordered = () => {
    const first = lead()
    return [first, ...items.filter((x) => x !== first)]
  }
  let rawOnly = false
  function replace(next, videoFile) {
    if (!videoFile) rawOnly = false
    items = next
    if (!items.includes(primary)) primary = null
    movie = videoFile && (items.some((x) => x.time !== undefined) || rawOnly) ? videoFile : null
    render()
  }
  function clear() {
    pending?.ctrl.abort()
    pending = null
    replace([], null)
  }
  const idea = $('#idea')
  function recognize() {
    if (movie || items.length || pending) return
    const ref = youtubeReference(idea.value)
    const enabled = ['design', 'max', 'medium'].includes($('#mode').value)
    tray.hidden = !ref || !enabled
    tray.replaceChildren()
    if (tray.hidden) return
    const text = document.createElement('span')
    text.className = 'video-recognition'
    text.setAttribute('role', 'status')
    const edit = $('#strategy').value === 'edit'
    text.textContent =
      ref.error ||
      (ref.shorts ? 'YouTube Shorts' : 'YouTube') +
        (ref.start ? ' · ' + videoTime(ref.start) : '') +
        ' · ' +
        (edit ? 'עריכה לפי תמונה ושמע' : 'וידאו ושמע · זיהוי דגמים ובנייה לפי הסדר')
    const saved = ref.id && !edit && !ref.error && savedVideo(ref.id)
    tray.append(text)
    if (saved) {
      const label = 'פתיחת הסדרה שנשמרה'
      text.textContent = 'YouTube · ' + saved.count + ' דגמים בסדנה'
      tray.append(button(label, icon('Layers') + ' פתיחת הסדרה', saved.open, 'ref-open'))
    }
    tray.append(
      button(
        'הסרת הקישור',
        icon('X'),
        () => {
          if (lock()) return
          idea.value = ref.prompt
          idea.dispatchEvent(new Event('input', { bubbles: true }))
          idea.focus()
        },
        'ref-clear'
      )
    )
  }
  idea.addEventListener('input', recognize)
  $('#mode').addEventListener('change', recognize)
  $('#strategy').addEventListener('change', recognize)
  function render() {
    tray.replaceChildren()
    tray.hidden = !items.length && !movie
    if (movie && rawOnly) {
      const note = document.createElement('span')
      note.textContent = 'הסרטון המלא יישלח לבדיקת וידאו ושמע בשרת'
      tray.append(note, button('הסרת הקבצים', icon('Trash2'), clear, 'ref-clear'))
      return
    }
    if (!items.length) return recognize()
    const data = ordered()
    const strip = document.createElement('div')
    strip.className = 'ref-strip'
    const pick = (i) => {
      if (lock()) return
      primary = data[i]
      render()
    }
    const remove = (i) => {
      if (!lock())
        replace(
          items.filter((x) => x !== data[i]),
          movie
        )
    }
    const view = () =>
      gallery(data.length, (i) => data[i].file, {
        pick,
        remove,
        detail: (i) =>
          (data[i].time === undefined ? '' : ' · ' + data[i].time.toFixed(2) + ' שנ׳') +
          (movie ? ' · הסרטון המלא יישמר בסדנה. Genie יבדוק גם את פס הקול אם קיים.' : ''),
        dropVideo: movie
          ? () => {
              if (!lock())
                replace(
                  items.filter((x) => x.time === undefined),
                  null
                )
            }
          : null,
      })
    for (const [i, item] of data.entries()) {
      const tile = document.createElement('div')
      const main = button(
        i ? 'בחירה כתמונה ראשית' : 'הגדלת התמונה הראשית',
        '<img alt="">' + (i ? '' : icon('Check')),
        () => (i ? pick(i) : view()),
        'ref-pick'
      )
      main.setAttribute('aria-pressed', String(!i))
      main.firstChild.src = item.thumb
      tile.append(
        main,
        button('הסרת תמונה ' + (i + 1), icon('X'), () => remove(i), 'ref-remove')
      )
      strip.append(tile)
    }
    const review = button(
      'צפייה בתמונות הייחוס',
      (movie
        ? items.length === 1
          ? 'סרטון'
          : 'סרטון · ' + items.length + ' מבטים'
        : items.length === 1
          ? 'תמונה אחת'
          : items.length + ' תמונות') + icon('ChevronLeft'),
      view,
      'ref-open'
    )
    tray.append(
      review,
      strip,
      button(
        'הסרת כל הקבצים',
        icon('Trash2'),
        () => {
          if (!lock()) clear()
        },
        'ref-clear'
      )
    )
  }
  async function add(input) {
    const files = [...input]
    if (!files.length) return false
    if (lock() || pending) {
      toast('אנא המתינו לסיום הפעולה')
      return false
    }
    if ($('#mode').value === 'thread') {
      toast('בחרו Genie לצירוף תמונות וסרטונים')
      return false
    }
    const photos = files.filter(image),
      videos = files.filter(video)
    const current = items.filter((x) => x.time === undefined)
    if (videos.length + photos.length !== files.length) {
      toast('בחרו תמונות או סרטון MP4, MOV או WebM')
      return false
    }
    if (videos.length + Number(!!movie) > 1) {
      toast('אפשר לצרף סרטון אחד לבקשה')
      return false
    }
    const film = movie || videos[0]
    const capacity = maxImages - current.length - photos.length
    if (capacity < Number(!!film)) {
      toast('אפשר לצרף עד שמונה תמונות, או סרטון ועד שבע תמונות')
      return false
    }
    if (total(files) + (movie?.size || 0) + current.reduce((s, x) => s + x.bytes, 0) > 40 * MiB) {
      toast('הגודל הכולל של הקבצים מוגבל ל־40MB')
      return false
    }
    if ($('#studio').hidden) $('nav [data-page="studio"]').click()
    const ctrl = new AbortController(),
      signal = ctrl.signal
    const label = document.createElement('span'),
      meter = document.createElement('progress')
    meter.setAttribute('aria-label', 'הכנת קבצים')
    tray.hidden = false
    tray.replaceChildren(
      label,
      meter,
      button('ביטול ההכנה', icon('X'), () => ctrl.abort(), 'ref-clear')
    )
    const progress = (message, done, max) => {
      if (signal.aborted) return
      label.textContent = message + ' · ' + done + '/' + max
      meter.max = max
      meter.value = done
    }
    const job = { ctrl, file: film || photos[0] }
    pending = job
    job.done = (async () => {
      try {
        const next = [...current]
        for (const [i, file] of photos.entries()) {
          signal.throwIfAborted()
          progress('הכנת תמונות', i, photos.length)
          next.push(await photo(file, signal))
        }
        signal.throwIfAborted()
        if (videos.length) {
          label.textContent = 'פתיחת הסרטון…'
          try {
            next.push(...(await keyframes(film, capacity, signal, progress)))
            rawOnly = false
          } catch (error) {
            signal.throwIfAborted()
            if (!['design', 'max', 'medium'].includes($('#mode').value)) throw error
            rawOnly = true
          }
        } else {
          const frames = items.filter((x) => x.time !== undefined)
          const keep = frames
            .slice()
            .sort((a, b) => Number(b === primary) - Number(a === primary) || a.rank - b.rank)
            .slice(0, capacity)
          next.push(...frames.filter((x) => keep.includes(x)))
        }
        signal.throwIfAborted()
        replace(next, film)
        return true
      } catch (e) {
        if (!signal.aborted) toast(e.message)
        if (pending === job) render()
        return false
      } finally {
        if (pending === job) pending = null
      }
    })()
    return job.done
  }
  $('#attach').onclick = () => picker.click()
  picker.onchange = () => {
    void add(picker.files)
    picker.value = ''
  }
  for (const kind of ['paste', 'drop'])
    document.addEventListener(kind, (e) => {
      if ($('#dialog').open) return
      const files = Array.from((e.clipboardData || e.dataTransfer)?.files || [])
      if (files.some((f) => /\.stl$/i.test(f.name)) || !files.some((f) => image(f) || video(f))) return
      e.preventDefault()
      void add(files)
    })
  return {
    recognize,
    get file() {
      return pending?.file || movie || lead()?.file
    },
    get busy() {
      return !!pending
    },
    snapshot: () => (items.length || movie ? { items, movie, primary, rawOnly } : null),
    restore(snapshot) {
      clear()
      if (snapshot) {
        primary = snapshot.primary
        rawOnly = snapshot.rawOnly
        replace(snapshot.items, snapshot.movie)
      }
    },
    add,
    clear,
    async append(form) {
      if (pending && !(await pending.done)) fail('הכנת הקבצים לא הושלמה')
      if (!items.length && !movie) fail('צרפו תמונת ייחוס או סרטון')
      const views = items.length ? ordered() : []
      if (movie) {
        form.set('media', movie)
        form.set(
          'frameTimes',
          JSON.stringify(views.map((x) => (Number.isFinite(x.time) ? +x.time.toFixed(3) : null)))
        )
      } else
        form.set(
          'media',
          views.shift().file,
          'reference.' + (lead().file.type === 'image/png' ? 'png' : 'jpg')
        )
      for (const [i, { file }] of views.entries())
        form.append('frame', file, 'view-' + (i + 1) + (file.type === 'image/png' ? '.png' : '.jpg'))
    },
  }
}
