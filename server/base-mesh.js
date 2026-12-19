import { fit, MAX_FACES, parseSTL, stl } from '../shared/geometry.js'
import { checkBaseBytes } from './base.js'
import { measure } from './shapes.js'
import { sourceViews } from './views.js'

import { indexCorners } from '../shared/indexed.js'

function decode(mod, bytes) {
  checkBaseBytes(bytes)
  let geometry = indexCorners(parseSTL(bytes))
  const { pos, faces, size } = geometry
  function create() {
    try {
      return new mod.Manifold(new mod.Mesh({ numProp: 3, vertProperties: pos, triVerts: faces }))
    } catch {
      throw Error('עריכת STL דורשת רשת סגורה. בדקו קצוות פתוחים או פאות הפוכות')
    }
  }
  let model = create()
  // Some exporters use inward winding on every face. Reverse that convention
  // without changing any coordinates. Mixed winding has already been rejected.
  if (model.volume() < 0) {
    model.delete()
    for (let i = 0; i < faces.length; i += 3) {
      const v = faces[i]
      faces[i] = faces[i + 1]
      faces[i + 1] = v
    }
    model = create()
  }
  // A few exporters write intersecting bodies as separate shells (e.g. hull,
  // cabin and funnel). A bounded union preserves the actual outer shape.
  // Never fill a negative shell: that would eliminate an intentional cavity.
  let parts = model.decompose()
  if (
    parts.length > 1 &&
    parts.length <= 16 &&
    model.numTri() <= 80000 &&
    parts.every((p) => p.volume() > 0)
  ) {
    const joined = mod.Manifold.union(parts)
    if (joined.status() === 'NoError' && joined.numTri() <= MAX_FACES) {
      const connected = joined.decompose()
      if (connected.length === 1) {
        for (const p of parts) p.delete()
        parts = connected
        model.delete()
        model = joined
        const mesh = joined.getMesh()
        geometry = fit({ pos: mesh.vertProperties, faces: mesh.triVerts })
      } else {
        for (const p of connected) p.delete()
      }
    }
    if (joined !== model) joined.delete()
  }
  const volume = model.volume()
  if (model.isEmpty() || model.status() !== 'NoError' || !Number.isFinite(volume) || volume <= 0)
    throw Error('קובץ STL אינו מכיל גוף סגור בעל נפח')
  for (const part of parts) part.delete()
  // The kernel drops zero-area triangles. Do not let stray outliers move the
  // reference frame away from the body which the CAD user will actually edit.
  const { min, max } = model.boundingBox()
  if (size.some((d, k) => Math.abs(max[k] - min[k] - d) > Math.max(0.00001, d * 1e-6)))
    throw Error('נמצאו משולשים מנוונים מחוץ לגוף בקובץ STL')
  return { geometry, model, size, volume, shells: parts.length }
}

function assemblyReason(shells) {
  return 'בקובץ נמצאו ' + shells + ' גופים. עריכת STL דורשת גוף מחובר אחד.'
}

// CAD always validates the actual bytes again, including canonical preview
// files. Neither a saved plan nor guest code can enable assembly editing.
export function readBase(mod, bytes) {
  const source = decode(mod, bytes)
  if (source.shells !== 1) throw Error(assemblyReason(source.shells))
  return source
}

// Small attachment map for the planner. Coordinates are actual script-space
// millimetres, with the center of the original bottom at [0,0,0]. A miss is
// null rather than 0 (a real coordinate). These rays do not infer thickness.
function anchors(model, [w, d, h]) {
  // Limit the JSON cost of both tiny source units and large off-bed assets.
  const mm = (v) => Number(Number(v.toPrecision(5)).toFixed(4))
  const offsets = (size) => Array.from({ length: 9 }, (_, i) => mm(((i - 4) * size) / 10))
  const x = offsets(w),
    y = offsets(d)
  const z = Array.from({ length: 5 }, (_, i) => mm(((2 * i + 1) * h) / 10))
  const top = y.map((b) =>
    x.map((a) => {
      const hit = model.rayCast([a, b, h + 1], [a, b, -1])[0]
      return hit ? mm(hit.position[2]) : null
    })
  )
  function sides(axis, offsets, extent, near, far) {
    const start = [],
      end = []
    for (const level of z) {
      const low = [],
        high = []
      for (const t of offsets) {
        const ray = (q) => (axis === 0 ? [q, t, level] : [t, q, level])
        const hits = model.rayCast(ray(-extent), ray(extent))
        low.push(hits.length ? mm(hits[0].position[axis]) : null)
        high.push(hits.length ? mm(hits.at(-1).position[axis]) : null)
      }
      start.push(low)
      end.push(high)
    }
    return { [near]: start, [far]: end }
  }
  return { x, y, z, top, ...sides(1, x, d, 'front', 'back'), ...sides(0, y, w, 'left', 'right') }
}

export function describeBase(mod, source, allowAssembly = false, cadPreview = false) {
  let decoded
  try {
    decoded = allowAssembly === true ? decode(mod, source) : readBase(mod, source)
  } catch (error) {
    // A bounded, triangulated CAD surface is useful for inspection even
    // if it does not form a valid solid. Do not invent a volume or repair it.
    if (!allowAssembly || !cadPreview) throw error
    const geometry = parseSTL(source)
    const bytes = stl(geometry)
    return {
      bytes,
      size: geometry.size,
      triangles: geometry.faces.length / 3,
      editable: false,
      referenceOnly: true,
      reason: 'תצוגת CAD בלבד · הרשת אינה גוף סגור מאומת להדפסה',
      params: [],
      instances: 1,
      ...sourceViews(bytes),
    }
  }
  const { geometry, size, volume, model, shells } = decoded
  const editable = shells === 1
  const bytes = stl(geometry)
  const metrics = measure(model, [])
  if (!editable) {
    // Euler genus is not a through-hole count across disconnected shells.
    // Signed shell volumes may overlap or describe enclosed cavities.
    metrics.throughPaths = null
    metrics.volumeIsEstimate = true
  }
  return {
    bytes,
    size,
    volume,
    triangles: geometry.faces.length / 3,
    metrics,
    params: [],
    instances: 1,
    editable,
    shells,
    ...(!editable && { reason: assemblyReason(shells) }),
    anchors: anchors(model, size),
    ...sourceViews(bytes, metrics.cameras),
  }
}
