import { $, api, esc, icon, mm } from './ui.js'

// Only the explicit credit links can leave the workshop. Thumbnails, enlarged
// references and originals are all delivered by the authenticated message API.
function credit(text, href) {
  if (!text) return ''
  const label = '<bdi>' + esc(text) + '</bdi>'
  if (href) {
    try {
      const url = new URL(href)
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
        return (
          '<a target="_blank" rel="noopener noreferrer" href="' +
          esc(url.href) +
          '">' +
          label +
          icon('ArrowUpLeft') +
          '</a>'
        )
    } catch {}
  }
  return label
}

function credits(item) {
  return [
    credit(item.source || 'מקור', item.url),
    credit(item.author),
    credit(item.license || 'רישיון לא צוין', item.licenseUrl),
  ]
    .filter(Boolean)
    .join('<span aria-hidden="true">·</span>')
}

function votes() {
  const thumb =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10H3v11h4V10Zm0 0 4-7c.5-1 3 0 3 2v4h5c1.8 0 2.6 1.3 2.2 3L19.7 19c-.3 1.3-1 2-2.3 2H7"/></svg>'
  return (
    '<div class="ds-votes"><button data-vote="1" title="מתאים לבקשה · שיפור הדירוג בסדנה">' +
    thumb +
    '</button><button data-vote="-1" title="לא מתאים לבקשה · הורדת הדירוג בסדנה">' +
    thumb +
    '</button></div>'
  )
}

const titleOf = (item) => item.title || (item.kind === 'stl' ? 'דגם STL' : 'תמונת ייחוס')
const action = (item) =>
  item.kind === 'image'
    ? 'לעיצוב לפי התמונה'
    : item.editable === false
      ? 'פתיחת המקור'
      : 'שימוש בדגם כבסיס'
const assetPath = (s, rec, kind) =>
  'messages/' + encodeURIComponent(s.message.id) + '/' + kind + '/' + encodeURIComponent(rec.item.id)
const live = new Set(['searching', 'images', 'ranking', 'sourcing'])
const labels = {
  searching: 'חיפוש דגמי תלת־ממד',
  images: 'חיפוש תמונות ייחוס',
  ranking: 'בדיקת התאמה לבקשה',
  selected: 'תוצאות החיפוש',
  stopped: 'החיפוש נעצר',
  empty: 'לא נמצאו תוצאות',
}

function mount() {
  const panel = document.createElement('section')
  panel.id = 'discovery'
  panel.hidden = true
  panel.setAttribute('aria-label', 'תוצאות החיפוש לעיצוב')
  panel.innerHTML = `
    <div class="ds-head">
      <div class="ds-heading" role="status">
        <span class="ds-led"></span><h2 id="discoveryLabel" dir="auto"></h2>
        <bdi id="discoveryQuery"></bdi>
      </div>
      <button hidden id="discoverySources" aria-haspopup="dialog" title="דגמים ושרטוטים באתרים חיצוניים">מקורות <bdi></bdi></button>
      <button id="discoveryRestore"  hidden>${icon('RotateCcw')}<span></span></button>
      <output id="discoveryCount" aria-label="מספר התוצאות"></output>
      <div id="discoveryArrows" hidden>
        <button aria-label="תוצאות קודמות" data-step="-1">${icon('ChevronLeft')}</button>
        <button aria-label="תוצאות נוספות" data-step="1">${icon('ChevronLeft')}</button>
      </div>
      <button id="discoveryDismiss" aria-label="סגירת התוצאות" title="סגירת התוצאות">${icon('X')}</button>
    </div>
    <div id="discoveryEmpty"><span>${icon('Search')}</span><p></p></div>
    <div id="discoveryResults" hidden>
      <div id="discoveryItems" role="list" aria-label="דגמים ותמונות לפי התאמה"></div>
      <div class="ds-footer">
        <div class="ds-meta">
          <button id="discoveryDetails" title="פרטים, ייחוס ורישיון">
            <bdi></bdi>${icon('CircleHelp')}<span class="ds-fit" dir="auto"></span>
          </button>
          <div class="ds-credit"></div>
        </div>
        <button id="discoveryOriginal" class="outline" aria-label="הורדת קובץ STL מקורי" title="הורדת קובץ STL מקורי">${icon('Download')}<span>STL</span></button>
        <button id="discoveryChoose" class="primary" data-choose></button>
      </div>
    </div>`
  $('.shelf').before(panel)
  const links = document.createElement('dialog')
  links.id = 'sourcePages'
  links.setAttribute('aria-labelledby', 'sourceTitle')
  links.innerHTML =
    '<div class="ds-head"><h2 id="sourceTitle">מקורות ברשת</h2><button aria-label="סגירה" autofocus>' +
    icon('X') +
    '</button></div><p>דפי מקור חיצוניים. יש לבדוק זמינות קובץ, מידות, התאמה ורישיון באתר המקור.</p><div class="sourceList"></div>'
  document.body.append(links)
  links.querySelector('button').onclick = () => links.close()
  $('#discoverySources').onclick = () => links.showModal()
  const scene = document.createElement('figure')
  scene.id = 'discoveryScene'
  scene.hidden = true
  scene.innerHTML = `
    <div>
      <button data-open-photo aria-label="הגדלת תמונת הייחוס"><img alt=""></button>
      <button data-hide-photo aria-label="הסתרת תמונת הייחוס" title="הסתרת תמונת הייחוס">${icon('X')}</button>
    </div>
    <figcaption>${icon('Images')}תמונת ייחוס · <span></span></figcaption>`
  $('#composer').before(scene)
  const viewer = document.createElement('dialog')
  viewer.id = 'discoveryViewer'
  viewer.setAttribute('aria-labelledby', 'discoveryFullTitle')
  viewer.innerHTML = `
    <div class="ds-head">
      <h2 id="discoveryFullTitle" dir="auto"></h2>
      <div id="discoveryGallery" hidden>
        <button aria-label="התמונה הקודמת" data-step="-1">${icon('ChevronLeft')}</button>
        <span dir="ltr"></span>
        <button aria-label="התמונה הבאה" data-step="1">${icon('ChevronLeft')}</button>
      </div>
      <button data-close autofocus aria-label="סגירת התצוגה">${icon('X')}</button>
    </div>
    <div class="ds-zoom">
      <button aria-label="הגדלת התצוגה" aria-pressed="false" data-zoom>
        <img alt="" hidden><span></span>
      </button>
    </div>
    <div class="ds-credit"></div>
    <p class="ds-facts"></p><p class="ds-reason" dir="auto"></p>
    <div class="ds-modal-actions">
      ${votes()}
      <button class="outline" data-model>${icon('Box')}תצוגה בסטודיו</button>
      <button class="primary" data-choose></button>
    </div>
    <p role="status" class="ds-notice"></p>`
  document.body.append(viewer)
  return { panel, viewer, scene }
}

// Entries own their buttons and their object URLs for their entire lifetime.
// A ranking update moves existing entries instead of replacing the carousel.
function card(item) {
  const node = document.createElement('article')
  node.dataset.id = item.id
  node.dataset.kind = item.kind
  node.setAttribute('role', 'listitem')
  node.innerHTML = `
    <button data-preview>
      <span class="ds-thumb">
        <img alt="" decoding="async" draggable="false" hidden>
        <span class="ds-image-state"></span>
        <span class="ds-kind">${item.kind === 'stl' ? icon('Box') + esc(item.format || 'STL') : item.drawing ? 'שרטוט' : icon('Images')}</span>
        <span class="ds-selected" hidden>${icon('Check')}נבחר</span>
      </span>
      <bdi></bdi>
    </button>
    <div class="ds-row"><bdi></bdi>${votes()}</div>`
  return {
    node,
    item,
    image: node.querySelector('img'),
    button: node.querySelector('[data-preview]'),
    name: node.querySelector('[data-preview] bdi'),
    source: node.querySelector('.ds-row bdi'),
    badge: node.querySelector('.ds-selected'),
    placeholder: node.querySelector('.ds-image-state'),
    asset: 'queued',
  }
}

function paintVotes(container, rec) {
  for (const button of container.querySelectorAll('[data-vote]')) {
    const value = Number(button.dataset.vote)
    button.setAttribute('aria-pressed', String((rec.pendingVote ?? rec.item.vote) === value))
    button.setAttribute(
      'aria-label',
      (value === 1 ? 'מתאים לבקשה · ' : 'לא מתאים לבקשה · ') + titleOf(rec.item)
    )
    // Keep focus on the button while the workshop acknowledges the vote.
    button.setAttribute('aria-disabled', String(rec.pendingVote !== undefined))
  }
}

function paintCard(rec, selected, active) {
  const { item, node, button } = rec
  const title = titleOf(item)
  const label = (item.kind === 'stl' ? 'תצוגה בסטודיו · ' : 'הגדלת התמונה · ') + title
  button.setAttribute('aria-label', label + (selected ? ' · נבחר לעיצוב' : ''))
  button.setAttribute('aria-pressed', String(active))
  button.title = [label, item.reason].filter(Boolean).join(' · ')
  node.classList.toggle('ds-active', active)
  rec.badge.hidden = !selected
  rec.name.textContent = title
  rec.source.textContent = item.source || (item.kind === 'image' ? 'תמונה' : 'STL')
  paintVotes(node, rec)
}

function release(rec) {
  if (rec.url) URL.revokeObjectURL(rec.url)
  rec.image.removeAttribute('src')
  rec.node.remove()
}

export function initDiscovery({ preview, clear, choose, vote }) {
  const { panel, viewer, scene } = mount()
  const list = $('#discoveryItems'),
    results = $('#discoveryResults'),
    empty = $('#discoveryEmpty'),
    arrows = $('#discoveryArrows'),
    gallery = $('#discoveryGallery'),
    restore = $('#discoveryRestore'),
    details = $('#discoveryDetails'),
    original = $('#discoveryOriginal'),
    pick = $('#discoveryChoose'),
    zoom = viewer.querySelector('[data-zoom]'),
    large = zoom.querySelector('img')
  let messages = [],
    session,
    loading = 0
  const current = (s, rec) => s === session && s.records.get(rec.item.id) === rec
  const active = () => session?.records.get(session.active)
  const photo = scene.querySelector('img')

  // Reuse the decoded thumbnail. Once a real frame arrives, never put a
  // reference back over that build, even during subsequent design passes.
  function syncPhoto(s) {
    const rec = active()
    const task = s?.message?.task
    const designing =
      task?.discovery.selected === rec?.item.id &&
      ['queued', 'opening', 'sketching', 'routing', 'designing', 'building', 'repairing'].includes(
        task?.progress?.stage
      )
    const hidden =
      !s ||
      s.dismissed ||
      s.hasFile ||
      s.hadFrame ||
      !!s.previewId ||
      rec?.item.kind !== 'image' ||
      rec.asset !== 'ready' ||
      (s.manual && s.photoPicked !== rec.item.id) ||
      !(s.searching || designing)
    if (scene.hidden !== hidden) {
      scene.hidden = hidden
      window.dispatchEvent(new CustomEvent('studio-photo', { detail: !hidden }))
    }
    if (scene.hidden) {
      photo.removeAttribute('src')
      return
    }
    if (photo.src !== rec.url) {
      photo.src = rec.url
      photo.alt = titleOf(rec.item)
      scene.querySelector('figcaption span').innerHTML = credit(rec.item.source || 'מקור', rec.item.url)
    }
  }
  function dismissPhoto() {
    if (!session) return
    session.dismissed = true
    syncPhoto(session)
  }
  scene.querySelector('[data-hide-photo]').onclick = dismissPhoto
  scene.querySelector('[data-open-photo]').onclick = () => inspect(active(), true)
  window.addEventListener('studio-select', dismissPhoto)

  function pagination() {
    const max = list.scrollWidth - list.clientWidth
    arrows.hidden = max < 2
    const offset = Math.abs(list.scrollLeft)
    arrows.firstElementChild.disabled = offset < 1
    arrows.lastElementChild.disabled = offset >= max - 1
  }
  list.onscroll = pagination
  new ResizeObserver(pagination).observe(list)
  arrows.onclick = (e) => {
    const step = Number(e.target.closest('[data-step]')?.dataset.step)
    if (step)
      list.scrollBy({
        left: -step * list.clientWidth * 0.8,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
  }

  function heading(s) {
    const d = s.message.task.discovery
    const pending = s.searching && live.has(d.stage)
    const selectedTitle = s.records.get(d.selected)?.item.title
    const suffix = ' · ' + selectedTitle
    const status =
      selectedTitle && d.label?.endsWith(suffix) ? d.label.slice(0, -suffix.length) : d.label
    const used = d.references?.length > 1 ? d.references.length + ' תמונות ייחוס נבחרו' : ''
    const text =
      s.notice ||
      (s.loadingStage ? 'טוען דגם לסטודיו…' : used || status || labels[d.stage] || 'תוצאות החיפוש')
    panel.dataset.state = s.error ? 'error' : pending || s.loadingStage ? 'loading' : 'done'
    const label = $('#discoveryLabel')
    if (label.textContent !== text) label.textContent = text
    label.title = status === text ? d.label : text
    const query = d.query || ''
    $('#discoveryQuery').textContent = !s.notice && !text.includes(query) ? query : ''
    const count = d.items.length ? String(d.items.length) : ''
    if ($('#discoveryCount').textContent !== count) $('#discoveryCount').textContent = count
    const models = d.items.filter((item) => item.kind === 'stl').length
    $('#discoveryCount').title = 'דגמים · ' + models + '   תמונות · ' + (d.items.length - models)
    restore.hidden = !s.previewId
    restore.querySelector('span').textContent = s.message.hasFile ? 'חזרה לתוצאה' : 'חזרה למודל'
    viewer.querySelector('.ds-notice').textContent = s.notice || ''
    syncPhoto(s)
  }

  function notify(s, text, error = false) {
    if (s !== session) return
    clearTimeout(s.timer)
    s.notice = text
    s.error = error
    heading(s)
    if (text) s.timer = setTimeout(() => notify(s, ''), error ? 5500 : 2400)
  }

  function paintImage(rec) {
    const ready = rec.asset === 'ready'
    const failed = rec.asset === 'error'
    const message = failed ? 'ניסיון חוזר' : 'טוען תמונה…'
    rec.placeholder.hidden = ready
    rec.placeholder.textContent = message
    rec.image.hidden = !ready
    rec.node.dataset.asset = rec.asset
    if (viewer.open && rec === active()) {
      large.hidden = !ready
      if (ready && large.src !== rec.url) large.src = rec.url
      zoom.querySelector('span').hidden = ready
      zoom.querySelector('span').textContent = message
    }
  }

  // Keep the relay free for state, votes and main-stage STL requests.
  function pump() {
    const s = session
    if (!s || loading >= 2 || !s.message || $('#studio').hidden) return
    const ordered = [active(), ...s.order]
    for (const rec of ordered) {
      if (!rec || rec.asset !== 'queued' || loading >= 2) continue
      rec.asset = 'loading'
      loading++
      void load(s, rec).finally(() => {
        loading--
        pump()
      })
    }
  }
  async function load(s, rec) {
    try {
      const blob = await api(assetPath(s, rec, 'asset'), null, true)
      if (!current(s, rec)) return
      rec.url = URL.createObjectURL(blob)
      rec.image.src = rec.url
      await rec.image.decode()
      if (!current(s, rec)) return
      rec.asset = 'ready'
    } catch {
      if (!current(s, rec)) return
      if (rec.url) URL.revokeObjectURL(rec.url)
      rec.url = null
      rec.asset = 'error'
    }
    paintImage(rec)
    if (rec === active()) syncPhoto(s)
  }

  function updateActions(s, rec) {
    const { item } = rec
    const isImage = item.kind === 'image'
    for (const button of [pick, viewer.querySelector('[data-choose]')]) {
      button.textContent = s.choosing ? 'שולח…' : action(item)
      button.disabled = !!s.choosing
      button.title =
        item.editable === false && !isImage ? 'פתיחת הדגם ללא שינוי' : 'בקשה חדשה על סמך הבחירה'
    }
    original.hidden = isImage
    const format = item.format || 'STL'
    original.querySelector('span').textContent = format
    original.title = original.ariaLabel = 'הורדת קובץ ' + format + ' מקורי'
    original.disabled = !!rec.downloading
    original.setAttribute('aria-busy', String(!!rec.downloading))
    details.querySelector('bdi').textContent = titleOf(item)
    details.querySelector('.ds-fit').textContent = item.reason || ''
    details.setAttribute('aria-label', 'פרטים ורישיון · ' + titleOf(item))
    const attribution = credits(item)
    if (attribution !== s.attribution) {
      panel.querySelector('.ds-credit').innerHTML = viewer.querySelector('.ds-credit').innerHTML =
        attribution
      s.attribution = attribution
    }
    if (!viewer.open) return
    viewer.dataset.kind = item.kind
    const photos = s.order.filter((r) => r.item.kind === 'image')
    gallery.hidden = !isImage || photos.length < 2
    gallery.querySelector('span').textContent = photos.indexOf(rec) + 1 + ' / ' + photos.length
    $('#discoveryFullTitle').textContent = titleOf(item)
    viewer.querySelector('[data-model]').hidden = isImage
    const facts = [
      isImage ? (item.drawing ? 'שרטוט ייחוס' : 'תמונת ייחוס') : format,
      item.components ? item.components + ' רכיבים' : '',
      item.referenceOnly ? 'תצוגה בלבד · ללא אימות להדפסה' : '',
      Array.isArray(item.size) && item.size.length === 3 && item.size.every(Number.isFinite)
        ? '⁦' + mm(item.size) + '⁩'
        : '',
      item.triangles ? Number(item.triangles).toLocaleString('en-US') + ' משולשים' : '',
      Number.isFinite(item.score) ? 'דירוג התאמה ⁦' + item.score + '/100⁩' : '',
      item.support ? 'מאזן הצבעות בסדנה ⁦' + (item.support > 0 ? '+' : '') + item.support + '⁩' : '',
    ]
    viewer.querySelector('.ds-facts').textContent = facts.filter(Boolean).join(' · ')
    viewer.querySelector('.ds-reason').textContent = item.reason || ''
    paintVotes(viewer, rec)
    paintImage(rec)
  }

  function focus(s, rec) {
    const old = active()
    s.active = rec.item.id
    if (old !== rec) {
      old?.node.classList.remove('ds-active')
      old?.button.setAttribute('aria-pressed', 'false')
      rec.node.classList.add('ds-active')
      rec.button.setAttribute('aria-pressed', 'true')
    }
    updateActions(s, rec)
  }

  function stopPreview(s) {
    if (!s.previewId) return
    s.previewId = null
    s.loadingStage = null
    clear()
  }
  async function showModel(s, rec) {
    if (s.previewId === rec.item.id) return
    stopPreview(s)
    s.previewId = rec.item.id
    const request = (s.loadingStage = {})
    notify(s, '')
    try {
      await preview(s.message, rec.item)
      if (s.loadingStage !== request || !current(s, rec)) return
      s.loadingStage = null
      heading(s)
    } catch (err) {
      if (s.loadingStage !== request || !current(s, rec)) return
      s.failed = rec.item.id
      stopPreview(s)
      notify(s, err.message || 'טעינת הדגם נכשלה. אפשר לנסות שוב.', true)
    }
  }
  function revealStage() {
    // On a phone the user may have scrolled down to the result strip. Only
    // an explicit preview or restore may bring a clipped model back onscreen.
    const stage = $('.stage')
    if (stage.getBoundingClientRect().top < 0)
      stage.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  }
  restore.onclick = () => {
    session.manual = true
    stopPreview(session)
    const source = session.records.get(session.message.task.discovery.selected)
    if (source) focus(session, source)
    notify(session, '')
    revealStage()
  }

  function resetZoom() {
    zoom.setAttribute('aria-pressed', 'false')
    zoom.setAttribute('aria-label', 'הגדלת התצוגה')
    zoom.parentNode.scrollTo(0, 0)
  }
  function inspect(rec, full = false) {
    const s = session
    s.manual = true
    if (rec.item.kind === 'image') s.photoPicked = rec.item.id
    if (rec.asset === 'error') rec.asset = 'queued'
    if (s.previewId && s.previewId !== rec.item.id) stopPreview(s)
    focus(s, rec)
    pump()
    paintImage(rec)
    notify(s, '')
    if (full || rec.item.kind === 'image') {
      resetZoom()
      if (!viewer.open) viewer.showModal()
      updateActions(s, rec)
    } else {
      viewer.close()
      revealStage()
      void showModel(s, rec)
    }
  }
  viewer.querySelector('[data-close]').onclick = () => viewer.close()
  viewer.querySelector('[data-model]').onclick = () => inspect(active())
  details.onclick = () => inspect(active(), true)
  function nextPhoto(direction) {
    if (gallery.hidden || !direction) return
    const photos = session.order.filter((r) => r.item.kind === 'image')
    const i = (photos.indexOf(active()) + direction + photos.length) % photos.length
    const rec = photos[i]
    inspect(rec, true)
    const frame = list.getBoundingClientRect()
    const tile = rec.node.getBoundingClientRect()
    if (tile.left < frame.left || tile.right > frame.right) list.scrollLeft += tile.right - frame.right
  }
  gallery.onclick = (e) => nextPhoto(Number(e.target.closest('[data-step]')?.dataset.step))
  viewer.onkeydown = (e) => {
    if (gallery.hidden || zoom.getAttribute('aria-pressed') === 'true') return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      nextPhoto(e.key === 'ArrowLeft' ? 1 : -1)
    }
  }
  zoom.onclick = () => {
    const rec = active()
    if (rec.asset === 'error') return inspect(rec, true)
    if (rec.asset !== 'ready') return
    if (zoom.getAttribute('aria-pressed') === 'true') return resetZoom()
    zoom.setAttribute('aria-pressed', 'true')
    zoom.setAttribute('aria-label', 'הקטנת התצוגה')
    const box = zoom.parentNode
    box.scrollTo((box.scrollWidth - box.clientWidth) / 2, (box.scrollHeight - box.clientHeight) / 2)
  }

  async function sendVote(rec, value) {
    const s = session
    if (rec.pendingVote !== undefined) return
    const next = rec.item.vote === value ? 0 : value
    rec.pendingVote = next
    paintVotes(rec.node, rec)
    if (viewer.open) paintVotes(viewer, rec)
    try {
      await vote(s.message, rec.item, next)
      if (!current(s, rec)) return
      rec.item = { ...rec.item, vote: next }
      notify(s, next ? 'הדירוג בסדנה עודכן' : 'הדירוג בסדנה הוסר')
    } catch (e) {
      notify(s, e.message || 'עדכון הדירוג נכשל', true)
    } finally {
      rec.pendingVote = undefined
      if (current(s, rec)) {
        paintVotes(rec.node, rec)
        if (viewer.open && rec === active()) paintVotes(viewer, rec)
      }
    }
  }
  for (const root of [list, viewer])
    root.addEventListener('click', (e) => {
      const button = e.target.closest('button')
      if (!button) return
      const rec =
        root === viewer ? active() : session.records.get(button.closest('[data-id]')?.dataset.id)
      if (!rec) return
      if (button.hasAttribute('data-preview')) inspect(rec)
      if (button.hasAttribute('data-vote')) void sendVote(rec, Number(button.dataset.vote))
    })
  list.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    const card = e.target.closest('[data-id]')
    if (!card) return
    e.preventDefault()
    const i = session.order.findIndex((r) => r.node === card)
    const next = { ArrowLeft: i + 1, ArrowRight: i - 1, Home: 0, End: session.order.length - 1 }[e.key]
    session.order[next]?.button.focus()
  }

  // Hold the candidate displayed under the action while a touch is in
  // progress. A new top match can arrive between pointerdown and click.
  panel.querySelector('.ds-footer').onpointerdown = (event) => {
    if (event.target.closest('button') && session) session.manual = true
  }

  original.onclick = async () => {
    const s = session,
      rec = active()
    if (!rec || rec.downloading || rec.item.kind !== 'stl') return
    s.manual = true
    rec.downloading = true
    updateActions(s, rec)
    notify(s, 'מוריד את קובץ המקור…')
    try {
      const blob = await api(assetPath(s, rec, 'original'), null, true)
      if (!current(s, rec)) return
      const link = document.createElement('a')
      link.download =
        titleOf(rec.item)
          .replace(/\.stl$/i, '')
          .replace(/[^\p{L}\p{N}_. -]/gu, '_')
          .slice(0, 100) +
        '.' +
        (rec.item.format || 'STL').toLowerCase()
      link.href = URL.createObjectURL(blob)
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 15000)
      notify(s, '')
    } catch (e) {
      notify(s, e.message || 'ההורדה נכשלה', true)
    } finally {
      rec.downloading = false
      if (current(s, rec) && active() === rec) updateActions(s, rec)
    }
  }
  pick.onclick = viewer.querySelector('[data-choose]').onclick = async () => {
    const s = session,
      rec = active()
    if (!rec || s.choosing) return
    s.manual = s.choosing = true
    updateActions(s, rec)
    stopPreview(s)
    notify(s, '')
    try {
      await choose(s.message, rec.item)
      if (s !== session) return
      if (rec.item.kind === 'image') s.photoPicked = rec.item.id
      viewer.close()
      notify(s, 'הבחירה נשלחה לסטודיו')
    } catch (e) {
      notify(s, e.message || 'הבחירה לא נשלחה', true)
    } finally {
      s.choosing = false
      if (s === session && active()) updateActions(s, active())
    }
  }

  function reconcile(s, d) {
    const held = document.activeElement
    const keyboard = list.contains(held)
    // Preserve the item under the user's eyes when new results sort ahead
    // of it. At the untouched RTL origin, show the newest best matches.
    let anchor = keyboard ? held.closest('[data-id]') : null
    if (!anchor && list.scrollLeft) {
      const bounds = list.getBoundingClientRect()
      anchor = s.order.find((r) => {
        const { right } = r.node.getBoundingClientRect()
        return right <= bounds.right + 1 && right > bounds.left
      })?.node
    }
    const before = anchor?.getBoundingClientRect().left
    const ids = new Set(d.items.map((item) => item.id))
    for (const [id, rec] of s.records)
      if (!ids.has(id)) {
        if (id === s.previewId) stopPreview(s)
        if (id === s.active) viewer.close()
        release(rec)
        s.records.delete(id)
      }
    s.order = d.items.map((item, i) => {
      let rec = s.records.get(item.id)
      if (!rec) {
        rec = card(item)
        s.records.set(item.id, rec)
        paintImage(rec)
      }
      rec.item = item
      paintCard(rec, item.id === d.selected || d.references?.includes(item.id), item.id === s.active)
      const here = list.children[i]
      if (here !== rec.node) {
        if (list.moveBefore && rec.node.isConnected) list.moveBefore(rec.node, here || null)
        else list.insertBefore(rec.node, here || null)
      }
      return rec
    })
    if (keyboard && held.isConnected && document.activeElement !== held)
      held.focus({ preventScroll: true })
    if (anchor?.isConnected) {
      const shift = anchor.getBoundingClientRect().left - before
      if (Math.abs(shift) > 1) list.scrollLeft += shift
    }
    pagination()
  }

  function refresh(all) {
    messages = all
    const s = session
    if (!s) return
    const m = messages.find((m) => m.id === s.token || m.submission === s.token)
    const d = m?.task?.discovery
    if (!d) {
      if (s.message) hide()
      return
    }
    const stage = m.task.progress?.stage
    const searching = !m.hasFile && live.has(stage) && (live.has(d.stage) || d.stage === 'selected')
    s.message = m
    s.token = m.id
    s.hadFrame ||= !!m.task.frame
    // The search workers also stream short status labels. These should not
    // trigger a carousel layout or disturb a scrolling gesture.
    const items = JSON.stringify([d.selected, d.references, d.items])
    const changed = s.items !== items
    const signature = JSON.stringify([
      d.stage,
      d.label,
      d.query,
      d.skipped,
      d.links,
      d.webUnavailable,
      stage,
      !!m.hasFile,
      s.hadFrame,
      $('#studio').hidden,
    ])
    if (!changed && s.signature === signature) return
    s.signature = signature
    s.items = items
    if ((s.searching && !searching) || (!s.hasFile && m.hasFile)) stopPreview(s)
    s.hasFile = !!m.hasFile
    s.searching = searching
    panel.hidden = false
    results.hidden = !d.items.length
    const links = d.links || []
    const sources = $('#discoverySources')
    sources.hidden = !links.length
    sources.querySelector('bdi').textContent = links.length
    const linkKey = JSON.stringify(links)
    if (linkKey !== s.linkKey) {
      s.linkKey = linkKey
      const rows = $('#sourcePages .sourceList')
      rows.replaceChildren()
      for (const { url, title, site, type } of links) {
        try {
          const page = new URL(url)
          if (page.protocol !== 'https:' || page.username || page.password) continue
          const a = document.createElement('a')
          a.target = '_blank'
          a.rel = 'noopener noreferrer'
          a.href = page.href
          a.innerHTML =
            '<span>' +
            esc(type) +
            '</span><div><bdi>' +
            esc(title) +
            '</bdi><small>' +
            esc(site) +
            '</small></div>' +
            icon('ArrowUpLeft')
          rows.append(a)
        } catch {}
      }
    }
    empty.hidden = !!d.items.length
    if (!empty.hidden) {
      const note = links.length
        ? 'לחצו על ״מקורות״ להצגת קבצים ושרטוטים באתרים חיצוניים.'
        : live.has(d.stage)
          ? 'התוצאות יופיעו כאן ברגע שיימצאו.'
          : d.stage === 'stopped'
            ? 'אפשר להתחיל חיפוש חדש בסטודיו.'
            : d.webUnavailable
              ? 'חלק ממקורות הרשת לא היו זמינים. אפשר לנסות שוב.'
              : 'אפשר לנסות שם אחר, מספר חלק או תמונה.'
      empty.querySelector('p').textContent = d.skipped
        ? 'קבצים שלא עברו בדיקה · ' + d.skipped + '. ' + note
        : note
    }
    if (changed) reconcile(s, d)
    const recommended = s.records.get(d.selected)
    const model =
      recommended?.item.kind === 'stl'
        ? recommended
        : s.order.find(
            ({ item }) =>
              item.kind === 'stl' &&
              item.vote !== -1 &&
              (item.support ?? 0) >= 0 &&
              (item.support > 0 || item.score >= 65 || s.order.length === 1)
          )
    const reference =
      searching &&
      ['images', 'ranking'].includes(d.stage) &&
      s.order.find(({ item }) => item.kind === 'image' && item.vote !== -1 && (item.support ?? 0) >= 0)
    const target = (s.manual && active()) || recommended || reference || model || s.order[0]
    if (!s.manual && s.previewId && model !== target) stopPreview(s)
    if (target && (changed || target !== active())) focus(s, target)
    heading(s)
    if (!$('#studio').hidden) {
      pump()
      if (!s.manual && searching && target && target === model && target.item.id !== s.failed)
        void showModel(s, target)
    }
  }

  function hide() {
    const s = session
    if (!s) return
    session = null
    syncPhoto(null)
    clearTimeout(s.timer)
    stopPreview(s)
    viewer.close()
    large.removeAttribute('src')
    panel.hidden = true
    $('#sourcePages').close()
    for (const rec of s.records.values()) release(rec)
  }
  function watch(id) {
    if (!id) return hide()
    if (id !== session?.token && id !== session?.message?.id && id !== session?.message?.submission) {
      hide()
      session = { token: id, records: new Map(), order: [] }
    }
    refresh(messages)
  }
  $('#discoveryDismiss').onclick = hide
  window.addEventListener('studio-visible', () => {
    refresh(messages)
    pump()
  })
  return { watch, refresh, hide }
}
