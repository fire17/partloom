import ManifoldModule from 'manifold-3d'
import { gzipSync } from 'node:zlib'
import { views } from './views.js'
import { fit, stl } from '../shared/geometry.js'
import { interpreter } from './cad.js'
import { construct, measure } from './shapes.js'
const mod = await ManifoldModule()
mod.setup()
const solid = construct(mod)
let model,
  ended = false,
  vm,
  params = [],
  checks = [],
  cameras = []
const built = []
function meshOf(solid) {
  const mesh = solid.getMesh()
  return fit({ pos: mesh.vertProperties, faces: mesh.triVerts })
}
function apply(op, n, streaming) {
  const i = built.length
  if (i >= 48) throw Error('Invalid operation count')
  const label = op.label.slice(0, 120)
  if (!streaming) process.send({ progress: { stage: 'building', label, done: n + i, total: 2 * n + 1 } })
  const batch = typeof op.code === 'string' ? vm.run(op.code) : { steps: [op], params }
  params = batch.params
  checks = batch.checks || []
  cameras = batch.cameras || []
  model = solid.apply(batch.steps)
  built.push(op)
  if (streaming) {
    const progress = {
      stage: 'building',
      label,
      instances: solid.instances,
      done: 2 * built.length,
      total: n >= built.length && n <= 48 ? n * 2 + 1 : 0,
    }
    const preview =
      model && batch.steps.length && model.numTri() <= 80000
        ? gzipSync(stl(meshOf(model)), { level: 1 })
        : null
    process.send({ progress, preview })
  }
}
// Serialize incoming chunks while the guest is initialized. No host APIs are
// available to the program. Only validated geometry data leaves the guest.
let pending = Promise.resolve()
process.on('message', (msg) => {
  pending = pending.then(() => handle(msg))
})
async function handle({ op, count, plan, inspect }) {
  if (ended) return
  try {
    if (!vm && (op?.code !== undefined || plan?.operations?.some((o) => o.code !== undefined)))
      vm = await interpreter(plan?.values)
    if (op) return apply(op, count, true)
    ended = true
    const n = plan.operations.length
    if (!n || n > 48) throw Error('Invalid operation count')
    if (JSON.stringify(built) !== JSON.stringify(plan.operations.slice(0, built.length)))
      throw Error('Inconsistent operation stream')
    for (const op of plan.operations.slice(built.length)) apply(op, n, false)
    vm?.close()
    if (!model) throw Error('No geometry. Use add(shape).')
    const t = model.numTri()
    process.send({
      progress: {
        stage: 'checking',
        label: String(t) + ' △',
        done: 2 * n,
        total: 2 * n + 1,
        instances: solid.instances,
      },
    })
    const volume = model.volume()
    if (!Number.isFinite(volume) || volume <= 0) throw Error('Expected one connected solid')
    const parts = model.decompose()
    if (parts.length !== 1) {
      // Locate the disconnected details in original script coordinates so a
      // repair can adjust their profile or placement without redrawing the body.
      const vec = (xyz) => xyz.map((n) => +n.toFixed(2)).join(',')
      const locations = parts
        .map((part) => ({ volume: Math.abs(part.volume()), bounds: part.boundingBox() }))
        .sort((a, b) => b.volume - a.volume)
        .slice(1, 4)
        .map(({ bounds: { min, max } }) => '[' + vec(min) + ']..[' + vec(max) + ']')
      throw Error(
        'Expected one connected solid. Found ' +
          parts.length +
          '. Separate bounds XYZ mm ' +
          locations.join(' / ')
      )
    }
    const result = meshOf(model)
    if (result.size.some((v) => v > 256.001)) throw Error('Build volume exceeded')
    const metrics = measure(model, checks, cameras)
    const bytes = stl(result)
    process.send(
      {
        bytes,
        size: result.size,
        volume,
        triangles: t,
        metrics,
        instances: solid.instances,
        params,
        sheet: inspect ? views(bytes, metrics.cameras) : undefined,
      },
      () => process.exit()
    )
  } catch (e) {
    ended = true
    process.send({ error: String(e.message).slice(0, 220), index: built.length }, () => process.exit(1))
  }
}
