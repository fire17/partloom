import { $, api, esc, mm, toast } from './ui.js'
import { readMesh } from './live.js'
import { gauge } from '../shared/gauge.js'
import { showcases } from '../shared/showcase.js'
import { scultaExamples } from '../shared/sculta-examples.js'
import { chooseKernel, kernel, linkedExample, pipeBlock, pipeText } from './kernel.js'

const examples = [
  ...showcases,
  gauge,
  ...scultaExamples,
  {
    title: 'Sculta · עורך Pipe',
    operations: [
      pipeBlock('box(48,32,18) | bevel(vertical,4,6)\n  | shell(2,open_top=true) | align_z0(0)'),
    ],
  },
  {
    title: 'מודל חדש',
    operations: [
      {
        label: 'גוף',
        code: `const H = param("height", 54, 35, 110, 1)
const R = param("radius", 26, 18, 42, 0.5)
const flutes = param("flutes", 12, 4, 24, 1)
add(vessel(H, (t, a) =>
  R + 5*sin(PI*t) + 2*cos(flutes*a-4*t)
, 2, 3))
probe("רצפה", [1,2,-5], [1,2,H+5], 3)
detail("rim", 35, 22, 2.5, 0, -0.26)`,
      },
    ],
  },
]

// Keep authored formulas as plain text. Only the workshop may execute them.
// The browser receives measurements, slider definitions, and a compressed STL.
async function build(program) {
  const start = performance.now()
  const packet = await api('cad', program, true)
  const n = new DataView(await packet.slice(0, 4).arrayBuffer()).getUint32(0, true)
  if (n > 65536 || n + 4 >= packet.size) throw Error('לא ניתן לקרוא את המודל')
  const meta = JSON.parse(await packet.slice(4, 4 + n).text())
  const mesh = await readMesh(packet.slice(4 + n), true)
  const elapsed = Math.round(performance.now() - start)
  return {
    mesh,
    params: meta.params || [],
    probes: meta.metrics?.probes,
    mechanism: meta.metrics?.mechanism,
    sculta: meta.metrics?.sculta,
    triangles: meta.triangles,
    elapsed,
  }
}

function inspectionTools(body) {
  $('#codeBlocks').insertAdjacentHTML(
    'beforeend',
    `
    <details class="codeHelp">
      <summary>קובץ מקור, מדידות ומבטים</summary>
      <p>בדגמים שנפתחו מחיפוש או קובץ מיובא, <bdi>baseSize</bdi> מכיל את מידות המקור במ״מ.
      שמרו את גוף המקור לפחות פעם אחת. נקודת האפס במרכז התחתית והקנה מידה בכל ציר ניתן לשינוי.</p>
      <pre dir="ltr">add(base(1, 1, 1))</pre>
      <p>למנגנון עם גופים נפרדים, ציינו פעם אחת את מספר הגופים ואת ציר הסיבוב. לזוג גלגלי שיניים ציינו גם את מספרי השיניים, מהגלגל הקטן לגדול.</p>
      <pre dir="ltr">mechanism(2,"Z")
// or mechanism(2,"Z",[16,32])</pre>
      <p>כדי לבדוק מהלך מכני, קשרו את מיקום החלקים לפרמטר הבא. בבדיקת Genie הסטודיו בונה את המנגנון בחמש תנוחות ובודק הפרדה ומדידות. זו דגימה של המהלך ואין בה חישוב של כוחות.</p>
      <pre dir="ltr">const travel = param("motion", 0, 0, 1, 0.01)</pre>
      <p>בדיקת <bdi>probe</bdi> מודדת כמה מ״מ של חומר יש לאורך קו ישר במודל הסופי.
      בחרו שתי נקודות מחוץ לתיבה התוחמת של המודל והימנעו ממעבר על שפה.</p>
      <pre dir="ltr">probe(label, from, to, expectedMm, tolerance=0.1)</pre>
      <p>לדוגמה, בדיקת חור עובר במרכז הדגם מהדוגמה למעלה. היעד הוא אפס חומר.
      אפשר להשמיט את היעד כדי למדוד בלבד.</p>
      <pre dir="ltr">probe("bore", [0,0,-5], [0,0,h+5], 0)</pre>
      <p>אפשר לבקש עד שני תקריבים של פרטים בבדיקה החזותית של Genie.
      הזוויות במעלות. סיבוב אפס מציג את החזית. ההטיה בין <bdi dir="ltr">−90°</bdi> ל־<bdi dir="ltr">90°</bdi> (מבט על), וההגדלה בין 1 ל־5.</p>
      <pre dir="ltr">detail(label, yawDegrees, tiltDegrees, zoom=2, x=0, y=0)</pre>
      <p>מרכז התקריב נקבע ביחס למרכז הדגם כפי שהוא נראה מהזווית שבחרתם.
      ההיסטים הם בין <bdi dir="ltr">−0.4</bdi> ל־<bdi>0.4</bdi> מרוחב או מגובה התמונה לפני ההגדלה.
      <bdi>x</bdi> חיובי פונה ימינה ו־<bdi>y</bdi> חיובי כלפי מטה.</p>
      <pre dir="ltr">detail("rim", 35, 22, 2.5, 0, -0.26)</pre>
    </details>`
  )
  const panel = document.createElement('details')
  panel.id = 'codeProbes'
  panel.hidden = true
  panel.innerHTML = `
    <summary><span role="status"></span><bdi></bdi></summary>
    <table aria-label="אורך החומר המצטבר בקו המדידה במילימטרים">
      <thead><tr><th>בדיקה</th><th>חומר במ״מ</th><th>יעד</th><th>תוצאה</th></tr></thead>
      <tbody></tbody>
    </table><div class="scultaReport" hidden></div>`
  body.prepend(panel)
  const title = panel.querySelector('summary bdi')
  const count = panel.querySelector('summary span')
  const rows = panel.querySelector('tbody')
  const report = panel.querySelector('.scultaReport')
  function render(probes, state, sculta) {
    report.hidden = true
    // Keep the layout still during edits while clearing stale measurements.
    if (state !== 'ready') {
      panel.dataset.result = 'pending'
      count.textContent = state === 'busy' ? 'מעדכן…' : 'אין תוצאה עדכנית'
      return
    }
    panel.hidden = !probes?.length && !sculta
    if (panel.hidden) return
    panel.querySelector('table').hidden = !probes?.length
    if (sculta) {
      report.hidden = false
      const diameters = sculta.bores?.map((b) => 'Ø' + Number(b.diameter.toFixed(2)))
      report.innerHTML =
        (sculta.strict ? '<strong>Sculta · הרשת הסופית עברה בדיקת תקינות</strong>' : '') +
        (diameters?.length
          ? '<p>קטרים שזוהו ברשת במ״מ</p><bdi dir="ltr">' + esc(diameters.join(' · ')) + '</bdi>'
          : '') +
        '<p>מידות הצורות לפני ההרכבה והחיתוך</p>' +
        sculta.features
          .map(
            ({ name, mm: size }) =>
              '<div><bdi>' + esc(name) + '</bdi><bdi dir="ltr">' + esc(mm(size)) + '</bdi></div>'
          )
          .join('')
    }
    if (!probes?.length) {
      panel.dataset.result = sculta.strict ? 'pass' : 'info'
      title.textContent = 'בדיקת Sculta'
      count.textContent = sculta.strict ? 'רשת תקינה' : 'מידות'
      return false
    }
    const failed = probes.filter((p) => p.pass === false).length
    const tested = probes.filter((p) => typeof p.pass === 'boolean').length
    panel.dataset.result = failed ? 'miss' : tested ? 'pass' : 'info'
    title.textContent =
      probes.length === 1 && probes[0].label ? 'מדידה · ' + probes[0].label : 'מדידות במודל'
    if (probes.length === 1) {
      const outcome = failed ? 'חריגה' : tested ? 'בטווח' : 'ללא יעד'
      count.textContent = outcome + ' · ⁦' + probes[0].materialMm + ' mm⁩'
    } else
      count.textContent = failed
        ? 'חריגות · ' + failed
        : tested
          ? 'בטווח · ' + tested
          : 'ללא יעד · ' + probes.length
    rows.innerHTML = probes
      .map(
        ({ label, materialMm, crossings, pass, target }) => `
      <tr data-result="${pass === false ? 'miss' : pass ? 'pass' : 'info'}">
        <th scope="row"><bdi>${esc(label)}</bdi><small>חציות · ${esc(crossings)}</small></th>
        <td dir="ltr">${esc(materialMm)}</td>
        <td dir="ltr">${esc(target ?? '—')}</td>
        <td>${pass === false ? 'חריגה' : pass ? 'בטווח' : 'ללא יעד'}</td>
      </tr>`
      )
      .join('')
    return failed > 0
  }
  return {
    render,
    reset() {
      panel.hidden = true
      panel.open = false
      rows.replaceChildren()
    },
  }
}

function programOf({ operations, values, baseId }) {
  return structuredClone({ operations, values: values || {}, ...(baseId ? { baseId } : {}) })
}

export function initCodeMode(studio, sendDesign, detach, current) {
  const panel = $('#codeMode'),
    picker = $('#codeModel'),
    source = $('#codeSource'),
    block = $('#codeBlock'),
    params = $('#codeParams'),
    save = $('#codeSave'),
    compare = $('#codeCompare'),
    reset = $('#codeReset'),
    label = $('#codeLabel'),
    body = panel.querySelector('.codeBody')
  const inspections = inspectionTools(body)
  const drafts = new Map()
  let session, parent, recovered
  function flush(s) {
    if (!s?.dirty) return
    s.dirty = false
    studio.shelf.code(s, null)
  }
  window.addEventListener('pagehide', () => flush(session))
  function leave() {
    if (panel.hidden) return
    clearTimeout(session?.timer)
    flush(session)
    session = null
    panel.hidden = label.hidden = true
    studio.codeView(null)
  }
  window.addEventListener('studio-select', leave)
  window.addEventListener('studio-follow', leave)
  $('#codeBack').onclick = () => {
    leave()
    $('#openCode').focus({ preventScroll: true })
  }

  function status(kind, text) {
    const el = $('#codeStatus')
    el.dataset.state = kind
    el.textContent = text
    const missed = inspections.render(
      session.showOriginal ? session.baselineProbes : session.probes,
      kind,
      session.showOriginal ? session.baselineSculta : session.sculta
    )
    label.textContent =
      kind === 'error'
        ? 'התצוגה לא עודכנה'
        : kind === 'busy'
          ? 'בונה תצוגה…'
          : session?.showOriginal
            ? 'מקור'
            : missed
              ? 'חריגה במדידה'
              : 'תצוגה מקדימה'
    label.dataset.state = missed ? 'warn' : kind
  }

  function tab(code) {
    $('#codeEdit').setAttribute('aria-pressed', String(code))
    $('#codeTune').setAttribute('aria-pressed', String(!code))
    params.hidden = code
    $('#codeBlocks').hidden = !code
    body.scrollTop = 0
  }
  $('#codeEdit').onclick = () => tab(true)
  $('#codeTune').onclick = () => tab(false)

  function renderParams(list) {
    // Leave the active slider and caret in place on matching responses.
    const key = JSON.stringify(list.map((p) => [p.name, p.min, p.max, p.step]))
    if (session.paramKey !== key) {
      session.paramKey = key
      params.innerHTML = list
        .map(
          ({ name }, i) =>
            '<div class="param"><div class="field"><label dir="ltr" for="cadNum' +
            i +
            '">' +
            esc(name) +
            '</label>' +
            '<div class="value"><input required type="number" id="cadNum' +
            i +
            '"></div></div>' +
            '<input type="range" aria-label="' +
            esc(name) +
            '" id="cadRange' +
            i +
            '"></div>'
        )
        .join('')
      if (!list.length)
        params.innerHTML = '<p>לקטעים האלה אין מחוונים. אפשר לערוך את הנוסחאות בלשונית הקוד.</p>'
      for (const [i, { name, min, max, step }] of list.entries()) {
        const input = $('#cadNum' + i),
          range = $('#cadRange' + i)
        for (const el of [range, input]) {
          el.min = min
          el.max = max
          el.step = el === range ? step : 'any'
        }
        const change = (v) => {
          session.program.values[name] = v
          range.value = v
          drawRange(range)
          queue(140)
        }
        range.oninput = () => {
          input.value = range.value
          change(range.valueAsNumber)
        }
        input.oninput = () => {
          if (Number.isFinite(input.valueAsNumber)) change(input.valueAsNumber)
          else queue(140)
        }
        input.onkeydown = (e) => {
          if (e.key === 'Enter') input.blur()
        }
      }
    }
    for (const [i, p] of list.entries()) {
      const range = $('#cadRange' + i),
        input = $('#cadNum' + i)
      if (document.activeElement !== input) input.value = p.value
      range.value = p.value
      drawRange(range)
    }
  }
  function drawRange(el) {
    el.style.setProperty(
      '--v',
      (100 * (el.valueAsNumber - Number(el.min))) / (Number(el.max) - Number(el.min)) + '%'
    )
  }

  function renderCode(index = 0) {
    const steps = session.program.operations
    block.replaceChildren(...steps.map(({ label }, i) => new Option(i + 1 + ' · ' + label, String(i))))
    block.selectedIndex = index
    showSource(steps[index])
    $('#codeRemove').disabled = steps.length <= 1
    $('#codeAdd').disabled = steps.length >= 48
    showOverrides()
  }
  function showOverrides() {
    const active = Object.keys(session.program.values).length > 0
    $('#codeDefaults').hidden = !active
    $('#codeUnits').hidden = active
  }
  $('#codeDefaults').onclick = () => {
    session.program.values = {}
    queue(0)
  }
  function showSource(op) {
    const pipe = pipeText(op)
    const raw = pipe !== undefined
    source.value = pipe ?? op.code
    source.dataset.language = raw ? 'pipe' : 'js'
    source.maxLength = raw ? 12000 : 24000
    $('#codeUnits').textContent = raw ? 'Sculta-Pipe · mm' : 'JavaScript · mm'
    source.placeholder = raw
      ? 'box(48,32,18) | bevel(vertical,4,6)'
      : 'add(box(30, 20, 4, 3), [0, 0, 2])'
  }
  block.onchange = () => showSource(session.program.operations[block.selectedIndex])
  source.oninput = () => {
    session.program.operations[block.selectedIndex].code =
      source.dataset.language === 'pipe' ? pipeBlock(source.value).code : source.value
    queue(520)
  }
  source.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      queue(0)
    }
  }
  $('#codeRun').onclick = () => queue(0)
  $('#codePipe').onclick = () => {
    const steps = session.program.operations
    if (steps.length >= 48) return
    const empty = !steps[block.selectedIndex].code.trim()
    const index = empty ? block.selectedIndex : steps.length
    steps[index] = pipeBlock('')
    chooseKernel('sculta')
    renderCode(index)
    source.focus()
    queue(520)
  }
  $('#codeAdd').onclick = () => {
    const steps = session.program.operations
    steps.push({ label: 'קטע חדש', code: '' })
    renderCode(steps.length - 1)
    source.focus()
    queue(520)
  }
  $('#codeRemove').onclick = () => {
    const steps = session.program.operations
    const i = block.selectedIndex
    steps.splice(i, 1)
    renderCode(Math.min(i, steps.length - 1))
    queue(0)
  }

  function paint(original = false) {
    const s = session
    s.showOriginal = original
    compare.setAttribute('aria-pressed', String(original))
    compare.querySelector('span').textContent = original ? 'חזרה לעריכה' : 'הצגת המקור'
    studio.codeView(original ? s.baseline : s.preview, s.title, (title) => {
      if (session !== s || !s.program || s.saving || s.title === title) return
      s.title = s.program.title = title
      paint()
      queue(0)
    })
  }
  compare.onclick = async () => {
    // Reopening an edited example keeps its small source draft, not a second
    // full-size mesh. Rebuild the original only if requested for comparison.
    const s = session,
      seq = s.seq
    if (!s.baseline) {
      compare.disabled = save.disabled = true
      status('busy', 'טוען את המקור…')
      try {
        const { mesh, probes, sculta } = await build(JSON.parse(s.initial))
        if (s !== session || seq !== s.seq) return
        s.baseline = mesh
        s.baselineProbes = probes
        s.baselineSculta = sculta
        compare.disabled = false
      } catch (e) {
        if (s !== session || seq !== s.seq) return
        compare.disabled = save.disabled = false
        status('ready', s.stats)
        toast(e.message)
        return
      }
    }
    paint(!session.showOriginal)
    save.disabled = session.showOriginal
    status('ready', session.showOriginal ? 'מקור · ' + mm(session.baseline.size) : session.stats)
  }

  function queue(delay) {
    const s = session
    if (!s?.program || s.saving) return
    clearTimeout(s.timer)
    const seq = ++s.seq
    clearTimeout(s.flushTimer)
    // Opening a shared example should not create a gallery entry until edited.
    s.dirty = !s.reopen || seq > 1
    s.flushTimer = setTimeout(() => flush(s), Math.max(1000, delay + 800))
    showOverrides()
    const changed = JSON.stringify(s.program) !== s.initial
    if (changed) drafts.set(s.key, structuredClone(s.program))
    else drafts.delete(s.key)
    reset.disabled = !changed
    save.disabled = compare.disabled = true
    if (s.showOriginal) paint()
    if (!params.hidden) {
      const invalid = params.querySelector('input[type=number]:invalid')
      if (invalid) {
        reset.disabled = false
        status('error', 'הזינו ערך בין ' + invalid.min + ' ל־' + invalid.max)
        return
      }
    }
    if (s.program.operations.some((op) => !(pipeText(op) ?? op.code).trim())) {
      status('error', 'כתבו קוד בקטע הריק או הסירו אותו.')
      return
    }
    status('busy', 'מחשב את הגאומטריה…')
    // Capture the data for this edit. A slow workshop gets only one active
    // preview request, followed by the newest valid edit.
    s.timer = setTimeout(() => run(s, seq), delay)
  }

  async function run(s, seq) {
    if (s !== session || seq !== s.seq) return
    if (s.running) {
      s.next = seq
      return
    }
    s.running = true
    try {
      const result = await build(structuredClone(s.program))
      if (s !== session || seq !== s.seq) return
      const { mesh, params, probes, triangles, elapsed } = result
      mesh.mechanism = result.mechanism
      s.preview = mesh
      s.dirty = false
      if (!s.reopen || s.seq > 1) studio.shelf.code(s, mesh)
      s.probes = probes
      s.sculta = result.sculta
      if (!s.baseline && JSON.stringify(s.program) === s.initial) {
        s.baseline = mesh
        s.baselineProbes = probes
        s.baselineSculta = result.sculta
      }
      renderParams(params)
      paint()
      const changed = JSON.stringify(s.program) !== s.initial
      compare.disabled = !changed
      save.disabled = !!s.parent && !changed && picker.value !== 'recovered'
      s.stats =
        (result.sculta ? 'Sculta · ' : '') +
        Number(triangles).toLocaleString('en-US') +
        ' משולשים · ⁦' +
        elapsed +
        ' ms⁩'
      status('ready', s.stats)
    } catch (e) {
      if (s === session && seq === s.seq) status('error', e.message)
    } finally {
      s.running = false
      const next = s.next
      s.next = undefined
      if (next) void run(s, next)
    }
  }

  async function choose(resetDraft = false) {
    clearTimeout(session?.timer)
    flush(session)
    const restored = picker.value === 'recovered' ? recovered : null
    const model = picker.value === 'model' ? parent : null
    const example = model ? null : examples[Number(picker.value)]
    const key = restored?.codeKey || model?.id || 'sample-' + picker.value
    const title = restored?.title || model?.task.progress.label || example?.title || 'Code Mode'
    if (resetDraft) drafts.delete(key)
    const s = (session = {
      key,
      reopen: !!restored && !restored.imported,
      title,
      parent: restored?.parent || model?.id,
      seq: 0,
      baseline: model ? studio.originalMesh() : null,
      baselineProbes: model?.task.progress.metrics?.probes,
      baselineSculta: model?.task.progress.metrics?.sculta,
    })
    s.preview = s.baseline
    s.probes = s.baselineProbes
    s.sculta = s.baselineSculta
    save.disabled = compare.disabled = reset.disabled = true
    body.inert = true
    body.scrollTop = 0
    inspections.reset()
    params.replaceChildren()
    $('#codeTune').disabled = $('#codeEdit').disabled = true
    paint()
    tab(false)
    status('busy', 'טוען את הנוסחאות…')
    try {
      const data =
        restored?.program || (model ? await api('messages/' + model.id + '/program') : example)
      if (s !== session) return
      const clean = { ...programOf(data), title: data.title || title }
      s.initial = JSON.stringify(clean)
      s.program = structuredClone(restored ? clean : drafts.get(key) || clean)
      if (!model && s.program.operations.some((o) => /\bsculta\s*\(/.test(o.code)))
        chooseKernel('sculta')
      s.title = s.program.title
      paint()
      renderParams(data.params || [])
      renderCode()
      tab(
        (!!model && !data.params?.length) ||
          example === examples.at(-1) ||
          pipeText(s.program.operations[0]) !== undefined
      )
      body.inert = false
      $('#codeTune').disabled = $('#codeEdit').disabled = false
      if (model && !drafts.has(key))
        status('ready', 'גרסה ' + model.task.revision + ' · ' + mm(s.baseline.size))
      else queue(0)
    } catch (e) {
      if (s !== session) return
      reset.disabled = false
      status('error', e.message)
    }
  }

  picker.onchange = () => choose()
  reset.onclick = () => choose(true)
  $('#openCode').onclick = () => {
    detach()
    $('#toast').hidden = true
    parent = current()
    const options = examples.map(({ title }, i) => new Option(title, String(i)))
    if (parent)
      options.unshift(
        new Option('גרסה ' + parent.task.revision + ' · ' + parent.task.progress.label, 'model')
      )
    picker.replaceChildren(...options)
    if (!parent && kernel() === 'sculta') picker.value = String(examples.indexOf(scultaExamples[0]))
    panel.hidden = label.hidden = false
    $('aside').scrollTop = 0
    window.scrollTo(0, 0)
    void choose()
    $('#codeBack').focus({ preventScroll: true })
  }

  save.onclick = async () => {
    const s = session
    if (!s?.program || save.disabled) return
    const form = new FormData()
    form.set('genie', 'design')
    if (s.parent) form.set('parent', s.parent)
    form.set('body', (s.parent ? 'עדכון באמצעות Code Mode · ' : 'Code Mode · ') + s.title)
    form.set('program', JSON.stringify(s.program))
    s.saving = true
    save.disabled = picker.disabled = reset.disabled = compare.disabled = true
    body.inert = true
    status('busy', 'מעביר ל־Genie לבדיקה חזותית…')
    try {
      await sendDesign(form)
      drafts.delete(s.key)
    } catch (e) {
      if (s === session) {
        reset.disabled = JSON.stringify(s.program) === s.initial
        compare.disabled = reset.disabled
        save.disabled = false
        status('error', e.message)
      } else toast(e.message)
    } finally {
      s.saving = false
      picker.disabled = false
      body.inert = false
    }
  }
  return {
    source: () => (session?.showOriginal ? JSON.parse(session.initial) : session?.program),
    openExample() {
      const name = linkedExample()
      if (!name) return
      const program = scultaExamples[['gears', 'enclosure', 'screw', 'vase', 'handle'].indexOf(name)]
      history.replaceState(null, '', location.pathname + location.search)
      this.restore({ codeKey: crypto.randomUUID(), program, title: program.title })
    },
    restore(step) {
      detach()
      recovered = step
      parent = null
      picker.replaceChildren(
        new Option(step.title, 'recovered'),
        ...examples.map(({ title }, i) => new Option(title, String(i)))
      )
      panel.hidden = label.hidden = false
      $('aside').scrollTop = 0
      void choose()
    },
    available(yes) {
      $('#openCode').hidden = !yes
      if (!yes) {
        leave()
        drafts.clear()
      }
    },
  }
}
