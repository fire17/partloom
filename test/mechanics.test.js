import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'manifold-3d'
import { buildModel } from '../server/design.js'
import { validatedProgram } from '../server/program.js'
import { parseSTL, stl } from '../shared/geometry.js'
import {
  advance,
  matrices,
  joinMeshes,
  transformMesh,
  bodyConfig,
  rotationBound,
} from '../shared/motion.js'
import { gears, checkPose, backlash, asGeometry, split, sweep } from '../shared/mechanics.js'
import { cadBlob } from '../shared/cad-export.js'
const mod = await Module()
mod.setup()
const build = (...operations) =>
  buildModel(
    validatedProgram({ operations: operations.map((code, i) => ({ code, label: 'Part ' + i })) }),
    AbortSignal.timeout(15000),
    () => {}
  )
const disk = 'add(cylinder(20,4),[0,0,2]); cut(cylinder(6,10),[0,0,2])'
const shaft = 'add(cylinder(5.5,7),[0,0,3.5])'
function config(solids, mate = -1) {
  const meshes = solids.map(asGeometry)
  const state = {
    parts: meshes.map((m, i) => bodyConfig(m, 'body ' + i)),
    driver: 0,
    axis: 2,
    mate,
    ratio: 0.5,
  }
  return { meshes, state }
}
const scan = (solids, meshes, state) =>
  sweep(
    solids,
    meshes,
    state,
    96,
    () => {},
    () => false
  )
test('released pin and hub retain two shells across CAD, the angular bound and an intentional interference', async () => {
  const part = await build(disk, shaft + ';mechanism(2,"Z")')
  assert.deepEqual(part.metrics.mechanism, { bodies: 2, axis: 'Z' })
  assert(Math.abs(part.metrics.staticGap.mm - 0.5) < 0.002)
  assert.equal(part.metrics.staticGap.atLeast, false)
  const source = parseSTL(part.bytes)
  const saved = source.pos.slice()
  const solids = split(mod, source)
  assert.equal(solids.length, 2)
  const { meshes, state } = config(solids)
  const proof = await scan(solids, meshes, state)
  assert(!proof.collision && proof.bound > 0.45 && proof.bound <= 0.5)
  for (const angle of [0, 20, 75, 130, 230]) {
    const result = checkPose(solids, state, angle)
    assert.equal(result.overlap, 0)
    assert(result.gap > 0.45 && result.gap < 0.51)
  }
  const step = await cadBlob([source], 'step').text()
  assert.equal((step.match(/=FACETED_BREP\(/g) || []).length, 2)
  assert.equal((step.match(/=FACE_SURFACE\(/g) || []).length, part.triangles)
  assert(step.endsWith('END-ISO-10303-21;\n'))
  assert.match(await cadBlob(meshes, 'scad').text(), /module part_2/)
  assert.deepEqual(source.pos, saved)
  assert.equal(
    parseSTL(stl(joinMeshes(matrices(state, 30).map((m, i) => transformMesh(meshes[i], m))))).faces
      .length,
    source.faces.length
  )
  state.parts[0].offset[0] = 1
  assert.equal(rotationBound(meshes, state), null)
  assert((await scan(solids, meshes, state)).collision)
  assert(checkPose(solids, state, 20).hits[0].geometry.faces.length > 0)
  solids.forEach((s) => s.delete())
})
test('new multi-body declaration is opt-in and fused or invalid mechanisms fail', async () => {
  await assert.rejects(build(disk, shaft), /connected solid/)
  await assert.rejects(build(disk, 'add(cylinder(7,7),[0,0,3.5]);mechanism(2)'), /independent closed/)
  await assert.rejects(build(disk + ';mechanism(3,"Q")'), /mechanism/)
  await assert.rejects(build(disk + ';mechanism(2,"Z",[16,-2])'), /tooth count/)
  const part = await build(disk, shaft + ';mechanism(2,"Y",[16,32])')
  assert.deepEqual(part.metrics.mechanism, { bodies: 2, axis: 'Y', teeth: [16, 32] })
})
test('gear flanks limit backlash on both sides and spinning at a wrong ratio collides', async () => {
  const solids = gears(mod)
  const { meshes, state } = config(solids, 1)
  const { negative, positive } = backlash(solids, state, 0)
  assert(negative > 0.1 && negative < 1 && positive > 0.1 && positive < 1)
  assert(!(await scan(solids, meshes, state)).collision)
  state.ratio = 1
  assert((await scan(solids, meshes, state)).collision)
  state.parts[1].offset[0] = 10
  assert.equal(backlash(solids, state, 0).positive, null)
  state.parts[1].offset[0] = -1
  assert(backlash(solids, state, 0).overlap)
  solids.forEach((s) => s.delete())
})
test('an open triangle cannot be exported as a closed STEP solid', () => {
  const mesh = { pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), faces: new Uint32Array([0, 1, 2]) }
  assert.throws(() => cadBlob([mesh], 'step'), /OpenSCAD/)
  assert(cadBlob([mesh], 'scad').size > 0)
})
test('viscous coast integrates the same angle across refresh rates and direction', () => {
  assert.equal(advance(0, 60, 0, 1).angle, 360)
  for (const v of [60, -60]) {
    let k = { angle: 0, rpm: v }
    for (let i = 0; i < 120; i++) k = advance(k.angle, k.rpm, 0.35, 1 / 120)
    const continuous = advance(0, v, 0.35, 1)
    assert(Math.abs(continuous.angle - k.angle) < 1e-7)
    assert(Math.abs(continuous.rpm - k.rpm) < 1e-7)
    assert(Math.abs(k.rpm) < 60)
  }
})

test('motion control rebuilds each pose and catches a jam halfway between clear endpoints', async () => {
  const { checkTravel } = await import('../server/travel.js')
  const signal = AbortSignal.timeout(20000)
  const run = async (y) => {
    const plan = validatedProgram({
      operations: [
        {
          label: 'Base and slider',
          code:
            'const t=param("motion",0,0,1,0.01);mechanism(2,"Z");add(box(3,3,3),[0,0,1.5]);add(box(2,2,2),[20*t-10,' +
            y +
            ',1.5])',
        },
      ],
    })
    const pose = await buildModel(plan, signal, () => {})
    return checkTravel(plan, pose, { build: buildModel, signal, update: () => {}, pass: 1 })
  }
  const jam = await run(0)
  assert.equal(jam.ok, false)
  assert.deepEqual(
    jam.samples.map((p) => p.ok),
    [true, true, false, true, true]
  )
  const clear = await run(3)
  assert.equal(clear.ok, true)
  assert.equal(clear.samples[2].gap.mm, 0.5)
})
