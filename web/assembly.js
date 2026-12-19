import { $, icon, api, toast } from './ui.js'
import { readMesh } from './live.js'
import { fit, parseSTL, stl, bounds } from '../shared/geometry.js'
import {
  advance,
  bodyConfig,
  matrices,
  shift,
  point,
  transformMesh,
  joinMeshes,
} from '../shared/motion.js'
import { motionView, paints } from './motion-view.js'
import { downloadFile, exportCad } from './cad-files.js'
const zero = shift([0, 0, 0])
const wrap = (a) => ((a % 360) + 360) % 360
const sub = (a, b) => a.map((x, i) => x - b[i])
const limit = (n, a, b) => Math.max(a, Math.min(b, n))
const f = (n) => Number(n.toFixed(3))
const axes = ['X', 'Y', 'Z']
const xyz = (prefix, title, step = 0.1) =>
  `<div class="poseFields"><span>${title}</span><div dir="ltr">${axes.map((a, i) => `<label>${a}<input aria-label="${title} ${a}" data-list="${prefix}" data-i="${i}" type="number" step="${step}" min="-1000" max="1000" value="0"></label>`).join('')}</div></div>`
const button = (id, glyph, title) =>
  `<button class="square" id="${id}" title="${title}" aria-label="${title}">${icon(glyph)}</button>`
function layout() {
  return `<div class="assemblyTop"><h2>${icon('Orbit')} תנועה והרכבה</h2>
 <div><button id="myAssembly" class="outline">הדגם שלי</button><button class="outline" id="sampleGears">זוג גלגלי שיניים</button>${button('exitLab', 'X', 'סגירה')}</div></div>
 <div class="labGrid"><div class="labScene">
  <div id="labView"><canvas id="labModel" aria-label="גררו לשינוי זווית המבט או לסיבוב הגוף"></canvas><canvas id="labLines"></canvas>
    <div class="labStatus"><span id="partCount"></span><b id="clash" role="status"></b></div>
    <div class="labCamera">${button('motionPlus', 'Plus', 'קירוב')}${button('motionMinus', 'Minus', 'ריחוק')}${button('motionFit', 'Scan', 'איפוס מבט')}</div>
    <div class="labInteraction"><button id="orbitDrag" aria-pressed="true">מצלמה</button><button id="spinDrag" aria-pressed="false">סיבוב ביד</button></div>
    <bdi id="rpm"></bdi>
  </div>
  <div class="labFoot">
   <div class="labRow" dir="ltr">${button('motor', 'Play', 'הפעלת מנוע')}${button('flick', 'RotateCcw', 'דחיפה חופשית')}
   <input id="angle" aria-label="זווית סיבוב" type="range" min="0" max="360" step=".1" value="0"><output id="angleReadout" dir="ltr">0°</output></div>
   <div class="labRow"><button id="separate" class="outline">פירוק</button><input type="range" id="explode" aria-label="תצוגה מפורקת" min="0" max="100" value="0" dir="ltr"><button class="outline" id="reassemble">הרכבה</button></div>
  </div></div>
 <div class="labControls">
  <div class="labRow"><button id="sweep" class="primary">בדיקת סיבוב מלא</button><label class="guard"><input type="checkbox" id="guard" checked>עצירה בהתנגשות</label></div>
  <output id="sweepInfo" role="status"></output>
  <div class="labRow"><label for="velocity">מהירות</label><input id="velocity" type="range" dir="ltr" min="5" max="300" step="5" value="45"><bdi id="speedLabel">45 RPM</bdi></div>
  <div class="labRow"><label for="dragLoss">דעיכה</label><input id="dragLoss" dir="ltr" type="range" min=".1" max="2" step=".1" value=".5"><button class="outline" id="reverse" aria-pressed="false">היפוך</button></div>
  <div class="labRow tolerance"><label for="warnGap">התרעת מרווח מתחת ל־</label><select id="warnGap" dir="ltr">${[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1].map((v) => '<option value="' + v + '" ' + (v === 0.2 ? 'selected' : '') + '>' + v.toFixed(1) + ' mm</option>').join('')}</select></div>
  <hr><div class="labRow"><b>גופים</b><button class="outline" id="addBody">${icon('Plus')} STL</button><input hidden type="file" id="bodyFile" accept=".stl"></div>
  <div id="bodyList"></div>
  <div class="labRow"><label for="jointAxis">ציר סיבוב</label><select id="jointAxis">${axes.map((x, i) => '<option value="' + i + '">' + x + '</option>').join('')}</select>
    <label for="mate">גוף מונע</label><select id="mate"></select></div>
  <div class="labRow" id="gearing"><label>שיניים במניע<input type="number" min="3" max="300" value="16" id="teethA"></label><label>שיניים במונע<input type="number" min="3" max="300" value="32" id="teethB"></label><bdi id="ratioLabel"></bdi></div>
  <div id="meshTest" hidden><button class="outline" id="lash">בדיקת חופש בין השיניים</button>
    <output id="lashResult" role="status"></output><p>הגלגל המונע מסתובב לפי יחס השיניים שהוגדר. הבדיקה נועלת את המניע ומחפשת מגע בשני כיוונים בזווית הנוכחית.</p></div>
  <details id="jointOptions"  open><summary>מיקום וצירים</summary>
   ${xyz('offset', 'הזזה במ״מ')}${xyz('angles', 'זוויות במעלות', 1)}${xyz('pivot', 'מרכז הסיבוב במ״מ')}
   <div class="labRow"><button class="outline" id="align">יישור לציר</button><button class="outline" id="resetPose">איפוס גוף</button><button class="outline" id="removeBody">הסרה</button></div>
  </details>
  <details id="ties"><summary>גשרים זמניים להדפסה</summary>
    <p>הוסיפו גשר רק אחרי בדיקת התנועה. יש להסיר אותו לפני הסיבוב.</p>
    <button id="originalTies" class="outline" hidden>הצגת שלושת הגשרים המקוריים</button>
    ${xyz('at', 'מרכז הגשר במ״מ')}${xyz('size', 'מידות הגשר במ״מ')}
    <div class="labRow"><button id="tryTie" class="outline">איחוד עם גשר</button><button id="withoutTie" class="outline">חזרה לתנועה</button></div>
  </details>
  <div class="labRow labExport"><button class="outline" id="assemblySave">שמירה בספרייה</button><button class="outline" id="assemblyStep">STEP</button><button class="outline" id="assemblySTL">STL</button></div>
  <p id="labNote">הפירוק הוא להמחשה בלבד. הקבצים והבדיקות מתייחסים למצב המורכב. מרווח גאומטרי לא מבטיח תנועה אחרי הדפסה. בדקו סבילות והתאמה בפועל.</p>
 </div></div>`
}

export async function assembly(scene, save) {
  if ($('#assembly')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'assembly'
  dialog.innerHTML = layout()
  document.body.append(dialog)
  dialog.showModal()
  function lock(lockMode) {
    const tied = lockMode === 'tie',
      busy = lockMode === 'load'
    for (const el of dialog.querySelectorAll(
      '.labFoot,.labInteraction,.labControls > :not(#sweepInfo,#ties,.labExport,#labNote),#tryTie'
    ))
      el.inert = busy || tied
    for (const el of dialog.querySelectorAll('#ties,.labExport')) el.inert = busy
    if (tied) mode(false)
  }
  const $a = (id) => dialog.querySelector('#' + id)
  const canvas = $a('labModel')
  const rail = (el) =>
    el.style.setProperty('--fill', (100 * (el.value - el.min)) / (el.max - el.min) + '%')
  for (const el of dialog.querySelectorAll('[type=range]')) {
    rail(el)
    el.addEventListener('input', () => rail(el))
  }
  const worker = new Worker('/physics.js', { type: 'module' })
  const view = motionView(canvas, $a('labLines'))
  const pending = new Map()
  let job = 0,
    disposed = false,
    meshes = [],
    state,
    angle = 0,
    direction = 1,
    dragMode = false,
    drag = null,
    frame,
    play = false,
    rpm = 0,
    free = false,
    last = 0,
    probeTime = 0,
    serial = 0,
    busy = false,
    again = false,
    animation = 0,
    solver = 0,
    sweeping = false,
    safe = false,
    modelType = 'current',
    printMesh,
    conflicts = [],
    reference = scene.mesh,
    assetsKey,
    projectId,
    saveTimer,
    loaded = false
  const setInfo = (text, kind = '') => {
    const el = $a('sweepInfo')
    el.textContent = text
    el.dataset.kind = kind
  }
  const error = (e) => {
    if (!disposed) setInfo(e.message || 'יש בעיה בגאומטריה', 'error')
  }
  function ask(action, values = {}, progress) {
    return new Promise((ok, fail) => {
      const id = ++job
      pending.set(id, { ok, fail, progress })
      worker.postMessage({ id, action, ...values })
    })
  }
  worker.onmessage = ({ data }) => {
    const q = pending.get(data.id)
    if (!q) return
    if (data.progress) {
      q.progress?.(...data.progress)
      return
    }
    pending.delete(data.id)
    if (data.error) q.fail(Error(data.error))
    else q.ok(data.value)
  }
  worker.onerror = () => {
    const failure = Error('החישוב לא נטען. רעננו את הסטודיו.')
    for (const x of pending.values()) x.fail(failure)
    pending.clear()
    error(failure)
  }
  function halt() {
    play = false
    rpm = 0
    cancelAnimationFrame(animation)
    $a('motor').innerHTML = icon('Play')
    $a('motor').ariaLabel = 'הפעלת מנוע'
    $a('rpm').textContent = ''
  }
  function cancel() {
    solver++
    sweeping = false
    worker.postMessage({ action: 'cancel' })
    $a('sweep').textContent = 'בדיקת סיבוב מלא'
  }
  function resetFlight() {
    halt()
    cancel()
    safe = false
    serial++
    conflicts = []
    $a('lashResult').textContent = ''
    setInfo(
      meshes.length === 1
        ? 'המודל הוא גוף אחד. הוסיפו גוף או בחרו זוג גלגלי שיניים.'
        : 'בחרו גוף מניע וגררו ביד או הפעילו מנוע.'
    )
  }
  const posed = () =>
    printMesh ? [printMesh] : matrices(state, angle).map((m, i) => transformMesh(meshes[i], m))
  const snapshot = () => ({
    state: structuredClone(state),
    angle,
    assetsKey,
    projectId,
    printMesh,
    scale: scene.scale,
    pair: modelType === 'current' ? scene.pair : undefined,
    title: modelType === 'gears' ? '16 / 32 · גלגלי שיניים' : scene.title,
    meshes,
  })
  function record(immediate = false) {
    clearTimeout(saveTimer)
    if (!loaded) return
    const data = snapshot()
    const store = () => save(data)
    if (immediate) return store()
    else saveTimer = setTimeout(store, 450)
  }
  function render() {
    if (disposed || !loaded) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (disposed || !loaded) return
      const parts = state.parts
      const length = Math.max(...meshes.flatMap((m) => m.size))
      const spread = printMesh
        ? 0
        : ((Number($a('explode').value) / 100) * length * 0.85) / Math.max(1, parts.length - 1)
      const mat = matrices(state, angle, spread)
      const all = parts.map((b, i) => ({
        mesh: meshes[i],
        mat: mat[i],
        color: paints[i % paints.length],
        hidden: b.hidden,
      }))
      const items = printMesh
        ? [{ mesh: printMesh, mat: zero, color: '#ffc286' }]
        : all.filter((x) => !x.hidden)
      const paths = []
      if (spread)
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i]
          if (!p.hidden)
            paths.push({
              from: p.pivot.map((v, k) => v + p.offset[k]),
              to: point(mat[i], ...p.pivot),
              color: all[i].color,
              label: String(i + 1),
            })
        }
      const ghosts =
        spread || printMesh
          ? []
          : conflicts
              .filter((x) => x.geometry)
              .map((x) => ({ mesh: x.geometry, mat: zero, color: '#ff163e' }))
      let lo = [Infinity, Infinity, Infinity],
        hi = lo.map((x) => -x)
      for (const { mesh, mat } of items) {
        const box = (mesh.box ??= bounds(mesh))
        for (let k = 0; k < 8; k++) {
          const p = point(mat, ...box.lo.map((x, j) => (k & (1 << j) ? box.hi[j] : x)))
          for (let j = 0; j < 3; j++) {
            lo[j] = Math.min(lo[j], p[j])
            hi[j] = Math.max(hi[j], p[j])
          }
        }
      }
      const origin = lo.map((x, i) => (x + hi[i]) / 2)
      // Freeze the camera fit across rotation so eccentric parts really orbit.
      const ref = parts.map((p, i) => {
        const box = (meshes[i].box ??= bounds(meshes[i]))
        return box.lo.map((x, k) => (x + box.hi[k]) / 2 + p.offset[k])
      })
      if (!printMesh) {
        for (let k = 0; k < 3; k++)
          origin[k] =
            (Math.min(...ref.map((r, i) => r[k] - meshes[i].size[k] / 2)) +
              Math.max(...ref.map((r, i) => r[k] + meshes[i].size[k] / 2))) /
            2
      }
      const size = printMesh
        ? Math.max(...printMesh.size)
        : Math.max(
            ...ref.map((p, i) => Math.max(...meshes[i].size) + 2 * Math.hypot(...sub(p, origin)))
          ) +
          spread * (parts.length - 1) * 0.58
      view.draw(items, ghosts, origin, size, paths)
    })
    $a('angle').value = wrap(angle)
    rail($a('angle'))
    rail($a('explode'))
    $a('angleReadout').textContent = wrap(angle).toFixed(1) + '°'
    $a('rpm').textContent = play ? Math.round(rpm) + ' RPM' : ''
  }
  function display(test) {
    const out = $a('clash')
    conflicts = test.hits
    out.dataset.kind = test.hits.length
      ? 'bad'
      : test.gap !== null && test.gap < Number($a('warnGap').value)
        ? 'tight'
        : 'clear'
    out.textContent = test.hits.length
      ? 'חפיפה ' +
        test.hits.map((h) => h.i + 1 + '↔' + (h.j + 1)).join(', ') +
        ' · ⁦' +
        test.overlap.toFixed(3) +
        ' mm³⁩'
      : test.gap === null
        ? 'גוף יחיד'
        : test.gap < 0.00001
          ? 'מגע בין משטחים'
          : 'מרווח ⁦' + (test.gap >= test.limit ? '≥ ' : '') + test.gap.toFixed(3) + ' mm⁩'
    if (test.hits.length && $a('guard').checked && play) {
      angle = test.angle
      halt()
      setInfo('התנועה נעצרה בנקודת חפיפה', 'error')
    }
    render()
  }
  async function probe() {
    if (disposed || !loaded || printMesh) return
    if (busy) {
      again = true
      return
    }
    busy = true
    const mark = serial
    try {
      const test = await ask('check', { state, angle })
      if (mark === serial && !printMesh && !disposed && (play || angle === test.angle)) display(test)
    } catch (e) {
      error(e)
    } finally {
      busy = false
      if (again) {
        again = false
        void probe()
      }
    }
  }
  function modified(saveEdit = true) {
    resetFlight()
    printMesh = null
    lock()
    $a('partCount').textContent = meshes.length === 1 ? 'גוף אחד' : meshes.length + ' גופים'
    $a('clash').textContent = 'בודק…'
    $a('clash').dataset.kind = ''
    render()
    void probe()
    if (saveEdit) record()
  }
  function fields() {
    const part = state.parts[state.driver]
    const list = $a('bodyList')
    list.replaceChildren()
    state.parts.forEach((p, i) => {
      const row = document.createElement('div')
      row.className = 'labRow'
      const button = document.createElement('button')
      const dot = document.createElement('i')
      dot.style.background = paints[i % paints.length]
      button.append(dot, document.createTextNode(i + 1 + ' · ' + p.title))
      button.setAttribute('aria-pressed', String(state.driver === i))
      button.onclick = () => {
        if (i === state.driver) return
        if (state.mate === i) {
          state.mate = state.driver
          const a = $a('teethA'),
            b = $a('teethB')
          ;[a.value, b.value] = [b.value, a.value]
          state.ratio = 1 / state.ratio
        }
        if (state.mate === state.driver) {
          state.a = Number($a('teethA').value)
          state.b = Number($a('teethB').value)
        }
        state.driver = i
        angle = 0
        fields()
        modified()
      }
      const visible = document.createElement('button')
      visible.className = 'square'
      visible.title = p.hidden ? 'הצגה' : 'הסתרה'
      visible.ariaLabel = visible.title + ' ' + p.title
      visible.innerHTML = icon(p.hidden ? 'EyeOff' : 'Eye')
      visible.disabled = !p.hidden && state.parts.filter((x) => !x.hidden).length === 1
      visible.onclick = () => {
        p.hidden = !p.hidden
        fields()
        render()
      }
      row.append(button, visible)
      list.append(row)
    })
    $a('jointAxis').value = state.axis
    $a('mate').replaceChildren(
      new Option('ללא', '-1'),
      ...state.parts.flatMap((b, i) => (i === state.driver ? [] : [new Option(String(i + 1), i)]))
    )
    $a('mate').value = state.mate
    $a('gearing').hidden = $a('meshTest').hidden = state.mate < 0
    $a('warnGap').value = state.warn ?? 0.2
    $a('ratioLabel').textContent = '−' + f(state.ratio) + '×'
    for (const field of dialog.querySelectorAll('#jointOptions input'))
      field.value = f(part[field.dataset.list][+field.dataset.i])
    $a('removeBody').disabled = $a('align').disabled = meshes.length === 1
    $a('originalTies').hidden = modelType !== 'current' || !scene.pair
  }
  async function load(kind) {
    const ticket = ++serial
    halt()
    cancel()
    cancelAnimationFrame(spreading)
    loaded = false
    dialog.classList.remove('bridged')
    lock('load')
    dialog.classList.add('noBody')
    $a('clash').dataset.kind = ''
    $a('labView').classList.add('loading')
    $a('clash').textContent = 'מפריד גופים…'
    setInfo('מכין גאומטריה…')
    try {
      const pair = scene.pair
      if (kind === 'current' && !scene.saved && pair && pair.released !== scene.id) {
        const raw = await readMesh(await api('messages/' + pair.released + '/result', null, true))
        reference = fit(
          raw,
          raw.size.map((v) => v * scene.scale)
        )
      }
      if (disposed || ticket !== serial) return
      const preset = kind === 'current' && scene.saved
      const result = await ask(kind === 'gears' ? 'gears' : preset ? 'restore' : 'initialize', {
        mesh: kind === 'gears' ? null : preset ? scene.originals : reference,
      })
      if (disposed || ticket !== serial) return
      meshes = result
      modelType = kind
      assetsKey = preset?.assetsKey || crypto.randomUUID()
      projectId = preset?.projectId || 'assembly-' + crypto.randomUUID()
      const gears = kind === 'gears'
      const partNames = gears
        ? ['מניע · 16 שיניים', 'מונע · 32 שיניים']
        : pair
          ? ['רוטור', 'טבור']
          : null
      state = preset
        ? structuredClone(preset.state)
        : {
            parts: meshes.map((m, i) => bodyConfig(m, partNames?.[i] || 'גוף ' + (i + 1))),
            driver: 0,
            axis: Math.max(0, axes.indexOf(gears ? 'Z' : scene.mechanism?.axis || 'Z')),
            mate: gears ? 1 : -1,
            ratio: 0.5,
          }
      const teeth = scene.mechanism?.teeth
      if (!gears && !preset && meshes.length === 2 && teeth) {
        const diameter = (m) => Math.max(...m.size.filter((_, i) => i !== state.axis))
        state.driver = diameter(meshes[0]) <= diameter(meshes[1]) ? 0 : 1
        state.mate = 1 - state.driver
        state.a = teeth[0]
        state.b = teeth[1]
        state.ratio = state.a / state.b
      }
      loaded = true
      angle = preset?.angle || 0
      printMesh = null
      $a('explode').value = 0
      $a('teethA').value = state.a || 16
      $a('teethB').value = state.b || 32
      $a('myAssembly').setAttribute('aria-pressed', String(!gears))
      $a('sampleGears').setAttribute('aria-pressed', String(gears))
      Object.assign(view.view, { yaw: 0.28, tilt: 0.93, zoom: 1 })
      fields()
      modified(false)
      if (preset && scene.printMesh) {
        bridged(scene.printMesh, false)
        $a('ties').open = true
        $a('withoutTie').scrollIntoView({ block: 'nearest' })
      }
    } catch (e) {
      if (disposed || ticket !== serial) return
      setInfo('לא ניתן לבדוק את הרשת הזאת. דרוש STL סגור. ' + e.message, 'error')
      $a('clash').textContent = 'אין בדיקה'
    } finally {
      if (!disposed) {
        $a('labView').classList.remove('loading')
        dialog.classList.toggle('noBody', !loaded)
      }
    }
  }
  async function fullTurn(startAfter = false) {
    if (!loaded || printMesh || sweeping) return
    if (meshes.length === 1) {
      if (startAfter) startAfter()
      else setInfo('גוף אחד בלבד. אין זוג לבדיקת מרווח.')
      return
    }
    halt()
    sweeping = true
    const n = ++solver
    const steps = state.mate >= 0 ? Math.min(1440, Math.max(180, Math.round((state.a || 16) * 12))) : 180
    $a('sweep').textContent = 'ביטול בדיקה'
    try {
      const result = await ask('sweep', { state, steps }, (i, total) => {
        if (!disposed && solver === n) setInfo('בדיקת סיבוב · ' + Math.round((i / total) * 100) + '%')
      })
      if (!result || disposed || n !== solver) return
      if (result.collision) {
        angle = result.stop
        $a('explode').value = 0
        setInfo('נמצאה חפיפה בזווית ⁦' + f(angle) + '°⁩. האזור החופף מסומן באדום.', 'error')
        render()
        void probe()
      } else {
        safe = true
        setInfo(
          result.bound
            ? 'סיבוב מלא · הפרדה רדיאלית של לפחות ⁦' +
                Math.floor(result.bound * 1000) / 1000 +
                ' mm⁩ בגובה משותף.'
            : 'לא נמצאה חפיפה ב־' + result.examined + ' זוויות. ייתכן מגע בין הדגימות.',
          'ok'
        )
        if (startAfter) startAfter()
      }
    } catch (e) {
      error(e)
    } finally {
      if (n === solver) {
        sweeping = false
        $a('sweep').textContent = 'בדיקת סיבוב מלא'
      }
    }
  }
  function tick(now) {
    if (!play || disposed) return
    if (!last) last = now
    const dt = limit((now - last) / 1000, 0, 0.07)
    last = now
    if (!free) rpm = direction * Number($a('velocity').value)
    const step = advance(angle, rpm, free ? Number($a('dragLoss').value) : 0, dt)
    angle = step.angle
    rpm = step.rpm
    if (Math.abs(rpm) < 0.4) {
      halt()
      void probe()
      return
    }
    render()
    if (now - probeTime > 220) {
      probeTime = now
      void probe()
    }
    animation = requestAnimationFrame(tick)
  }
  function startMotor(impulse) {
    if (printMesh || !loaded) return
    $a('lashResult').textContent = ''
    halt()
    play = true
    last = 0
    free = impulse !== undefined
    rpm = free ? impulse : direction * Number($a('velocity').value)
    $a('motor').innerHTML = icon('Pause')
    $a('motor').ariaLabel = 'עצירה'
    animation = requestAnimationFrame(tick)
  }
  function start(impulse) {
    if (!loaded || printMesh) return
    if ($a('guard').checked && !safe && meshes.length > 1) {
      void fullTurn(() => startMotor(impulse))
    } else startMotor(impulse)
  }
  function jog(value) {
    if (!loaded || printMesh) return
    $a('lashResult').textContent = ''
    halt()
    cancel()
    angle = value
    conflicts = []
    render()
    void probe()
  }
  $a('sweep').onclick = () => {
    if (sweeping) {
      cancel()
      setInfo('הבדיקה בוטלה')
      return
    }
    void fullTurn()
  }
  $a('motor').onclick = () => {
    if (play) {
      halt()
      void probe()
    } else start()
  }
  $a('flick').onclick = () => start(direction * Math.max(100, +$a('velocity').value))
  $a('guard').onchange = () => {
    if (play && $a('guard').checked) {
      halt()
      start()
    }
  }
  $a('reverse').onclick = (e) => {
    direction *= -1
    rpm *= -1
    e.currentTarget.setAttribute('aria-pressed', String(direction < 0))
  }
  $a('velocity').oninput = (e) => ($a('speedLabel').textContent = e.target.value + ' RPM')
  $a('angle').oninput = (e) => jog(+e.target.value)
  $a('angle').onchange = () => record()
  let spreading
  function spreadTo(value) {
    cancelAnimationFrame(spreading)
    const slider = $a('explode'),
      from = Number(slider.value)
    const start = performance.now()
    function move(now) {
      if (!loaded || disposed || printMesh) return
      const t = matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 1
        : limit((now - start) / 570, 0, 1)
      slider.value = from + (value - from) * t * t * (3 - 2 * t)
      render()
      if (t < 1) spreading = requestAnimationFrame(move)
    }
    spreading = requestAnimationFrame(move)
  }
  $a('explode').oninput = () => {
    cancelAnimationFrame(spreading)
    if (loaded) render()
  }
  $a('reassemble').onclick = () => spreadTo(0)
  $a('separate').onclick = () => spreadTo(100)
  $a('warnGap').onchange = () => {
    state.warn = Number($a('warnGap').value)
    void probe()
    record()
  }
  $a('lash').onclick = async () => {
    if (!loaded || state.mate < 0 || printMesh) return
    halt()
    cancel()
    const mark = serial,
      at = angle,
      out = $a('lashResult')
    out.textContent = 'בודק מגע…'
    out.dataset.kind = ''
    try {
      const { overlap, positive, negative } = await ask('lash', { state, angle })
      if (mark !== serial || at !== angle || play || disposed) return
      out.dataset.kind = overlap ? 'bad' : positive === null || negative === null ? 'tight' : 'ok'
      out.textContent = overlap
        ? 'יש חפיפה במיקום הנוכחי.'
        : positive === null || negative === null
          ? 'לא זוהה מגע משני הצדדים בטווח פסיעה אחת. בדקו מרחק, ציר ומספר שיניים.'
          : 'חופש מוערך במונע ⁦' +
            f(positive + negative) +
            '°⁩ · ⁦−' +
            f(negative) +
            '° / +' +
            f(positive) +
            '°⁩'
    } catch (e) {
      out.textContent = ''
      error(e)
    }
  }
  $a('myAssembly').onclick = () => load('current')
  $a('sampleGears').onclick = () => load('gears')
  $a('jointAxis').onchange = (e) => {
    state.axis = +e.target.value
    angle = 0
    modified()
  }
  $a('mate').onchange = (e) => {
    state.mate = +e.target.value
    angle = 0
    fields()
    modified()
  }
  for (const input of [$a('teethA'), $a('teethB')])
    input.onchange = () => {
      const num = (el) => (+el.value && el.validity.valid ? +el.value : 16)
      state.a = num($a('teethA'))
      state.b = num($a('teethB'))
      state.ratio = state.a / state.b
      fields()
      modified()
    }
  for (const field of dialog.querySelectorAll('#jointOptions input'))
    field.onchange = () => {
      state.parts[state.driver][field.dataset.list][+field.dataset.i] = limit(
        +field.value || 0,
        -1000,
        1000
      )
      fields()
      modified()
    }
  $a('align').onclick = () => {
    const b = state.parts[state.driver],
      ref = state.parts[state.mate >= 0 ? state.mate : state.driver === 0 ? 1 : 0]
    for (let i = 0; i < 3; i++)
      if (i !== state.axis) b.offset[i] = ref.pivot[i] + ref.offset[i] - b.pivot[i]
    fields()
    modified()
  }
  $a('resetPose').onclick = () => {
    angle = 0
    const i = state.driver
    state.parts[i] = bodyConfig(meshes[i], state.parts[i].title)
    fields()
    modified()
  }
  $a('removeBody').onclick = async () => {
    halt()
    cancel()
    try {
      meshes = await ask('remove', { index: state.driver })
      state.parts.splice(state.driver, 1)
      state.driver = 0
      state.mate = -1
      angle = 0
      assetsKey = crypto.randomUUID()
      fields()
      modified()
    } catch (e) {
      error(e)
    }
  }
  $a('addBody').onclick = () => $a('bodyFile').click()
  $a('bodyFile').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file || !loaded) return
    try {
      if (!/\.stl$/i.test(file.name) || file.size > 15 * 1024 * 1024) throw Error('בחרו STL עד 15MB')
      halt()
      cancel()
      const mesh = parseSTL(new Uint8Array(await file.arrayBuffer()))
      const old = meshes.length
      meshes = await ask('add', { mesh })
      for (let i = old; i < meshes.length; i++)
        state.parts.push(bodyConfig(meshes[i], file.name.slice(0, 45)))
      state.driver = old
      state.mate = -1
      angle = 0
      assetsKey = crypto.randomUUID()
      fields()
      modified()
    } catch (err) {
      error(err)
    }
  }
  function bridged(mesh, persist = true) {
    halt()
    cancel()
    printMesh = mesh
    conflicts = []
    serial++
    $a('explode').value = 0
    $a('partCount').textContent = 'מצב הדפסה'
    $a('clash').textContent = 'מחובר בגשרים'
    $a('clash').dataset.kind = 'tight'
    setInfo('הגשרים מחברים את הגופים. הסירו אותם כדי לבדוק תנועה.')
    lock('tie')
    dialog.classList.add('bridged')
    render()
    if (persist) record(true)
  }
  $a('originalTies').onclick = async () => {
    const mark = serial
    try {
      const data =
        scene.pair.bridged === scene.id
          ? scene.mesh
          : await readMesh(await api('messages/' + scene.pair.bridged + '/result', null, true))
      if (disposed || mark !== serial) return
      bridged(
        scene.pair.bridged === scene.id
          ? data
          : fit(
              data,
              data.size.map((v) => v * scene.scale)
            )
      )
    } catch (e) {
      error(e)
    }
  }
  const tieFields = (k) => [...dialog.querySelectorAll('[data-list="' + k + '"]')]
  tieFields('size').forEach((el, i) => (el.value = [5, 0.8, 0.6][i]))
  $a('tryTie').onclick = async () => {
    if (!loaded) return
    halt()
    cancel()
    try {
      const values = (k) => tieFields(k).map((el) => +el.value)
      const mark = serial
      const joined = await ask('tie', { state, angle, at: values('at'), size: values('size') })
      if (!disposed && mark === serial) bridged(joined)
    } catch (e) {
      error(e)
    }
  }
  $a('withoutTie').onclick = () => {
    dialog.classList.remove('bridged')
    modified()
  }
  $a('assemblyStep').onclick = async () => {
    try {
      halt()
      await exportCad(posed(), 'Partloom-assembly', 'step')
    } catch (e) {
      error(e)
    }
  }
  $a('assemblySTL').onclick = () => {
    halt()
    downloadFile(new Blob([stl(joinMeshes(posed()))], { type: 'model/stl' }), 'Partloom-assembly', 'stl')
  }
  $a('assemblySave').onclick = async () => {
    halt()
    if (!loaded) return
    setInfo('שומר בספריית המכשיר…')
    const ok = await record(true)
    if (!disposed)
      setInfo(ok ? 'ההרכבה נשמרה בספריית המכשיר' : 'השמירה נכשלה. הורידו עותק.', ok ? 'ok' : 'error')
  }
  function mode(hand) {
    dragMode = hand
    $a('orbitDrag').setAttribute('aria-pressed', String(!hand))
    $a('spinDrag').setAttribute('aria-pressed', String(hand))
  }
  $a('orbitDrag').onclick = () => mode(false)
  $a('spinDrag').onclick = () => mode(true)
  canvas.onpointerdown = (e) => {
    if (!loaded) return
    canvas.setPointerCapture(e.pointerId)
    if (dragMode) halt()
    drag = { x: e.clientX, y: e.clientY, time: e.timeStamp, v: 0 }
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (dragMode) {
      const change = (dx * 300) / canvas.clientWidth
      jog(angle + change)
      drag.v = limit((1000 * change) / (6 * Math.max(8, e.timeStamp - drag.time)), -450, 450)
    } else {
      view.view.yaw += dx * 0.009
      view.view.tilt = limit(view.view.tilt + dy * 0.009, -Math.PI / 2, Math.PI / 2)
      render()
    }
    Object.assign(drag, { x: e.clientX, y: e.clientY, time: e.timeStamp })
  }
  canvas.onpointerup = (e) => {
    if (dragMode && drag && e.timeStamp - drag.time < 90 && Math.abs(drag.v) > 6) start(drag.v)
    drag = null
  }
  canvas.onlostpointercapture = () => (drag = null)
  const magnify = (factor) => {
    view.view.zoom = limit(view.view.zoom * factor, 0.25, 8)
    render()
  }
  $a('motionPlus').onclick = () => magnify(1.28)
  $a('motionMinus').onclick = () => magnify(1 / 1.28)
  $a('motionFit').onclick = () => {
    Object.assign(view.view, { yaw: 0.28, tilt: 0.93, zoom: 1 })
    render()
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    magnify(Math.exp(-e.deltaY * 0.002))
  }
  const observer = new ResizeObserver(render)
  observer.observe(canvas)
  $a('exitLab').onclick = () => dialog.close()
  dialog.onclose = () => {
    disposed = true
    halt()
    cancel()
    worker.terminate()
    observer.disconnect()
    cancelAnimationFrame(frame)
    view.dispose()
    dialog.remove()
  }
  await load('current')
}
