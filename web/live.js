import { showReferences } from './references.js'
import { close, $, api, icon, esc, modal, toast } from './ui.js'
import { isPacked, unpackSTL } from '../shared/packed.js'
import { running, labels, activity } from './genie.js'

export function seeViews(m) {
  const sourced = m.task.progress.stage === 'sourced'
  const reports = sourced
    ? [
        {
          pass: 1,
          cameras: m.task.progress.metrics?.cameras,
          note: m.task.progress.source?.referenceOnly
            ? 'תצוגת CAD בלבד · הרשת אינה מאומתת להדפסה'
            : 'תצוגה של קובץ המקור. הדגם עבר בדיקה גאומטרית בלבד.',
        },
      ]
    : m.task.progress.reports
  modal(
    (sourced ? 'דגם המקור · גרסה ' : 'בדיקה חזותית · גרסה ') + m.task.revision,
    '<div id="sheetView"><img id="sheet" role="button" tabindex="0" aria-pressed="false" title="הגדלת התצוגה" alt="שני מבטים אלכסוניים, מבט על ומבט קדמי של המודל"></div><div class="buttons" id="passes"></div><p id="viewNote" class="finding" dir="auto"></p>'
  )
  const sheet = $('#sheet'),
    buttons = $('#passes'),
    note = $('#viewNote')
  function zoom(active) {
    sheet.setAttribute('aria-pressed', String(active))
    sheet.title = active ? 'הקטנת התצוגה' : 'הגדלת התצוגה'
    sheet.parentNode.classList.toggle('full', active)
  }
  sheet.onclick = () => zoom(sheet.getAttribute('aria-pressed') !== 'true')
  sheet.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      sheet.click()
    }
  }
  const urls = new Map()
  $('#dialog').addEventListener(
    'close',
    () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
    },
    { once: true }
  )
  for (const r of reports) {
    const pass = Number(r.pass)
    const btn = document.createElement('button')
    btn.className = 'outline'
    btn.textContent = sourced
      ? 'תצוגת המקור'
      : 'סבב ' + pass + ' · ' + (r.accepted ? 'הבדיקה עברה' : 'נדרש שיפור')
    btn.onclick = async () => {
      for (const b of buttons.children) b.setAttribute('aria-pressed', String(b === btn))
      note.textContent =
        r.note + (r.cameras?.length ? ' · ' + r.cameras.map((c) => c.label).join(' · ') : '')
      sheet.removeAttribute('src')
      try {
        if (!urls.has(pass)) {
          const file = await api('messages/' + m.id + '/views/' + pass, null, true)
          if (!sheet.isConnected || !$('#dialog').open) return
          if (!urls.has(pass)) urls.set(pass, URL.createObjectURL(file))
        }
        if (btn.getAttribute('aria-pressed') === 'true') {
          sheet.src = urls.get(pass)
          sheet.alt = r.cameras?.length
            ? 'שישה מבטים כולל ' + r.cameras.map((c) => c.label).join(' ו־')
            : 'ארבע זוויות של המודל'
        }
      } catch (e) {
        toast(e.message)
      }
    }
    buttons.append(btn)
  }
  buttons.lastChild.click()
}

async function readFrame(id, final) {
  const file = await api('messages/' + id + (final ? '/result' : '/preview'), null, true)
  return readMesh(file, !final)
}

const parsed = new WeakMap()
export function readMesh(file, compressed) {
  if (!parsed.has(file))
    parsed.set(
      file,
      parseMesh(file, compressed).catch((e) => {
        parsed.delete(file)
        throw e
      })
    )
  return parsed.get(file)
}
async function parseMesh(file, compressed) {
  let buf = !compressed
    ? await file.arrayBuffer()
    : await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  if (compressed && isPacked(new Uint8Array(buf))) buf = unpackSTL(new Uint8Array(buf)).buffer
  const worker = new Worker('/importer.js', { type: 'module' })
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = () => reject(Error('טעינת המודל נכשלה'))
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data))
      worker.postMessage(buf, [buf])
    })
  } finally {
    worker.terminate()
  }
}

// Follow one submission in this tab. Only the newest snapshot matters if the link is slow.
export function liveStudio({ showPreview, showMesh, shelf }, reviewVersion, sync) {
  const key = 'partloom.follow'
  let target,
    messages = [],
    fetching = false,
    shown
  function follow(token) {
    if (token) window.dispatchEvent(new CustomEvent('studio-follow', { detail: token }))
    else $('#live').hidden = true
    if (shown) showPreview(null)
    shelf?.live(null)
    shown = undefined
    $('#watch').hidden = true
    target = token
    try {
      if (token) sessionStorage.setItem(key, token)
      else sessionStorage.removeItem(key)
    } catch {}
    if (token) refresh(messages)
  }
  try {
    target = sessionStorage.getItem(key)
  } catch {}
  // A model link selects a shared design. Workshop membership is still required.
  let motionTarget
  function openLink() {
    const id = /^#(?:design|motion)=([0-9a-f-]{36})$/.exec(location.hash)?.[1]
    if (!id) return
    motionTarget = location.hash.startsWith('#motion=') ? id : null
    history.replaceState(null, '', location.pathname + location.search)
    follow(id)
    if ($('#studio').hidden) document.querySelector('nav [data-page="studio"]').click()
  }
  const current = () =>
    target &&
    messages.find((m) => m.task?.mode === 'design' && (m.submission === target || m.id === target))
  function end() {
    if (target) follow(null)
  }
  window.addEventListener('studio-select', end)
  window.addEventListener('studio-visible', () => refresh(messages))
  $('#detach').onclick = () => {
    end()
    refresh(messages)
  }
  $('#stopDesign').onclick = async () => {
    const m = current()
    if (!running(m?.task)) return
    try {
      await api('messages/' + m.id + '/stop', {})
      await sync()
    } catch (e) {
      toast(e.message)
    }
  }
  async function frame(m) {
    const final = !!m.hasFile
    const seq = final ? 'result' : m.task.frame
    if (fetching || !seq || seq === shown || $('#studio').hidden) return
    fetching = true
    try {
      const data = await readFrame(m.id, final)
      if (current()?.id !== m.id || $('#studio').hidden) return
      if (final) {
        const p = m.task.progress
        showMesh(data, p.label, (el) => reviewVersion(m.id, el))
        if (motionTarget === m.id) {
          motionTarget = null
          queueMicrotask(() => $('#assemblyButton').click())
        }
        if (p.stage !== 'sourced')
          toast(p.stage === 'draft' ? 'טיוטה לבדיקה · יש הערות מ־Genie' : 'המודל מוכן בסטודיו')
      } else if (running(current().task)) {
        shown = seq
        shelf?.live(m.id)
        $('#watch').hidden = false
        showPreview(data, m.task.title || m.body || 'טיוטת Genie')
      }
    } catch (e) {
      // The temporary snapshot disappears when the host commits the final STL.
      if (final && current()?.id === m.id) {
        end()
        toast('טעינת המודל נכשלה. אפשר לפתוח אותו בבקשות.')
      }
    } finally {
      fetching = false
      const next = current()
      if (next && (next !== m || (next.hasFile && !final))) void frame(next)
    }
  }
  function videoButton(el, m) {
    if (!m.task.video || !m.frameCount) return
    const b = document.createElement('button')
    b.className = 'outline'
    b.textContent = 'צפייה בתמונות שנשלחו ל־Genie'
    b.onclick = () => {
      close()
      showReferences(m)
    }
    el.append(b)
  }
  let timer
  function refresh(list) {
    clearInterval(timer)
    const previous = current()
    messages = list
    if (previous && !current()) end()
    const mine = current()
    const live = $('#live')
    // Other designs belong in the work switcher. Never cover another
    // session's composer with the most recent background design.
    const active = mine || (!target && list.find((m) => m.task?.mode === 'thread' && running(m.task)))
    live.classList.toggle('backgroundTask', !!active && !mine)
    live.hidden = !active || !running(active.task)
    if (mine && !running(mine.task)) {
      if ($('#dialog').open && $('#liveDetails')) $('#dialog').close()
      if (mine.hasFile) void frame(mine)
      else {
        if ($('#studio').hidden) return
        end()
        if (!$('#studio').hidden) {
          window.dispatchEvent(new CustomEvent('studio-answer', { detail: mine }))
          if (mine.task.discovery && mine.reply) toast(mine.reply)
          else if (mine.reply && !$('#dialog').open)
            modal('Genie', '<p dir="auto">' + esc(mine.reply) + '</p>')
          else toast(mine.task.progress.label)
        }
      }
      return
    }
    if (!active) return
    const p = active.task.progress
    const stage = labels[p.stage]
    const value = p.total ? Math.min(99, Math.floor((100 * p.done) / p.total)) : null
    live.innerHTML =
      icon('Sparkles') +
      '<strong>' +
      esc(stage) +
      (active.task.engine && p.stage === 'designing'
        ? ' · Astra 6.3 ' + esc(active.task.engine.effort)
        : '') +
      '<time aria-hidden="true" dir="ltr"></time></strong><bdi>' +
      esc(p.label) +
      (p.instances ? ' · ' + Number(p.instances) + ' פעולות' : '') +
      '</bdi><progress aria-label="התקדמות" max="100" ' +
      (value === null ? '' : 'value="' + value + '"') +
      '></progress>' +
      icon('ChevronLeft')
    // Unknown model time stays indeterminate. Display actual elapsed run time
    // even before the first complete code block arrives.
    const clock = live.querySelector('time')
    const tick = () => {
      const seconds = Math.max(0, Math.floor((Date.now() - active.created) / 1000))
      clock.textContent = Number.isFinite(seconds)
        ? ' ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
        : ''
    }
    tick()
    timer = setInterval(tick, 1000)
    live.onclick = () => {
      if (!mine && active.task.mode === 'design') return follow(active.id)
      modal('Genie', '<div id="liveDetails">' + activity(active) + '</div>')
      videoButton($('#liveDetails'), active)
    }
    const details = $('#liveDetails')
    if (details && $('#dialog').open) {
      const expanded = details.querySelector('details')?.open
      details.innerHTML = activity(active)
      if (details.querySelector('details')) details.querySelector('details').open = expanded
      videoButton(details, active)
    }
    if (mine) {
      $('#watch').hidden = false
      $('#watchPass').textContent = stage + ' · סבב ' + (p.pass || 1)
      $('#watchLabel').textContent = p.label
      const reference = $('#watchReference')
      reference.hidden = !mine.task.video || !mine.frameCount
      if (!reference.hidden) reference.onclick = () => showReferences(mine)
      void frame(mine)
    }
  }
  window.addEventListener('hashchange', () => {
    openLink()
    if (target && !current()) void sync()
  })
  openLink()
  return { follow, refresh, detach: end, currentToken: () => target }
}
