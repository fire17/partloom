import { chooseKernel, kernel, linkedExample } from './kernel.js'
import { videoTime } from '../shared/youtube.js'
import { $, api, close, esc, icon, modal, toast } from './ui.js'
import { labels, running } from './genie.js'

const prior = (m) => m?.task?.prior || m?.task?.parent
const design = (m) => m?.task?.mode === 'design'
const title = (m) =>
  m.task?.series
    ? m.task.series.position + ' · ' + m.task.series.title
    : m.hasFile
      ? m.task.progress.label
      : m.task?.title || m.body || 'תמונת ייחוס'
const stamp = new Intl.DateTimeFormat('he-IL', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})
const draft = (id) => id?.startsWith('draft-')
const newID = () => 'draft-' + crypto.randomUUID()
function status(m) {
  if (m.pending) return 'ממתין לאישור הסדנה'
  if (m.local) return 'טיוטה בלשונית'
  const p = m.task.progress
  const n =
    running(m.task) && p.total && Number.isFinite(p.done)
      ? ' · ' + Math.min(99, Math.floor((p.done / p.total) * 100)) + '%'
      : ''
  return (labels[p.stage] || p.label) + n
}
function dot(m) {
  const kind = m.local
    ? 'note'
    : running(m.task)
      ? 'busy'
      : m.hasFile
        ? 'done'
        : m.reply || m.task.progress.stage === 'answered'
          ? 'reply'
          : 'issue'
  return '<i class="workDot ' + kind + '"></i>'
}

// The shared list is derived from server tasks. Only the choice of work,
// unsent composer drafts and viewing preferences belong to an individual tab.
export function sessions({ studio, live, chat, refs, hydrate, navigate }) {
  const store = 'partloom.work.v1'
  const bar = $('#workBar'),
    tabs = $('#workTabs'),
    idea = $('#idea')
  let cached = {}
  try {
    cached = JSON.parse(sessionStorage.getItem(store)) || {}
  } catch {}
  const notes = new Map(Array.isArray(cached.notes) ? cached.notes : []),
    files = new Map()
  let current = live.currentToken() || (linkedExample() ? undefined : cached.current),
    initial = current,
    expected,
    list = [],
    epoch = 0,
    picker,
    changing = false,
    lastTabs = '',
    lastQueue = '',
    ready = false
  if (current) chat.clear()
  const find = (id) => id && list.find((m) => design(m) && (m.id === id || m.submission === id))
  const persist = () => {
    try {
      sessionStorage.setItem(store, JSON.stringify({ current, notes: [...notes].slice(-70) }))
    } catch {}
  }
  function stash() {
    if (!current && (idea.value || refs.file)) current = newID()
    if (!current) return
    const attach = refs.snapshot()
    if (attach) files.set(current, attach)
    else files.delete(current)
    const note = {
      text: idea.value,
      mode: $('#mode').value,
      kernel: kernel(),
      strategy: $('#strategy').value,
      date: Date.now(),
      // Never apply the scale from a different model, even if it stays
      // visible behind a new job's streaming preview.
      snapshot:
        !$('#review').hidden &&
        (current === $('#review').dataset.version ||
          (find(current)?.task.parent === $('#review').dataset.version && !running(find(current)?.task)))
          ? studio.captureView()
          : notes.get(current)?.snapshot,
      submitted: notes.get(current)?.submitted,
    }
    notes.delete(current)
    if (!draft(current) || attach || note.text.trim()) notes.set(current, note)
    persist()
  }
  function restoreComposer(id) {
    const note = notes.get(id)
    chooseKernel(note?.kernel || find(id)?.task?.progress?.kernel)
    idea.value = note?.text || ''
    refs.restore(files.get(id))
    $('#mode').value = ['design', 'medium', 'max'].includes(note?.mode) ? note.mode : 'design'
    $('#mode').onchange()
    $('#strategy').value = note?.strategy || 'auto'
    $('#strategy').onchange()
  }
  function rows(extra = []) {
    const all = [...list.filter(design), ...extra]
    const parents = new Set(all.map(prior))
    const seen = new Set()
    const result = []
    for (const m of all) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      if (
        !parents.has(m.id) ||
        running(m.task) ||
        current === m.id ||
        notes.get(m.id)?.text ||
        files.has(m.id)
      )
        result.push(m)
    }
    for (const [id, n] of notes)
      if (n.submitted && !seen.has(id))
        result.push({ id, local: true, pending: true, body: n.submitted, created: n.date })
      else if (draft(id) && (n.text?.trim() || files.has(id)))
        result.push({ id, local: true, body: n.text || 'קובצי ייחוס', created: n.date })
    if (draft(current) && !result.some((m) => m.id === current))
      result.push({ id: current, local: true, body: 'עבודה חדשה', created: Date.now() })
    const rank = (m) => (m.id === current ? 0 : running(m.task) ? 1 : 2)
    return result.sort((a, b) => rank(a) - rank(b) || b.created - a.created)
  }
  function button(m, compact) {
    const selected = m.id === current
    const state = status(m)
    const label = title(m)
    const note = notes.get(m.id)?.text
    const detail = [
      state,
      !m.local && (note || files.has(m.id)) ? 'טיוטה' : null,
      m.author,
      stamp.format(m.created),
    ]
      .filter(Boolean)
      .join(' · ')
    return `<button class="workItem" data-work="${esc(m.id)}" aria-pressed="${selected}" title="${esc(label + ' · ' + state)}">${dot(m)}<span><bdi>${esc(label)}</bdi>${compact ? '' : '<small>' + esc(detail) + '</small>'}</span>${compact && running(m.task) ? '<small>' + esc(state) + '</small>' : ''}</button>`
  }
  const seriesButton = $('#videoSeries')
  const siblings = (group) =>
    list
      .filter((m) => m.task?.series?.id === group)
      .sort((a, b) => a.task.series.position - b.task.series.position)
  function showSeries(id) {
    if (!id) return
    modal(
      'דגמים מהסרטון',
      '<div id="seriesPanel"><div class="seriesSummary"><span aria-live="polite"></span><button class="outline" data-action="stop-series">עצירת הסדרה</button></div><progress aria-label="דגמים זמינים לצפייה"></progress><div class="seriesList"></div></div>'
    )
    const panel = $('#seriesPanel')
    panel.dataset.group = id
    const urls = new Set()
    panel.thumbnails = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries)
        if (isIntersecting) {
          panel.thumbnails.unobserve(target)
          api('messages/' + target.dataset.work + '/cover', null, true)
            .then((blob) => {
              if (!target.isConnected || !$('#dialog').open) return
              const url = URL.createObjectURL(blob)
              urls.add(url)
              const img = document.createElement('img')
              img.alt = ''
              img.src = url
              target.append(img)
            })
            .catch(() => {})
        }
    })
    $('#dialog').addEventListener(
      'close',
      () => {
        panel.thumbnails.disconnect()
        for (const url of urls) URL.revokeObjectURL(url)
      },
      { once: true }
    )
    panel.onclick = async (e) => {
      const action = e.target.closest('[data-action]')
      if (!action) return pick(e)
      const job = action.closest('[data-job]')?.dataset.job || siblings(id)[0]?.id
      if (!job) return
      action.disabled = true
      try {
        const result = await api('messages/' + job + '/' + action.dataset.action, {})
        if (!result.ok) toast('העבודה כבר הסתיימה')
      } catch (err) {
        toast(err.message)
      } finally {
        action.disabled = false
      }
    }
    renderSeries()
  }
  seriesButton.onclick = () => showSeries(seriesButton.dataset.group)
  function renderSeries() {
    let m = find(current)
    for (let n = 0; m && !m.task.series && n < 60; n++) m = find(prior(m))
    const group = m?.task?.series
    seriesButton.hidden = !group || group.total < 2
    if (!seriesButton.hidden) {
      const jobs = siblings(group.id)
      const count = jobs.filter((x) => x.hasFile).length
      seriesButton.dataset.group = group.id
      seriesButton.querySelector('bdi').textContent = count + '/' + jobs.length
      seriesButton.title = 'דגמים מהסרטון · ' + count + ' מתוך ' + jobs.length + ' זמינים לצפייה'
      seriesButton.setAttribute('aria-label', seriesButton.title)
    }
    const panel = $('#seriesPanel')
    if (!panel || !$('#dialog').open) return
    const jobs = siblings(panel.dataset.group)
    const available = jobs.filter((x) => x.hasFile).length
    const active = jobs.find((x) => running(x.task) && x.task.progress.stage !== 'queued')
    panel.querySelector('span').textContent =
      available +
      ' מתוך ' +
      jobs.length +
      ' זמינים לצפייה' +
      (active ? ' · בבנייה עכשיו · ' + active.task.series.title : '')
    const meter = panel.querySelector('progress')
    meter.max = jobs.length || 1
    meter.value = available
    panel.querySelector('[data-action="stop-series"]').hidden = !jobs.some((x) => running(x.task))
    const area = panel.querySelector('.seriesList')
    for (const row of [...area.children]) if (!jobs.some((j) => j.id === row.dataset.job)) row.remove()
    for (const job of jobs) {
      const s = job.task.series,
        p = job.task.progress
      let row = area.querySelector('[data-job="' + job.id + '"]')
      if (!row) {
        row = document.createElement('div')
        row.dataset.job = job.id
        row.innerHTML =
          '<button class="seriesItem" data-work="' +
          job.id +
          '"><b>' +
          s.position +
          '</b><span><strong>' +
          esc(s.title) +
          '</strong><small><bdi dir="ltr">' +
          videoTime(s.start) +
          ' – ' +
          videoTime(s.end) +
          '</bdi> · <bdi></bdi></small></span></button><button class="outline"></button>'
        area.append(row)
      }
      const link = row.firstElementChild
      link.setAttribute('aria-pressed', String(current === job.id))
      if (job.hasFile && !link.classList.contains('complete')) panel.thumbnails.observe(link)
      link.classList.toggle('complete', !!job.hasFile)
      link.classList.toggle('working', active === job)
      link.querySelector('small bdi:last-child').textContent =
        p.stage === 'queued'
          ? 'ממתין בתור'
          : running(job.task) || p.stage === 'error'
            ? p.label
            : status(job)
      const a = row.lastElementChild
      a.hidden =
        !running(job.task) &&
        !(['error', 'stopped', 'interrupted'].includes(p.stage) && job.task.video?.focus)
      a.dataset.action = running(job.task) ? 'stop' : 'retry-part'
      a.textContent = running(job.task) ? (p.stage === 'queued' ? 'דילוג' : 'עצירה') : 'ניסיון נוסף'
    }
  }
  function render() {
    if (bar.hidden) return
    renderSeries()
    const all = rows(),
      busy = all.filter((m) => running(m.task))
    const count = $('#workCount')
    count.hidden = !busy.length
    count.textContent = String(busy.length)
    count.title = busy.length + ' עבודות פעילות'
    const html = all
      .slice(0, 7)
      .map((m) => button(m, true))
      .join('')
    if (html !== lastTabs) {
      const left = tabs.scrollLeft,
        focus = tabs.contains(document.activeElement) && document.activeElement?.dataset.work
      tabs.innerHTML = lastTabs = html
      tabs.scrollLeft = left
      if (focus) [...tabs.children].find((b) => b.dataset.work === focus)?.focus({ preventScroll: true })
    }
    const mine = find(current)
    const work = $('#studio').classList.contains('emptyWork')
    if (work) {
      $('#workHeadline').textContent = mine
        ? running(mine.task)
          ? status(mine)
          : mine.hasFile
            ? 'פותח את הדגם…'
            : status(mine)
        : draft(current)
          ? 'עבודה חדשה'
          : 'ממתין לסדנה'
      $('#workHint').textContent = mine
        ? mine.reply || mine.body || mine.task.progress.label
        : draft(current)
          ? 'תארו מה לבנות, צרפו תמונה או בחרו דגם מהקטלוג'
          : 'הבקשה תופיע כאן לאחר החיבור'
      const queue =
        all
          .filter((m) => !m.local)
          .slice(0, 6)
          .map((m) => button(m, false))
          .join('') || '<p>העבודות שתשלחו יופיעו כאן.</p>'
      if (queue !== lastQueue) $('#workQueue div').innerHTML = lastQueue = queue
    }
    if (picker?.isConnected) renderPicker()
  }
  function renderPicker() {
    const q = $('#workSearch').value.toLowerCase().trim()
    const all = rows(picker.items)
    const matched = all.filter(
      (m) =>
        (!picker.active || running(m.task)) &&
        (!q || [title(m), m.body, m.author, notes.get(m.id)?.text].join(' ').toLowerCase().includes(q))
    )
    const html =
      matched
        .map(
          (m) =>
            `<div>${button(m, false)}${m.local ? '' : `<a aria-label="פתיחה בלשונית חדשה" title="פתיחה בלשונית חדשה" href="/#design=${esc(m.id)}" target="_blank" rel="noopener">${icon('ArrowUpLeft')}</a>`}</div>`
        )
        .join('') || '<p>לא נמצאו עבודות.</p>'
    if (html !== picker.html) {
      const focus = document.activeElement?.dataset.work
      picker.innerHTML = picker.html = html
      if (focus)
        [...picker.querySelectorAll('button')]
          .find((b) => b.dataset.work === focus)
          ?.focus({ preventScroll: true })
    }
    $('#workMore').hidden = !picker.more
  }
  async function loadPage(area) {
    const b = $('#workMore')
    b.disabled = true
    try {
      const page = await api('sessions/' + area.items.length)
      if (!area.isConnected || area !== picker) return
      area.items.push(...page.items)
      area.more = page.more
      renderPicker()
    } catch {
      if (area.isConnected) b.textContent = 'ניסיון נוסף לטעינת עבודות קודמות'
    } finally {
      b.disabled = false
    }
  }
  function showAll() {
    stash()
    modal(
      'כל העבודות',
      `<div class="workFilters"><input class="editor" type="search" id="workSearch" placeholder="חיפוש לפי דגם, בקשה או מכשיר" aria-label="חיפוש עבודות"><button id="onlyActive" class="outline" aria-pressed="false">פעילות</button></div><div id="workList"></div><button id="workMore" class="outline">עוד עבודות</button>`
    )
    const area = (picker = $('#workList'))
    Object.assign(area, { items: [], more: true, active: false })
    $('#workSearch').oninput = renderPicker
    $('#onlyActive').onclick = (e) => {
      area.active = !area.active
      e.currentTarget.setAttribute('aria-pressed', String(area.active))
      renderPicker()
    }
    $('#workMore').onclick = () => loadPage(area)
    area.onclick = pick
    renderPicker()
    void loadPage(area)
  }
  function pick(e) {
    const id = e.target.closest('button[data-work]')?.dataset.work
    if (id) void switchTo(id)
  }
  function reset(id) {
    changing = true
    expected = undefined
    current = id
    studio.clearWork()
    chat.clear()
    restoreComposer(id)
    changing = false
    persist()
    render()
    tabs.scrollLeft = 0
    if ($('#studio').hidden) navigate('studio')
  }
  async function switchTo(id, restoring = false) {
    if (!restoring && (refs.busy || $('.send').disabled))
      return toast('הקבצים עדיין בהכנה. אפשר לעבור מיד בסיום השליחה.')
    if (!restoring && $('#dialog').open) close()
    const ticket = ++epoch
    initial = null
    if (!restoring) stash()
    reset(id)
    if (draft(id)) {
      if (!restoring) idea.focus()
      return
    }
    if (notes.get(id)?.submitted && !find(id)) {
      live.follow(id)
      return
    }
    try {
      let m = find(id)
      let p = m
      for (let n = 0; p && prior(p) && n < 60; n++) p = find(prior(p))
      if (!m || !p || (p.task.series && siblings(p.task.series.id).length < p.task.series.total)) {
        const data = await api('messages/' + id + '/lineage')
        if (ticket !== epoch) return
        hydrate(data.messages)
        m = find(id)
      }
      if (!m) throw Error('לא ניתן לפתוח את העבודה')
      current = m.id
      const note = notes.get(current)
      chooseKernel(note?.kernel || m.task.progress.kernel)
      if (running(m.task)) live.follow(m.id)
      else {
        let model = m
        for (let n = 0; model && !model.hasFile && n < 60; n++)
          model = find(model.task.parent || prior(model))
        const turn = !m.hasFile && m.reply ? m : null
        if (model) expected = { model: model.id, key: m.id, snapshot: note?.snapshot }
        chat.restore(model, turn, note?.snapshot?.scale)
        if (!model && !m.task.discovery && !restoring) $('#chatHistory:not([hidden])')?.click()
        if (!m.hasFile && !turn && !restoring) toast(m.task.progress.label)
      }
      persist()
      render()
    } catch (e) {
      if (ticket === epoch) {
        $('#workHeadline').textContent = 'פתיחת העבודה נכשלה'
        $('#workHint').textContent = e.message
        toast(e.message)
      }
    }
  }
  $('#newWork').onclick = () => switchTo(newID())
  $('#allWork').onclick = showAll
  tabs.onclick = $('#workQueue').onclick = pick
  window.addEventListener('outbox-cancel', (e) => {
    if (!notes.get(e.detail)?.submitted) return
    notes.delete(e.detail)
    if (current === e.detail) reset(newID())
    persist()
    render()
  })
  window.addEventListener('pagehide', stash)
  window.addEventListener('kernel-change', stash)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stash()
  })
  window.addEventListener('studio-loaded', () => {
    if (changing || !ready) return
    const id = $('#review').hidden ? null : $('#review').dataset.version
    if (expected?.model === id) {
      current = expected.key
      studio.restoreView(expected.snapshot)
    } else {
      if (id && current !== id) chooseKernel(notes.get(id)?.kernel || find(id)?.task?.progress?.kernel)
      current = id
    }
    expected = null
    epoch++
    initial = null
    persist()
    render()
  })
  window.addEventListener('studio-answer', (e) => {
    current = e.detail.id
    persist()
    render()
  })
  window.addEventListener('studio-follow', (e) => {
    if (expected?.model !== e.detail) current = find(e.detail)?.id || e.detail
    persist()
    render()
  })
  return {
    select: switchTo,
    openSeries: showSeries,
    submitted(id, body, chosen) {
      epoch++
      initial = expected = null
      if (current) {
        files.delete(current)
        if (draft(current)) notes.delete(current)
        else if (notes.has(current)) notes.get(current).text = ''
      }
      current = id
      notes.set(id, {
        submitted: String(body || 'תמונת ייחוס').slice(0, 120),
        date: Date.now(),
        kernel: chosen,
      })
      persist()
    },
    refresh(messages) {
      const formerlyActive = new Set(
        list.filter((m) => m.submission && running(m.task)).map((m) => m.id)
      )
      list = messages
      // Receipts can arrive out of order, after switching away or on reload.
      let changed = false
      for (const m of list) {
        const token = m.submission
        if (!design(m) || !token || token === m.id) continue
        if (notes.has(token)) {
          const note = notes.get(token)
          delete note.submitted
          notes.set(m.id, note)
          notes.delete(token)
          changed = true
        }
        if (files.has(token)) {
          files.set(m.id, files.get(token))
          files.delete(token)
        }
        if (current === token) {
          current = m.id
          changed = true
        }
      }
      if (changed) persist()
      if (!ready && !bar.hidden) {
        ready = true
        if (initial) {
          const id = initial
          initial = null
          void switchTo(find(id)?.id || id, true)
        }
      }
      const finished = list.find((m) => formerlyActive.has(m.id) && m.id !== current && m.hasFile)
      if (finished) toast('מוכן ברקע · ' + title(finished).slice(0, 64))
      render()
    },
    available(on) {
      if (on) bar.hidden = false
    },
  }
}
