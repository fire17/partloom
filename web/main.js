import { assembly } from './assembly.js'
import { cadMenu } from './cad-files.js'
import { library } from './library.js'
import { inspectSection } from './section.js'
import { initInstall, installGuide } from './install.js'
import { isSTL } from './incoming.js'
import { $, $$, esc, icon, api, toast, modal, close, mm } from './ui.js'
import { models, modelById, defaults, colors, checkParams } from '../shared/models.js'
import { generate, fit } from '../shared/geometry.js'
import { render, home } from './render.js'
import { initCatalog } from './catalog.js'
import { initRequests } from './requests.js'

$$('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)))
$('#close').onclick = close
let detail,
  preview,
  codeMesh,
  renameCode,
  selectedByUser = false,
  editingCode = false,
  downloading = false
let page = 'studio',
  model,
  p,
  color,
  mesh,
  source,
  name,
  view = home(),
  raf = 0,
  settle,
  invalid
const canvas = $('#model'),
  mobile = matchMedia('(max-width:860px)')
function resizeCopy() {
  $('#idea').placeholder = mobile.matches
    ? 'תארו מודל או צרפו תמונה או סרטון'
    : 'מה תרצו ליצור? תארו מודל או צרפו תמונה או סרטון'
}
resizeCopy()
mobile.onchange = resizeCopy
function navigate(next) {
  if (page === 'library' && next !== 'library') shelf.leave()
  page = next
  $$('main').forEach((el) => (el.hidden = el.id !== page))
  $$('nav button').forEach((el) => el.classList.toggle('selected', el.dataset.page === page))
  if (page === 'studio') {
    draw()
    window.dispatchEvent(new Event('studio-visible'))
  }
  if (page === 'library') shelf.show()
  if (page === 'catalog') catalog.show()
  if (page === 'requests') $('#unread').hidden = true
  window.scrollTo(0, 0)
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-page]')
  if (btn) navigate(btn.dataset.page)
})
function axes() {
  const { yaw: a, tilt: b } = view,
    c = Math.cos(a),
    s = Math.sin(a),
    t = Math.sin(b)
  $('#axes').innerHTML =
    [
      [c, -s * t, '#ff796e', 'X'],
      [-s, -c * t, '#75d49e', 'Y'],
      [0, -Math.cos(b), '#79adff', 'Z'],
    ]
      .map(([x, y, col, label], i) => {
        const X = 41 + 27 * x,
          Y = 49 + 27 * y
        return (
          '<path stroke="' +
          col +
          '" stroke-width="1.8" d="M41 49L' +
          X +
          ' ' +
          Y +
          '"/><circle cx="' +
          X +
          '" cy="' +
          Y +
          '" r="3" fill="' +
          col +
          '"/><text x="' +
          (X + (i === 2 ? 0 : Math.sign(x) * 9)) +
          '" y="' +
          (Y + (i === 2 ? -6 : 4)) +
          '" text-anchor="middle" fill="' +
          col +
          '" font-size="11" font-weight="600">' +
          label +
          '</text>'
        )
      })
      .join('') + '<circle cx="41" cy="49" r="3.5" fill="#c8cbd4"/>'
}
function draw(fast = false) {
  if (page !== 'studio') return
  cancelAnimationFrame(raf)
  clearTimeout(settle)
  raf = requestAnimationFrame(() => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h || !mesh) return
    const dpr = fast
      ? Math.min(1, 740 / w)
      : Math.min(Math.max(1.5, devicePixelRatio), 2, 2048 / w, 1500 / h)
    const width = Math.round(w * dpr),
      height = Math.round(h * dpr)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (!preview && !editingCode && !fast && mesh.fluted && !invalid)
      detail ??= generate(model.id, p, 'detail')
    render(
      canvas,
      preview || codeMesh || (fast ? mesh : detail || mesh),
      colors[color],
      view,
      false,
      fast
    )
    axes()
  })
  if (fast) settle = setTimeout(() => draw(), 135)
}
new ResizeObserver(() => draw()).observe(canvas)
const clamp = (n, l, h) => Math.min(h, Math.max(l, n))
const pointers = new Map()
function move(dx, dy) {
  view.yaw += dx * 0.009
  view.tilt = clamp(view.tilt + dy * 0.008, -1.565, 1.57)
  $('#camera').selectedIndex = 4
  draw(true)
}
function zoom(f) {
  view.zoom = clamp(view.zoom * f, 0.35, 4)
  draw(true)
}
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, e)
}
canvas.onpointermove = (e) => {
  const old = pointers.get(e.pointerId)
  if (!old) return
  const second = [...pointers.values()].find((v) => v !== old)
  if (second) {
    const dist = (ev) =>
      Math.max(1, Math.hypot(ev.clientX - second.clientX, ev.clientY - second.clientY))
    zoom(dist(e) / dist(old))
  } else if (e.shiftKey || e.buttons === 2) {
    view.x = clamp(view.x + (e.clientX - old.clientX) / canvas.clientWidth, -0.45, 0.45)
    view.y = clamp(view.y + (e.clientY - old.clientY) / canvas.clientHeight, -0.45, 0.45)
    draw(true)
  } else move(e.clientX - old.clientX, e.clientY - old.clientY)
  pointers.set(e.pointerId, e)
}
canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
canvas.oncontextmenu = (e) => e.preventDefault()
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    zoom(Math.exp(-0.001 * e.deltaY))
  },
  { passive: false }
)
canvas.onkeydown = (e) => {
  const action = {
    ArrowLeft: () => move(-10, 0),
    ArrowRight: () => move(10, 0),
    ArrowUp: () => move(0, -12),
    ArrowDown: () => move(0, 12),
    '+': () => zoom(1.1),
    '-': () => zoom(0.9),
    Home: resetCamera,
  }[e.key]
  if (action) {
    e.preventDefault()
    action()
  }
}
function resetCamera() {
  view = { ...home(), grid: view.grid, wire: view.wire, xray: view.xray, opacity: view.opacity }
  $('#camera').selectedIndex = 0
  draw()
}
$('#camera').onchange = (e) => {
  const i = e.target.selectedIndex
  const [yaw, tilt] = [
    [0.54, 0.34],
    [0, 0],
    [0, Math.PI / 2],
    [Math.PI / 2, 0],
  ][i]
  Object.assign(view, { yaw, tilt, x: 0, y: 0, zoom: 1 })
  draw()
}
$('#fit').onclick = canvas.ondblclick = resetCamera
$('#closer').onclick = () => zoom(1.22)
$('#farther').onclick = () => zoom(0.82)
$('#slicer').onclick = $('#inspectModel').onclick = () => {
  if (editingCode && !codeMesh) return toast('ממתינים לגאומטריה')
  if (!source && !preview && !codeMesh && !invalid) detail = generate(model.id, p, 'detail')
  inspectSection(preview || codeMesh || detail || mesh)
}
$('#opacity').oninput = (e) => {
  view.opacity = Number(e.target.value) / 100
  draw(true)
}
for (const k of ['grid', 'wire', 'xray'])
  $('#' + k).onclick = (e) => {
    view[k] = !view[k]
    if (k === 'xray') $('#xrayTools').hidden = !view.xray
    e.currentTarget.setAttribute('aria-pressed', String(view[k]))
    draw()
  }
$('#expand').onclick = () => {
  $('#studio').classList.toggle('big')
  draw()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#studio').classList.remove('big')
})
function selectColor(i) {
  color = i
  $$('#swatches button').forEach((b, j) => {
    b.setAttribute('aria-pressed', String(i === j))
    b.innerHTML = i === j ? icon('Check') : ''
  })
  draw()
}
colors.forEach((c, i) => {
  const b = document.createElement('button')
  b.style.setProperty('--swatch', c)
  b.title = ['כתום', 'לבן', 'אפור', 'סגול', 'כחול', 'ירוק', 'ורוד'][i]
  b.ariaLabel = b.title
  b.onclick = () => {
    selectColor(i)
    remember('שינוי צבע')
  }
  $('#swatches').append(b)
})
const thumbs = new Map()
function tiles(el, list) {
  el.replaceChildren()
  for (const m of list) {
    const b = document.createElement('button'),
      img = document.createElement('canvas')
    img.width = 270
    img.height = 206
    b.className = 'tile'
    b.dataset.id = m.id
    b.classList.toggle('active', model?.id === m.id)
    b.append(img, document.createTextNode(m.name))
    b.onclick = () => select(m)
    el.append(b)
    const renderTile = () => {
      if (!thumbs.has(m.id)) {
        const angle = ['gear', 'dish', 'test'].includes(m.id) ? 0.69 : 0.36
        render(img, generate(m.id, defaults(m), true), colors[m.color], { ...home(), tilt: angle }, true)
        thumbs.set(m.id, img)
      } else img.getContext('2d').drawImage(thumbs.get(m.id), 0, 0)
    }
    requestAnimationFrame(renderTile)
  }
}
function update(fast = false) {
  invalid = ''
  detail = null
  try {
    if (model.id === 'import') {
      const size = source.size.map((v) => (v * p.scale) / 100)
      mesh = fit(source, size)
      if (size.some((n) => n > 256.001)) invalid = 'המודל גדול מדי ל־P2S. הקטינו אותו לפני השליחה.'
    } else {
      checkParams(model, p)
      mesh = generate(model.id, p, true)
    }
    $('#dims').textContent = mm(mesh.size)
    draw(fast)
  } catch (e) {
    invalid = e.message
  }
  $('#warning').textContent = invalid
  $('#warning').hidden = !invalid
  lockActions()
}
function fields() {
  $('#params').innerHTML = Object.entries(model.params)
    .map(
      ([k, [label, min, max, , unit]]) =>
        '<div class="param"><div class="field"><label for="num-' +
        k +
        '">' +
        label +
        '</label><div class="value"><input type="number" id="num-' +
        k +
        '" min="' +
        min +
        '" max="' +
        max +
        '" value="' +
        p[k] +
        '"><small>' +
        unit +
        '</small></div></div><input type="range" aria-label="' +
        label +
        '" id="range-' +
        k +
        '" min="' +
        min +
        '" max="' +
        max +
        '" value="' +
        p[k] +
        '"></div>'
    )
    .join('')
  for (const [k, [, min, max, , unit]] of Object.entries(model.params)) {
    const num = $('#num-' + k),
      range = $('#range-' + k)
    const factor = unit === 'mm' ? 100 : 1
    num.step = range.step = String(1 / factor)
    const progress = () => range.style.setProperty('--v', (100 * (p[k] - min)) / (max - min) + '%')
    progress()
    const set = (n, editing = false) => {
      selectedByUser = true
      p[k] = n
      range.value = n
      if (!editing) num.value = n
      progress()
      update(true)
      remember(model.params[k][0] + ' · ' + n + ' ' + unit)
      window.dispatchEvent(new Event('studio-changed'))
    }
    range.oninput = () => set(+range.value)
    num.oninput = () => {
      if (num.value && num.validity.valid) set(+num.value, true)
    }
    num.onchange = () => set(clamp(Math.round(Number(num.value || p[k]) * factor) / factor, min, max))
    num.onkeydown = (e) => {
      if (e.key === 'Enter') num.blur()
    }
  }
}
window.addEventListener('studio-photo', lockActions)
const emptyWork = () => $('#studio').classList.contains('emptyWork')
const temporaryView = () =>
  emptyWork() || editingCode || !!preview || !!$('#discoveryScene:not([hidden])')
function lockActions() {
  const blocked = temporaryView()
  $('#download').disabled = blocked || downloading || (!!invalid && !source)
  $('#enqueue').disabled = blocked || !!invalid
}
function codeView(data, title, rename) {
  editingCode = !!title
  renameCode = rename
  codeMesh = data
  $('#studio').classList.toggle('editingCode', editingCode)
  canvas.hidden = editingCode && !data
  $('#modelName').textContent = title || name
  $('#dims').textContent = canvas.hidden ? '' : mm((codeMesh || mesh).size)
  lockActions()
  draw()
}
function showPreview(data, title) {
  preview = data
  $('#studio').classList.toggle('previewing', !!preview)
  $('#modelName').textContent = preview ? title : name
  $('#dims').textContent = mm((preview || mesh).size)
  lockActions()
  draw(!!preview)
}
function remember(label) {
  if ((!invalid || source) && !temporaryView())
    shelf.change({ model, p, title: name, color, mesh, source, label })
}
function select(m, draft = null, file = null, preserveView = false, reset = false, restored = null) {
  if (model) {
    selectedByUser = true
    window.dispatchEvent(new Event('studio-select'))
  }
  $('#studio').classList.remove('emptyWork')
  const retain = preserveView && page === 'studio'

  model = m
  source = file
  p = draft?.p || defaults(m)
  name = restored?.title || m.name
  $('#modelName').textContent = name
  selectColor(preserveView ? color : (draft?.color ?? m.color))
  fields()
  $('#review').hidden = true
  if (m.review) m.review($('#review'))
  if (!reset) shelf.begin($('#review').hidden ? undefined : $('#review').dataset.version)
  if (!preserveView) resetCamera()
  update()
  if (!retain) navigate('studio')
  $$('.tile').forEach((b) => b.classList.toggle('active', b.dataset.id === m.id))
  if (!retain) $('aside').scrollTop = 0
  if (restored) shelf.resume(restored)
  else if (reset) remember('איפוס')
  else if (file && !m.review) remember('ייבוא STL')
  else if (draft && !file) remember('עיצוב מתבנית')
  window.dispatchEvent(new Event('studio-loaded'))
}
$('#reset').onclick = () => select(model, null, source, false, true)
$('#rename').onclick = () => {
  const editTitle = renameCode
  const currentTitle = $('#modelName').textContent
  modal(
    'שינוי שם המודל',
    '<form id="renameForm"><input class="editor" required maxlength="75" aria-label="שם" value="' +
      esc(currentTitle) +
      '"><button class="primary">שמירה</button></form>'
  )
  $('#renameForm').onsubmit = (e) => {
    e.preventDefault()
    const next = e.target.elements[0].value.trim()
    if (editTitle) editTitle(next || currentTitle)
    else {
      name = next || model.name
      remember('שינוי שם')
      $('#modelName').textContent = name
    }
    close()
  }
}
function showMesh(data, title, review, preserveView = true, restored = null) {
  select(
    {
      id: 'import',
      review,
      name: title.slice(0, 75),
      params: { scale: ['קנה מידה', 1, 300, 100, '%'] },
      color: 1,
    },
    restored,
    data,
    preserveView,
    false,
    restored
  )
}
function openFile(file, review, preserveView = false) {
  if (!isSTL(file)) return toast('בחרו קובץ STL עד 15MB')
  const worker = new Worker('/importer.js', { type: 'module' })
  worker.onmessage = ({ data }) => {
    worker.terminate()
    if (data.error) return toast(data.error)
    showMesh(data, file.name, review, preserveView)
    if (preserveView) return
    toast('הקובץ נטען במילימטרים. ודאו את קנה המידה לפני הדפסה.')
  }
  worker.onerror = () => {
    worker.terminate()
    toast('טעינת הקובץ נכשלה')
  }
  file
    .arrayBuffer()
    .then((buf) => worker.postMessage(buf, [buf]))
    .catch(() => worker.onerror())
}
$('#stl').onchange = (e) => {
  openFile(e.target.files[0])
  e.target.value = ''
}
$('#upload').onclick = $('#importAgain').onclick = () => $('#stl').click()
document.ondragover = (e) => e.preventDefault()
document.ondrop = (e) => {
  e.preventDefault()
  const f = e.dataTransfer.files[0]
  if (f && /\.stl$/i.test(f.name)) openFile(f)
}
function draft() {
  if (emptyWork() || source || invalid) return null
  return { id: model.id, p: { ...p }, color }
}
async function prepare(action) {
  const material = $('#material').value
  let body = { id: model.id, name, p, material, color: colors[color] }
  if (source) {
    const { stl } = await import('../shared/geometry.js')
    body = new FormData()
    body.set('file', new Blob([stl(mesh)]), name)
    body.set('material', material)
    body.set('color', colors[color])
  }
  return api(action, body, action === 'export')
}
$('#download').onclick = async (e) => {
  if (temporaryView()) return
  downloading = true
  lockActions()
  const label = source ? 'import' : model.id
  try {
    const url = URL.createObjectURL(await prepare('export'))
    const a = document.createElement('a')
    a.href = url
    a.download = 'partloom-' + label + '.stl'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
  } catch (e) {
    toast(e.message)
  } finally {
    downloading = false
    lockActions()
  }
}
$('#enqueue').onclick = () => {
  if (temporaryView()) return
  modal(
    'הוספה לתור ההדפסה',
    '<h3>' +
      esc(name) +
      '</h3><p dir="ltr">' +
      mm(mesh.size) +
      ' · ' +
      $('#material').value +
      '</p><p>הגשר יעביר את הקובץ למחשב שליד ה־P2S כשיתחבר. צריך לבדוק את הפרופיל והחיתוך ולאשר הדפסה ב־Bambu Studio.</p><p>המידות הן של המודל בלבד. אין להשתמש בטיוטה לחלק בטיחותי, נושא עומס או נתון ללחץ.</p><button class="primary" id="confirmQueue">אישור והוספה לתור</button>'
  )
  const selected = mesh
  $('#confirmQueue').onclick = async (e) => {
    if (temporaryView() || mesh !== selected) {
      close()
      return toast('המודל השתנה. בדקו את המידות ואשרו שוב.')
    }
    e.target.disabled = true
    try {
      await prepare('jobs')
      close()
      await sync()
      navigate('queue')
      toast('הקובץ נוסף לתור')
    } catch (err) {
      close()
      toast(err.message)
    }
  }
}
$('#test').onclick = () => select(modelById('test'))
$('#help').onclick = () => {
  modal(
    'עבודה בסטודיו',
    '<button class="outline" id="helpInstall">' +
      icon('Download') +
      'התקנה ופתיחת קובצי STL</button><h3>עיצוב לפי מידות</h3><p>גררו לסיבוב וצבטו לקירוב. במחשב אפשר להזיז עם Shift וגרירה. לחיצה כפולה מאפסת את המצלמה.</p><p>נסו לכתוב ״אגרטל בגובה 120 מ״מ ובקוטר 85 מ״מ עם פסים מתפתלים״. כשהחיבור ל־Genie פעיל, הבנייה והבדיקה מוצגות בסטודיו.</p>' +
      '<h3 dir="ltr">Code Mode</h3><p>בחרו דוגמה או פתחו עיצוב של Genie. שנו מידות במחוונים או ערכו את הנוסחאות בלשונית הקוד. התצוגה מתעדכנת אוטומטית. השוו למקור לפני שמירה ושליחה לבדיקה כגרסה חדשה.</p>' +
      '<h3>שחזור חלק</h3><p>צרפו תמונות או סרטון מלפנים, מהצד ומאחור עם סרגל במישור החלק. ציינו את המרחקים בין מרכזי החורים ואת עובי הדופן. תמונה עוזרת להבין את הצורה. למידות מדויקות דרושה מדידה.</p>' +
      '<h3>חיבור למדפסת</h3><p>הוראות החיבור למחשב השני נמצאות בקובץ README של הפרויקט. כשמפעילים שם את הגשר, מצב החיבור מתעדכן בתור. הבדיקה הפיזית נעשית ב־Bambu Studio.</p><button id="helpTest" class="primary">פתיחת דיסק בדיקה</button>'
  )
  $('#helpInstall').onclick = installGuide
  $('#helpTest').onclick = () => {
    close()
    $('#test').click()
  }
}
const catalog = initCatalog(tiles, navigate)
const shelf = library({
  navigate,
  inspect: inspectSection,
  restore({ x, step, mesh: data, source: original }) {
    if (!x.local) {
      if (step.final) showMesh(data, x.label, (el) => reviewVersion(x.id, el), false)
      else showMesh(data, step.label, undefined, false)
    } else if (step.kind === 'assembly') {
      void assembly(
        {
          mesh: data,
          title: step.pose.title || step.title,
          scale: step.pose.scale || 1,
          pair: step.pose.pair,
          saved: step.pose,
          originals: original.parts || original,
          printMesh: original.printMesh,
        },
        shelf.assembly
      )
    } else if (step.kind === 'code') {
      restoreCode(step)
    } else if (step.kind === 'import') {
      showMesh(original, step.title, undefined, false, structuredClone(step))
    } else {
      select(modelById(step.kind), structuredClone(step), null, false, false, step)
    }
  },
})
const { sync, reviewVersion, restoreCode, codeSource } = initRequests(
  navigate,
  () => page,
  draft,
  (d) => select(modelById(d.id), structuredClone(d)),
  openFile,
  {
    shelf,
    showPreview,
    showMesh,
    codeView,
    clearWork() {
      window.dispatchEvent(new Event('studio-select'))
      selectedByUser = false
      $('#studio').classList.add('emptyWork')
      $('#review').hidden = true
      $('#review').removeAttribute('data-version')
      $('#review').replaceChildren()
      shelf.begin()
      showPreview(null)
      resetCamera()
      window.dispatchEvent(new Event('studio-changed'))
    },
    captureView: () => ({
      view: { ...view },
      camera: $('#camera').selectedIndex,
      color,
      scale: source ? p?.scale : 100,
    }),
    restoreView(snapshot) {
      if (!snapshot?.view) return
      view = { ...snapshot.view }
      $('#camera').selectedIndex = snapshot.camera
      if (colors[snapshot.color]) selectColor(snapshot.color)
      for (const key of ['grid', 'wire', 'xray'])
        $('#' + key).setAttribute('aria-pressed', String(!!view[key]))
      $('#xrayTools').hidden = !view.xray
      if (view.opacity) $('#opacity').value = String(100 * view.opacity)
      draw()
    },
    originalMesh: () => (emptyWork() ? null : source),
    scene: () =>
      !emptyWork() && model && mesh
        ? { title: name, scale: source ? p.scale : 100, mesh, selected: selectedByUser }
        : null,
  }
)
function currentDesign() {
  const id = !editingCode && !preview && !$('#review').hidden ? $('#review').dataset.version : undefined
  const metadata = id ? JSON.parse($('#review').dataset.motion || '{}') : {}
  return {
    title: $('#modelName').textContent,
    mesh:
      preview ||
      codeMesh ||
      (editingCode ? null : source ? mesh : invalid ? null : generate(model.id, p, 'detail')),
    id,
    mechanism: editingCode ? codeMesh?.mechanism : undefined,
    ...metadata,
    scale: source ? p.scale / 100 : 1,
    program: editingCode ? codeSource() : undefined,
    restore: $('#openCode').hidden ? null : restoreCode,
  }
}
$('#cadDownload').onclick = $('#codeCAD').onclick = () => cadMenu(currentDesign())
$('#assemblyButton').onclick = $('#codeMotion').onclick = () => {
  const scene = currentDesign()
  if (scene.mesh) void assembly(scene, shelf.assembly)
  else toast('יש להמתין לגאומטריה תקינה')
}
select(models[0])
tiles($('#strip'), models.slice(0, 6))

initInstall(openFile)
