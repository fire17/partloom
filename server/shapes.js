import { MAX_FACES } from '../shared/geometry.js'
function num(x, min, max) {
  if (!Number.isFinite(x) || x < min || x > max)
    throw Error('Invalid dimension (expected ' + min + ' to ' + max + ')')
  return x
}
function count(n, min, max) {
  if (!Number.isInteger(n)) throw Error('Expected integer subdivisions')
  return num(n, min, max)
}
function vector(v, min, max, length = 3) {
  if (!Array.isArray(v) || v.length !== length) throw Error('Expected a ' + length + 'D vector')
  return v.map((x) => num(x, min, max))
}
// Connect corresponding samples on adjacent rings, including the wrap seam.
// Planar, star-shaped end caps can share a single fan center per end.
function skin({ Manifold, Mesh }, rows) {
  if (!Array.isArray(rows) || !Array.isArray(rows[0])) throw Error('Missing rings')
  if (rows[0].length < 3 || rows[0].length > 512)
    throw Error(
      'Ring has ' +
        rows[0].length +
        ' points. Use 3–512 points per ring, or use sculta("gear(...)") for involute teeth in Sculta mode.'
    )
  const n = count(rows[0].length, 3, 512),
    layers = count(rows.length, 2, 1026)
  const vertices = layers * n,
    last = vertices - n
  if (vertices > 80000) throw Error('Reduce ring resolution')
  const pos = new Float32Array((vertices + 2) * 3),
    tri = new Uint32Array(vertices * 6)
  let k = 0
  const cap = (row, i) => {
    for (let j = 0; j < 3; j++) {
      let sum = 0
      for (const p of row) sum += p[j]
      pos[3 * i + j] = sum / n
    }
  }
  for (let i = 0; i < layers; i++) {
    const row = rows[i]
    if (!Array.isArray(row) || row.length !== n) throw Error('Unequal ring lengths')
    for (let j = 0; j < n; j++) {
      const a = i * n + j,
        b = i * n + ((j + 1) % n)
      pos.set(vector(row[j], -540, 540), 3 * a)
      if (i < layers - 1) tri.set([a, b, b + n, a, b + n, a + n], k)
      else tri.set([vertices, b - last, j, vertices + 1, a, b], k)
      k += 6
    }
  }
  cap(rows[0], vertices)
  cap(rows.at(-1), vertices + 1)
  return new Manifold(new Mesh({ numProp: 3, vertProperties: pos, triVerts: tri }))
}
function shapeOf(mod, op, source) {
  const { Manifold: M, CrossSection: C } = mod
  if (op.shape === 'base') {
    if (!source) throw Error('Missing base: תחילה יש לבחור קובץ STL לעריכה')
    const scale = op.scale
    if (
      !Array.isArray(scale) ||
      scale.length !== 3 ||
      scale.some((n) => !Number.isFinite(n) || n <= 0 || n > 1e6)
    )
      throw Error('Invalid base dimensions: קנה המידה בכל ציר חייב להיות מספר חיובי')
    if (scale.some((s, i) => s * source.size[i] < 0.001 || s * source.size[i] > 540.001))
      throw Error('מידות הבסיס לאחר שינוי קנה המידה חייבות להיות בין 0.001 ל־540 מ״מ')
    return scale.every((s) => s === 1) ? source.model : source.model.scale(scale)
  }
  if (op.shape === 'rings') return skin(mod, op.rows)
  if (op.shape === 'extrude' || op.shape === 'revolve') {
    const pts = op.points
    if (!Array.isArray(pts) || pts.length < 3 || pts.length > 1024)
      throw Error('Profile requires 3–1024 XY points')
    for (const p of pts) vector(p, -540, 540, 2)
    const area = pts.reduce((sum, [x, y], i) => {
      const [u, v] = pts[(i + 1) % pts.length]
      return sum + x * v - y * u
    }, 0)
    if (Math.abs(area) < 1e-6) throw Error('Profile has zero area')
    if (area < 0) pts.reverse()
    const profile = new C([pts])
    if (profile.numVert() > 2048) throw Error('Profile is too complex')
    if (op.shape === 'revolve') {
      const sides = count(op.sides, 3, 384)
      if (sides * profile.numVert() > 100000) throw Error('Reduce revolution resolution')
      return profile.revolve(sides, num(op.angle, 0.01, 360))
    }
    const twist = num(op.twist, -1080, 1080),
      divisions = Math.ceil(Math.abs(twist) / 4)
    if ((divisions + 2) * profile.numVert() > 100000) throw Error('Reduce extrusion resolution')
    return profile.extrude(num(op.height, 0.001, 540), divisions, twist, num(op.scale, 0.001, 20))
  }
  const [x, y, z] = vector(op.size, 0, 540)
  if (x < 0.01 || z < 0.01 || (!['cone', 'cylinder'].includes(op.shape) && y < 0.01))
    throw Error('Invalid feature size')
  if (op.shape === 'box') {
    if (!op.radius) return M.cube([x, y, z], true)
    const r = num(op.radius, 0.001, Math.min(x, y) / 2)
    const core = C.square([Math.max(x - 2 * r, 0.0001), Math.max(y - 2 * r, 0.0001)], true)
    return core.offset(r, 'Round', 2, 64).extrude(z, 0, 0, 1, true)
  }
  if (op.shape === 'sphere') return M.sphere(1, 48).scale([x / 2, y / 2, z / 2])
  if (['cylinder', 'cone', 'hex'].includes(op.shape)) {
    const top = op.shape === 'cone' || op.sides !== undefined ? y : x
    return M.cylinder(z, x / 2, top / 2, op.shape === 'hex' ? 6 : count(op.sides ?? 80, 3, 384), true)
  }
  throw Error('Unknown shape')
}
export function construct(mod, source) {
  let instances = 0,
    total = 0,
    hasBase = false,
    original = false,
    body
  const M = mod.Manifold
  function apply(steps, sculta) {
    instances += steps.length
    if (instances > 512) throw Error('Maximum 512 instances')
    let group = [],
      kind
    const flush = () => {
      if (!group.length) return
      const other = group.length === 1 ? group[0] : M.union(group)
      const before = body?.volume()
      if (!body && kind !== 'add') throw Error('Invalid primitive: first use add')
      body = !body
        ? other
        : kind === 'add'
          ? body.add(other)
          : kind === 'cut'
            ? body.subtract(other)
            : body.intersect(other)
      if (kind === 'cut' && body.volume() >= before - 1e-6) throw Error('Cut misses the model')
      if (body.status() !== 'NoError' || body.isEmpty()) throw Error('Invalid solid')
      if (body.numTri() > MAX_FACES)
        throw Error(
          'הדגם הגיע ל־' +
            body.numTri() +
            ' משולשים. הפחיתו את רזולוציית הפרטים כדי להישאר מתחת ל־' +
            MAX_FACES
        )
      group = []
    }
    for (const op of steps) {
      if (!op || !['add', 'cut', 'keep'].includes(op.op)) throw Error('Invalid primitive')
      if (kind !== op.op || kind === 'keep') flush()
      kind = op.op
      const part = op.shape === 'sculta' ? sculta.shape(op) : shapeOf(mod, op, source)
      total += part.numTri()
      if (source && total > 650000)
        throw Error('יותר מדי משולשים בתוכנית. הפחיתו את מספר עותקי הבסיס או את צפיפות הפרטים')
      if (total > 650000 || part.isEmpty() || part.status() !== 'NoError')
        throw Error('Empty, invalid or too complex feature')
      const rotation = vector(op.rotate, -3600, 3600)
      const offset = vector(op.center, -520, 520)
      if (op.shape === 'base' && op.op === 'add') {
        hasBase = true
        original =
          part === source.model && rotation.every((a) => a === 0) && offset.every((x) => x === 0)
      }
      group.push(part.rotate(rotation).translate(offset))
    }
    flush()
    return body
  }
  return {
    apply,
    get hasBase() {
      return hasBase
    },
    get unchangedBase() {
      return original && instances === 1
    },
    get instances() {
      return instances
    },
  }
}

export function measure(model, checks, requested = []) {
  const cameras = requested.map(({ label, yawDegrees, tiltDegrees, zoom, x, y }) => ({
    label: String(label).slice(0, 64),
    yawDegrees: num(yawDegrees, -3600, 3600),
    tiltDegrees: num(tiltDegrees, -90, 90),
    zoom: num(zoom, 1, 5),
    x: num(x, -0.4, 0.4),
    y: num(y, -0.4, 0.4),
  }))
  // Keep a consistent silhouette sheet between revisions. Dense designs get
  // additional side/detail views even without explicit camera requests.
  if (!cameras.length && model.numTri() >= 10000)
    cameras.push({ label: 'Surface detail', yawDegrees: 15, tiltDegrees: 19, zoom: 1.95, x: 0, y: 0 })
  if (cameras.length === 1)
    cameras.push({ label: 'Underside', yawDegrees: 125, tiltDegrees: -34, zoom: 1, x: 0, y: 0 })
  const { min, max } = model.boundingBox()
  const round = (x) => +x.toFixed(4)
  const samples = checks.map(({ label, from, to, expectedMm, tolerance }) => {
    const a = vector(from, -1500, 1500),
      b = vector(to, -1500, 1500)
    const length = Math.hypot(...b.map((v, i) => v - a[i]))
    const outside = (p) => p.some((x, i) => x < min[i] - 0.0001 || x > max[i] + 0.0001)
    if (!length || !outside(a) || !outside(b))
      throw Error('Probe endpoints must be outside model bounds')
    const hits = model.rayCast(a, b)
    let filled = 0
    for (const h of hits) filled -= h.crossing * h.distance * length
    const result = {
      label: String(label).slice(0, 80),
      materialMm: round(filled),
      crossings: hits.length,
    }
    if (expectedMm !== undefined) {
      result.target = num(expectedMm, 0, 1500)
      result.pass = Math.abs(filled - expectedMm) <= num(tolerance, 0.00001, 20)
    }
    return result
  })
  return {
    cameras,
    throughPaths: model.genus(),
    surfaceMm2: round(model.surfaceArea()),
    probes: samples,
  }
}
