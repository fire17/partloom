import ManifoldModule from 'manifold-3d'
import { gzipSync } from 'node:zlib'
import { views } from './views.js'
import { packSTL } from '../shared/packed.js'
import { MAX_FACES, fit, stl } from '../shared/geometry.js'
import { interpreter } from './cad.js'
import { construct, measure } from './shapes.js'
import { describeBase, readBase } from './base-mesh.js'
const mod = await ManifoldModule()
mod.setup()
let solid,
  sculta,
  source,
  model,
  ended = false,
  vm,
  params = [],
  checks = [],
  joint,
  cameras = []
const built = []
function meshOf(solid) {
  const mesh = solid.getMesh()
  return fit({ pos: mesh.vertProperties, faces: mesh.triVerts })
}
async function apply(op, n, streaming, snapshots = false) {
  const i = built.length
  if (i >= 48) throw Error('Invalid operation count')
  const label = op.label.slice(0, 120)
  if (!streaming && !snapshots)
    process.send({ progress: { stage: 'building', label, done: n + i, total: 2 * n + 1 } })
  const batch = typeof op.code === 'string' ? vm.run(op.code) : { steps: [op], params }
  params = batch.params
  checks = batch.checks || []
  cameras = batch.cameras || []
  joint = batch.joint
  const pipe = batch.steps.some((step) => step?.shape === 'sculta')
  if (pipe) {
    process.send({ scultaStart: i })
    sculta ??= (await import('./sculta.js')).scultaFeatures(mod)
  }
  model = solid.apply(batch.steps, sculta)
  if (pipe) process.send({ scultaDone: true })
  built.push(op)
  if (streaming || snapshots) {
    const progress = {
      stage: 'building',
      label,
      instances: solid.instances,
      ...(pipe ? { sculta: true } : {}),
      done: streaming ? 2 * built.length : n + i,
      total: n >= built.length && n <= 48 ? n * 2 + 1 : 0,
    }
    const triangles = model && batch.steps.length ? model.numTri() : 0
    const archiveOnly = triangles > 80000
    let preview
    if (triangles && triangles <= MAX_FACES) {
      try {
        const bytes = stl(meshOf(model))
        preview = gzipSync(archiveOnly ? packSTL(bytes) : bytes, { level: 1 })
      } catch {
        // A degenerate intermediate may be repaired by the next operation.
        progress.historyIncomplete = true
      }
    }
    if (triangles > MAX_FACES) progress.historyIncomplete = true
    process.send({ progress, preview, archiveOnly })
  }
}
// Serialize incoming chunks while the guest is initialized. No host APIs are
// available to the program. Only validated geometry data leaves the guest.
let pending = Promise.resolve()
process.on('message', (msg) => {
  pending = pending.then(() => handle(msg))
})
async function handle({
  op,
  count,
  plan,
  inspect,
  snapshots,
  importBytes,
  exportFormat,
  allowAssembly,
  format,
  referenceOnly,
  baseBytes,
}) {
  if (ended) return
  try {
    if (importBytes !== undefined) {
      ended = true
      if (exportFormat) {
        const { scultaExport } = await import('./sculta.js')
        const bytes = scultaExport(importBytes, exportFormat)
        process.send({ bytes }, () => process.exit())
        return
      }
      let components
      if (format && allowAssembly) {
        const { tessellate } = await import('./cad-import.js')
        const mesh = await tessellate(importBytes, format)
        importBytes = mesh.data
        components = mesh.components
      }
      const result = describeBase(mod, importBytes, allowAssembly, !!(format || referenceOnly))
      if (components) result.components = components
      process.send(result, () => process.exit())
      return
    }
    const input = baseBytes ?? plan?.baseBytes
    if (!solid) {
      if (input !== undefined) source = readBase(mod, input)
      solid = construct(mod, source)
    } else if (input !== undefined && !source) {
      throw Error('Missing base: send the STL before the first operation')
    }
    if (!vm && (op?.code !== undefined || plan?.operations?.some((o) => o.code !== undefined)))
      vm = await interpreter(plan?.values, source?.size)
    if (op) {
      await apply(op, count, true)
      return
    }
    ended = true
    const n = plan.operations.length
    if (!n || n > 48) throw Error('Invalid operation count')
    if (JSON.stringify(built) !== JSON.stringify(plan.operations.slice(0, built.length)))
      throw Error('Inconsistent operation stream')
    for (const op of plan.operations.slice(built.length)) await apply(op, n, false, snapshots)
    vm?.close()
    if (source && !solid.hasBase)
      throw Error('Missing base: שמרו את המודל המקורי בתוכנית באמצעות add(base())')
    if (!model) throw Error('No geometry. Use add(shape).')
    const original = solid.unchangedBase ? source.geometry : undefined
    const t = original ? original.faces.length / 3 : model.numTri()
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
    if (
      joint &&
      (parts.length !== joint.bodies || parts.some((p) => p.volume() <= 0 || p.status() !== 'NoError'))
    ) {
      throw Error(
        'Expected ' +
          joint.bodies +
          ' independent closed moving bodies. Found ' +
          parts.length +
          '. Check for fused joints, isolated details or enclosed void shells.'
      )
    }
    if (!joint && parts.length !== 1) {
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
    const result = original || meshOf(model)
    if (result.size.some((v) => v > 256.001)) {
      const dimensions = result.size.map((v) => +v.toFixed(2)).join(' × ')
      throw Error(
        'Build volume exceeded: מידות הדגם ' + dimensions + ' מ״מ. הקטינו ל־256 מ״מ לכל היותר בכל ציר'
      )
    }
    const metrics = measure(model, checks, cameras)
    if (joint) {
      metrics.mechanism = joint
      // Separation of the actual triangulated shells at the assembled pose.
      // No assumption that all bodies rotate about the declared drive axis.
      const rangeMm = 2
      let gap = rangeMm
      for (let i = 0; i < parts.length; i++)
        for (let j = 0; j < i && gap > 0; j++) gap = Math.min(gap, parts[i].minGap(parts[j], gap))
      metrics.staticGap = { mm: +gap.toFixed(4), atLeast: gap === rangeMm, rangeMm }
      metrics.throughPaths = null
    }
    const bytes = stl(result)
    if (sculta) metrics.sculta = sculta.report(bytes, t)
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
