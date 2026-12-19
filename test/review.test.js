import test from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { buildModel, operationStream } from '../server/design.js'
import { inspect } from '../server/inspect.js'
import { views } from '../server/views.js'

const plate = {
  shape: 'box',
  op: 'add',
  size: [50, 20, 4],
  label: 'Base {1} "50 × 20"',
  center: [0, 0, 2],
  rotate: [0, 0, 0],
}
const hole = { ...plate, shape: 'cylinder', op: 'cut', size: [6, 6, 8], label: 'Ø6 through' }
const plan = { title: 'Plate with "hole" }', count: 1, operations: [plate], reply: 'test' }
const signal = new AbortController().signal
const edit = {
  decision: 'refine',
  note: 'The opening is missing',
  reply: 'Still solid',
  edits: [{ index: 1, remove: 0, insert: [hole] }],
}
const accept = { decision: 'accept', note: 'The opening is visible', reply: 'Finished', edits: [] }
const build = async (plan) => {
  const solid = await buildModel(plan, signal, () => {})
  solid.sheet = views(solid.bytes)
  return solid
}
test('only complete operations are streamed across arbitrary JSON boundaries', () => {
  const ops = []
  const feed = operationStream((...args) => ops.push(args))
  const text = JSON.stringify({ ...plan, count: 2, operations: [plate, hole] })
  const i = text.indexOf('},{')
  for (const c of text.slice(0, i)) feed(c)
  assert.equal(ops.length, 0)
  feed('}')
  assert.deepEqual(ops, [[plate, 2, plan.title]])
  feed(text.slice(i + 1))
  assert.deepEqual(ops[1], [hole, 2, plan.title])
})

test('each visual pass renders actual STL pixels and final reply describes the reviewed mesh', async () => {
  const stages = []
  const result = await inspect(plan, {
    build,
    signal,
    update: (p) => stages.push(p.stage),
    review: async ({ pass, measured }, built) => {
      assert.deepEqual(measured.mm, [50, 20, 4])
      const png = built.sheet
      assert.equal(png.subarray(1, 4).toString(), 'PNG')
      assert.equal(png.readUInt32BE(16), 768)
      const data = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))
      const color = (x, y) => data[y * (1 + 768 * 3) + 1 + x * 3]
      for (const [x, y] of [
        [0, 0],
        [384, 0],
        [0, 384],
        [384, 384],
      ])
        assert.notEqual(color(x + 124, y + 188), 35)
      // Only the second STL has a through hole in the center of its top view.
      assert.equal(color(192, 572) === 35, pass === 2)
      return pass === 1 ? edit : accept
    },
  })
  assert.deepEqual(stages, ['reviewing', 'refining', 'reviewing'])
  assert.equal(result.accepted, true)
  assert.equal(result.plan.count, 2)
  assert.equal(result.plan.reply, 'Finished')
  assert.equal(result.sheets.length, 2)
  assert.deepEqual(result.sheets[1].png, views(result.built.bytes))
  assert.notDeepEqual(result.sheets[0].png, result.sheets[1].png)
  assert.equal(plan.operations.length, 1)
})
test('a broken solid is sent for repair, never accepted without a render', async () => {
  const result = await inspect(
    { ...plan, operations: [plate, { ...hole, center: [100, 0, 2] }] },
    {
      build,
      signal,
      update: () => {},
      review: async ({ failure }, built) => {
        if (!failure) {
          assert.ok(built.sheet)
          return accept
        }
        assert.match(failure.error, /misses/)
        assert.equal(failure.completedOperations, 1)
        assert.equal(built, undefined)
        return { ...edit, edits: [{ index: 1, remove: 1, insert: [hole] }] }
      },
    }
  )
  assert.equal(result.reports.length, 1)
  assert.equal(result.reports[0].pass, 2)
})
test('bounded review keeps last inspected draft when more effort is needed', async () => {
  const seen = []
  const result = await inspect(plan, {
    signal,
    update: () => {},
    build: async (p) => ({ sheet: Buffer.from('stub'), count: p.count }),
    review: async ({ canEdit }) => {
      seen.push(canEdit)
      return edit
    },
  })
  assert.deepEqual(seen, [true, true, false])
  assert.equal(result.accepted, false)
  assert.equal(result.plan.count, 3)
  assert.equal(result.built.count, 3)
  assert.equal(result.reports.length, 3)
})
test('invalid edits and cancelled reviews cannot publish unchecked geometry', async () => {
  const ctrl = new AbortController()
  const opts = { signal: ctrl.signal, build: async () => ({ sheet: Buffer.alloc(2) }), update: () => {} }
  const draft = await inspect(plan, {
    ...opts,
    review: async () => ({ ...edit, edits: [{ index: 99, remove: 1, insert: [] }] }),
  })
  assert.equal(draft.accepted, false)
  assert.equal(draft.plan.count, 1)
  await assert.rejects(
    inspect(plan, {
      ...opts,
      review: async () => {
        ctrl.abort()
        return accept
      },
    }),
    /abort/i
  )
})
