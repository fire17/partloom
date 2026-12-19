import test from 'node:test'
import assert from 'node:assert/strict'
import { buildModel, patchProgram } from '../server/design.js'
import { inspect } from '../server/inspect.js'
import { validatedProgram, programOf } from '../server/program.js'
import { views } from '../server/views.js'

const plan = (...blocks) =>
  validatedProgram({ operations: blocks.map((code, i) => ({ label: 'feature ' + i, code })) })
const build = async (program) => buildModel(program, AbortSignal.timeout(15000), () => {})
const disk = plan(
  'const R=param("radius",24,20,34,1); const H=6; add(cylinder(R,H),[0,0,H/2])',
  'ring(12,a=>cut(cylinder(1.5,H+3),[(R-5)*cos(a),(R-5)*sin(a),3]))',
  'probe("floor",[0,0,-5],[0,0,10],H); probe("hole",[R-5,0,-5],[R-5,0,10],0); detail("port",-45,75,2,.2)'
)
test('one block can pattern a dozen cuts, with shared variables, exact probes and detail views', async () => {
  const solid = await build({ ...disk, values: { radius: 28 } })
  assert.deepEqual(solid.size, [56, 56, 6])
  assert.equal(solid.params[0].value, 28)
  assert.equal(solid.instances, 13)
  assert.equal(solid.metrics.throughPaths, 12)
  assert.deepEqual(
    solid.metrics.probes.map((p) => [p.materialMm, p.pass]),
    [
      [6, true],
      [0, true],
    ]
  )
  const sheet = views(solid.bytes, solid.metrics.cameras)
  assert.equal(sheet.readUInt32BE(20), 1152)
  const resized = patchProgram(
    { ...disk, params: solid.params },
    { title: 'Resize', set: [{ name: 'radius', value: 22 }], edits: [], reply: '' }
  )
  assert.deepEqual(resized.operations, disk.operations)
  assert.equal((await build(resized)).size[0], 44)
  assert.throws(
    () => patchProgram(disk, { set: [{ name: 'garbage', value: 1 }], edits: [] }),
    /Unknown control/
  )
})
test('geometry vetoes a visual acceptance if a bore is obstructed', async () => {
  const plate = plan('add(box(30,24,6,2),[0,0,3]);probe("missing bore",[1,0,-1],[1,0,8],0)')
  const s = await build(plate)
  const result = await inspect(plate, {
    signal: new AbortController().signal,
    build: () => ({ ...s, sheet: views(s.bytes) }),
    review: async () => ({ note: 'Looks fine', decision: 'accept', reply: 'OK', edits: [] }),
    update: () => {},
  })
  assert.equal(result.accepted, false)
  assert.equal(s.metrics.probes[0].pass, false)
  assert.match(result.reports[0].note, /missing bore/)
})
test('freeform surfaces, station loft, tapering curve sweep and twisted profile build', async () => {
  const shapes = [
    'add(skin((t,a)=>[10*cos(a)+t,12*sin(a),30*t],30,60))',
    'add(loft([[0,12,7],[14,6,5,0,2,22],[30,6,6]]))',
    'add(sweep(bezier([0,0,0],[0,0,12],[18,0,12],[18,0,0]),t=>1+t))',
    'add(extrude([[-4,-2],[4,-2],[4,2],[-4,2]],12,90,0.7))',
  ]
  for (const code of shapes) assert((await build(plan(code))).volume > 0)
})
test('old design plans preserve dimensions and placement when converted to editable blocks', async () => {
  const old = {
    operations: [
      { op: 'add', shape: 'box', label: 'box', center: [0, 0, 3], rotate: [0, 0, 0], size: [34, 22, 6] },
      {
        op: 'cut',
        shape: 'cylinder',
        label: 'cut',
        center: [2, 2, 3],
        rotate: [0, 0, 0],
        size: [4, 4, 9],
      },
    ],
  }
  const a = await build(old),
    b = await build(programOf(old))
  assert.deepEqual(a.bytes, b.bytes)
})
test('guest executes without host bindings and rejects malformed controls, ranges and unbounded work', async () => {
  await build(
    plan(
      'if(typeof process!=="undefined"||typeof require!=="undefined"||typeof fetch!=="undefined")throw Error("Host visible");add(box(1,1,1))'
    )
  )
  assert.throws(() => validatedProgram({ ...disk, values: { radius: '5' } }), /parameter/)
  await assert.rejects(build({ ...disk, values: { radius: 90 } }), /Invalid parameter/)
  await assert.rejects(build(plan('throw null')), /Invalid formula/)
  await assert.rejects(build(plan('for(let i=0;i<513;i++) add(sphere(1))')), /Too many/)
  await assert.rejects(build(plan('add(sphere(3));detail("too close",0,1,99)')), /Invalid dimension/)
  await assert.rejects(build(plan('while(true){}')), /interrupted|time limit/)
})

test('disconnected features return a bounding box to locate the error for the next pass', async () => {
  await assert.rejects(
    build(plan('add(box(12,12,12));add(box(4,4,4),[30,0,10])')),
    /Separate bounds XYZ mm \[28,-2,8\]\.\.\[32,2,12\]/
  )
})
