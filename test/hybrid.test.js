import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inspectBase, MAX_BASE_BYTES } from '../server/base.js'
import { buildModel } from '../server/design.js'
import { bounds, parseSTL } from '../shared/geometry.js'
import { packSTL, unpackSTL } from '../shared/packed.js'

const washer = readFileSync(new URL('../samples/test-20x3-hole5.stl', import.meta.url))
const build = (baseBytes, blocks, values) =>
  buildModel(
    { baseBytes, operations: blocks.map((code, i) => ({ label: 'CAD ' + i, code })), values },
    AbortSignal.timeout(15000),
    () => {}
  )
function near(actual, wanted, tolerance = 0.001) {
  assert(Math.abs(actual - wanted) < tolerance, `${actual} is not within ${tolerance} of ${wanted}`)
}

// Translate and flip a tetrahedron to exercise arbitrary file coordinates,
// consistently inverted winding and the ASCII path without a network fixture.
function tetra(x = 10) {
  const points = [
    [x, 5, -6],
    [x + 12, 5, -6],
    [x, 13, -6],
    [x, 5, -2],
  ]
  const tris = [
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 1],
    [1, 3, 2],
  ]
  return tris
    .map((tri) =>
      [
        'facet normal 0 0 0',
        'outer loop',
        ...tri.map((i) => 'vertex ' + points[i].join(' ')),
        'endloop',
        'endfacet',
      ].join('\n')
    )
    .join('\n')
}
const ascii = (triangles) => Buffer.from('solid part\n' + triangles + '\nendsolid part\n')

test('STL inspection recenters exactly, corrects inward faces and returns packed-compatible bytes plus PNGs', async () => {
  const input = ascii(tetra())
  const source = Buffer.from(input)
  const result = await inspectBase(input, AbortSignal.timeout(10000))
  assert.deepEqual(input, source)
  assert(result.editable)
  assert.equal(result.triangles, 4)
  assert.deepEqual(result.size, [12, 8, 4])
  near(result.volume, 64)
  const { lo, hi } = bounds(parseSTL(result.bytes))
  assert.deepEqual(lo, [-6, -4, 0])
  assert.deepEqual(hi, [6, 4, 4])
  assert.deepEqual(unpackSTL(packSTL(result.bytes)), result.bytes)
  for (const [png, side] of [
    [result.thumb, 232],
    [result.sheet, 768],
  ]) {
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.equal(png.readUInt32BE(16), side)
    assert.equal(png.readUInt32BE(20), side)
  }
  const same = await build(source, ['add(base())'])
  assert.deepEqual(same.bytes, result.bytes)
  assert.deepEqual((await inspectBase(result.bytes)).bytes, result.bytes)
})

test('hybrid source gives QuickJS immutable dimensions, no bytes and an editable scale and orientation', async () => {
  const blocks = [
    `if (!Object.isFrozen(baseSize) || typeof baseBytes !== 'undefined' || typeof process !== 'undefined')
       throw Error('base boundary')
     const [w,d,h] = baseSize
     const length = param("width", 12, 6, 48)
     add(base(length / w, 0.5, 2), [20, 8, 2], [0,0,90])`,
    'probe("offset base",[21,2,-2],[21,2,14],4)',
  ]
  const model = await build(ascii(tetra()), blocks, { width: 24 })
  assert.deepEqual(model.size, [4, 24, 8])
  near(model.volume, 128)
  assert.equal(model.params[0].value, 24)
  assert(model.metrics.probes[0].pass)
  await assert.rejects(build(washer, ['baseSize[2]=7;add(base())']), /CAD/)
  // Old programs may already use the identifier "base".
  const old = await build(undefined, ['const base=box(2,3,4);add(base)'])
  assert.deepEqual(old.size, [2, 3, 4])
  // A transform on one instance must not mutate the next one.
  const pair = await build(washer, ['add(base(0.8)); add(base(),[10,0,0])'])
  assert.deepEqual(pair.size, [28, 20, 3])
})

test('boolean edits preserve a real STL bore, add a second hole and raise a pad', async () => {
  const original = await inspectBase(washer)
  const { x, y, z, top, front, back, left, right } = original.anchors
  assert(JSON.stringify(original.anchors).length <= 2500)
  assert.deepEqual([x[4], y[4], z[2]], [0, 0, 1.5])
  assert.equal(top[4][4], null) // Original open bore.
  near(top[4][6], 3)
  near(front[2][4], -10)
  near(back[2][4], 10)
  near(left[2][4], -10)
  near(right[2][4], 10)
  const result = await build(washer, [
    'const [w,d,h] = baseSize; add(base())',
    'cut(cylinder(1,h+2),[6,0,h/2]);add(box(3,4,2),[-6,0,h])',
    `probe('original hole',[0,0,-1],[0,0,8],0)
     probe('new hole',[6,0,-1],[6,0,8],0)
     probe('boss',[-6,0,-1],[-6,0,8],4)
     detail('boss',0,80,2,-0.2)`,
  ])
  assert.equal(result.instances, 3)
  assert.equal(result.metrics.throughPaths, 2)
  assert(result.metrics.probes.every((p) => p.pass))
  assert.deepEqual(result.size, [20, 20, 4])
  near(result.volume, original.volume + 12 - Math.PI * 3, 0.01)
  const edited = await inspectBase(result.bytes)
  assert.equal(edited.metrics.throughPaths, 2)
  assert.equal(edited.editable, true)
})

test('malformed, open, disconnected or excessive inputs fail before becoming editable', async () => {
  const open = Buffer.from(washer.subarray(0, washer.length - 50))
  open.writeUInt32LE(open.readUInt32LE(80) - 1, 80)
  const badPoint = Buffer.from(washer)
  badPoint.writeFloatLE(NaN, 96)
  await assert.rejects(inspectBase(open), /סגורה/)
  await assert.rejects(inspectBase(open, undefined, { allowAssembly: true }), /סגורה/)
  await assert.rejects(inspectBase(badPoint), /קואורדינטה/)
  await assert.rejects(inspectBase(badPoint, undefined, { allowAssembly: true }), /קואורדינטה/)
  await assert.rejects(inspectBase(ascii(tetra() + '\n' + tetra(50))), /גופים/)
  await assert.rejects(inspectBase(washer.subarray(0, 120)), /STL/)
  await assert.rejects(inspectBase(new Uint8Array(MAX_BASE_BYTES + 1)), /16 MiB/)
  await assert.rejects(inspectBase(washer, AbortSignal.abort()), { name: 'AbortError' })
  const controller = new AbortController()
  const cancelled = inspectBase(washer, controller.signal)
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
})

test('a gallery can preview separate shells but neither the source nor preview is editable', async () => {
  const input = ascii(tetra() + '\n' + tetra(50))
  const snapshot = Buffer.from(input)
  const options = { allowAssembly: true }
  const preview = await inspectBase(input, AbortSignal.timeout(10000), options)
  assert.deepEqual(input, snapshot)
  assert.equal(preview.editable, false)
  assert.equal(preview.shells, 2)
  assert.match(preview.reason, /2 גופים/)
  assert.deepEqual(preview.size, [52, 8, 4])
  assert.equal(preview.triangles, 8)
  near(preview.volume, 128)
  assert.equal(preview.metrics.volumeIsEstimate, true)
  assert.equal(preview.metrics.throughPaths, null)
  assert.equal(preview.thumb.readUInt32BE(16), 232)
  assert.equal(preview.sheet.readUInt32BE(16), 768)
  assert.deepEqual(unpackSTL(packSTL(preview.bytes)), preview.bytes)
  assert.deepEqual((await inspectBase(preview.bytes, undefined, options)).bytes, preview.bytes)
  for (const baseBytes of [input, preview.bytes]) {
    await assert.rejects(inspectBase(baseBytes), /גופים/)
    const plan = { ...options, baseBytes, operations: [{ label: 'attempt', code: 'add(base())' }] }
    await assert.rejects(
      buildModel(plan, AbortSignal.timeout(10000), () => {}),
      /גופים/
    )
  }
  const single = await inspectBase(washer, undefined, options)
  assert(single.editable)
  assert.equal(single.shells, 1)
  assert.equal(single.metrics.throughPaths, 1)
})

test('intersecting positive shell volumes join, preserving exterior and original file', async () => {
  const input = ascii(tetra() + '\n' + tetra(13))
  const snapshot = Buffer.from(input)
  const imported = await inspectBase(input)
  assert.deepEqual(input, snapshot)
  assert.deepEqual(imported.size, [15, 8, 4])
  // The intersection is a tetrahedron whose linear dimensions are 3/4 of the original.
  near(imported.volume, 128 - 64 * 0.75 ** 3)
  const rebuilt = await build(input, ['add(base())'])
  assert.deepEqual(rebuilt.bytes, imported.bytes)
  near((await inspectBase(rebuilt.bytes)).volume, imported.volume)
})

test('a hybrid revision must use the source and obey existing size and connectivity limits', async () => {
  await assert.rejects(build(undefined, ['add(base())']), /Missing base/)
  await assert.rejects(build(washer, ['add(sphere(3))']), /Missing base/)
  await assert.rejects(build(washer, ['add(base(-1))']), /dimension/)
  await assert.rejects(build(washer, ['add(base(15))']), /volume/)
  await assert.rejects(build(washer, ['add(base());add(box(1,1,1),[30,0,0])']), /connected/)
  await assert.rejects(build(washer, ['add(base());cut(cylinder(1,9))']), /misses/)
})

test('a streamed build keeps the first STL, previews both blocks, and exits cleanly', async () => {
  const worker = fork(new URL('../server/solid.js', import.meta.url), [], {
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=300'],
    timeout: 12000,
  })
  const operations = [
    { label: 'import', code: 'add(base())' },
    { label: 'bore', code: 'cut(cylinder(1,baseSize[2]+2),[6,0,1.5])' },
  ]
  const replies = []
  const exit = once(worker, 'exit')
  worker.on('message', (m) => replies.push(m))
  worker.send({ op: operations[0], count: 2, baseBytes: washer })
  worker.send({ op: operations[1], count: 2 })
  worker.send({ plan: { operations }, inspect: true })
  assert.deepEqual(await exit, [0, null])
  assert.equal(replies.filter((m) => m.preview).length, 2)
  const result = replies.at(-1)
  assert.equal(result.metrics.throughPaths, 2)
  assert(result.sheet.length > 0)
})

test('aborting queued and running imports releases worker slots', async () => {
  const controllers = [new AbortController(), new AbortController(), new AbortController()]
  const jobs = controllers.map((c) => inspectBase(washer, c.signal))
  const additional = inspectBase(washer)
  await Promise.resolve()
  controllers[2].abort()
  controllers[0].abort()
  const states = await Promise.allSettled(jobs)
  assert.deepEqual(
    states.map((s) => s.reason?.name),
    ['AbortError', undefined, 'AbortError']
  )
  assert.equal((await additional).triangles, 1024)
})

// Run against original external files when supplied. No downloads in CI.
if (process.env.PARTLOOM_STL_FIXTURES) {
  const file = (name) => readFileSync(join(process.env.PARTLOOM_STL_FIXTURES, name + '.stl'))
  test('official 3DBenchy keeps all source faces and supports a scaled roof mast with a transverse eyelet', async () => {
    const input = file('original-3DBenchy')
    const original = await inspectBase(input)
    assert.equal(original.triangles, 225706)
    assert.equal(original.metrics.throughPaths, 5)
    assert.deepEqual((await build(input, ['add(base())'])).bytes, original.bytes)
    const result = await build(
      input,
      [
        'const k=param("scale",1,0.5,2,0.05); add(base(k))',
        'add(cylinder(1.5*k,14*k),[8*k,0,45*k])',
        'cut(cylinder(0.75*k,8*k),[8*k,0,49.5*k],[90,0,0])',
        'probe("eyelet",[8*k,-20*k,49.5*k],[8*k,20*k,49.5*k],0)',
        'probe("mast",[8*k,-20*k,47*k],[8*k,20*k,47*k],3*k)',
      ],
      { scale: 1.15 }
    )
    assert(result.metrics.probes.every((p) => p.pass))
    near(result.size[2], 52 * 1.15)
    assert.equal((await inspectBase(result.bytes)).metrics.throughPaths, 6)
  })
  test('NASA asteroids retain proportions under scaling, including inward winding', async () => {
    for (const [name, k] of [
      ['Asteroid-101955-Bennu', 100],
      ['Asteroid-216-Kleopatra', 12],
    ]) {
      const input = file(name)
      const source = await inspectBase(input)
      const resized = await build(input, ['add(base(' + k + '))'])
      source.size.forEach((d, i) => near(resized.size[i], d * k))
      assert(source.volume > 0)
      near(resized.volume / source.volume / k ** 3, 1)
    }
  })
}
