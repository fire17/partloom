// Only called in the short-lived inspection process. An assembly may have
// independent parts, so retain the source, including its units and topology.
// Never evaluate embedded programs or resolve external file references.
import { MAX_FACES, stl } from '../shared/geometry.js'
import { checkSTL } from './stl-http.js'

export async function tessellate(bytes, format) {
  const start = Buffer.from(bytes.subarray(0, 1024)).toString('ascii')
  if (
    format === 'STEP'
      ? !/^\s*ISO-10303-21\s*;/i.test(start)
      : format !== 'IGES' || !/^.{72}S\s*1\s*$/m.test(start)
  )
    throw Error('Invalid CAD header')
  const occt = await (await import('occt-import-js')).default()
  const load = format === 'STEP' ? occt.ReadStepFile : occt.ReadIgesFile
  const large = bytes.length >= 10_000_000
  const result = load(bytes, {
    linearUnit: 'millimeter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: large ? 0.008 : 0.001,
    angularDeflection: large ? 1.25 : 0.45,
  })
  if (!result.success || !result.meshes?.length || result.meshes.length > 2000)
    throw Error('Invalid CAD')
  const faces = [],
    pos = []
  for (const mesh of result.meshes) {
    const index = mesh.index.array,
      points = mesh.attributes.position.array
    if (
      index.length % 3 ||
      points.length % 3 ||
      !index.length ||
      faces.length + index.length > MAX_FACES * 3 ||
      pos.length + points.length > MAX_FACES * 9
    )
      throw Error('CAD complexity limit')
    const offset = pos.length / 3
    for (const x of points) {
      if (!Number.isFinite(x) || Math.abs(x) > 1e6) throw Error('Invalid coordinate')
      pos.push(x)
    }
    for (const i of index) {
      if (!Number.isInteger(i) || i < 0 || i * 3 >= points.length) throw Error('Invalid vertex')
      faces.push(offset + i)
    }
  }
  const data = stl({ pos, faces })
  checkSTL(data)
  return { data, components: result.meshes.length }
}
