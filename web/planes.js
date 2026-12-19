import { $, icon } from './ui.js'
import { resolvePlane, clamp, basis, add, mul, dot } from './space.js'

export function inspection(getView, draw, measure) {
  const panel = $('#cutPanel'),
    list = $('#planeList'),
    axis = $('#planeAxis'),
    toggle = $('#togglePlane'),
    input = $('#cutValue'),
    slider = $('#cutRange'),
    guide = $('#planeGuide'),
    grip = $('#planeGrip'),
    stage = $('.stage')
  let planes = [],
    index = 0,
    show = true,
    size,
    drag,
    vector,
    lastExtent
  const current = () => planes[index]
  const direction = (i) =>
    i === 3 ? basis(getView().yaw, getView().tilt)[2] : [0, 1, 2].map((k) => +(k === i))
  function newPlane(i) {
    const normal = direction(i)
    return { axis: i, normal, fraction: 0.5, flip: dot(normal, direction(3)) < 0, on: true }
  }
  function sync() {
    const p = current()
    $('#slicer').setAttribute('aria-pressed', String(!panel.hidden))
    stage.classList.toggle('cutting', !panel.hidden)
    if (panel.hidden || !p) {
      guide.setAttribute('hidden', '')
      grip.hidden = true
      return
    }
    list.replaceChildren(
      ...planes.map(
        (q, i) =>
          new Option(
            'מישור ' + (i + 1) + ' · ' + ['X', 'Y', 'Z', 'מבט'][q.axis] + (q.on ? '' : ' כבוי'),
            i
          )
      )
    )
    list.selectedIndex = index
    axis.selectedIndex = p.axis
    $('#addPlane').disabled = planes.length >= 6
    toggle.innerHTML = icon(p.on ? 'Eye' : 'EyeOff')
    toggle.title = toggle.ariaLabel = p.on ? 'כיבוי המישור' : 'הפעלת המישור'
    $('#flipPlane').setAttribute('aria-pressed', String(p.flip))
    $('#showGuide').setAttribute('aria-pressed', String(show))
    $('#measureLayer').disabled = p.axis === 3
    $('#measureLayer').title = p.axis === 3 ? 'מדידת שכבות זמינה בצירי X, Y, Z' : 'מדידת השכבה הקרובה'
    lastExtent = null
    updateValue()
  }
  function updateValue() {
    if (!size || !current()) return
    const p = current()
    const { extent } = resolvePlane(p, size)
    lastExtent = extent
    input.max = extent
    slider.value = Math.round(p.fraction * 10000)
    slider.style.setProperty('--v', p.fraction * 100 + '%')
    const value = Number((p.fraction * extent).toFixed(4))
    if (document.activeElement !== input) input.value = value
    slider.setAttribute('aria-valuetext', value + ' mm')
    grip.ariaLabel = 'מיקום מישור ' + (index + 1) + ' · ' + value + ' mm'
  }
  function set(t) {
    if (!Number.isFinite(t) || !current()) return
    const p = current()
    p.fraction = clamp(t, 0, 1)
    if (!p.on) {
      p.on = true
      sync()
    }
    updateValue()
    draw(true)
  }
  function changed() {
    sync()
    draw()
  }
  function close() {
    if (panel.hidden) return
    panel.hidden = true
    changed()
    $('#slicer').focus({ preventScroll: true })
  }
  function clear() {
    planes = []
    index = 0
    drag = null
    show = true
    panel.hidden = true
    sync()
  }
  $('#slicer').onclick = () => {
    if (!panel.hidden) return close()
    if (!planes.length) planes.push(newPlane(2))
    panel.hidden = false
    changed()
  }
  $('#closePlanes').onclick = close
  $('#addPlane').onclick = () => {
    if (planes.length >= 6) return
    const i = [2, 0, 1].find((k) => !planes.some((p) => p.axis === k))
    const p = newPlane(i ?? current().axis)
    if (i == null) {
      const other = current()
      p.normal = [...other.normal]
      p.flip = !other.flip
      p.fraction = clamp(other.fraction + (other.flip ? 0.15 : -0.15), 0, 1)
    }
    planes.push(p)
    index = planes.length - 1
    changed()
  }
  $('#deletePlane').onclick = () => {
    planes.splice(index, 1)
    index = Math.max(0, index - 1)
    if (!planes.length) return close()
    changed()
  }
  list.onchange = () => {
    index = list.selectedIndex
    changed()
  }
  axis.onchange = () => {
    const next = newPlane(axis.selectedIndex)
    const parallel = planes.find((p, i) => i !== index && dot(p.normal, next.normal) > 0.999999)
    if (parallel) {
      next.flip = !parallel.flip
      next.fraction = clamp(parallel.fraction + (parallel.flip ? 0.2 : -0.2), 0, 1)
    }
    planes[index] = next
    changed()
  }
  $('#flipPlane').onclick = () => {
    current().flip = !current().flip
    current().on = true
    changed()
  }
  toggle.onclick = () => {
    current().on = !current().on
    changed()
  }
  $('#showGuide').onclick = () => {
    show = !show
    changed()
  }
  $('#measureLayer').onclick = () => measure(current())
  slider.oninput = () => set(+slider.value / 10000)
  input.oninput = () => {
    if (input.value && input.validity.valid) set(+input.value / lastExtent)
  }
  input.onblur = () => {
    if (input.value) set(+input.value / lastExtent)
    updateValue()
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter') input.blur()
  }
  grip.onkeydown = (e) => {
    const step = ['ArrowRight', 'ArrowUp'].includes(e.key)
      ? 1
      : ['ArrowLeft', 'ArrowDown'].includes(e.key)
        ? -1
        : 0
    if (!step) return
    e.preventDefault()
    set(current().fraction + (step * (e.shiftKey ? 1 : 0.1)) / lastExtent)
  }
  grip.onpointerdown = (e) => {
    if (!vector || drag) return
    grip.setPointerCapture(e.pointerId)
    drag = { ...vector, id: e.pointerId, x: e.clientX, y: e.clientY, t: current().fraction }
  }
  grip.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    set(drag.t + ((e.clientX - drag.x) * drag.dx + (e.clientY - drag.y) * drag.dy) / drag.distance)
  }
  grip.onlostpointercapture = () => {
    drag = null
  }
  function display(mesh, frame) {
    size = mesh.size
    if (panel.hidden) return []
    const resolved = planes.map((p) => resolvePlane(p, size))
    const p = resolved[index]
    if (p.extent !== lastExtent) updateValue()
    const visible = current().on && show
    guide.toggleAttribute('hidden', !visible)
    grip.hidden = !visible
    if (visible) {
      const { point, right, down, w, h, scale } = frame
      const [a, b] = p.edges
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([i, j]) => point(add(add(p.origin, mul(a, i)), mul(b, j))))
      const [x, y] = point(p.origin)
      guide.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
      guide.firstElementChild.setAttribute('points', corners.map((p) => p.join(',')).join(' '))
      let dx = dot(p.direction, right),
        dy = dot(p.direction, down)
      const len = Math.hypot(dx, dy)
      if (len < 0.13) {
        dx = 0
        dy = -1
      } else {
        dx /= len
        dy /= len
      }
      // Keep the handle clear of the section even if the plane projects edge-on.
      const side = clamp(Math.min(w, h) * 0.33, 62, 195)
      const gx = clamp(x - dy * side + dx * 24, 24, w - 24)
      const gy = clamp(y + dx * side + dy * 24, 24, h - 24)
      guide.children[1].setAttribute('d', 'M' + x + ' ' + y + 'L' + gx + ' ' + gy)
      guide.lastElementChild.setAttribute('cx', x)
      guide.lastElementChild.setAttribute('cy', y)
      grip.style.left = gx + 'px'
      grip.style.top = gy + 'px'
      grip.style.setProperty('--angle', Math.atan2(dy, dx) + Math.PI / 2 + 'rad')
      vector = { dx, dy, distance: len < 0.13 ? h * 0.72 : Math.max(70, p.extent * scale * len) }
    }
    return resolved.filter((_, i) => planes[i].on)
  }
  return {
    clear,
    close,
    display,
    snapshot: () => structuredClone({ planes, index, show, open: !panel.hidden }),
    restore(data) {
      clear()
      if (!Array.isArray(data?.planes)) return
      planes = data.planes
        .slice(0, 6)
        .filter(
          (p) =>
            p &&
            Number.isInteger(p.axis) &&
            p.axis >= 0 &&
            p.axis <= 3 &&
            Array.isArray(p.normal) &&
            p.normal.length === 3 &&
            Math.abs(Math.hypot(...p.normal) - 1) < 1e-5 &&
            Number.isFinite(p.fraction) &&
            p.fraction >= 0 &&
            p.fraction <= 1
        )
        .map((p) => structuredClone(p))
      index = Number.isInteger(data.index) ? clamp(data.index, 0, Math.max(0, planes.length - 1)) : 0
      show = data.show !== false
      panel.hidden = !(planes.length && data.open)
      sync()
    },
  }
}
