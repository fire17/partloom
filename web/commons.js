import { $, icon, modal, close, link, esc, toast } from './ui.js'

const mediaHosts = ['upload.wikimedia.org', 'thumb.wikimedia.org']
const sites = ['en.wikipedia.org', 'he.wikipedia.org', 'commons.wikimedia.org']
const types = new Set(['image/jpeg', 'image/png', 'image/webp'])
const options = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' }

// Trust only Commons-hosted raster images and WebM. Articles can also include local-use files,
// icons, non-free logos or unrelated attachments that should stay on the page.
function fileURL(value, media) {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    if (media) {
      if (!mediaHosts.includes(url.hostname) || !url.pathname.startsWith('/wikipedia/commons/')) return
    } else if (!sites.includes(url.hostname) || !url.pathname.startsWith('/wiki/')) return
    return url.href
  } catch {}
}
function mediaItem(page, video) {
  const file = page.imageinfo?.[0]
  if (!file || file.width < 260 || file.height < 200) return
  if (video) {
    if (file.mime !== 'video/webm' || !file.thumburl || !(file.size > 0 && file.size <= 40 * 1024 ** 2))
      return
  } else if (!types.has(file.mime)) return
  const thumb = fileURL(file.thumburl || file.url, true)
  const src = video ? fileURL(file.url, true) : thumb
  const source = fileURL(file.descriptionurl, false)
  if (!src || !source || !thumb) return
  const width = file.thumburl ? file.thumbwidth : file.width
  const height = file.thumburl ? file.thumbheight : file.height
  if (!(width * height <= 4_000_000) || (!file.thumburl && file.size > 5 * 1024 ** 2)) return
  const name = page.title.replace(/^[^:]+:/, '').replace(/\.(jpg|jpeg|png|webp|webm)$/i, '')
  const license = String(file.extmetadata?.LicenseShortName?.value || '').slice(0, 48)
  if (/non-free|fair use/i.test(license)) return
  if (video && !/^(CC BY(-SA)? [1-4]\.0|CC0|Public domain|Attribution)$/i.test(license)) return
  // Request the standard 330 px Commons variant in the grid. Fetch the
  // higher resolution file only when its card is explicitly accepted.
  const preview = new URL(thumb)
  if (preview.pathname.startsWith('/wikipedia/commons/thumb/'))
    preview.pathname = preview.pathname.replace(/\/960px-(?=[^/]+$)/, '/330px-')
  return { name, src, source, license, preview: preview.href, video, size: file.size }
}
async function query(text, broad, signal, video) {
  const site = broad ? sites[2] : sites[/[\u0590-\u05ff]/.test(text) ? 1 : 0]
  const params = new URLSearchParams({
    action: 'query',
    ...(broad
      ? {
          generator: 'search',
          gsrnamespace: '6',
          gsrsearch: video ? text + ' filetype:video' : text,
          gsrlimit: '24',
        }
      : { generator: 'images', titles: text, redirects: '1', gimlimit: video ? '50' : '40' }),
    prop: 'imageinfo',
    iiprop: 'url|mime|size|extmetadata',
    iiurlwidth: video ? '330' : '960',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl',
    format: 'json',
    formatversion: '2',
    origin: '*',
  })
  const res = await fetch('https://' + site + '/w/api.php?' + params, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!res.ok) throw Error('Search failed')
  const data = await res.json()
  if (data.error) throw Error('Search unavailable')
  return (data.query?.pages || []).map((page) => mediaItem(page, video)).filter(Boolean)
}
async function reference(item, signal) {
  const response = await fetch(item.src, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(item.video ? 60000 : 18000)]),
  })
  const limit = (item.video ? 40 : 5) * 1024 ** 2
  if (!response.ok || Number(response.headers.get('content-length')) > limit)
    throw Error('Download failed')
  const file = await response.blob()
  if (
    (item.video ? file.type !== 'video/webm' : !types.has(file.type)) ||
    !file.size ||
    file.size > limit
  )
    throw Error('Unsupported file')
  return new File([file], item.name.slice(0, 90) + '.' + file.type.split('/')[1], { type: file.type })
}

export function initCommons(refs) {
  $('#findRefs').onclick = () => {
    if (refs.busy) return toast('המתינו לסיום הכנת התמונות')
    if ($('#mode').value === 'thread') return toast('בחרו Genie לצירוף תמונות ייחוס')
    modal(
      'חיפוש תמונות וסרטוני ייחוס',
      '<div id="commons"><div id="commonsKind" role="group" aria-label="סוג הקובץ"><button type="button" aria-pressed="true">תמונות</button><button type="button" aria-pressed="false">סרטונים</button></div>' +
        '<form id="commonsQuery"><input type="search" maxlength="100" required class="editor" autocomplete="off" dir="auto" aria-label="מילות חיפוש" placeholder="למשל גוררת או Vase"><button class="primary">' +
        icon('Search') +
        'חיפוש</button></form>' +
        '<p>רק מילות החיפוש יישלחו לוויקימדיה. הקבצים שתבחרו יצורפו לבקשה לפני השליחה.</p>' +
        '<div id="commonsStatus" role="status" aria-live="polite"></div>' +
        '<div id="commonsResults"></div>' +
        '<div id="commonsFooter" hidden><small>בדקו את תנאי השימוש בדף המקור לפני השימוש בקובץ.</small><button id="commonsAdd" type="button" class="primary" disabled>הוספת תמונות</button></div></div>'
    )
    const dialog = $('#dialog'),
      kind = $('#commonsKind'),
      form = $('#commonsQuery'),
      input = form.querySelector('input'),
      results = $('#commonsResults'),
      status = $('#commonsStatus'),
      add = $('#commonsAdd'),
      footer = $('#commonsFooter')
    const selected = new Set()
    let work,
      video = false,
      previous = '',
      attaching = false
    dialog.addEventListener('close', () => work?.abort(), { once: true })
    input.focus()
    function update() {
      add.disabled = !selected.size || attaching
      add.textContent = attaching
        ? 'בהורדה…'
        : video
          ? 'הוספת סרטון'
          : selected.size === 1
            ? 'הוספת תמונה'
            : 'הוספת תמונות' + (selected.size ? ' (' + selected.size + ')' : '')
    }
    function card(item) {
      const el = document.createElement('article')
      el.innerHTML =
        '<button type="button" aria-pressed="false" disabled><img loading="lazy" decoding="async" crossorigin="anonymous" referrerpolicy="no-referrer" alt="">' +
        icon('Check') +
        '<bdi>' +
        esc(item.name) +
        '</bdi>' +
        (item.video
          ? '<small dir="ltr">WebM · ' + (item.size / 1024 ** 2).toFixed(1) + ' MB</small>'
          : '') +
        '</button>' +
        link(item.source, item.license || 'מקור ורישיון')
      const button = el.querySelector('button'),
        img = el.querySelector('img')
      button.title = item.name
      el.querySelector('a').setAttribute('aria-label', 'מקור ורישיון · ' + item.name)
      button.onclick = () => {
        if (selected.has(item)) selected.delete(item)
        else if (video) {
          selected.clear()
          results.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false')
          selected.add(item)
        } else if (selected.size === 8) {
          status.textContent = 'אפשר לבחור עד שמונה תמונות'
          return
        } else selected.add(item)
        button.setAttribute('aria-pressed', String(selected.has(item)))
        status.textContent = video
          ? hint()
          : selected.size
            ? 'נבחרו ' + selected.size + ' מתוך 8'
            : 'בחרו תמונות מזוויות שונות'
        update()
      }
      img.onload = () => {
        button.disabled = false
      }
      img.onerror = () => {
        if (!results.contains(el)) return
        if (!item.video && img.src !== item.src) {
          img.src = item.src
          return
        }
        selected.delete(item)
        el.remove()
        if (!results.children.length) {
          status.textContent = 'טעינת התצוגה נכשלה. נסו חיפוש אחר.'
          footer.hidden = true
        }
        update()
      }
      img.src = item.preview
      results.append(el)
    }
    function hint() {
      return video
        ? 'בחרו סרטון אחד עד 40MB. המערכת תבחר מתוכו תמונות חדות.'
        : 'בחרו תמונות מזוויות שונות'
    }
    for (const [i, button] of [...kind.children].entries()) {
      button.onclick = () => {
        if (video === Boolean(i) || attaching) return
        video = Boolean(i)
        for (const tab of kind.children) tab.setAttribute('aria-pressed', String(tab === button))
        work?.abort()
        results.replaceChildren()
        selected.clear()
        footer.hidden = true
        status.textContent = video ? hint() : ''
        if (previous && input.value.trim() === previous) form.requestSubmit()
        else input.focus()
      }
    }
    form.onsubmit = async (event) => {
      event.preventDefault()
      const text = input.value.trim()
      if (!text || attaching) return
      work?.abort()
      previous = text
      work = new AbortController()
      const { signal } = work
      results.replaceChildren()
      selected.clear()
      update()
      footer.hidden = true
      status.textContent = 'מחפשים בוויקיפדיה…'
      try {
        let items = await query(text, false, signal, video).catch(() => [])
        signal.throwIfAborted()
        if (!items.length) {
          status.textContent = 'מרחיבים את החיפוש לוויקישיתוף…'
          items = await query(text, true, signal, video)
        }
        signal.throwIfAborted()
        status.textContent = items.length ? hint() : 'לא נמצאו קבצים. נסו שם קצר יותר או שם באנגלית.'
        footer.hidden = !items.length
        for (const item of items) card(item)
        results.scrollTop = 0
      } catch {
        if (!signal.aborted)
          status.textContent = video
            ? 'לא נמצאו סרטונים זמינים. נסו שם ערך באנגלית או צרפו סרטון מהמכשיר.'
            : 'החיפוש אינו זמין כרגע. נסו שם ערך מדויק או צרפו תמונה מהמכשיר.'
      }
    }
    add.onclick = async () => {
      const { signal } = work
      attaching = true
      kind.inert = results.inert = form.inert = true
      update()
      try {
        const files = await Promise.all([...selected].map((item) => reference(item, signal)))
        signal.throwIfAborted()
        close()
        if (await refs.add(files)) $('#idea').focus({ preventScroll: true })
      } catch {
        if (!signal.aborted) status.textContent = 'לא ניתן לצרף את הבחירה. נסו קובץ אחר.'
      } finally {
        attaching = kind.inert = results.inert = form.inert = false
        update()
      }
    }
  }
}
