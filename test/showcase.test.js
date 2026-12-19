import assert from 'node:assert/strict'
import test from 'node:test'
import { buildModel } from '../server/design.js'
import { parseSTL } from '../shared/geometry.js'
import { showcases } from '../shared/showcase.js'

// Reconstruct adjacency from the actual delivered Float32 STL. A successful
// boolean build alone cannot detect collapsed edges after coordinate rounding.
function topology({ pos, size }) {
  const vertices = new Map(),
    edges = new Map()
  let peaks = 0
  const vertex = (i) => {
    const key = pos[i] + ',' + pos[i + 1] + ',' + pos[i + 2]
    if (!vertices.has(key)) {
      if (size[2] - pos[i + 2] < 0.0001) peaks++
      vertices.set(key, vertices.size)
    }
    return vertices.get(key)
  }
  function edge(a, b) {
    assert.notEqual(a, b, 'collapsed edge')
    const key = a * pos.length + b
    assert(!edges.has(key), 'duplicate directed edge')
    edges.set(key, b * pos.length + a)
  }
  for (let i = 0; i < pos.length; i += 9) {
    const a = vertex(i),
      b = vertex(i + 3),
      c = vertex(i + 6)
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  for (const inverse of edges.values()) assert(edges.has(inverse), 'unpaired edge')
  const euler = vertices.size - edges.size / 2 + pos.length / 9
  return { peaks, holes: 1 - euler / 2 }
}

async function build(example, values = {}) {
  const built = await buildModel({ ...example, values }, AbortSignal.timeout(30000), () => {})
  const mesh = parseSTL(built.bytes)
  assert.equal(mesh.pos.length / 9, built.triangles)
  assert(built.triangles > 10000 && built.triangles <= 80000, 'showcase should fit live preview budget')
  assert(built.volume > 0)
  const params = Object.fromEntries(built.params.map(({ name, value }) => [name, value]))
  for (const [k, v] of Object.entries(values)) assert.equal(params[k], v)
  return { params, size: mesh.size, ...topology(mesh) }
}
const [lantern, tug, vase] = showcases

test('Lantern | six rows of distinct through openings follow the selected petal count', async () => {
  for (const values of [
    {},
    { petals: 16, twist: -32, height: 110, radius: 54, aperture: 0.52, wall: 3 },
  ]) {
    const { holes, size, params } = await build(lantern, values)
    assert.equal(size[2], params.height)
    assert.equal(holes, 6 * params.petals)
  }
})

test('Harbor tug | length rescales the full hull and fenders can be added in pairs', async () => {
  const base = await build(tug)
  const edited = await build(tug, {
    length: 100,
    portRadius: 2,
    fenders: 4,
    bridgeHeight: 12,
    stackHeight: 22,
  })
  for (const { size, params } of [base, edited]) assert(Math.abs(size[0] - params.length) < 0.001)
  assert(edited.holes > base.holes)
  assert(edited.size[2] < base.size[2])
})

test('Flower vase | petals change both edges of the rim, preserving a closed shell and height', async () => {
  for (const values of [{}, { petals: 9, twist: -90, height: 195, wave: 9 }]) {
    const { holes, peaks, size, params } = await build(vase, values)
    assert.equal(size[2], params.height)
    assert.equal(peaks, 2 * params.petals)
    assert.equal(holes, 0)
  }
})
