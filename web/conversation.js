import { youtubeReference } from '../shared/youtube.js'
import { referenceIntent } from '../shared/reference-intent.js'
import { $, api, esc, modal, toast, close } from './ui.js'
import { initDiscovery } from './discovery.js'
import { readMesh } from './live.js'
import { running } from './genie.js'
import { stl } from '../shared/geometry.js'

export function conversation({ studio, live, sync, sendDesign, navigate, displayModel, available }) {
  const strategy = $('#strategy'),
    chip = $('#sceneContext'),
    history = $('#chatHistory')
  let generation = 0,
    peek,
    enabled = true,
    messages = [],
    lastAnswer
  const sceneKey = 'partloom.scene'
  let saved
  try {
    saved = JSON.parse(sessionStorage.getItem(sceneKey))
  } catch {}
  function remember() {
    const current = version()
    try {
      if (!current) return sessionStorage.removeItem(sceneKey)
      sessionStorage.setItem(
        sceneKey,
        JSON.stringify({ id: current.id, scale: studio.scene()?.scale, turn: lastAnswer?.id })
      )
    } catch {}
  }
  const version = () =>
    $('#review').hidden
      ? null
      : messages.find((m) => m.id === $('#review').dataset.version && m.task?.progress.size)
  const discovery = initDiscovery({
    async preview(message, item) {
      const serial = ++generation
      const blob = await api('messages/' + message.id + '/candidate/' + item.id, null, true)
      if (serial !== generation) return
      const mesh = await readMesh(blob, false)
      if (serial !== generation) return
      peek = { message, item }
      studio.showPreview(mesh, item.title)
      paint()
    },
    clear() {
      generation++
      if (peek) {
        peek = null
        studio.showPreview(null)
        paint()
      }
    },
    async vote(m, item, value) {
      await api('messages/' + m.id + '/vote', { item: item.id, value })
      await sync()
    },
    async choose(m, item) {
      if (running(m.task)) {
        const result = await api('messages/' + m.id + '/pick', { item: item.id })
        if (result.ok) {
          if (![m.id, m.submission].includes(live.currentToken())) live.follow(m.id)
          return sync()
        }
      }
      if ((running(m.task) || m.hasFile) && m.task.discovery.selected === item.id) {
        if (version()?.id !== m.id) live.follow(m.id)
        return
      }
      // A finished search is immutable. Opening an alternative creates a
      // sibling result while leaving the earlier version available.
      const f = new FormData()
      f.set('genie', 'design')
      f.set('body', m.body || item.title)
      f.set('choice', item.id)
      f.set('sourceTask', m.id)
      f.set('strategy', m.task.discovery.mode === 'hybrid' ? 'hybrid' : 'search')
      await sendDesign(f)
    },
  })
  function paint() {
    const scene = studio.scene(),
      v = version()
    const context = peek?.item.title || v?.task.progress.label || scene?.title
    const selected = peek || v || scene?.selected || strategy.value === 'edit' || lastAnswer
    const assembly = v?.task.progress.source?.kind === 'stl' && v.task.progress.source.editable === false
    if (assembly && !peek && strategy.value === 'edit') strategy.value = 'auto'
    strategy.querySelector('[value="edit"]').disabled = !!assembly && !peek
    const active = enabled || strategy.value === 'edit'
    chip.hidden = (!peek && assembly) || !selected || !['auto', 'edit'].includes(strategy.value)
    chip.setAttribute('aria-pressed', String(active))
    chip.textContent = active
      ? !v && !peek && lastAnswer
        ? 'המשך השיחה'
        : (peek ? 'בתצוגה · ' : 'המשך · ') + context
      : 'שיחה חדשה'
    chip.title = active
      ? 'הבקשה תתייחס לדגם הפתוח. לחצו לפתיחת שיחה חדשה'
      : 'שיחה בלי הדגם הפתוח. לחצו לחידוש העריכה.'
    history.hidden = !v && !lastAnswer
  }
  chip.onclick = () => {
    if (strategy.value === 'edit') strategy.value = 'auto'
    enabled = !enabled
    paint()
    $('#idea').focus()
  }
  strategy.onchange = () => {
    if (strategy.value === 'edit') enabled = true
    paint()
  }
  history.onclick = () => {
    const turns = []
    let m = lastAnswer || version()
    while (m && turns.length < 18 && !turns.includes(m)) {
      turns.unshift(m)
      m = messages.find((row) => row.id === (m.task.prior || m.task.parent))
    }
    modal(
      'שיחת העיצוב',
      '<section id="dialogue">' +
        turns
          .map(
            (m) =>
              '<article><strong dir="auto">' +
              esc(m.body || 'תמונת ייחוס') +
              '</strong><p dir="auto">' +
              esc(m.reply || m.task.progress.label) +
              '</p>' +
              (m.hasFile
                ? '<button class="outline" data-turn="' +
                  m.id +
                  '">גרסה ' +
                  m.task.revision +
                  ' · ' +
                  esc(m.task.progress.label) +
                  '</button>'
                : '') +
              '</article>'
          )
          .join('') +
        '</section><button class="primary" id="continueChat">המשך עריכה</button>'
    )
    $('#continueChat').onclick = () => {
      close()
      enabled = true
      strategy.value = 'auto'
      paint()
      $('#idea').focus()
    }
    for (const b of $('#dialogue').querySelectorAll('[data-turn]'))
      b.onclick = () => {
        close()
        displayModel(b.dataset.turn, true)
      }
    const area = $('#dialogue')
    area.scrollTop = area.scrollHeight
  }
  function alternative(form) {
    if (!$('#discovery:not([hidden])')) return false
    const request = form.get('body')
    const select = request.match(
      /^(?:קח|בחר|תבחר|תפתח|תשתמש|תעצב לפי|תערוך|תשנה|תגדיל|תקטין|אהבתי|תוסיף ל|use|choose|pick|open|edit|resize|go with|I like)\s*(?:את |ב)?(?:(?:ה?(?:דגם|מודל|אפשרות|תוצאה|תמונה) |(?:the )?(?:model |image |option )?)(?:מספר )?)?(?:ה|the )?(ראשון|ראשונה|שני|שנייה|שניה|שלישי|שלישית|רביעי|רביעית|חמישי|חמישית|שישי|שישית|first|second|third|fourth|fifth|sixth|#?\d{1,2})(?=\s|[,.!?]|$)/i
    )
    if (
      !select ||
      (/^\d/.test(select[1]) &&
        !/(?:מספר|דגם|מודל|אפשרות|תמונה|תוצאה|image|option|model)/i.test(select[0]))
    )
      return false
    const ordinals = [
      ['ראשון', 'ראשונה', 'first'],
      ['שני', 'שניה', 'שנייה', 'second'],
      ['שלישי', 'שלישית', 'third'],
      ['רביעי', 'רביעית', 'fourth'],
      ['חמישי', 'חמישית', 'fifth'],
      ['שישי', 'שישית', 'sixth'],
    ]
    const n =
      Number(select[1].replace('#', '')) ||
      ordinals.findIndex((a) => a.includes(select[1].toLowerCase())) + 1
    const id = document.querySelectorAll('#discoveryItems [data-id]')[n - 1]?.dataset.id
    const group = id && messages.find((m) => m.task?.discovery?.items.some((x) => x.id === id))
    if (!group) return false
    const tail = request.slice(select[0].length).replace(/^[,.!?\s]+/, '')
    const edit = tail || /^(?:תערוך|תשנה|תגדיל|תקטין|תוסיף|edit|resize)/i.test(request)
    if (edit && group.task.discovery.items.find((x) => x.id === id)?.shells > 1)
      throw Error('ההרכבה מיועדת לתצוגה ולהורדה בלבד.')
    form.set('sourceTask', group.id)
    form.set('choice', id)
    form.set('strategy', edit ? 'hybrid' : 'search')
    return true
  }
  function prepare(form) {
    const mode = strategy.value
    form.set('strategy', mode)
    if (!['auto', 'edit'].includes(mode) || !enabled) return
    const youtube = youtubeReference(form.get('body'))
    if (youtube && mode !== 'edit') return
    if (!youtube && referenceIntent(form.get('body'), mode, form.has('media'))) return
    if (!youtube && alternative(form)) return
    const v = version(),
      scene = studio.scene()
    if (lastAnswer) form.set('turn', lastAnswer.id)
    if (peek?.item.editable === false)
      throw Error('ההרכבה זמינה לצפייה ולהורדה בלבד. בחרו דגם מחובר כדי לערוך אותו.')
    if (peek) {
      form.set('sourceTask', peek.message.id)
      form.set('choice', peek.item.id)
      form.set('strategy', 'hybrid')
    } else if (v) {
      if (v.task.progress.source?.kind === 'stl' && v.task.progress.source.editable === false) return
      form.set('parent', v.id)
      if (scene?.scale !== 100) form.set('displayScale', String(scene.scale))
    } else if (
      scene &&
      (scene.selected ||
        mode === 'edit' ||
        /(?:\b(?:it|this|current|the vase|this design|this model)\b|אותו|אותה|שלו|שלה|הזאת|הנוכחי|תוסיף לו|האגרטל|הדגם הזה|שבסטודיו)/i.test(
          form.get('body')
        ))
    ) {
      const bytes = stl(scene.mesh)
      form.set('baseFile', new Blob([bytes], { type: 'model/stl' }), 'scene.stl')
      form.set('baseTitle', scene.title)
    }
  }
  function show(id, open = false) {
    navigate('studio')
    const m = messages.find((x) => x.id === id)
    if (open && m && (m.hasFile || running(m.task))) live.follow(id)
    discovery.watch(id)
  }
  window.addEventListener('studio-follow', (e) => discovery.watch(e.detail))
  window.addEventListener('studio-answer', (e) => {
    if (e.detail.reply && !e.detail.task.discovery) lastAnswer = e.detail
    remember()
    paint()
  })
  window.addEventListener('studio-select', () => {
    generation++
    if (peek) studio.showPreview(null)
    peek = lastAnswer = null
    enabled = true
  })
  window.addEventListener('studio-loaded', () => {
    const m = version()
    if (!m?.task.discovery && !live.currentToken()) discovery.hide()
    if (m && saved?.id === m.id) {
      lastAnswer = messages.find((row) => row.id === saved.turn)
      const input = $('#num-scale')
      if (input && saved.scale > 0 && saved.scale <= 300 && saved.scale !== 100) {
        input.value = saved.scale
        input.dispatchEvent(new Event('input'))
        input.dispatchEvent(new Event('change'))
      }
    }
    if (m || studio.scene()?.selected) {
      saved = undefined
      remember()
    }
    paint()
  })
  window.addEventListener('studio-changed', () => {
    remember()
    paint()
  })
  window.addEventListener('studio-search', async (e) => {
    if (!available()) {
      toast('חיפוש STL ו־CAD זמין עם חיבור ל־Genie Link')
      $('#link').click()
      return
    }
    const f = new FormData()
    f.set('body', e.detail)
    f.set('strategy', 'search')
    f.set('genie', 'design')
    if ($('#searchSTL')) $('#searchSTL').disabled = true
    try {
      await sendDesign(f)
    } catch (err) {
      toast(err.message)
    } finally {
      if ($('#searchSTL')) $('#searchSTL').disabled = false
    }
  })
  if (live.currentToken()) discovery.watch(live.currentToken())
  return {
    prepare,
    show,
    clear() {
      saved = undefined
      discovery.hide()
      peek = lastAnswer = undefined
      strategy.value = 'auto'
      enabled = true
      remember()
      paint()
    },
    restore(model, turn, scale) {
      if (model) {
        saved = { id: model.id, turn: turn?.id, scale, restoring: true }
        live.follow(model.id)
      } else {
        if (turn?.reply && !turn.task.discovery) lastAnswer = turn
        if (turn?.task.discovery) discovery.watch(turn.id)
        paint()
      }
    },
    refresh(all) {
      messages = all
      if (saved && !saved.restoring && all.length) {
        if (
          live.currentToken() ||
          studio.scene()?.selected ||
          !all.some((m) => m.id === saved.id && m.hasFile && m.task?.progress.size)
        )
          saved = undefined
        else {
          saved.restoring = true
          live.follow(saved.id)
        }
      }
      if (lastAnswer && !all.some((m) => m.id === lastAnswer.id)) lastAnswer = null
      discovery.refresh(all)
      paint()
    },
    reset() {
      strategy.value = 'auto'
      enabled = true
      paint()
    },
  }
}
