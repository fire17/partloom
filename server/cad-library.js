// Loaded as source ONLY inside the QuickJS WebAssembly guest. No host bindings.
const {
  sin,
  cos,
  tan,
  asin,
  acos,
  atan2,
  abs,
  sqrt,
  pow,
  exp,
  hypot,
  min,
  max,
  floor,
  ceil,
  round,
  PI,
} = Math
const TAU = 2 * PI,
  rad = (d) => (d * PI) / 180,
  mix = (a, b, t) => a + (b - a) * t
const __plSteps = [],
  __plParams = []
function param(name, value, min, max, step = 0.1) {
  if (__plParams.some((p) => p.name === name)) throw Error('Duplicate parameter ' + name)
  if (Object.hasOwn(__plValues, name)) value = __plValues[name]
  __plParams.push({ name, value, min, max, step })
  return value
}
function __plCount(n, limit = 512) {
  if (!Number.isInteger(n) || n < 1 || n > limit) throw Error('Invalid sample count')
  return n
}
function sample(n, fn) {
  return Array.from({ length: __plCount(n) + 1 }, (_, i) => fn(i / n, i))
}
function ring(n, fn) {
  return Array.from({ length: __plCount(n) }, (_, i) => fn((TAU * i) / n, i))
}
function bezier(a, b, c, d, n = 32) {
  return sample(n, (t) =>
    a.map(
      (x, i) =>
        x * (1 - t) ** 3 + 3 * b[i] * t * (1 - t) ** 2 + 3 * c[i] * t * t * (1 - t) + d[i] * t ** 3
    )
  )
}
function spline(points, n = 8) {
  if (points.length < 2) throw Error('Spline needs two points')
  const out = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[max(0, i - 1)],
      b = points[i],
      c = points[i + 1],
      d = points[min(points.length - 1, i + 2)]
    out.push(
      ...sample(n, (t) =>
        b.map(
          (x, j) =>
            x +
            0.5 *
              t *
              (c[j] -
                a[j] +
                t * (2 * a[j] - 5 * x + 4 * c[j] - d[j] + t * (3 * (x - c[j]) + d[j] - a[j])))
        )
      ).slice(0, -1)
    )
  }
  return [...out, points.at(-1)]
}
// Only a transform request crosses the guest boundary. The mesh stays in the worker.
function __plBase(sx = 1, sy = sx, sz = sx) {
  return { shape: 'base', scale: [sx, sy, sz] }
}
const box = (x, y, z, r = 0) => ({ shape: 'box', size: [x, y, z], radius: r })
const sculta = (pipe, part) => ({ shape: 'sculta', pipe, part })
const cylinder = (r, h, top = r, sides = 96) => ({ shape: 'cylinder', size: [2 * r, 2 * top, h], sides })
const ellipsoid = (x, y = x, z = x) => ({ shape: 'sphere', size: [2 * x, 2 * y, 2 * z] })
const sphere = ellipsoid
const extrude = (points, height, twist = 0, scale = 1) => ({
  shape: 'extrude',
  points,
  height,
  twist,
  scale,
})
const revolve = (points, sides = 128, angle = 360) => ({ shape: 'revolve', points, sides, angle })
function skin(fn, layers = 40, sides = 96) {
  return { shape: 'rings', rows: sample(layers, (t) => ring(sides, (a) => fn(t, a))) }
}
function loft(stations, n = 6, sides = 96) {
  const path = spline(
    stations.map(([z, x, y = x, cx = 0, cy = 0, deg = 0]) => [z, x, y, cx, cy, deg]),
    n
  )
  return {
    shape: 'rings',
    rows: path.map(([z, x, y, cx, cy, deg]) => {
      const u = cos(rad(deg)),
        v = sin(rad(deg))
      return ring(sides, (a) => [
        cx + x * cos(a) * u - y * sin(a) * v,
        cy + x * cos(a) * v + y * sin(a) * u,
        z,
      ])
    }),
  }
}
function vessel(h, fn, wall = 2, base = 3, layers = 48, sides = 128) {
  if (!(base > 0 && base < h && wall > 0)) throw Error('Invalid wall or base')
  const row = (t, inner) =>
    ring(sides, (a) => {
      const r = fn(t, a) - (inner ? wall : 0)
      if (!(r > 0)) throw Error('Radius below wall thickness')
      return [r * cos(a), r * sin(a), h * t]
    })
  return {
    shape: 'rings',
    rows: [
      ...sample(layers, (t) => row(t, false)),
      ...sample(layers, (t) => row(mix(1, base / h, t), true)),
    ],
  }
}
// Carry a local frame down the centerline. This also works for vertical tangents.
function sweep(path, r, sides = 24) {
  const sub = (a, b) => a.map((v, i) => v - b[i])
  const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]
  const unit = (v) => v.map((x) => x / hypot(...v))
  let u
  return {
    shape: 'rings',
    rows: path.map((p, i) => {
      const t = unit(sub(path[min(i + 1, path.length - 1)], path[max(0, i - 1)]))
      const v = unit(cross(t, u || (abs(t[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0])))
      u = cross(v, t)
      const radius = typeof r === 'function' ? r(i / (path.length - 1)) : r
      if (!(radius > 0)) throw Error('Invalid sweep radius')
      return ring(sides, (a) => p.map((x, j) => x + radius * (cos(a) * u[j] + sin(a) * v[j])))
    }),
  }
}
function __plEmit(op, part, center = [0, 0, 0], rotate = [0, 0, 0]) {
  if (__plSteps.length >= 512) throw Error('Too many instances')
  __plSteps.push({ ...part, op, center, rotate })
}
const add = (...args) => __plEmit('add', ...args),
  cut = (...args) => __plEmit('cut', ...args),
  keep = (...args) => __plEmit('keep', ...args)
// Inspection requests are evaluated on the final boolean solid, not on cutters.
let __plJoint = null
function mechanism(bodies, axis = 'Z', teeth) {
  if (__plJoint) throw Error('Declare a mechanism once')
  __plJoint = { bodies, axis, teeth }
}
const __plChecks = []
function probe(label, from, to, expectedMm, tolerance = 0.1) {
  if (__plChecks.length >= 32) throw Error('Up to 32 measurement probes')
  __plChecks.push({ label, from, to, expectedMm, tolerance })
}
const __plViews = []
function detail(label, yawDegrees, tiltDegrees, zoom = 2, x = 0, y = 0) {
  if (__plViews.length >= 2) throw Error('Up to two detail cameras')
  __plViews.push({ label, yawDegrees, tiltDegrees, zoom, x, y })
}
