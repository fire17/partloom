// Column-major affine transforms shared by the renderer and the solid kernel.
import { bounds } from './geometry.js'
const rad = Math.PI / 180
export function multiply(a, b) {
  const m = new Array(16).fill(0)
  for (let j = 0; j < 4; j++)
    for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) m[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]
  return m
}
export const shift = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
export function rotation(axis, angle) {
  const m = shift([0, 0, 0]),
    a = (axis + 1) % 3,
    b = (axis + 2) % 3,
    c = Math.cos(angle * rad),
    s = Math.sin(angle * rad)
  m[5 * a] = m[5 * b] = c
  m[4 * a + b] = s
  m[4 * b + a] = -s
  return m
}
export function point(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ]
}
export function transformMesh({ pos, faces }, m) {
  const out = new Float32Array(pos.length)
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i],
      y = pos[i + 1],
      z = pos[i + 2]
    for (let a = 0; a < 3; a++) out[i + a] = m[a] * x + m[4 + a] * y + m[8 + a] * z + m[12 + a]
  }
  return { pos: out, faces, size: bounds({ pos: out }).size }
}
export function joinMeshes(meshes) {
  const length = (key) => meshes.reduce((n, m) => n + m[key].length, 0)
  const pos = new Float32Array(length('pos')),
    faces = new Uint32Array(length('faces'))
  let p = 0,
    i = 0
  for (const m of meshes) {
    pos.set(m.pos, p)
    for (const v of m.faces) faces[i++] = v + p / 3
    p += m.pos.length
  }
  return { pos, faces, size: bounds({ pos }).size }
}
export function bodyConfig(mesh, title) {
  const { lo, size } = bounds(mesh)
  return {
    title,
    pivot: size.map((v, k) => lo[k] + v / 2),
    offset: [0, 0, 0],
    angles: [0, 0, 0],
    hidden: false,
  }
}
export function matrices(state, angle, spread = 0) {
  const { parts, driver, axis, mate, ratio } = state
  return parts.map(({ pivot, offset, angles }, i) => {
    let m = shift(pivot.map((v) => -v))
    for (let k = 0; k < 3; k++) if (angles[k]) m = multiply(rotation(k, angles[k]), m)
    const turn = i === driver ? angle : i === mate ? -angle * ratio : 0
    if (turn) m = multiply(rotation(axis, turn), m)
    const place = offset.map(
      (v, k) => pivot[k] + v + (k === axis ? spread * (i - (parts.length - 1) / 2) : 0)
    )
    return multiply(shift(place), m)
  })
}
// Integrate viscous drag and constant motor speed independently of frame rate.
export function advance(angle, rpm, drag, seconds) {
  const decay = Math.exp(-drag * seconds)
  return { angle: angle + rpm * 6 * (drag ? (1 - decay) / drag : seconds), rpm: rpm * decay }
}
// Sweep each triangle's radius conservatively over axial slabs. The true
// minimum radius is bounded below by the projection on a common radial
// direction. The maximum over a clipped triangle occurs at a vertex.
// An enclosing interval may be too wide to certify, never too narrow.
function bands(mesh, axis, origin, lo, dz, n) {
  const low = new Float64Array(n).fill(Infinity),
    high = new Float64Array(n).fill(-Infinity)
  const { pos, faces } = mesh
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      c = faces[i + 2] * 3
    const x0 = pos[a + u] - origin[u],
      x1 = pos[b + u] - origin[u],
      x2 = pos[c + u] - origin[u]
    const y0 = pos[a + v] - origin[v],
      y1 = pos[b + v] - origin[v],
      y2 = pos[c + v] - origin[v]
    const z0 = pos[a + axis],
      z1 = pos[b + axis],
      z2 = pos[c + axis]
    const start = Math.max(0, Math.floor((Math.min(z0, z1, z2) - lo) / dz - 1e-7))
    const end = Math.min(n - 1, Math.floor((Math.max(z0, z1, z2) - lo) / dz + 1e-7))
    if (end < start) continue
    // Project onto the direction to the nearest edge point. A direction to
    // the centroid can lose nearly the entire bound on wide end-cap triangles.
    let d2 = Infinity,
      dx = 0,
      dy = 0
    const nearest = (x, y, u, v) => {
      const vx = u - x,
        vy = v - y
      const t = Math.max(0, Math.min(1, -(x * vx + y * vy) / (vx * vx + vy * vy || 1)))
      const px = x + vx * t,
        py = y + vy * t,
        s = px * px + py * py
      if (s < d2) {
        d2 = s
        dx = px
        dy = py
      }
    }
    nearest(x0, y0, x1, y1)
    nearest(x1, y1, x2, y2)
    nearest(x2, y2, x0, y0)
    const length = Math.sqrt(d2) || 1
    dx /= length
    dy /= length
    for (let j = start; j <= end; j++) {
      const z = lo + j * dz - 1e-7,
        top = z + dz + 2e-7
      const mark = (x, y) => {
        low[j] = Math.min(low[j], dx * x + dy * y)
        high[j] = Math.max(high[j], x * x + y * y)
      }
      const edge = (x, y, h, xx, yy, hh) => {
        if (h >= z && h <= top) mark(x, y)
        if (h < z !== hh < z) {
          const f = (z - h) / (hh - h)
          mark(x + f * (xx - x), y + f * (yy - y))
        }
        if (h > top !== hh > top) {
          const f = (top - h) / (hh - h)
          mark(x + f * (xx - x), y + f * (yy - y))
        }
      }
      edge(x0, y0, z0, x1, y1, z1)
      edge(x1, y1, z1, x2, y2, z2)
      edge(x2, y2, z2, x0, y0, z0)
    }
  }
  return { low, high }
}
export function rotationBound(meshes, state) {
  if (meshes.length !== 2 || state.mate >= 0) return null
  const { axis, driver, parts } = state
  const m = matrices(state, 0)
  const pair = meshes.map((s, i) => transformMesh(s, m[i]))
  const [p, q] = pair.map(bounds)
  const lo = Math.max(p.lo[axis], q.lo[axis]),
    hi = Math.min(p.hi[axis], q.hi[axis])
  if (hi <= lo) return null
  const origin = parts[driver].pivot.map((v, k) => v + parts[driver].offset[k])
  const n = 256,
    dz = (hi - lo) / n
  const [a, b] = pair.map((s) => bands(s, axis, origin, lo, dz, n))
  let lower = Infinity
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(a.low[i]) || !Number.isFinite(b.low[i])) continue
    lower = Math.min(lower, Math.max(a.low[i] - Math.sqrt(b.high[i]), b.low[i] - Math.sqrt(a.high[i])))
  }
  return Number.isFinite(lower) && lower > 1e-4 ? lower - 1e-4 : null
}
