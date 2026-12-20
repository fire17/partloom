// Only loaded in a disposable geometry child. Pipe runs against a new in-memory
// scene per unique feature. No file resolver, shell or tool server is involved.
import { loadSculta } from 'sculta-3d'
import { MAX_FACES } from '../shared/geometry.js'
import { indexCorners } from '../shared/indexed.js'

const engine = await loadSculta()
const mm = { strict: true, unit: 'mm' }
const round = (n) => +n.toFixed(4)
function inSession(work) {
  const scene = engine.createSession()
  try {
    return work(scene)
  } catch (error) {
    throw Error('Sculta · ' + String(error.message).slice(0, 188))
  } finally {
    scene.free()
  }
}

// parseSTL normally recenters and drops to the bed. Here the local coordinates
// are part of the program and must survive until the entire assembly is built.
function solidFrom(mod, bytes, info) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = view.getUint32(80, true)
  if (!n || n > MAX_FACES || bytes.length !== 84 + 50 * n) throw Error('Reduce Pipe triangle count')
  const pos = new Float32Array(n * 9)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 9; j++) {
      const x = view.getFloat32(96 + 50 * i + 4 * j, true)
      if (!Number.isFinite(x) || Math.abs(x) > 1080) throw Error('Invalid coordinates in mm')
      pos[9 * i + j] = x
    }
  }
  const mesh = indexCorners({ pos, faces: new Uint32Array(n * 3) })
  const model = new mod.Manifold(
    new mod.Mesh({ numProp: 3, vertProperties: mesh.pos, triVerts: mesh.faces })
  )
  const volume = model.volume()
  if (
    model.status() !== 'NoError' ||
    !Number.isFinite(volume) ||
    volume <= 0 ||
    Math.abs(volume - info.volume) > Math.max(0.0001, info.volume * 0.0005)
  )
    throw Error('Feature did not survive mesh conversion. Simplify the profile or increase clearances.')
  return model
}

export function scultaFeatures(mod) {
  const cache = new Map()
  let instances = 0,
    length = 0
  const labels = []
  return {
    shape({ pipe, part }) {
      if (
        typeof pipe !== 'string' ||
        !pipe.trim() ||
        pipe.length > 12000 ||
        (part !== undefined && (typeof part !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(part)))
      )
        throw Error('Sculta · expected sculta(pipe[, partName]), max 12000 characters')
      if (/\b(?:units|load|load_scene)\s*\(/i.test(pipe))
        throw Error('Sculta · use millimetres and add(base()) for imported geometry')
      instances++
      const key = JSON.stringify([pipe, part])
      if (cache.has(key)) return cache.get(key)
      length += pipe.length
      if (cache.size >= 48 || length > 96000) throw Error('Sculta · reuse features with transforms')
      const model = inSession((scene) => {
        const observation = scene.eval(pipe, mm)
        const names = Object.keys(observation.parts)
        if (!observation.ok || observation.boolean_approximate)
          throw Error('Strict solid check failed. Extend the cutter or offset coincident surfaces.')
        if (!part && names.length !== 1)
          throw Error(
            'Select one named part or use _local helpers. Scene contains ' + names.length + ' parts.'
          )
        const name = part ?? names[0]
        if (!names.includes(name)) throw Error('Missing part ' + name)
        const info = scene.invariants(name)
        if (
          !info.watertight ||
          !info.consistent_winding ||
          info.degenerate_faces ||
          info.nan_verts ||
          info.non_manifold_edges ||
          info.tris > MAX_FACES ||
          info.signed_volume <= 0
        )
          throw Error('Expected a closed solid with consistent winding and positive volume')
        const model = solidFrom(mod, scene.exportBytes('stl', { part: name }), info)
        if (labels.length < 8)
          labels.push({ name: name.slice(0, 48), mm: info.size.map(round), triangles: info.tris })
        return model
      })
      cache.set(key, model)
      return model
    },
    report(bytes, triangles) {
      // Re-read the exact STL that reaches the slicer. Narrow intersections at
      // joints can appear only after boolean operations and Float32 rounding.
      return withMesh(bytes, (scene) => {
        const report = { instances, unique: cache.size, features: labels, strict: true }
        if (triangles <= 12000) {
          try {
            report.bores = scene
              .features()
              .features.cylinders.filter((c) => c.kind === 'bore' && c.arc_deg >= 359.9)
              .slice(0, 12)
              .map((c) => ({
                diameter: round(c.diameter),
                axis: c.axis_label,
                center: c.center.map(round),
              }))
          } catch {
            // A secondary fit is advisory. Manifold measurements remain available.
          }
        }
        return report
      })
    },
  }
}
function withMesh(bytes, work) {
  return inSession((scene) => {
    scene.insertAsset('part.stl', bytes)
    const obs = scene.eval('model = load("part.stl")', mm)
    if (!obs.ok || obs.boolean_approximate) throw Error('A closed mesh is required')
    return work(scene)
  })
}
export function scultaExport(bytes, format) {
  if (!['3mf', 'svg', 'glb'].includes(format)) throw Error('Invalid export')
  if (format === 'svg' && bytes.length > 84 + 50000 * 50) throw Error('שרטוט מוגבל ל־50,000 משולשים')
  return withMesh(bytes, (scene) => {
    const file = scene.exportBytes(format)
    if (!file.length || file.length > 32 * 1024 * 1024) throw Error('Reduce export resolution')
    return file
  })
}
