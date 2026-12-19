// All cameras are orthographic. Positions are in mm, screen limits in canvas pixels.
// Pan is a fraction of the viewport, so resizing keeps the chosen visual anchor.
export const clamp = (x, a, b) => Math.max(a, Math.min(x, b))
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const mul = (p, n) => p.map((x) => x * n)
export const add = (p, v) => p.map((x, i) => x + v[i])
export function basis(yaw, tilt) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(tilt),
    v = Math.sin(tilt)
  return [
    [c, -s, 0],
    [-s * v, -c * v, -u],
    [-s * u, -c * u, v],
  ]
}
const extents = new WeakMap()
function fitRadius(mesh, yaw, tilt) {
  const last = extents.get(mesh)
  if (last?.yaw === yaw && last.tilt === tilt) return last
  const [a, b] = basis(yaw, tilt),
    p = mesh.pos
  let x = 0,
    y = 0
  for (let i = 0; i < p.length; i += 3) {
    x = Math.max(x, Math.abs(a[0] * p[i] + a[1] * p[i + 1]))
    y = Math.max(y, Math.abs(b[0] * p[i] + b[1] * p[i + 1] + b[2] * (p[i + 2] - mesh.size[2] / 2)))
  }
  const result = { x, y, yaw, tilt }
  extents.set(mesh, result)
  return result
}
export function projection(mesh, view, w, h) {
  const [right, down, eye] = basis(view.yaw, view.tilt)
  // Frame once per view preset. Orbiting never changes the magnification.
  const r = fitRadius(mesh, view.frameYaw ?? 0.54, view.frameTilt ?? 0.34)
  const scale = 0.407 * view.zoom * Math.min(w / r.x, h / r.y)
  const ox = w * (0.5 + view.x),
    oy = h * (0.5 + view.y)
  const point = (p) => [ox + dot(right, p) * scale, oy + dot(down, p) * scale]
  return { right, down, eye, ox, oy, scale, point, w, h }
}
export function zoomAt(view, factor, fromX = 0, fromY = 0, toX = fromX, toY = fromY) {
  // No interaction limit. Keep an escape hatch for underflow/overflow in the renderer.
  const z = view.zoom * factor
  if (!Number.isFinite(z) || z < 1e-12 || z > 1e12) return
  view.x = toX + (view.x - fromX) * factor
  view.y = toY + (view.y - fromY) * factor
  view.zoom = z
}
export function navigateCanvas(canvas, get, draw, reset, custom) {
  const points = new Map()
  const vector = (a, b) => [
    (a.clientX + b.clientX) / 2,
    (a.clientY + b.clientY) / 2,
    Math.max(2, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
  ]
  function zoom(f, x, y, u = x, t = y) {
    const r = canvas.getBoundingClientRect()
    zoomAt(
      get(),
      f,
      (x - r.left) / r.width - 0.5,
      (y - r.top) / r.height - 0.5,
      (u - r.left) / r.width - 0.5,
      (t - r.top) / r.height - 0.5
    )
    draw(true)
  }
  const move = (dx, dy, pan) => {
    const v = get()
    if (pan) {
      v.x += dx / canvas.clientWidth
      v.y += dy / canvas.clientHeight
    } else {
      v.yaw = (v.yaw + dx * 0.008) % (2 * Math.PI)
      v.tilt = clamp(v.tilt + dy * 0.008, -Math.PI / 2, Math.PI / 2)
      custom?.()
    }
    draw(true)
  }
  let pinch = false,
    down,
    tap
  canvas.onpointerdown = (e) => {
    if (points.size >= 2) return
    canvas.setPointerCapture(e.pointerId)
    points.set(e.pointerId, e)
    down = e
    if (points.size === 2) {
      pinch = true
      tap = null
    }
  }
  canvas.onpointermove = (e) => {
    const old = points.get(e.pointerId)
    if (!old) return
    const second = Array.from(points.values()).find((p) => p !== old)
    if (second) {
      const [x, y, d] = vector(old, second),
        [a, b, n] = vector(e, second)
      zoom(n / d, x, y, a, b)
    } else if (!pinch) {
      move(
        e.clientX - old.clientX,
        e.clientY - old.clientY,
        e.shiftKey || !!(e.buttons & 6) || canvas.dataset.mode === 'pan'
      )
    }
    points.set(e.pointerId, e)
  }
  const release = (e) => {
    if (!points.delete(e.pointerId)) return
    if (
      e.type === 'pointerup' &&
      !pinch &&
      e.pointerType === 'touch' &&
      e.timeStamp - down.timeStamp < 280 &&
      Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6
    ) {
      if (
        tap &&
        e.timeStamp - tap.timeStamp < 330 &&
        Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) < 30
      ) {
        reset()
        tap = null
      } else tap = e
    }
    if (!points.size) pinch = false
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.ondblclick = reset
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1
      if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > 0)) {
        move(-e.deltaX * unit, -e.deltaY * unit, true)
      } else
        zoom(
          Math.exp(clamp(-e.deltaY * unit * (e.ctrlKey ? 0.009 : 0.0018), -2, 2)),
          e.clientX,
          e.clientY
        )
    },
    { passive: false }
  )
  canvas.onkeydown = (e) => {
    const f = e.shiftKey ? 28 : 10
    const steps = { ArrowLeft: [-f, 0], ArrowRight: [f, 0], ArrowUp: [0, -f], ArrowDown: [0, f] }
    if (Object.hasOwn(steps, e.key)) move(...steps[e.key], e.shiftKey)
    else if (['+', '=', '-'].includes(e.key)) {
      zoomAt(get(), e.key === '-' ? 1 / 1.2 : 1.2)
      draw(true)
    } else if (['Home', '0'].includes(e.key)) reset()
    else return
    e.preventDefault()
  }
}
// Plane coordinates use the model center. The UI measures from the lower
// extent, so a cut at 8 mm follows the model when a scale edit is applied.
export function resolvePlane(p, size) {
  const direction = p.normal
  const extent = direction.reduce((a, v, i) => a + Math.abs(v) * size[i], 0)
  const distance = (p.fraction - 0.5) * extent
  const sign = p.flip ? -1 : 1
  const origin = mul(direction, distance)
  const axis = cross(direction, Math.abs(direction[2]) < 0.95 ? [0, 0, 1] : [0, 1, 0])
  const u = mul(axis, 1 / Math.hypot(...axis)),
    v = cross(direction, u)
  const edges = [u, v].map((a) => mul(a, a.reduce((s, x, i) => s + Math.abs(x) * size[i], 0) * 0.55))
  return { eq: [...mul(direction, sign), -distance * sign], origin, extent, edges, direction }
}
