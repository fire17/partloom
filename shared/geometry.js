import { checkParams, modelById } from './models.js'
const TAU = 2 * Math.PI
// Sweep an ordered radial cross section. Each ring runs counterclockwise.
// Traversing the inner profile in reverse makes a closed shell, including the lip.
export function generate(id, p, preview = false) {
  checkParams(modelById(id), p)
  const { d, h, twist = 0, ribs = 0, wall = 2, hole, teeth, neck } = p
  const R = d / 2,
    pos = [],
    faces = []
  let rows = [],
    n = preview ? 64 : 128
  const ring = (z, r, amp = 0, offset = 0) => rows.push({ z, r, amp, offset })
  let closed = false
  if (['vase', 'pot', 'dish'].includes(id)) {
    n = ribs * (preview === true ? 8 : 14)
    const seg = preview === true ? 32 : preview ? 56 : 80
    const section = (z, inset) => {
      const t = z / h,
        a = (t * twist * Math.PI) / 180
      let radius, amp
      if (id === 'vase') {
        radius = R * (0.66 + 0.305 * Math.sin(1.87 * Math.PI * t - 0.16) + 0.12 * t)
        amp = R * 0.067
      } else if (id === 'pot') {
        radius = R * (0.71 + 0.217 * t + 0.038 * Math.tanh((t - 0.87) * 44))
        amp = (R * 0.032 * (1 - Math.tanh((t - 0.84) * 42))) / 2
      } else {
        radius = R * (0.4 + 0.54 * Math.sin(t * 1.38))
        amp = R * 0.068 * t
      }
      ring(z, radius - inset, amp, a)
    }
    ring(0, 0)
    section(0, 0)
    for (let i = 0; i <= seg; i++) section(2.4 + ((h - 2.4) * i) / seg, 0)
    for (let i = seg; i >= 0; i--) section(2.4 + ((h - 2.4) * i) / seg, 2.4)
    ring(2.4, 0)
  } else if (id === 'pawn') {
    const profile = [
      [0, 0],
      [0, 0.93],
      [0.025, 1],
      [0.087, 1],
      [0.118, 0.88],
      [0.138, 0.76],
      [0.16, 0.79],
      [0.18, 0.77],
      [0.22, 0.62],
      [0.29, 0.5],
      [0.4, 0.39],
      [0.51, 0.34],
      [0.56, 0.37],
      [0.57, 0.57],
      [0.59, 0.62],
      [0.62, 0.62],
      [0.64, 0.56],
      [0.65, 0.37],
      [0.682, 0.33],
    ]
    for (const [z, r] of profile) ring(h * z, R * r)
    for (let i = 0; i <= 28; i++) {
      const rad = -0.925 + ((Math.PI / 2 + 0.925) * i) / 28
      ring(h * (0.83 + 0.17 * Math.sin(rad)), i === 28 ? 0 : R * 0.59 * Math.cos(rad))
    }
  } else if (id === 'gear') {
    n = teeth * 8
    closed = true
    const bevel = Math.min(1, h * 0.15, R * 0.04)
    ring(0, R - bevel)
    ring(bevel, R)
    ring(h - bevel, R)
    ring(h, R - bevel)
    ring(h, R * 0.66)
    ring(h * 0.83, R * 0.61)
    ring(h * 0.83, hole / 2 + R * 0.18)
    ring(h, hole / 2 + R * 0.13)
    ring(h, hole / 2)
    ring(0, hole / 2)
  } else if (id === 'adapter') {
    closed = true
    for (const [z, r] of [
      [0, R],
      [0.29, R],
      [0.32, R - wall * 0.28],
      [0.37, R - wall * 0.28],
      [0.64, neck / 2],
      [0.9, neck / 2],
      [0.93, Math.min(R, neck / 2 + 1)],
      [1, neck / 2],
      [1, neck / 2 - wall],
      [0.64, neck / 2 - wall],
      [0.37, R - wall * 1.28],
      [0.32, R - wall * 1.28],
      [0.29, R - wall],
      [0, R - wall],
    ])
      ring(h * z, r)
  } else if (id === 'cap') {
    ring(0, 0)
    ring(0, R - 1)
    ring(1, R)
    ring(h, R)
    ring(h, R - wall)
    ring(wall, R - wall)
    ring(wall, 0)
  } else if (id === 'test') {
    closed = true
    ring(0, R)
    ring(h, R)
    ring(h, hole / 2)
    ring(0, hole / 2)
  } else if (id === 'cube') {
    n = 4
    ring(0, 0)
    ring(0, 1)
    ring(h, 1)
    ring(h, 0)
  }
  const rings = rows.map(({ z, r, amp, offset }, j) => {
    const row = []
    for (let i = 0; i < (r === 0 ? 1 : n); i++) {
      const angle = (i / n) * TAU
      let radius = r + amp * Math.cos(ribs * angle),
        theta = angle + offset
      if (id === 'gear' && j < 4) {
        theta = ((Math.floor(i / 8) + [0, 0.13, 0.2, 0.3, 0.5, 0.7, 0.8, 0.87][i % 8]) * TAU) / teeth
        radius -= R * [0.19, 0.19, 0.16, 0, 0, 0, 0.16, 0.19][i % 8]
      }
      if (id === 'cube') theta += Math.PI / 4
      row.push(pos.length / 3)
      pos.push(radius * Math.cos(theta), radius * Math.sin(theta), z)
    }
    return row
  })
  const join = (a, b) => {
    for (let i = 0; i < n; i++) {
      const x = a[i % a.length],
        y = a[(i + 1) % a.length],
        z = b[(i + 1) % b.length],
        w = b[i % b.length]
      if (x !== y) faces.push(x, y, z)
      if (z !== w) faces.push(x, z, w)
    }
  }
  for (let i = 1; i < rings.length; i++) join(rings[i - 1], rings[i])
  if (closed) join(rings.at(-1), rings[0])
  const geometry = fit({ pos: Float32Array.from(pos), faces: Uint32Array.from(faces) }, [
    d || p.w,
    d || p.l,
    h,
  ])
  geometry.fluted = Boolean(ribs)
  return geometry
}
export function bounds({ pos }) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < pos.length; i++) {
    const v = pos[i],
      k = i % 3
    if (!Number.isFinite(v) || Math.abs(v) > 1e6) throw Error('קואורדינטה לא תקינה')
    if (v < lo[k]) lo[k] = v
    if (v > hi[k]) hi[k] = v
  }
  const size = hi.map((v, i) => v - lo[i])
  if (size.some((v) => v < 0.001)) throw Error('המודל ריק או שטוח')
  return { lo, hi, size }
}
export function fit(mesh, size) {
  const box = bounds(mesh),
    dst = new Float32Array(mesh.pos.length)
  size ??= box.size
  for (let i = 0; i < dst.length; i++) {
    const k = i % 3
    dst[i] = ((mesh.pos[i] - box.lo[k]) / box.size[k] - (k === 2 ? 0 : 0.5)) * size[k]
  }
  return { pos: dst, faces: mesh.faces, size }
}
export function normal(v, a, b, c) {
  const u = v[b] - v[a],
    w = v[b + 1] - v[a + 1],
    t = v[b + 2] - v[a + 2],
    x = v[c] - v[a],
    y = v[c + 1] - v[a + 1],
    z = v[c + 2] - v[a + 2]
  const i = w * z - t * y,
    j = t * x - u * z,
    k = u * y - w * x,
    l = Math.sqrt(i * i + j * j + k * k) || 1
  return [i / l, j / l, k / l]
}
export function stl({ pos, faces }) {
  const bytes = new Uint8Array(84 + (faces.length / 3) * 50),
    dv = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode('Partloom | mm | Z up'))
  dv.setUint32(80, faces.length / 3, true)
  let cursor = 84
  const put = (value) => {
    dv.setFloat32(cursor, value, true)
    cursor += 4
  }
  for (let i = 0; i < faces.length; i += 3) {
    normal(pos, faces[i] * 3, faces[i + 1] * 3, faces[i + 2] * 3).forEach(put)
    for (let j = i; j < i + 3; j++) for (let k = 0; k < 3; k++) put(pos[faces[j] * 3 + k])
    cursor += 2
  }
  return bytes
}
export const MAX_FACES = 250000
export function parseSTL(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = bytes.length >= 84 ? data.getUint32(80, true) : 0
  let pos
  if (n > 0 && n * 50 + 84 === bytes.length && n <= MAX_FACES) {
    pos = new Float32Array(n * 9)
    for (let f = 0; f < n; f++)
      for (let i = 0; i < 9; i++) pos[f * 9 + i] = data.getFloat32(96 + f * 50 + i * 4, true)
  } else {
    const src = new TextDecoder().decode(bytes)
    const vertices = []
    if (!/^\s*solid\b/i.test(src) || !/endsolid/i.test(src))
      throw Error('נדרש קובץ STL תקין עד 250 אלף משולשים')
    for (const row of src.matchAll(/\bvertex\s+([-+.\de]+)\s+([-+.\de]+)\s+([-+.\de]+)/gi)) {
      vertices.push(+row[1], +row[2], +row[3])
      if (vertices.length > 9 * MAX_FACES) throw Error('יותר מדי משולשים')
    }
    if (!vertices.length || vertices.length % 9) throw Error('קובץ STL לא תקין')
    pos = Float32Array.from(vertices)
  }
  return fit({ pos, faces: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) })
}
