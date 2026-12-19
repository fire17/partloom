import assert from 'node:assert/strict'
import test from 'node:test'
import ManifoldModule from 'manifold-3d'
import { buildModel } from '../server/design.js'
import { gauge } from '../shared/gauge.js'
import { parseSTL } from '../shared/geometry.js'

const mod = await ManifoldModule()
mod.setup()

// Numerical tolerance on the exported STL. Actual printer tolerances vary.
function near(actual, expected) {
  assert(Math.abs(actual - expected) < 0.001, `${actual} mm, expected ${expected} mm`)
}

const variants = {
  default: {},
  compact: { width: 24, thickness: 11, cornerRadius: 5, firstGap: 0, gapStep: 0.05 },
  wide: { width: 75, thickness: 34, cornerRadius: 0.5, firstGap: 0.6, gapStep: 0.4 },
  custom: { width: 37.3, thickness: 14.2, cornerRadius: 2.7, firstGap: 0.2, gapStep: 0.25 },
}

for (const [name, values] of Object.entries(variants)) {
  test(`Remote gauge | ${name} — three graduated openings, offset corners and tactile marks`, async () => {
    const built = await buildModel({ ...gauge, values }, AbortSignal.timeout(15000), () => {})
    assert.equal(built.metrics.cameras.length, 2)
    assert.equal(built.metrics.probes.length, 8)
    for (const p of built.metrics.probes) assert(p.pass, p.label)
    assert(built.triangles < 5000)
    assert(built.volume < 7000)

    const { width, thickness, cornerRadius, firstGap, gapStep } = {
      width: 43,
      thickness: 17,
      cornerRadius: 3.5,
      firstGap: 0.15,
      gapStep: 0.15,
      ...values,
    }
    const pitch = thickness + 2 * (firstGap + gapStep) + 3.2
    const { pos, faces, size } = parseSTL(built.bytes)
    near(size[0], 3 * thickness + 6 * firstGap + 8 * gapStep + 13.6)
    near(size[1], width + 2 * (firstGap + 2 * gapStep) + 7.2)
    near(size[2], 3.2)

    // Rejoin duplicate STL vertices, then measure the actual delivered mesh.
    const mesh = new mod.Mesh({ numProp: 3, vertProperties: pos, triVerts: faces })
    const solid = new mod.Manifold(mesh.merge())
    const parts = solid.decompose()
    try {
      assert.equal(parts.length, 1)
      assert.equal(solid.genus(), 3)
      const front = -size[1] / 2 + 0.65
      const marks = solid.rayCast([-100, front, 1.6], [100, front, 1.6])
      assert.equal(marks.length, 14) // Two frame edges plus two edges per notch.
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * pitch
        const c = firstGap + i * gapStep
        const n = marks.filter((hit) => Math.abs(hit.position[0] - x) < 6)
        assert.equal(n.length, 2 * (i + 1))
        assert.equal(solid.rayCast([x, 0, -1], [x, 0, 5]).length, 0)
        for (const sign of [-1, 1]) {
          const origin = [x, 0, 1.6]
          const across = solid.rayCast(origin, [x + sign * 40, 0, 1.6])[0]
          const along = solid.rayCast(origin, [x, sign * 80, 1.6])[0]
          near(across.position[0], x + sign * (thickness / 2 + c))
          near(along.position[1], sign * (width / 2 + c))
        }
        // Both entries flare by 0.35 mm at 45° before the straight section.
        for (const z of [0.1, 3.1]) {
          const edge = solid.rayCast([x, 0, z], [x + 40, 0, z])[0]
          near(edge.position[0], x + thickness / 2 + c + 0.25)
        }
        // Offsetting a rounded profile grows its radius, keeping its arc center fixed.
        const cx = x + thickness / 2 - cornerRadius
        const cy = width / 2 - cornerRadius
        const diagonal = solid.rayCast([cx, cy, 1.6], [cx + 10, cy + 10, 1.6])[0]
        near(diagonal.distance * Math.sqrt(200), cornerRadius + c)
      }
    } finally {
      for (const part of parts) part.delete()
      solid.delete()
    }
  })
}
