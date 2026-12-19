import { $, api, icon, esc, modal, toast } from './ui.js'
import { running, labels, activity } from './genie.js'

export function seeViews(m) {
  const reports = m.task.progress.reports
  modal(
    'בדיקה חזותית · גרסה ' + m.task.revision,
    '<img id="sheet" alt="שני מבטים אלכסוניים, מבט על ומבט קדמי של המודל"><div class="buttons" id="passes"></div><p id="viewNote" class="finding" dir="auto"></p>'
  )
  const sheet = $('#sheet'),
    buttons = $('#passes'),
    note = $('#viewNote')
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
    btn.textContent = 'סבב ' + pass + ' · ' + (r.accepted ? 'הבדיקה עברה' : 'נדרש שיפור')
    btn.onclick = async () => {
      for (const b of buttons.children) b.setAttribute('aria-pressed', String(b === btn))
      note.textContent = r.note
      sheet.removeAttribute('src')
      try {
        if (!urls.has(pass)) {
          const file = await api('messages/' + m.id + '/views/' + pass, null, true)
          if (!sheet.isConnected || !$('#dialog').open) return
          if (!urls.has(pass)) urls.set(pass, URL.createObjectURL(file))
        }
        if (btn.getAttribute('aria-pressed') === 'true') sheet.src = urls.get(pass)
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
  const buf = final
    ? await file.arrayBuffer()
    : await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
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
export function liveStudio({ showPreview, showMesh }, reviewVersion, sync) {
  const key = 'partloom.follow'
  let target,
    messages = [],
    fetching = false,
    shown
  function follow(token) {
    if (shown) showPreview(null)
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
  function openLink() {
    const id = /^#design=([0-9a-f-]{36})$/.exec(location.hash)?.[1]
    if (!id) return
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
        toast(p.stage === 'draft' ? 'טיוטה לבדיקה · יש הערות מ־Genie' : 'המודל מוכן בסטודיו')
      } else if (running(current().task)) {
        shown = seq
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
  function refresh(list) {
    const previous = current()
    messages = list
    if (previous && !current()) end()
    const mine = current()
    const live = $('#live')
    const active = mine || (!target && list.find((m) => running(m.task)))
    live.hidden = !active || !running(active.task)
    if (mine && !running(mine.task)) {
      if ($('#dialog').open && $('#liveDetails')) $('#dialog').close()
      if (mine.hasFile) void frame(mine)
      else {
        end()
        if (!$('#studio').hidden) {
          if (mine.reply && !$('#dialog').open)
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
      '</strong><bdi>' +
      esc(p.label) +
      '</bdi><progress aria-label="התקדמות" max="100" ' +
      (value === null ? '' : 'value="' + value + '"') +
      '></progress>' +
      icon('ChevronLeft')
    live.onclick = () => {
      if (!mine && active.task.mode === 'design') return follow(active.id)
      modal('Genie', '<div id="liveDetails">' + activity(active) + '</div>')
    }
    const details = $('#liveDetails')
    if (details && $('#dialog').open) {
      const expanded = details.querySelector('details')?.open
      details.innerHTML = activity(active)
      details.querySelector('details').open = expanded
    }
    if (mine) {
      $('#watchPass').textContent = stage + ' · סבב ' + (p.pass || 1)
      $('#watchLabel').textContent = p.label
      void frame(mine)
    }
  }
  window.addEventListener('hashchange', openLink)
  openLink()
  return { follow, refresh }
}
