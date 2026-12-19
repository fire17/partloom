import { sheetCover } from './views.js'
import { packSTL } from '../shared/packed.js'
import { gzipSync, gunzipSync } from 'node:zlib'
import { parentPort } from 'node:worker_threads'
import { readFileSync, existsSync } from 'node:fs'
import { generate, parseSTL, stl } from '../shared/geometry.js'
import { modelById } from '../shared/models.js'
let catalog
const clean = (s) => s.toLowerCase().replace(/['״". -]/g, '')
function cars(query) {
  if (!catalog) {
    const read = (file) => JSON.parse(readFileSync('research/vehicles/' + file + '.json')).vehicles
    const sample = read('sample')
    const all = existsSync('research/vehicles/full.json')
      ? read('full').concat(sample)
      : existsSync('research/vehicles/full.json.gz')
        ? JSON.parse(gunzipSync(readFileSync('research/vehicles/full.json.gz'))).vehicles.concat(sample)
        : sample
    const seen = new Set()
    catalog = all
      .filter((v) => !seen.has(v.id) && seen.add(v.id))
      .map((v) => {
        const aliases = {
          טויוטה: 'toyota',
          הונדה: 'honda',
          יונדאי: 'hyundai',
          מאזדה: 'mazda',
          ניסאן: 'nissan',
          קיה: 'kia',
          פולקסווגן: 'volkswagen vw',
          סקודה: 'skoda',
          סוזוקי: 'suzuki',
          מיצובישי: 'mitsubishi',
          פורד: 'ford',
        }
        const extra = Object.keys(aliases).find((k) => v.make?.startsWith(k))
        return [clean([v.make, aliases[extra], v.model, v.year, v.code, v.trim, v.body].join('|')), v]
      })
  }
  const terms = query.trim().split(/\s+/).map(clean)
  let count = 0
  const results = []
  for (const [text, v] of catalog)
    if (terms.every((t) => text.includes(t))) {
      count++
      if (count <= 50) results.push(v)
    }
  return { total: catalog.length, count, results }
}
parentPort.on('message', ({ id, op, data }) => {
  try {
    if (op === 'cover') return parentPort.postMessage({ id, result: sheetCover(data) })
    if (op === 'cars') return parentPort.postMessage({ id, result: cars(data) })
    // The browser negotiates a more compact representation of generated
    // solids. Leave external files, full STL downloads and old clients intact.
    if (op === 'packed' || op === 'packedPreview') {
      const source = op === 'packed' ? data : gunzipSync(data)
      const result = gzipSync(packSTL(source), { level: 4 })
      return parentPort.postMessage({ id, result })
    }
    const imported = data instanceof Uint8Array
    const mesh = imported ? parseSTL(data) : generate(data.id, data.p)
    const bytes = stl(mesh)
    parentPort.postMessage(
      { id, result: { bytes, size: mesh.size, name: imported ? 'ייבוא STL' : modelById(data.id).name } },
      [bytes.buffer]
    )
  } catch (e) {
    parentPort.postMessage({ id, error: e.message })
  }
})
