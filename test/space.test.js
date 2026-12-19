import test from 'node:test'
import assert from 'node:assert/strict'
import { basis, dot, projection, resolvePlane, zoomAt } from '../web/space.js'
import { home, render } from '../web/render.js'
import { generate } from '../shared/geometry.js'
import { defaults, modelById } from '../shared/models.js'
const disk = generate('test', defaults(modelById('test')))
test('orbit holds scale and zoom pins the point under both fingers', () => {
  const v = home(),
    a = projection(disk, v, 800, 600)
  v.tilt = 0
  v.yaw = 2
  assert.equal(projection(disk, v, 800, 600).scale, a.scale)
  zoomAt(v, 50, 0.1, 0.2, -0.15, 0.3)
  assert.ok(Math.abs(v.x + 0.1 * 50 + 0.15) < 1e-9)
  assert.ok(Math.abs(v.y + 0.2 * 50 - 0.3) < 1e-9)
  zoomAt(v, 0.0001)
  assert.equal(v.zoom, 0.005)
})
test('view-aligned section is fixed in the object after an orbit and follows the model scale', () => {
  const normal = basis(1.02, -0.5)[2],
    p = { normal, fraction: 0.24 }
  const { eq, origin, edges } = resolvePlane(p, disk.size)
  assert.ok(Math.abs(dot(eq, origin) + eq[3]) < 1e-6)
  for (const e of edges) assert.ok(Math.abs(dot(normal, e)) < 1e-6)
  assert.ok(
    Math.abs(
      resolvePlane(
        { ...p, flip: true },
        disk.size.map((n) => n * 2)
      ).eq[3] +
        2 * eq[3]
    ) < 1e-6
  )
})
test('software fallback clips through triangles on all enabled planes without modifying the input', () => {
  const v = { ...home(), tilt: Math.PI / 2, yaw: 0, grid: false }
  const clone = disk.pos.slice()
  const half = (normal, flip = false) => resolvePlane({ normal, flip, fraction: 0.5 }, disk.size)
  for (const xray of [true, false])
    for (const flip of [true, false]) {
      const f = projection(disk, v, 280, 280)
      const out = render(
        { width: 280, height: 280 },
        disk,
        '#ff9955',
        { ...v, xray, cuts: [half([1, 0, 0], flip), half([0, 1, 0])] },
        false,
        false,
        f
      )
      let count = 0
      for (let y = 0; y < out.height; y++)
        for (let x = 0; x < out.width; x++) {
          if (!out.data[(y * out.width + x) * 4 + 3]) continue
          assert.equal(x + out.left >= 140, flip)
          assert.ok(y + out.top >= 140)
          count++
        }
      assert.ok(count > 5800)
    }
  assert.deepEqual(disk.pos, clone)
})
