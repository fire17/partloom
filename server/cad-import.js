// Only called in the short-lived inspection process. An assembly may have
// independent parts, so retain the source, including its units and topology.
// Never evaluate embedded programs or resolve external file references.
import { MAX_FACES, stl } from '../shared/geometry.js'
import { checkSTL, MAX_STL } from './stl-http.js'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import catalog from './engineering-index.json' with { type: 'json' }

// Only cache a fixed set of public, checksum-pinned CAD models. This bounds
// disk use even across restarts. Imported geometry still goes through
// describeBase on every fresh inspection, including a disk cache hit.
const hash = (b) => createHash('sha256').update(b).digest()
function previewPath(bytes) {
  if (!process.env.PARTLOOM_DATA) return
  const key = hash(bytes).toString('hex')
  if (catalog.some((item) => item.digest === key))
    return join(process.env.PARTLOOM_DATA, 'cad-preview-v1', key + '.bin')
}
async function restore(path) {
  if ((await stat(path)).size > MAX_STL + 36) return
  const packed = await readFile(path)
  if (!hash(packed.subarray(32)).equals(packed.subarray(0, 32))) return
  const components = packed.readUInt32LE(32),
    data = packed.subarray(36)
  if (!components || components > 2000) return
  checkSTL(data)
  return { data, components }
}
async function save(path, data, components) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + process.pid
  const packed = Buffer.alloc(36 + data.length)
  packed.writeUInt32LE(components, 32)
  packed.set(data, 36)
  packed.set(hash(packed.subarray(32)))
  try {
    await writeFile(temp, packed, { mode: 0o600, flag: 'wx' })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function tessellate(bytes, format) {
  const start = Buffer.from(bytes.subarray(0, 1024)).toString('ascii')
  if (
    format === 'STEP'
      ? !/^\s*ISO-10303-21\s*;/i.test(start)
      : format !== 'IGES' || !/^.{72}S\s*1\s*$/m.test(start)
  )
    throw Error('Invalid CAD header')
  const path = previewPath(bytes)
  if (path) {
    const hit = await restore(path).catch(() => undefined)
    if (hit) return hit
  }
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
  if (path) await save(path, data, result.meshes.length).catch(() => {})
  return { data, components: result.meshes.length }
}
