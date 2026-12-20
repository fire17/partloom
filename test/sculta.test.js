import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildModel } from '../server/design.js'
import { inspectBase } from '../server/base.js'
import { checkTravel } from '../server/travel.js'
import { scultaExamples } from '../shared/sculta-examples.js'
import { scan, contours, cutPlane } from '../shared/sections.js'
import { parseSTL } from '../shared/geometry.js'

const build = (plan) => buildModel(plan, AbortSignal.timeout(20000), () => {})
const block = (code) => ({ label: 'CAD', code })
const fixture = () => readFileSync('samples/test-20x3-hole5.stl')

test('strict Pipe keeps authored transforms, indexes STL and checks final through bores', async () => {
  const result = await build({
    operations: [
      block('add(sculta("box(50,24,6) | bevel(vertical,3,4) | move(0,0,3)"))'),
      block(
        'const tool=sculta("cyl(2.2,10,segs=64)"); for(const x of [-17,17])cut(tool,[x,0,3]); probe("bore",[17,0,-1],[17,0,10],0)'
      ),
    ],
  })
  assert.deepEqual(result.size, [50, 24, 6])
  const { sculta, probes } = result.metrics
  assert.equal(sculta.instances, 3)
  assert.equal(sculta.unique, 2)
  assert.deepEqual(
    sculta.bores.map((x) => x.diameter),
    [4.4, 4.4]
  )
  assert(probes[0].pass)
  const cut = cutPlane(parseSTL(result.bytes), 2, 3)
  assert.equal(contours(cut).length, 3)
  assert.deepEqual(
    scan(cut, false, 0)
      .filter((s) => !s.material)
      .map((s) => +s.width.toFixed(2)),
    [4.4, 4.4]
  )
})
test('classic base, named Sculta features and ordinary cuts combine without re-centering', async () => {
  const result = await build({
    baseBytes: fixture(),
    operations: [
      block('add(base())'),
      block('add(sculta("hub=pipe(6,2.5,3,segs=64) | move(0,0,4)\\nother=box(1,1,1)","hub"))'),
      block('cut(cylinder(3,12)); probe("through",[0,0,-1],[0,0,12],0)'),
    ],
  })
  assert.deepEqual(result.size, [20, 20, 5.5])
  assert(result.metrics.probes[0].pass)
  assert.equal(result.metrics.sculta.features[0].name, 'hub')
})
test('Sculta refuses ambiguous scenes, unit changes, external assets and invalid syntax, then recovers', async () => {
  for (const pipe of [
    'a=box(3,4,5)\\nb=box(1,1,1)',
    'units("in")\\nbox(3,4,5)',
    'load("file.stl")',
    'pretend(3)',
  ]) {
    await assert.rejects(
      build({ operations: [block('add(sculta(' + JSON.stringify(pipe) + '))')] }),
      (e) => e.geometry && e.index === 0 && /Sculta/.test(e.message)
    )
  }
  const classic = await build({ operations: [block('add(box(10,4,5))')] })
  assert.deepEqual(classic.size, [10, 4, 5])
  assert.equal(classic.metrics.sculta, undefined)
})
test('gear demo keeps both moving bodies apart in all five samples', async () => {
  const plan = scultaExamples[0],
    initial = await build(plan)
  assert.deepEqual(initial.metrics.mechanism.teeth, [18, 36])
  const travel = await checkTravel(plan, initial, {
    build: buildModel,
    signal: AbortSignal.timeout(30000),
    update: () => {},
    pass: 1,
  })
  assert(travel.ok, JSON.stringify(travel))
  assert.equal(travel.samples.length, 5)
})
test('Sculta shell and grip remain editable and measurable', async () => {
  const housing = await build({ ...scultaExamples[1], values: { width: 110, wall: 2.4 } })
  assert.deepEqual(housing.size, [110, 58, 24])
  assert(housing.metrics.probes.every((p) => p.pass))
  assert.equal(housing.metrics.sculta.unique, 3)
  const screw = await build({ ...scultaExamples[2], values: { turns: 10, pitch: 2.5 } })
  assert.equal(screw.size[2], 33.5)
})
test('fluted vase passes strict checks on the final neck joint and exports to 3MF', async () => {
  const vase = await build(scultaExamples[3])
  assert.deepEqual(vase.size, [76, 44, 95])
  assert(vase.metrics.sculta.strict)
  assert(vase.metrics.probes.every((p) => p.pass))
  const { bytes } = await inspectBase(vase.bytes, AbortSignal.timeout(15000), { exportFormat: '3mf' })
  assert.equal(Buffer.from(bytes).subarray(0, 2).toString(), 'PK')
})
test('Bézier handle maintains both countersunk openings and grip across the adjustment range', async () => {
  for (const [holePitch, archHeight, gripRadius] of [
    [80, 38, 6],
    [160, 26, 5],
  ]) {
    const handle = await build({ ...scultaExamples[4], values: { holePitch, archHeight, gripRadius } })
    assert.equal(handle.size[0], holePitch + 15)
    assert.equal(handle.metrics.probes.length, 3)
    assert(handle.metrics.probes.every((p) => p.pass))
  }
})
test('Sculta exports use the final mesh in mm', async () => {
  for (const format of ['3mf', 'glb', 'svg']) {
    const { bytes } = await inspectBase(fixture(), AbortSignal.timeout(15000), { exportFormat: format })
    const data = Buffer.from(bytes)
    if (format === '3mf') {
      assert.equal(data.subarray(0, 2).toString(), 'PK')
      assert.match(data.toString(), /unit="millimeter"/)
    } else if (format === 'glb') assert.equal(data.subarray(0, 4).toString(), 'glTF')
    else assert.match(data.toString(), /^<svg/)
  }
})
