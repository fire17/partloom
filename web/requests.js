import { youtubeReference, videoTime } from '../shared/youtube.js'
import { setupPrinter } from './printer.js'
import { sessions } from './sessions.js'
import { initKernel, kernel, linkedExample } from './kernel.js'
import { conversation } from './conversation.js'
import { liveStudio, seeViews, readMesh } from './live.js'
import { rememberLibrary, warmLibrary, forgetLibrary } from './cache.js'
import { initCommons } from './commons.js'
import { initReferences, showReferences } from './references.js'
import { initCodeMode } from './code.js'
import { outbox } from './outbox.js'
import { hosted, member, resumeTransport } from './link.js'
import { setupLink, activity, running } from './genie.js'
import { $, $$, esc, icon, api, toast, modal, close, mm } from './ui.js'
import { measure } from './measure.js'
import { modelById } from '../shared/models.js'
const time = (t) =>
  '<time>' + new Date(t).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) + '</time>'
const status = {
  queued: 'ממתין לגשר',
  sending: 'בהעברה למחשב',
  delivered: 'נמסר למחשב לחיתוך',
  cancelled: 'בוטל',
}
function soundtrack(m) {
  const v = m.task?.video
  if (!v || v.hasAudio === undefined) return ''
  const label = v.speech?.count
    ? 'תמלול אוטומטי · ' + v.speech.count + ' קטעים' + (v.speech.status === 'partial' ? ' · חלקי' : '')
    : !v.hasAudio
      ? 'ללא ערוץ שמע'
      : v.speech?.status === 'no-speech'
        ? 'שמע קיים · לא זוהה דיבור'
        : 'שמע קיים · אין תמלול זמין'
  if (!v.speech?.count) return '<p>' + label + '</p>'
  return (
    '<details class="speech" data-speech="' +
    m.id +
    '"><summary>' +
    label +
    '</summary><div></div></details>'
  )
}
const blank = (glyph, title, text) =>
  '<div class="empty">' + icon(glyph) + '<h2>' + title + '</h2><p>' + text + '</p></div>'
const readOnly = (m) =>
  m?.task?.progress.source?.kind === 'stl' && m.task.progress.source.editable === false
export function initRequests(navigate, page, current, open, studio) {
  let ai = false,
    last,
    events,
    version = 0
  const showLink = setupLink(sync),
    showPrinter = setupPrinter(sync)
  function showStatus(state) {
    showLink(state)
    showPrinter(state)
  }
  const outbound = outbox(sync)
  let currentMessages = []
  const refs = initReferences((youtube) => {
    const saved = currentMessages.find(
      (m) => m.hasFile && m.task?.series?.total > 1 && m.task.video?.youtube === youtube
    )
    if (!saved) return null
    const id = saved.task.series.id
    return {
      count: currentMessages.filter((m) => m.task?.series?.id === id).length,
      open: () => work.openSeries(id),
    }
  })
  initCommons(refs)
  let busy = false,
    poll,
    online = false,
    loading = false
  const loaded = new Map()
  const live = liveStudio(studio, reviewVersion, sync)
  const chat = conversation({
    studio,
    live,
    sync,
    sendDesign,
    navigate,
    displayModel,
    available: () => online || member(),
  })
  let recent = [],
    archive = []
  initKernel()
  const work = sessions({
    studio,
    live,
    chat,
    refs,
    navigate,
    hydrate(rows) {
      archive = rows
      showMessages(recent)
    },
  })
  const code = initCodeMode(studio, sendDesign, live.detach, () =>
    $('#review').hidden
      ? null
      : currentMessages.find((m) => m.id === $('#review').dataset.version && !readOnly(m))
  )
  function openExample() {
    if (!online || !linkedExample()) return
    if (page() !== 'studio') navigate('studio')
    code.openExample()
  }
  window.addEventListener('hashchange', openExample)
  async function sendDesign(form) {
    if (!form.has('kernel')) form.set('kernel', kernel())
    const id = crypto.randomUUID()
    form.set('submission', id)
    const selected = $('#mode').value
    form.set('reasoning', ['medium', 'max'].includes(selected) ? selected : 'high')
    const result = await outbound.send(form)
    work.submitted(id, form.get('body'), form.get('kernel'))
    live.follow(id)
    chat.reset()
    if (page() !== 'studio') navigate('studio')
    // The persistent outbox requests a refresh on delivery. Do not tie up
    // the composer while waiting for an unrelated download on the link.
    if (result.stored) {
      if (!online) toast('נשמר במכשיר · יישלח כשהחיבור יחזור')
    } else await sync()
  }
  function revise(parent) {
    modal(
      'גרסה חדשה',
      '<p>' +
        esc(parent.task.progress.label) +
        '</p><p dir="ltr">' +
        mm(parent.task.progress.size) +
        '</p><form id="revision"><textarea class="editor" placeholder="מה לשנות? לדוגמה, הגדילו את החורים לקוטר 6 מ״מ" maxlength="2500" required></textarea><p>הגרסה הקודמת תישאר זמינה להשוואה.</p><button class="primary">שליחה ל־Genie</button></form>'
    )
    $('#revision textarea').focus()
    $('#revision').onsubmit = async (e) => {
      e.preventDefault()
      const text = $('#revision textarea').value.trim()
      if (!text) return
      const f = new FormData()
      f.set('parent', parent.id)
      f.set('body', text)
      f.set('genie', 'design')
      $('#revision button').disabled = true
      try {
        await sendDesign(f)
        close()
      } catch (err) {
        close()
        toast(err.message)
      }
    }
  }
  function reviewVersion(id, el) {
    const m = currentMessages.find((x) => x.id === id)
    if (!m?.task?.progress?.size) {
      el.hidden = true
      return
    }
    el.hidden = false
    const parent = currentMessages.find((x) => x.id === m.task.parent)
    const children = currentMessages.filter((x) => x.task?.parent === id && x.task.progress.size)
    const p = m.task.progress
    el.dataset.version = id
    el.dataset.reference = String(!!p.source?.referenceOnly)
    el.dataset.motion = JSON.stringify({ pair: m.task.motionPair, mechanism: p.metrics?.mechanism })
    el.innerHTML =
      '<h3><bdi>' +
      esc(p.label) +
      '</bdi></h3><p>גרסה ' +
      Number(m.task.revision) +
      ' · ' +
      (Number.isFinite(p.volume) ? (p.volume / 1000).toFixed(2) + ' סמ״ק' : 'תצוגת ייחוס') +
      '</p><div class="buttons"><button id="editDesign" class="outline">' +
      icon('Pencil') +
      'בקשת שינוי</button></div>'
    el.querySelector('#editDesign').hidden = readOnly(m)
    el.querySelector('#editDesign').onclick = () => revise(m)
    const add = (text, fn) => {
      const button = document.createElement('button')
      button.className = 'outline'
      button.textContent = text
      button.onclick = fn
      el.querySelector('.buttons').append(button)
    }
    if (m.task.video && m.frameCount)
      add(m.task.video.youtube ? 'רצף מ־YouTube' : 'תמונות מהסרטון', () => showReferences(m))
    const gallery = m.task.discovery ? id : p.source?.discoveryId
    if (gallery && currentMessages.some((x) => x.id === gallery))
      add('תוצאות החיפוש', () => chat.show(gallery))
    if (readOnly(m)) {
      const note = document.createElement('p')
      note.className = 'verdict limited'
      note.textContent = p.source.referenceOnly
        ? 'תצוגת CAD · ' + (p.source.components || '') + ' רכיבים. הרשת אינה גוף סגור מאומת להדפסה.'
        : 'הרכבה של ' + Number(p.source.shells) + ' גופים · תצוגה והורדה בלבד. הנפח משוער.'
      el.querySelector('.buttons').before(note)
    }
    if (p.source) {
      const info = document.createElement('p')
      info.className = 'sourceLine'
      info.dir = 'auto'
      const label = document.createElement(p.source.url ? 'a' : 'span')
      if (p.source.url) {
        label.href = p.source.url
        label.target = '_blank'
        label.rel = 'noopener noreferrer'
      }
      label.textContent = [
        p.source.author?.includes(p.source.source) ? null : p.source.source,
        p.source.author,
        p.source.license,
      ]
        .filter(Boolean)
        .join(' · ')
      info.append(label)
      if (p.source.otherViews?.length) {
        const list = document.createElement('details')
        list.className = 'sourceViews'
        const head = document.createElement('summary')
        head.textContent = p.source.otherViews.length + 1 + ' תמונות ששימשו לעיצוב'
        list.append(head)
        for (const [i, photo] of [p.source, ...p.source.otherViews].entries()) {
          const row = document.createElement('p')
          row.className = 'sourceLine'
          const link = document.createElement('a')
          link.href = photo.url
          link.rel = 'noopener noreferrer'
          link.target = '_blank'
          link.dir = 'auto'
          link.textContent = i + 1 + '. ' + photo.title
          const credit = document.createElement('span')
          credit.dir = 'auto'
          credit.textContent = [photo.source, photo.author, photo.license].filter(Boolean).join(' · ')
          row.append(link, document.createElement('br'), credit)
          list.append(row)
        }
        el.querySelector('.buttons').before(list)
      } else el.querySelector('.buttons').before(info)
      if (p.source.kind === 'stl') {
        const link = document.createElement('a')
        link.className = 'outline'
        const cad = p.source.format
        link.href = '/api/messages/' + (cad ? id + '/original/' + p.source.id : id + '/origin')
        link.download = 'original.' + (cad || 'STL').toLowerCase()
        link.textContent = cad ? 'הורדת ' + cad + ' מקורי' : 'הורדת המקור'
        el.querySelector('.buttons').append(link)
      }
    }
    if (p.stage === 'sourced')
      add(p.metrics?.cameras?.length ? 'שש זוויות' : 'ארבע זוויות', () => seeViews(m))
    if (p.engine?.model) {
      const engine = document.createElement('div')
      engine.className = 'designEngine'
      engine.dir = 'ltr'
      engine.textContent = [p.engine.model, p.engine.effort, p.metrics?.sculta ? 'Sculta' : null]
        .filter(Boolean)
        .join(' · ')
      el.querySelector('.buttons').before(engine)
    }
    if (p.metrics) {
      const checks = document.createElement('details')
      checks.className = 'measurements'
      const summary = document.createElement('summary')
      summary.textContent =
        p.triangles.toLocaleString('en-US') +
        ' משולשים · ' +
        p.instances +
        (p.instances === 1 ? ' פעולה' : ' פעולות') +
        (p.metrics.probes?.length ? ' · ' + p.metrics.probes.length + ' מדידות' : '')
      checks.append(summary)
      const surface = document.createElement('p')
      surface.textContent = 'שטח פנים ' + (p.metrics.surfaceMm2 / 100).toFixed(2) + ' סמ״ר'
      checks.append(surface)
      if (p.metrics.sculta) {
        const { unique, instances, bores, strict } = p.metrics.sculta
        const line = document.createElement('p')
        line.textContent = 'Sculta · ' + instances + ' מופעים מתוך ' + unique + ' צורות שנבדקו'
        if (strict) line.textContent += ' · הרשת הסופית עברה בדיקת תקינות'
        checks.append(line)
        if (bores?.length) {
          const holes = document.createElement('p')
          holes.textContent =
            'קטרים שזוהו ברשת הסופית במ״מ · ' +
            bores.map((b) => 'Ø' + Number(b.diameter.toFixed(2))).join(' · ')
          checks.append(holes)
        }
      }
      if (p.metrics.staticGap) {
        const gap = document.createElement('p'),
          { mm, atLeast } = p.metrics.staticGap
        gap.textContent =
          'מרווח מזערי בתנוחה המוצגת · ' +
          (atLeast ? 'לפחות ' : '') +
          mm +
          ' מ״מ. התנועה דורשת בדיקה בהרכבה.'
        surface.after(gap)
      }
      if (p.metrics.travel) {
        const detail = document.createElement('p')
        const t = p.metrics.travel
        detail.textContent =
          (t.ok ? 'מרווחים בחמש תנוחות' : 'בדיקת התנועה דורשת תיקון') +
          ' · ' +
          t.samples
            .map(
              (s) => s.value * 100 + '% ' + (s.ok ? (s.gap.atLeast ? '≥' : '') + s.gap.mm + ' מ״מ' : '✗')
            )
            .join(' · ') +
          (!t.changed ? ' · לא נמדד שינוי בגאומטריה' : '')
        checks.append(detail)
      }
      for (const probe of p.metrics.probes || []) {
        const line = document.createElement('p')
        line.dir = 'auto'
        line.textContent =
          (probe.pass == null ? '' : probe.pass ? '✓ ' : '✗ ') +
          probe.label +
          ' · ' +
          probe.materialMm +
          ' mm' +
          (probe.target != null ? ' / ' + probe.target + ' mm' : '')
        checks.append(line)
      }
      el.querySelector('.buttons').before(checks)
    }
    if (p.reports?.length) {
      const verdict = document.createElement('p')
      const limited = p.stage === 'draft'
      verdict.className = 'verdict' + (limited ? ' limited' : '')
      verdict.textContent =
        (limited ? 'טיוטה · נדרשת בדיקה' : 'בדיקה חזותית הושלמה') +
        ' · ' +
        (p.reports.length === 1 ? 'סבב אחד' : p.reports.length + ' סבבים')
      const detail = document.createElement('p')
      detail.className = 'finding'
      detail.dir = 'auto'
      detail.textContent = p.reports.at(-1).note
      el.querySelector('.buttons').before(verdict, detail)
      add(p.metrics?.cameras?.length ? 'שש זוויות' : 'ארבע זוויות', () => seeViews(m))
    }
    if (!readOnly(m) && (m.body || m.mime))
      add(p.reports?.length ? 'בדיקה נוספת' : 'בדיקה חזותית', async (e) => {
        const f = new FormData()
        f.set('parent', id)
        f.set('body', m.body || 'בדיקה נוספת מול תמונות הייחוס')
        f.set('genie', 'design')
        f.set('recheck', 'yes')
        const button = e.currentTarget
        button.disabled = true
        try {
          await sendDesign(f)
        } catch (err) {
          toast(err.message)
        } finally {
          button.disabled = false
        }
      })
    if (navigator.clipboard)
      add('קישור למודל', async () => {
        try {
          await navigator.clipboard.writeText(location.origin + '/#design=' + id)
          toast('הקישור הועתק · זמין לחברי הסדנה')
        } catch {
          toast('הדפדפן חסם העתקה ללוח')
        }
      })
    for (const v of [parent, ...children]) {
      if (!v?.hasFile) continue
      const b = document.createElement('button')
      b.className = 'outline'
      b.textContent =
        'גרסה ' +
        v.task.revision +
        (children.length > 1 ? ' · ' + v.task.progress.label.slice(0, 25) : '')
      b.title = v.body
      b.onclick = () => displayModel(v.id, true)
      el.querySelector('.buttons').append(b)
    }
    if (parent?.task?.progress?.size) {
      const delta = p.size.map((x, i) => +(x - parent.task.progress.size[i]).toFixed(2))
      const sign = (n) => (n > 0 ? '+' + n : String(n))
      const axes = delta.map((d, i) => (d ? 'XYZ'[i] + ' ' + sign(d) + ' mm' : '')).filter(Boolean)
      const change = +(100 * (p.volume / parent.task.progress.volume - 1)).toFixed(1)
      const diff = document.createElement('p')
      diff.textContent =
        'שינוי מגרסה ' +
        parent.task.revision +
        ' · ' +
        (axes.length ? '⁦' + axes.join(' · ') + '⁩ · ' : '') +
        'נפח ⁦' +
        sign(change) +
        '%⁩'
      el.append(diff)
    }
  }
  let selection = 0
  window.addEventListener('studio-select', () => selection++)
  async function displayModel(id, compare = false) {
    const ticket = ++selection
    try {
      const m = currentMessages.find((x) => x.id === id)
      if (!m?.hasFile) return
      const blob = await api('messages/' + id + '/result', null, true)
      const mesh = await readMesh(blob, false)
      if (ticket === selection)
        studio.showMesh(
          mesh,
          m.task?.progress.label || 'design.stl',
          (el) => reviewVersion(id, el),
          compare
        )
    } catch (e) {
      toast(e.message)
    }
  }
  if (hosted)
    document.addEventListener('click', async (e) => {
      const a = e.target.closest('a[href^="/api/"]')
      if (!a) return
      e.preventDefault()
      try {
        const file = await api(a.getAttribute('href').slice(5), null, true)
        const blob = URL.createObjectURL(file),
          temp = document.createElement('a')
        temp.href = blob
        temp.download = a.download || 'partloom-' + a.pathname.split('/')[3] + '.stl'
        temp.click()
        setTimeout(() => URL.revokeObjectURL(blob), 15000)
      } catch (err) {
        toast(err.message)
      }
    })
  function showJobs(jobs) {
    $('#jobs').innerHTML =
      jobs
        .map(
          (j) =>
            '<div class="entry"><div><h3>' +
            esc(j.name) +
            '</h3><p dir="ltr">' +
            mm(j.size) +
            ' · ' +
            esc(j.material) +
            '</p>' +
            time(j.created) +
            '</div><div class="buttons"><strong>' +
            status[j.status] +
            '</strong>' +
            (j.status !== 'cancelled'
              ? '<a class="outline" href="/api/jobs/' +
                j.id +
                '/file" download>' +
                icon('Download') +
                ' STL</a>'
              : '') +
            (j.status === 'queued'
              ? '<button class="outline" data-cancel="' + j.id + '">ביטול</button>'
              : '') +
            '</div></div>'
        )
        .join('') ||
      blank('Layers', 'התור ריק', 'פתחו מודל בסטודיו והוסיפו אותו לתור אחרי בדיקת המידות.')
    $$('[data-cancel]').forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api('jobs/' + b.dataset.cancel + '/cancel', {})
            await sync()
          } catch (e) {
            toast(e.message)
          }
        })
    )
  }
  let inboxDirty = false
  window.addEventListener('requests-visible', () => {
    if (inboxDirty) renderInbox(currentMessages)
  })
  function showMessages(rows) {
    recent = rows
    const ids = new Set(rows.map((m) => m.id))
    archive = archive.filter((m) => !ids.has(m.id))
    const messages = [...rows, ...archive]
    currentMessages = messages
    work.refresh(messages)
    if (!$('#attachment').hidden) refs.recognize()
    chat.refresh(messages)
    live.refresh(messages)
    if (!$('#review').hidden) reviewVersion($('#review').dataset.version, $('#review'))
    if (messages.length && page() !== 'requests') {
      inboxDirty = true
      return
    }
    renderInbox(messages)
  }
  function renderInbox(messages) {
    inboxDirty = false
    const previousSpeech = new Map($$('[data-speech][open]').map((el) => [el.dataset.speech, el]))
    const expanded = $$('[data-log][open]').map((el) => el.dataset.log)
    const previous = new Map($$('[data-media]').map((el) => [el.dataset.media, el]))
    $('#messages').innerHTML =
      messages
        .map((m, i) => {
          const type = m.mime?.startsWith('image/') ? 'img' : 'video',
            model = m.draft && modelById(m.draft.id)
          return (
            '<article class="message">' +
            (m.author ? '<bdi class="author">' + esc(m.author) + '</bdi>' : '') +
            time(m.created) +
            '<p class="question" dir="auto">' +
            esc(m.body || 'קובץ לבדיקה') +
            '</p>' +
            (m.mime && !(m.task?.series?.position > 1)
              ? '<' +
                type +
                ' data-media="' +
                m.id +
                '" ' +
                (hosted ? '' : 'src="/api/messages/' + m.id + '/media" ') +
                (type === 'img'
                  ? 'alt="תמונת ייחוס" loading="lazy">'
                  : 'controls playsinline preload="none"></video>')
              : '') +
            soundtrack(m) +
            activity(m) +
            (m.reply ? '<p dir="auto">' + esc(m.reply) + '</p>' : '') +
            (model
              ? '<p>טיוטה לפי תבנית · ' + model.name + ' · יש לבדוק את כל המידות</p>'
              : m.hasFile || m.task
                ? ''
                : '<p>טרם צורף מודל</p>') +
            '<div class="buttons">' +
            (m.task?.mode === 'design' &&
            !m.hasFile &&
            ['stopped', 'error', 'interrupted'].includes(m.task.progress.stage) &&
            !m.body.includes('Code Mode ·')
              ? '<button class="outline" data-retry="' + m.id + '">ניסיון נוסף</button>'
              : '') +
            (m.task?.discovery
              ? '<button class="outline" data-discover="' +
                m.id +
                '">תוצאות החיפוש · ' +
                m.task.discovery.items.length +
                '</button>'
              : '') +
            (running(m.task) && m.task.mode === 'design'
              ? '<button class="outline" data-watch="' +
                m.id +
                '">צפייה בסטודיו</button><button class="outline" data-stop="' +
                m.id +
                '">עצירת התכנון</button>'
              : '') +
            (m.frameCount
              ? '<button class="outline" data-gallery="' +
                i +
                '">תמונות ייחוס · ' +
                (m.frameCount + (type === 'img' ? 1 : 0)) +
                '</button>'
              : '') +
            (m.mime ? '<button class="outline" data-measure="' + i + '">מדידה לפי סרגל</button>' : '') +
            (m.hasFile
              ? '<button class="primary" data-result="' +
                m.id +
                '">' +
                (m.task ? 'פתיחה בסטודיו' : 'תצוגת STL') +
                '</button><a class="outline" href="/api/messages/' +
                m.id +
                '/result" download>הורדת הקובץ</a>'
              : '') +
            (model ? '<button class="primary" data-open="' + i + '">פתיחה בסטודיו</button>' : '') +
            (m.task?.mode === 'design' && m.task.progress.size && !readOnly(m)
              ? '<button class="outline" data-revise="' +
                m.id +
                '">' +
                icon('Pencil') +
                'בקשת שינוי</button>'
              : '') +
            (m.task?.mode === 'thread'
              ? '<button class="outline" data-follow>' + icon('Reply') + 'המשך שיחה</button>'
              : '') +
            (m.task
              ? ''
              : '<button class="outline" data-reply="' +
                m.id +
                '">' +
                icon('Reply') +
                'תגובה</button>') +
            (m.canDelete === false
              ? ''
              : '<button class="square" aria-label="מחיקת הבקשה" data-delete="' +
                m.id +
                '">' +
                icon('Trash2') +
                '</button>') +
            '</div></article>'
          )
        })
        .join('') ||
      blank(
        'MessagesSquare',
        'כאן יופיעו בקשות העיצוב',
        'כתבו בסטודיו מה ליצור. אפשר לצרף תמונה או סרטון של החלק ליד סרגל.'
      )
    for (const panel of $$('[data-speech]')) {
      if (previousSpeech.has(panel.dataset.speech)) {
        panel.replaceWith(previousSpeech.get(panel.dataset.speech))
        continue
      }
      panel.ontoggle = async () => {
        const list = panel.querySelector('div')
        if (!panel.open || list.childNodes.length) return
        list.textContent = 'טוען תמלול…'
        try {
          const { segments } = await api('messages/' + panel.dataset.speech + '/transcript')
          const player = panel.closest('article').querySelector('video')
          const entries = segments.map(([a, , text]) => {
            const row = document.createElement(player ? 'button' : 'p')
            row.dir = 'auto'
            row.textContent = videoTime(a) + '  ' + text
            if (player)
              row.onclick = () => {
                const current = panel.closest('article').querySelector('video')
                if (!current) return
                current.currentTime = a
                current.play().catch(() => toast('לחצו על הפעלה בנגן'))
              }
            return row
          })
          list.replaceChildren(...entries)
        } catch (e) {
          list.replaceChildren()
          panel.open = false
          toast(e.message)
        }
      }
    }
    for (const key of expanded) {
      const log = $('[data-log="' + key + '"]')
      if (log) log.open = true
    }
    for (const [id, url] of loaded)
      if (!messages.some((m) => m.id === id)) {
        URL.revokeObjectURL(url)
        loaded.delete(id)
      }
    for (const el of $$('[data-media]')) {
      const id = el.dataset.media
      if (previous.has(id)) {
        el.replaceWith(previous.get(id))
        continue
      }
      if (!hosted) continue
      const load = async () => {
        if (el.hasAttribute('src')) return
        try {
          const blob = await api('messages/' + id + '/media', null, true)
          if (el.isConnected) {
            const url = URL.createObjectURL(blob)
            loaded.set(id, url)
            el.src = url
          }
        } catch (err) {
          toast(err.message)
        }
      }
      const observer = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) {
          observer.disconnect()
          load()
        }
      })
      observer.observe(el)
    }
    for (const b of $$('[data-retry]'))
      b.onclick = () => {
        const m = messages.find((row) => row.id === b.dataset.retry)
        if (m.task?.series && m.task.video?.focus) {
          b.disabled = true
          return api('messages/' + m.id + '/retry-part', {})
            .then(() => sync())
            .then(() => work.select(m.id))
            .catch((err) => toast(err.message))
            .finally(() => {
              b.disabled = false
            })
        }
        const parent = messages.find((row) => row.id === m.task.parent && row.hasFile)
        const gallery = m.task.discovery
        const selected = gallery?.items.find((item) => item.id === gallery.selected)
        const notes = [
          parent ? 'המשך מגרסה ' + parent.task.revision : '',
          gallery?.references?.length > 1
            ? 'חיפוש מחדש של תמונות ייחוס'
            : selected
              ? 'מקור שנבחר · ' + selected.title
              : '',
          m.mime ? 'יצורפו הקובץ והתמונות מהבקשה הקודמת' : '',
        ].filter(Boolean)
        modal(
          'ניסיון נוסף',
          '<form id="retryDesign"><textarea class="editor" dir="auto" maxlength="2500" aria-label="בקשה לעריכה"></textarea><p>' +
            esc(
              notes.join(' · ') ||
                'הטקסט נשמר. אפשר לערוך אותו לפני השליחה ולצרף פרטים על קובץ מקומי אם צריך.'
            ) +
            '</p><button class="primary">שליחה ל־Genie</button></form>'
        )
        const text = $('#retryDesign textarea')
        text.value = m.body
        text.required = !m.mime
        text.focus()
        $('#retryDesign').onsubmit = async (e) => {
          e.preventDefault()
          const submit = $('#retryDesign button')
          submit.disabled = true
          const f = new FormData()
          f.set('genie', 'design')
          f.set('body', text.value.trim())
          if (parent) f.set('parent', parent.id)
          else if (
            gallery?.mode === 'inspiration' &&
            (gallery.references?.length > 1 || text.value.trim() !== m.body)
          )
            f.set('strategy', 'inspiration')
          else if (selected) {
            f.set('sourceTask', m.id)
            f.set('choice', selected.id)
            f.set('strategy', gallery.mode === 'hybrid' ? 'hybrid' : 'search')
          } else if (gallery) f.set('strategy', gallery.mode)
          try {
            if (m.mime && !m.task?.video?.youtube) {
              if (m.task?.video) f.set('frameTimes', JSON.stringify(m.task.video.times))
              const file = (path) => api('messages/' + m.id + '/' + path, null, true)
              f.set('media', await file('media'), 'reference')
              for (let i = 0; i < m.frameCount; i++)
                f.append('frame', await file('frames/' + i), 'frame-' + i)
            }
            if (!text.isConnected || !$('#dialog').open) return
            await sendDesign(f)
            if (text.isConnected) close()
          } catch (err) {
            toast(err.message)
          } finally {
            submit.disabled = false
          }
        }
      }
    for (const button of $$('[data-discover]'))
      button.onclick = () => chat.show(button.dataset.discover, true)
    for (const button of $$('[data-watch]'))
      button.onclick = () => {
        void work.select(button.dataset.watch)
      }
    for (const button of $$('[data-stop]'))
      button.onclick = async () => {
        try {
          await api('messages/' + button.dataset.stop + '/stop', {})
          await sync()
        } catch (err) {
          toast(err.message)
        }
      }
    for (const button of $$('[data-follow]'))
      button.onclick = () => {
        navigate('studio')
        $('#mode').value = 'thread'
        $('#mode').onchange()
        $('#idea').focus()
      }
    for (const button of $$('[data-revise]'))
      button.onclick = () => revise(messages.find((m) => m.id === button.dataset.revise))
    for (const button of $$('[data-gallery]'))
      button.onclick = () => showReferences(messages[button.dataset.gallery])
    $$('[data-measure]').forEach(
      (b) => (b.onclick = () => measure(b.closest('.message').querySelector('img,video')))
    )
    for (const b of $$('[data-result]')) b.onclick = () => displayModel(b.dataset.result)
    $$('[data-open]').forEach((b) => (b.onclick = () => open(messages[b.dataset.open].draft)))
    $$('[data-reply]').forEach(
      (b) =>
        (b.onclick = () => {
          const draft = current()
          modal(
            'עדכון תגובה',
            '<form id="response"><textarea class="editor" placeholder="התגובה האחרונה תופיע לכל הסדנה" required maxlength="2500"></textarea>' +
              (draft
                ? '<label><input id="include" type="checkbox">צירוף הטיוטה הפתוחה בסטודיו · ' +
                  esc(modelById(draft.id).name) +
                  '</label>'
                : '') +
              '<label>צירוף STL<input id="responseFile" type="file" accept=".stl"></label><button class="primary">שמירת תגובה</button></form>'
          )
          $('#response').onsubmit = async (e) => {
            e.preventDefault()
            try {
              const reply = $('#response textarea').value,
                file = $('#responseFile').files[0]
              if (file) {
                const f = new FormData()
                f.set('file', file)
                f.set('reply', reply)
                await api('messages/' + b.dataset.reply + '/result', f)
              } else
                await api('messages/' + b.dataset.reply + '/reply', {
                  reply,
                  draft: $('#include')?.checked ? draft : null,
                })
              close()
              await sync()
            } catch (err) {
              close()
              toast(err.message)
            }
          }
        })
    )
    $$('[data-delete]').forEach(
      (b) =>
        (b.onclick = () => {
          modal(
            'מחיקת בקשה',
            '<p>מחיקה תסיר לצמיתות את הבקשה, הקבצים וכל היסטוריית הבנייה של גרסה זו מספריית הסדנה בכל המכשירים.</p><button id="remove" class="primary">מחיקה</button>'
          )
          $('#remove').onclick = async () => {
            close()
            try {
              await api('messages/' + b.dataset.delete + '/remove', {})
              await sync()
            } catch (e) {
              toast(e.message)
            }
          }
        })
    )
  }
  let pendingRefresh = false,
    retries = 0
  function refresh() {
    if (loading) pendingRefresh = true
    else void sync()
  }
  let lastSync = 0
  function resume() {
    retries = 0
    resumeTransport()
    refresh()
  }
  if (hosted) {
    document.addEventListener('resume', resume)
    window.addEventListener('focus', () => {
      if (Date.now() - lastSync > 8000) resume()
    })
  }
  window.addEventListener('genie-update', refresh)
  window.addEventListener('online', resume)
  if (hosted) {
    const disconnected = () => {
      online = false
      studio.shelf.disconnected()
      showStatus()
      void outbound.refresh(false)
    }
    window.addEventListener('offline', disconnected)
    document.addEventListener('freeze', disconnected)
  }
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) resume()
  })
  async function sync() {
    const id = ++version
    loading = true
    try {
      const s = await api('state')
      if (id !== version) return
      if (s.genie?.enabled) retries = 0
      lastSync = Date.now()
      showStatus(s)
      if (online && s === last?.state) {
        void outbound.refresh(true)
        return
      }
      ai = s.ai
      if (s.waiting) forgetLibrary()
      else rememberLibrary(s)
      work.available(s.genie?.enabled || member())
      studio.shelf.sync(s)
      online = !!s.genie?.enabled
      code.available(online)
      void outbound.refresh(online)
      busy = s.messages.some((m) => running(m.task))
      if (
        last?.active.some((id) =>
          s.messages.some((m) => m.id === id && m.task?.progress.stage === 'ready' && !m.submission)
        )
      )
        toast('המודל מוכן לבדיקה בבקשות')
      const active = s.messages.filter((m) => running(m.task)).map((m) => m.id)
      if (!events && !hosted) {
        events = new EventSource('/api/events')
        events.onmessage = () => (loading ? (pendingRefresh = true) : sync())
        events.onopen = sync
      }
      $$('.connection').forEach((el) => {
        el.textContent = s.offline ? 'מצב מקומי' : s.bridge ? 'גשר מחובר' : 'גשר מנותק'
        el.classList.toggle('online', s.bridge)
      })
      const msg = JSON.stringify(s.messages),
        jobs = JSON.stringify(s.jobs)
      if (msg !== last?.msg || online !== last?.online) {
        if (last && page() !== 'requests') $('#unread').hidden = !s.messages.length
        if (
          last &&
          document.hidden &&
          !busy &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification('Partloom', { body: 'עדכון בבקשות העיצוב' })
          } catch {}
        }
        showMessages(s.messages)
      }
      if (jobs !== last?.jobs) showJobs(s.jobs)
      last = { msg, jobs, active, online, state: s }
      openExample()
    } catch (e) {
      if (id !== version) return
      online = false
      studio.shelf.disconnected()
      if (e.status === 403 || e.status === 401) {
        forgetLibrary()
        studio.shelf.sync({ messages: [], waiting: true })
      }
      void outbound.refresh(false)
      showStatus()
      if (hosted) {
        if ((!last && retries === 1) || e.status === 403) toast(e.message)
        if (e.status === 403) {
          last = null
          code.available(false)
          showMessages([])
          showJobs([])
        }
      }

      if (e.status === 401) {
        if ($('#dialog').open) return
        modal(
          'כניסה לסדנה',
          '<form id="login"><p>הזינו את מפתח הסדנה מהמחשב המארח.</p><input class="editor" type="password" required autocomplete="current-password" aria-label="מפתח הסדנה"><p id="loginError"></p><button class="primary">כניסה</button></form>',
          true
        )
        $('#login').onsubmit = async (e) => {
          e.preventDefault()
          try {
            await api('login', { key: $('#login input').value.trim() })
            close()
            sync()
          } catch (err) {
            $('#loginError').textContent = err.message
          }
        }
      } else
        $$('.connection').forEach((el) => {
          el.textContent = 'אין חיבור לשרת'
          el.classList.remove('online')
        })
    } finally {
      if (id === version) {
        loading = false
        if (pendingRefresh) {
          pendingRefresh = false
          queueMicrotask(sync)
        }
        clearTimeout(poll)
        // Retry both room discovery and connection establishment. A failed
        // first fetch from an offline PWA must never end automatic discovery.
        const delay = !hosted
          ? 15000
          : !online
            ? Math.min(6000, 650 * 2 ** Math.min(retries++, 4))
            : busy
              ? 3500
              : 18000
        poll = setTimeout(() => {
          if (!document.hidden || busy) {
            if (lastSync && Date.now() - lastSync > 24000) resumeTransport()
            refresh()
          }
        }, delay)
      }
    }
  }
  async function submit(useAI) {
    const form = new FormData(),
      body = $('#idea').value.trim(),
      file = refs.file
    const selected = $('#mode').value,
      mode = ['medium', 'max'].includes(selected) ? 'design' : selected
    const youtube = mode === 'design' && youtubeReference(body)
    if (!mode && youtubeReference(body)) return toast('כדי ליצור דגם מסרטון יש להתחבר ל־Genie')
    if (youtube?.error) return toast(youtube.error)
    if (youtube && file) return toast('שלחו קישור YouTube או קובץ בכל פעם')
    if (mode === 'thread' && file) return toast('הצ׳אט מקבל טקסט בלבד. הסירו את הקובץ או בחרו Genie.')
    if (mode && !online && !member()) return toast('ממתין לחיבור ל־Genie Link')
    if (mode) {
      form.set('genie', mode)
      form.set('kernel', kernel())
    }
    form.set('body', body)
    $('.send').disabled = true
    try {
      if (useAI) form.set('ai', 'yes')
      if (file) await refs.append(form)
      if (mode === 'design') {
        chat.prepare(form)
        await sendDesign(form)
        $('#idea').value = ''
        refs.clear()
        return
      }
      const { draft, stored } = mode ? await outbound.send(form) : await api('messages', form)
      $('#idea').value = ''
      refs.clear()
      if (stored) {
        navigate('requests')
        return
      }
      await sync()
      if (draft && !useAI && !file) {
        open(draft)
        toast('נפתחה טיוטה לפי תבנית. בדקו את המידות.')
      } else {
        navigate('requests')
        toast(mode === 'thread' ? 'ההודעה נשמרה בצ׳אט הפרטי' : 'הבקשה נשמרה בסדנה')
      }
    } catch (e) {
      toast(e.message)
    } finally {
      $('.send').disabled = false
    }
  }
  $('#composer').onsubmit = async (e) => {
    e.preventDefault()
    if (!$('#idea').value.trim() && !refs.file) {
      toast('כתבו מה ליצור או צרפו קובץ')
      return
    }
    if (hosted && loading && !online && !member()) {
      $('.send').disabled = true
      try {
        await firstSync
      } finally {
        $('.send').disabled = false
      }
    }
    if (!ai || $('#mode').value) return submit(false)
    modal(
      'אופן הטיפול בבקשה',
      '<p>אפשר לשמור בסדנה בלבד או לשלוח לניתוח ב־OpenAI. ניתוח חיצוני כרוך בעלות וכולל את הטקסט ועד שמונה תמונות או פריימים נבחרים מהסרטון.</p><button id="local" class="primary">שמירה בסדנה בלבד</button><button id="ai" class="plain">שליחה לניתוח חיצוני</button>'
    )
    $('#local').onclick = () => {
      close()
      submit(false)
    }
    $('#ai').onclick = () => {
      close()
      submit(true)
    }
  }
  if ('Notification' in window && Notification.permission === 'default') {
    const button = document.createElement('button')
    button.className = 'outline'
    button.textContent = 'התראות כשהאתר פתוח'
    button.onclick = async () => {
      const result = await Notification.requestPermission()
      button.remove()
      toast(result === 'granted' ? 'התראות הופעלו' : 'התראות אינן פעילות')
    }
    $('#requests>p').after(button)
  }
  void warmLibrary()
    .then((s) => {
      if (!s || last) return
      studio.shelf.sync(s)
      work.available(true)
      showMessages(s.messages)
    })
    .catch(() => {})
  const firstSync = sync()
  window.addEventListener('studio-share-video', async ({ detail }) => {
    await firstSync
    if (refs.busy || $('.send').disabled) return toast('אפשר לשתף שוב אחרי סיום השליחה')
    $('#newWork').click()
    $('#idea').value = detail
    $('#idea').dispatchEvent(new Event('input', { bubbles: true }))
    $('#idea').focus()
    toast('סרטון YouTube צורף. אפשר להוסיף הוראות ולשלוח ל־Genie.')
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resume()
  })
  return { sync, reviewVersion, restoreCode: code.restore, codeSource: code.source }
}
