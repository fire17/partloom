// Absolute coordinates in millimetres. A half-open convention on both
// intersections counts a vertex on the plane only once on a crossing edge.
export const planeAxes = [
  [1, 2],
  [0, 2],
  [0, 1],
]
export function cutPlane({ pos, faces }, axis, at) {
  const [u, v] = planeAxes[axis]
  const edges = []
  let start
  function cross(a, b) {
    if (pos[a + axis] <= at === pos[b + axis] <= at) return
    if (pos[a + axis] > at) {
      const t = a
      a = b
      b = t
    }
    const t = (at - pos[a + axis]) / (pos[b + axis] - pos[a + axis])
    const x = pos[a + u] + t * (pos[b + u] - pos[a + u])
    const y = pos[a + v] + t * (pos[b + v] - pos[a + v])
    if (!start) start = [x, y]
    else if (Math.abs(x - start[0]) + Math.abs(y - start[1]) > 1e-9) edges.push([...start, x, y])
  }
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      c = faces[i + 2] * 3
    if (pos[a + axis] <= at === pos[b + axis] <= at && pos[b + axis] <= at === pos[c + axis] <= at)
      continue
    start = null
    cross(a, b)
    cross(b, c)
    cross(c, a)
  }
  return edges
}

// Join unoriented triangles for an even-odd fill. Leave suspect contours
// unfilled and disable the solid/void classification on open sections.
export function contours(edges) {
  const adj = new Map(),
    links = []
  function add(k, i) {
    if (!adj.has(k)) adj.set(k, [])
    adj.get(k).push(i)
  }
  for (let i = 0; i < edges.length; i++) {
    const [x, y, a, b] = edges[i]
    // Merge numeric noise only for connectivity. All distance calculations
    // still use the unsnapped segment coordinates.
    const p = Math.round(x * 1e7) + ',' + Math.round(y * 1e7),
      q = Math.round(a * 1e7) + ',' + Math.round(b * 1e7)
    links.push([p, q])
    add(p, i)
    add(q, i)
  }
  if ([...adj.values()].some((list) => list.length % 2)) return null
  const used = new Uint8Array(edges.length),
    loops = []
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue
    const loop = []
    let n = i,
      point = links[i][0]
    while (n !== undefined) {
      const dir = links[n][0] === point ? 0 : 1
      loop.push([edges[n][2 * dir], edges[n][2 * dir + 1]])
      used[n] = 1
      point = links[n][1 - dir]
      const row = adj.get(point)
      while (row.length && used[row.at(-1)]) row.pop()
      n = row.pop()
    }
    if (point !== links[i][0]) return null
    loops.push(loop)
  }
  return loops
}
export function scan(edges, vertical, offset) {
  const x = vertical ? 1 : 0,
    y = 1 - x,
    points = []
  for (const e of edges) {
    if (e[y] <= offset === e[y + 2] <= offset) continue
    points.push(e[x] + ((offset - e[y]) * (e[x + 2] - e[x])) / (e[y + 2] - e[y]))
  }
  points.sort((a, b) => a - b)
  if (points.length % 2) return null
  const spans = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    if (b - a > 1e-7) spans.push({ a, b, width: b - a, material: i % 2 === 1 })
  }
  return spans
}
export function snap(edges, [x, y], radius) {
  let best = [x, y],
    min = radius ** 2
  for (const [a, b, c, d] of edges) {
    const dx = c - a,
      dy = d - b
    const t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)))
    const u = a + t * dx,
      v = b + t * dy,
      dist = (u - x) ** 2 + (v - y) ** 2
    if (dist < min) {
      best = [u, v]
      min = dist
    }
  }
  return best
}
