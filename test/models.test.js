import test from 'node:test'
import assert from 'node:assert/strict'
import { models, modelById, defaults, interpret } from '../shared/models.js'
import { generate, parseSTL, stl, bounds } from '../shared/geometry.js'
import { suggest } from '../server/ai.js'
for (const m of models)
  test(m.id + ' | closed, consistently oriented, positive volume, STL round trip', () => {
    const mesh = generate(m.id, defaults(m)),
      { pos: v, faces: f } = mesh
    const edges = new Set()
    let volume = 0
    for (let i = 0; i < f.length; i += 3) {
      const a = f[i] * 3,
        b = f[i + 1] * 3,
        c = f[i + 2] * 3
      const x = v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]
      const y = v[b + 2] * v[c] - v[b] * v[c + 2]
      const z = v[b] * v[c + 1] - v[b + 1] * v[c]
      volume += (v[a] * x + v[a + 1] * y + v[a + 2] * z) / 6
      for (const [j, k] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const e = j * v.length + k,
          inverse = k * v.length + j
        assert(!edges.has(e))
        if (!edges.delete(inverse)) edges.add(e)
      }
    }
    assert.equal(edges.size, 0)
    assert(volume > 0)
    assert.equal(bounds(mesh).lo[2], 0)
    const read = parseSTL(stl(mesh))
    assert.deepEqual(read.size, mesh.size)
    if (m.id === 'test') {
      assert.deepEqual(read.size, [20, 20, 3])
      assert(Math.abs(volume - 3 * Math.PI * (100 - 6.25)) < 0.4)
      assert(Math.abs(Math.hypot(v[0], v[1]) - 10) < 0.0001)
    }
  })
test('invalid dimensions and invalid STL input are rejected', () => {
  assert.throws(() => generate('test', { h: 2, d: 20, hole: 19 }))
  assert.throws(() => generate('vase', { h: 440, d: 90, twist: 20, ribs: 10 }))
  assert.throws(() => parseSTL(new Uint8Array(84)))
  const buf = stl(generate('test', defaults(modelById('test'))))
  new DataView(buf.buffer).setFloat32(96, NaN, true)
  assert.throws(() => parseSTL(buf))
})
test('Hebrew text chooses templates and supports explicit mm/cm fields', () => {
  const proposal = interpret('אגרטל בגובה 12 ס״מ בקוטר 84 בצבע כחול')
  assert.equal(proposal.p.h, 120)
  assert.equal(proposal.p.d, 84)
  assert.equal(proposal.color, 4)
  assert.equal(interpret('כיסוי לכרית אוויר'), null)
  assert.equal(interpret('כיסוי בגובה 560'), null)
  assert.equal(interpret('דגם מטוס לפי התמונה'), null)
  assert.equal(interpret('בדיקת חלק עבור Toyota Corolla 2020 — כיסוי'), null)
  assert.equal(interpret('דיסק בקוטר 22.45 עם חור 4.8').p.hole, 4.8)
  assert.equal(interpret('דיסק בקוטר 22.45 עם חור 4.8').p.d, 22.45)
  assert.equal(interpret('גלגל שיניים עם שיניים 21.5'), null)
})
test('mocked structured model reply cannot choose arbitrary fields or exceed limits', async () => {
  const fake = (value) => async (_, req) => {
    const body = JSON.parse(req.body)
    assert.equal(body.store, false)
    assert.match(body.input[0].content[1].image_url, /data:image\/png;base64,/)
    return Response.json({
      status: 'completed',
      output: [
        {
          content: [
            {
              type: 'output_text',
              text: JSON.stringify({
                message: 'draft',
                template: 'vase',
                fields: [
                  { key: 'h', value },
                  { key: 'code', value: 1 },
                ],
              }),
            },
          ],
        },
      ],
    })
  }
  const files = [{ mime: 'image/png', data: Buffer.from('mock') }]
  const { draft } = await suggest('test', files, fake(155))
  assert.equal(draft.p.h, 155)
  assert(!('code' in draft.p))
  await assert.rejects(suggest('test', files, fake(400)))
})
