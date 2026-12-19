import { $, icon, modal } from './ui.js'
import { bounds } from '../shared/geometry.js'
import { cutPlane, contours, planeAxes, scan, snap } from '../shared/sections.js'
const fmt = (n) => Number(n.toFixed(3)) + ' mm'
const clamp = (n, a, b) => Math.max(a, Math.min(n, b))
export function inspectSection(mesh, initial) {
  if (!mesh) return
  const box = bounds(mesh)
  modal(
    'חתכים ומרווחים',
    `
    <div id="sectionView">
      <div class="sectionGrid">
        <div class="sliceStage">
          <canvas id="sliceCanvas" aria-label="חתך במילימטרים, בחרו נקודה למדידה"></canvas>
          <span id="planeReadout" dir="ltr"></span>
          <div class="sliceZoom"><button class="square" id="sliceIn" aria-label="קירוב">${icon('Plus')}</button>
          <button class="square" id="sliceOut" aria-label="ריחוק">${icon('Minus')}</button>
          <button class="square" id="sliceFit" aria-label="איפוס">${icon('Scan')}</button></div>
        </div>
        <div class="slicePanel">
          <div class="sliceRow"><strong>ציר חיתוך</strong><div dir="ltr" class="axesPick" role="group" aria-label="ציר חיתוך">
          <button data-axis="0">X</button><button data-axis="1">Y</button><button data-axis="2">Z</button></div></div>
          <div class="sliceRow"><label for="layerPitch">עובי שכבה</label>
          <select id="layerPitch" dir="ltr">${[0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.5, 1].map((v) => '<option value="' + v + '" ' + (v === 0.2 ? 'selected' : '') + '>' + v + ' mm</option>').join('')}</select></div>
          <div class="sliceRow"><label for="layerNumber">שכבה</label><span dir="ltr"><input type="number" id="layerNumber" aria-label="מספר שכבה" min="1"><span id="layerTotal"></span></span></div>
          <div class="sliceRow" dir="ltr"><button class="square" id="slicePrev" aria-label="שכבה קודמת">${icon('ChevronLeft')}</button><input type="range" dir="ltr" id="layerSeek" min="1" step="1" aria-label="מעבר בין שכבות"><button class="square" id="sliceNext" aria-label="שכבה הבאה">${icon('ChevronRight')}</button></div>
          <div class="sliceRow"><label for="gauge">מדידה</label>
          <select id="gauge"><option value="h">חתך אופקי</option><option value="v">חתך אנכי</option><option value="point">שתי נקודות</option></select></div>
          <div class="sliceRow" id="thresholdRow"><label for="threshold">סימון מרווח קטן מ־</label><span dir="ltr"><input type="number" step="0.05" min="0" max="100" id="threshold" value="0.4"> mm</span></div>
          <output id="sliceMeasure" aria-live="polite"></output>
          <small id="sliceHelp"></small>
        </div>
      </div>
      <p class="sliceNote">חתך גאומטרי במרכז השכבה. טורקיז מסמן חומר, כהה מסמן חלל. מרווחים נמדדים לאורך הקו הנבחר בלבד. החתך אינו מדמה מילוי, תמיכות או התכווצות בהדפסה.</p>
    </div>`
  )
  const c = $('#sliceCanvas'),
    ctx = c.getContext('2d'),
    slider = $('#layerSeek'),
    pitch = $('#layerPitch'),
    number = $('#layerNumber'),
    gauge = $('#gauge'),
    measure = $('#sliceMeasure')
  let axis = 2,
    axes,
    layer,
    at,
    total,
    center,
    probe,
    segments,
    loops,
    zoom = 1,
    pan = [0, 0],
    points = [],
    map,
    scheduled,
    drag
  const draw = () => {
    cancelAnimationFrame(scheduled)
    scheduled = requestAnimationFrame(paint)
  }
  function slice(n) {
    const step = Number(pitch.value)
    total = Math.max(1, Math.ceil(box.size[axis] / step - 1e-6))
    layer = clamp(Math.round(n) || 1, 1, total)
    const start = (layer - 1) * step
    at = box.lo[axis] + (start + Math.min(start + step, box.size[axis])) / 2
    number.max = slider.max = total
    number.value = slider.value = layer
    $('#layerTotal').textContent = ' / ' + total
    $('#slicePrev').disabled = layer === 1
    $('#sliceNext').disabled = layer === total
    segments = loops = null
    points = []
    draw()
  }
  function reset(i) {
    axis = i
    axes = planeAxes[i]
    document
      .querySelectorAll('[data-axis]')
      .forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.axis === i)))
    center = axes.map((j) => box.lo[j] + box.size[j] / 2)
    probe = [...center]
    zoom = 1
    pan = [0, 0]
    slice(Math.ceil(box.size[i] / +pitch.value / 2))
  }
  function paint() {
    if (!c.isConnected || !c.clientWidth) return
    if (!segments) {
      segments = cutPlane(mesh, axis, at)
      loops = contours(segments)
    }
    const w = c.clientWidth,
      h = c.clientHeight,
      d = Math.min(2, devicePixelRatio)
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
      c.width = Math.round(w * d)
      c.height = Math.round(h * d)
    }
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const k = zoom * 0.78 * Math.min(w / box.size[axes[0]], h / box.size[axes[1]])
    const X = (x) => (x - center[0]) * k + w / 2 + pan[0],
      Y = (y) => (center[1] - y) * k + h / 2 + pan[1]
    map = {
      k,
      from: (x, y) => [center[0] + (x - w / 2 - pan[0]) / k, center[1] - (y - h / 2 - pan[1]) / k],
    }
    function line(a, b, col, width = 1) {
      ctx.beginPath()
      ctx.moveTo(X(a[0]), Y(a[1]))
      ctx.lineTo(X(b[0]), Y(b[1]))
      ctx.strokeStyle = col
      ctx.lineWidth = width
      ctx.stroke()
    }
    const size = 10 ** Math.floor(Math.log10(65 / k))
    const distance = size * k < 14 ? size * 5 : size * k < 28 ? size * 2 : size
    ctx.lineWidth = 1
    ctx.strokeStyle = '#282e36'
    ctx.beginPath()
    for (let x = X(0) % (distance * k); x < w; x += distance * k) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
    }
    for (let y = Y(0) % (distance * k); y < h; y += distance * k) {
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
    ctx.stroke()
    ctx.beginPath()
    if (loops) {
      for (const loop of loops) {
        ctx.moveTo(X(loop[0][0]), Y(loop[0][1]))
        for (let i = 1; i < loop.length; i++) ctx.lineTo(X(loop[i][0]), Y(loop[i][1]))
        ctx.closePath()
      }
      ctx.fillStyle = '#257b74'
      ctx.fill('evenodd')
    } else
      for (const [a, b, x, y] of segments) {
        ctx.moveTo(X(a), Y(b))
        ctx.lineTo(X(x), Y(y))
      }
    ctx.strokeStyle = loops ? '#89f9e4' : '#f6a15e'
    ctx.lineWidth = 1.25
    ctx.stroke()
    $('#planeReadout').textContent =
      axes.map((i) => 'XYZ'[i]).join('') + '   ·   ' + 'XYZ'[axis] + ' = ' + fmt(at)
    ctx.fillStyle = '#d4dce5'
    ctx.font = '12px Heebo'
    ctx.direction = 'ltr'
    ctx.textAlign = 'left'
    ctx.fillRect(15, h - 18, distance * k, 2)
    ctx.fillText(fmt(distance), 15, h - 24)
    const helper = $('#sliceHelp')
    function point(p) {
      ctx.beginPath()
      ctx.arc(X(p[0]), Y(p[1]), 4.5, 0, 2 * Math.PI)
      ctx.fillStyle = '#ff994f'
      ctx.fill()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    if (gauge.value === 'point') {
      if (points.length === 2) line(points[0], points[1], '#ffa061', 2)
      points.forEach(point)
      measure.textContent =
        points.length === 2
          ? 'מרחק · ⁦' + fmt(Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1])) + '⁩'
          : points.length
            ? 'סמנו את הנקודה השנייה'
            : 'סמנו שתי נקודות בחתך'
      helper.textContent = 'הסמן נצמד לקו המתאר בטווח 10 פיקסלים. גררו להזזת התצוגה.'
      return
    }
    const vertical = gauge.value === 'v',
      index = vertical ? 1 : 0,
      offset = probe[1 - index]
    const make = (z) => (vertical ? [offset, z] : [z, offset])
    const spans = loops && scan(segments, vertical, offset)
    ctx.setLineDash([5, 4])
    line(
      make(center[index] - box.size[axes[index]]),
      make(center[index] + box.size[axes[index]]),
      '#dde9f5b3'
    )
    ctx.setLineDash([])
    const limit = Number($('#threshold').value)
    const gaps = spans?.filter((s) => !s.material) || []
    const narrow = gaps.filter((s) => s.width < limit - 1e-7)
    for (const s of narrow) line(make(s.a), make(s.b), '#ff5576', 9)
    const hit = spans?.find((s) => s.a <= probe[index] && s.b >= probe[index])
    if (hit) {
      const a = make(hit.a),
        b = make(hit.b)
      line(a, b, '#ffac62', 3)
      point(a)
      point(b)
      measure.textContent = (hit.material ? 'רוחב חומר' : 'מרווח') + ' · ⁦' + fmt(hit.width) + '⁩'
    } else {
      point(probe)
      measure.textContent = !segments.length
        ? 'שכבה ריקה'
        : !spans
          ? 'קווי מתאר פתוחים · מדידה ידנית בלבד'
          : 'בחרו חומר או מרווח בתוך החתך'
    }
    helper.textContent =
      'לחצו על החתך למדידה. ' +
      (gaps.length
        ? 'מרווח קטן ביותר בקו ⁦' +
          fmt(gaps.reduce((a, b) => Math.min(a, b.width), Infinity)) +
          '⁩ · ' +
          narrow.length +
          ' מתחת לסף.'
        : 'גררו להזזת התצוגה.')
  }
  document.querySelectorAll('[data-axis]').forEach((b) => (b.onclick = () => reset(+b.dataset.axis)))
  slider.oninput = () => slice(+slider.value)
  number.onchange = () => slice(+number.value)
  pitch.onchange = () => slice(1 + Math.floor((at - box.lo[axis]) / +pitch.value))
  $('#slicePrev').onclick = () => slice(layer - 1)
  $('#sliceNext').onclick = () => slice(layer + 1)
  gauge.onchange = () => {
    points = []
    $('#thresholdRow').hidden = gauge.value === 'point'
    draw()
  }
  $('#threshold').oninput = draw
  function magnify(f) {
    const n = clamp(zoom * f, 0.5, 32)
    pan = pan.map((v) => (v * n) / zoom)
    zoom = n
    draw()
  }
  $('#sliceIn').onclick = () => magnify(1.5)
  $('#sliceOut').onclick = () => magnify(1 / 1.5)
  $('#sliceFit').onclick = () => {
    zoom = 1
    pan = [0, 0]
    draw()
  }
  c.onwheel = (e) => {
    e.preventDefault()
    magnify(Math.exp(-e.deltaY * 0.002))
  }
  c.onpointerdown = (e) => {
    c.setPointerCapture(e.pointerId)
    drag = [e.clientX, e.clientY, ...pan]
  }
  c.onpointermove = (e) => {
    if (!drag) return
    const dx = e.clientX - drag[0],
      dy = e.clientY - drag[1]
    if (Math.hypot(dx, dy) > 4) {
      pan = [drag[2] + dx, drag[3] + dy]
      draw()
    }
  }
  c.onpointercancel = () => (drag = null)
  c.onpointerup = (e) => {
    if (!drag || !map) return
    const moved = Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) > 4
    drag = null
    if (moved) return
    const r = c.getBoundingClientRect()
    probe = map.from(e.clientX - r.left, e.clientY - r.top)
    if (gauge.value === 'point') {
      if (points.length === 2) points = []
      points.push(snap(segments || [], probe, 10 / map.k))
    }
    draw()
  }
  const resize = new ResizeObserver(draw)
  resize.observe(c)
  $('#dialog').addEventListener(
    'close',
    () => {
      resize.disconnect()
      cancelAnimationFrame(scheduled)
      c.closest('#sectionView')?.remove()
    },
    { once: true }
  )
  reset(initial?.axis ?? 2)
  if (initial) slice(Math.max(1, Math.ceil((initial.fraction * box.size[axis]) / +pitch.value)))
}
