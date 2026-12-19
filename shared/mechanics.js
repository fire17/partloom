import { indexed } from './indexed.js'
import { bounds, MAX_FACES } from './geometry.js'
import { matrices, rotationBound } from './motion.js'
export function split(mod, mesh) {
  const { pos, faces } = indexed(mesh)
  const build = (indices) =>
    new mod.Manifold(new mod.Mesh({ numProp: 3, vertProperties: pos, triVerts: indices }))
  let solid = build(faces)
  if (solid.volume() < 0) {
    solid.delete()
    solid = build(faces.slice().reverse())
  }
  if (solid.status() !== 'NoError' || solid.isEmpty()) {
    solid.delete()
    throw Error('נדרשת רשת סגורה ללא קצוות פתוחים.')
  }
  const parts = solid.decompose()
  // A negative component is a cavity of a solid, never a free moving part.
  if (parts.some((p) => p.volume() <= 0)) {
    parts.forEach((p) => p.delete())
    return [solid]
  }
  solid.delete()
  return parts.sort((a, b) => b.volume() - a.volume())
}
export function asGeometry(solid) {
  const m = solid.getMesh(),
    pos = m.vertProperties.slice(),
    faces = m.triVerts.slice()
  return { pos, faces, size: bounds({ pos }).size }
}
// Standard external involute pair. Backlash is shared by both flanks.
// Both gears have an even tooth count, so a half pitch phases the follower.
function wheel(mod, count, phase, x) {
  const module = 2,
    r = (module * count) / 2,
    base = r * Math.cos(Math.PI / 9),
    root = r - 1.25 * module,
    tip = r + module
  const roll = (rr) => {
    const t = Math.acos(Math.min(1, base / rr))
    return Math.tan(t) - t
  }
  const half = (rr) => Math.PI / (2 * count) - 0.08 / r + roll(r) - roll(rr)
  const outline = []
  for (let i = 0; i < count; i++) {
    const center = (i * 2 * Math.PI) / count + phase
    const put = (rho, a) => outline.push([rho * Math.cos(center + a), rho * Math.sin(center + a)])
    const start = Math.max(root, base)
    if (root < start) put(root, -half(start))
    for (let j = 0; j <= 7; j++) {
      const rr = start + ((tip - start) * j) / 7
      put(rr, -half(rr))
    }
    put(tip, 0)
    for (let j = 7; j >= 0; j--) {
      const rr = start + ((tip - start) * j) / 7
      put(rr, half(rr))
    }
    if (root < start) put(root, half(start))
    put(root, Math.PI / count)
  }
  const sec = new mod.CrossSection([outline])
  let solid = sec.extrude(7)
  sec.delete()
  for (let j = -1; j < 6; j++) {
    const a = (j * Math.PI) / 3
    const cut = mod.Manifold.cylinder(10, j < 0 ? 3 : r * 0.165, undefined, 36)
    const hole = cut.translate(j < 0 ? [0, 0, -1] : [r * 0.57 * Math.cos(a), r * 0.57 * Math.sin(a), -1])
    const next = solid.subtract(hole)
    solid.delete()
    solid = next
    cut.delete()
    hole.delete()
  }
  const moved = solid.translate([x, 0, 0])
  solid.delete()
  return moved
}
export function gears(mod) {
  return [wheel(mod, 16, 0, -32), wheel(mod, 32, Math.PI / 32, 16)]
}
function apart(a, b, margin) {
  return a.min.some((v, k) => v > b.max[k] + margin || b.min[k] > a.max[k] + margin)
}
export function checkPose(solids, state, angle, { distance = true, highlight = true, limit = 1 } = {}) {
  const mat = matrices(state, angle),
    bodies = solids.map((s, i) => s.transform(mat[i]))
  const boxes = bodies.map((b) => b.boundingBox()),
    hits = []
  let gap = limit,
    overlap = 0,
    closePair
  try {
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++) {
        if (apart(boxes[i], boxes[j], distance ? limit : 0)) continue
        const a = bodies[i],
          b = bodies[j]
        const cross = a.intersect(b)
        try {
          if (cross.status() !== 'NoError') throw Error('חישוב החפיפה נכשל')
          const volume = cross.isEmpty() ? 0 : cross.volume()
          if (volume > 1e-7) {
            overlap += volume
            gap = 0
            hits.push({
              i,
              j,
              volume,
              geometry: highlight && cross.numTri() <= MAX_FACES ? asGeometry(cross) : null,
            })
          } else if (distance && gap > 0) {
            const d = a.minGap(b, gap)
            if (d < gap) {
              gap = d
              closePair = [i, j]
            }
          }
        } finally {
          cross.delete()
        }
      }
    return { gap: distance && bodies.length > 1 ? gap : null, limit, overlap, hits, closePair, angle }
  } finally {
    bodies.forEach((b) => b.delete())
  }
}
export async function sweep(solids, meshes, state, stepCount, progress, cancelled) {
  const bound = rotationBound(meshes, state)
  if (bound) {
    const initial = checkPose(solids, state, 0)
    if (!initial.hits.length) return { bound, examined: 1, collision: false, stop: 0 }
  }
  for (let i = 0; i <= stepCount; i++) {
    if (cancelled()) return null
    const angle = (360 * i) / stepCount
    const check = checkPose(solids, state, angle, { distance: false, highlight: false })
    if (check.hits.length) return { examined: i + 1, collision: true, stop: angle }
    if (i % 4 === 0) {
      progress(i, stepCount)
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  return { examined: stepCount + 1, collision: false, stop: 360 }
}
// Hold the driver still. Search either side of the commanded follower phase
// for a flank collision within one tooth pitch, then refine first contact.
export function backlash(solids, state, angle) {
  const { driver, mate } = state
  if (mate < 0) throw Error('בחרו גוף מונע')
  const other = state.parts[mate],
    home = other.offset
  const matrix = matrices(state, angle)
  const bodies = [driver, mate].map((i) => solids[i].transform(matrix[i]))
  const pivot = other.pivot.map((n, i) => n + home[i])
  const contact = (turn) => {
    const pose = matrices(
      {
        driver: 0,
        mate: -1,
        axis: state.axis,
        parts: [{ pivot, offset: [0, 0, 0], angles: [0, 0, 0] }],
      },
      turn
    )[0]
    const moved = bodies[1].transform(pose)
    const common = bodies[0].intersect(moved)
    try {
      if (common.status() !== 'NoError') throw Error('חישוב המגע נכשל')
      return !common.isEmpty() && common.volume() > 1e-7
    } finally {
      common.delete()
      moved.delete()
    }
  }
  const side = (sign) => {
    const step = (sign * 360) / (state.b || 32) / 32
    for (let i = 1; i <= 32; i++) {
      let high = step * i
      if (!contact(high)) continue
      let low = high - step
      for (let j = 0; j < 9; j++) {
        const mid = (low + high) / 2
        if (contact(mid)) high = mid
        else low = mid
      }
      return Math.abs(low)
    }
    return null
  }
  try {
    if (contact(0)) return { overlap: true }
    return { positive: side(1), negative: side(-1) }
  } finally {
    bodies.forEach((b) => b.delete())
  }
}
