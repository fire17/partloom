import ManifoldModule from 'manifold-3d'
import { gzipSync } from 'node:zlib'
import { views } from './views.js'
import { fit, stl, MAX_FACES } from '../shared/geometry.js'
function vector(v, min, max) {
  if (!Array.isArray(v) || v.length !== 3 || v.some((x) => !Number.isFinite(x) || x < min || x > max))
    throw Error('Invalid dimension')
  return v
}
const module = await ManifoldModule()
module.setup()
const { Manifold: M } = module
let model,
  ended = false
const built = []
function meshOf(solid) {
  const mesh = solid.getMesh()
  return fit({ pos: mesh.vertProperties, faces: mesh.triVerts })
}
function apply(op, n, streaming) {
  const i = built.length
  if (i >= 48) throw Error('Invalid operation count')
  if (!streaming)
    process.send({
      progress: { stage: 'building', label: op.label.slice(0, 120), done: n + i, total: 2 * n + 1 },
    })
  const [x, y, z] = vector(op.size, 0, 540)
  if (x < 0.1 || z < 0.1 || (op.shape !== 'cone' && y < 0.1)) throw Error('Invalid feature size')
  const shape =
    op.shape === 'box'
      ? M.cube([x, y, z], true)
      : op.shape === 'sphere'
        ? M.sphere(1, 48).scale([x / 2, y / 2, z / 2])
        : ['cylinder', 'cone', 'hex'].includes(op.shape)
          ? M.cylinder(z, x / 2, op.shape === 'cone' ? y / 2 : x / 2, op.shape === 'hex' ? 6 : 80, true)
          : null
  if (!shape || !['add', 'cut'].includes(op.op) || (!model && op.op === 'cut'))
    throw Error('Invalid primitive')
  const part = shape.rotate(vector(op.rotate, -360, 360)).translate(vector(op.center, -520, 520))
  const before = model?.volume()
  model = model ? (op.op === 'add' ? model.add(part) : model.subtract(part)) : part
  if (op.op === 'cut' && model.volume() >= before - 1e-6) throw Error('Cut misses the model')
  if (model.status() !== 'NoError' || model.numTri() > MAX_FACES || model.isEmpty())
    throw Error('Invalid solid')

  built.push(op)
  if (streaming) {
    const progress = {
      stage: 'building',
      label: op.label.slice(0, 120),
      done: 2 * built.length,
      total: n >= built.length && n <= 48 ? n * 2 + 1 : 0,
    }
    // Keep only small interactive drafts on the wire. Final STL always has full detail.
    const preview = model.numTri() <= 40000 ? gzipSync(stl(meshOf(model)), { level: 1 }) : null
    process.send({ progress, preview })
  }
}
process.on('message', ({ op, count, plan, inspect }) => {
  if (ended) return
  try {
    if (op) return apply(op, count, true)
    ended = true
    const n = plan.operations.length
    if (!n || n > 48) throw Error('Invalid operation count')
    if (JSON.stringify(built) !== JSON.stringify(plan.operations.slice(0, built.length)))
      throw Error('Inconsistent operation stream')
    for (const op of plan.operations.slice(built.length)) apply(op, n, false)
    const t = model.numTri()
    process.send({
      progress: { stage: 'checking', label: String(t) + ' △', done: 2 * n, total: 2 * n + 1 },
    })
    const volume = model.volume()
    if (!Number.isFinite(volume) || volume <= 0 || model.decompose().length !== 1)
      throw Error('Expected one connected solid')
    const result = meshOf(model)
    if (result.size.some((v) => v > 256.001)) throw Error('Build volume exceeded')
    const bytes = stl(result)
    process.send(
      { bytes, size: result.size, volume, triangles: t, sheet: inspect ? views(bytes) : undefined },
      () => process.exit()
    )
  } catch (e) {
    ended = true
    process.send({ error: e.message, index: built.length }, () => process.exit(1))
  }
})
