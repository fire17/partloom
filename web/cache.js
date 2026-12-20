import { hosted, identity, member } from './link.js'

// Only immutable, workshop-visible assets are cacheable. The API, live
// previews, operator conversations and write queue never enter the shell SW.
const MiB = 1024 ** 2
const diskLimit = 160 * MiB,
  memoryLimit = 24 * MiB
const memory = new Map(),
  inflight = new Map()
let bytes = 0,
  scope,
  manifest,
  opening,
  snapshotText,
  generation = 0
const stamps = new Map(),
  projects = new Map()
const principal = () => (hosted ? member() && identity() : location.origin)
const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
function database() {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('partloom.cache.v1', 1)
    req.onupgradeneeded = () => {
      for (const name of ['assets', 'metadata', 'library']) req.result.createObjectStore(name)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
async function read(store, key) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(key)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
function keep(key, file) {
  if (file.size > memoryLimit) return
  bytes -= memory.get(key)?.size || 0
  memory.delete(key)
  memory.set(key, file)
  bytes += file.size
  while (bytes > memoryLimit || memory.size > 256) {
    const first = memory.keys().next().value
    bytes -= memory.get(first).size
    memory.delete(first)
  }
}
let cleanup
async function prune() {
  const db = await database()
  const tx = db.transaction(['assets', 'metadata'], 'readwrite')
  const meta = tx.objectStore('metadata')
  const all = meta.getAll()
  all.onsuccess = () => {
    let total = 0,
      count = 0
    for (const row of all.result.sort((a, b) => b.used - a.used)) {
      if (total + row.size <= diskLimit && count < 1500) {
        total += row.size
        count++
        continue
      }
      meta.delete(row.key)
      tx.objectStore('assets').delete(row.key)
    }
  }
}
async function save(key, file, hit, token) {
  if (file.size > 40 * MiB) return
  const db = await database()
  if (token !== generation) return
  const tx = db.transaction(['assets', 'metadata'], 'readwrite')
  if (!hit) tx.objectStore('assets').put(file, key)
  tx.objectStore('metadata').put({ key, size: file.size, used: Date.now() }, key)
  if (!hit && !cleanup)
    cleanup = setTimeout(() => {
      cleanup = null
      void prune().catch(() => {})
    }, 400)
}
function assetKey(path) {
  if (!scope || !principal() || scope !== principal() + '|' + manifest?.workspace) return
  if (/^projects\/files\/[a-f0-9]{64}$/.test(path)) return scope + '|' + path
  const step = /^projects\/([0-9a-f-]{36})\/\d+$/.exec(path)
  if (step && projects.has(step[1]))
    return scope + '|' + path + (path.endsWith('/0') ? '|' + projects.get(step[1]) : '')
  const m =
    /^messages\/([a-f0-9-]{36})\/(result|history(?:\/\d+)?|cover|views\/\d|program|overview|frames\/\d|(?:asset|candidate|original)\/[0-9a-f-]{36}|origin|media)$/.exec(
      path
    )
  if (!m) return
  const row = stamps.get(m[1])
  if (!row || row.active || !row.final) return
  return scope + '|' + path + '|' + (m[2] === 'cover' ? row.sheet : row.stamp || row.created)
}
export async function cached(path, file, load) {
  const key = assetKey(path)
  if (!key) return load()
  if (memory.has(key)) {
    const hit = memory.get(key)
    keep(key, hit)
    return file ? hit : JSON.parse(await hit.text())
  }
  if (!inflight.has(key)) {
    const token = generation
    const get = async () => {
      let blob = await read('assets', key).catch(() => null)
      const hit = !!blob
      if (token !== generation) throw Error('הסדנה התחלפה')
      if (!blob) {
        const result = await load()
        blob = file ? result : new Blob([JSON.stringify(result)], { type: 'application/json' })
      }
      if (token !== generation) throw Error('הסדנה התחלפה')
      keep(key, blob)
      void save(key, blob, hit, token).catch(() => {})
      return blob
    }
    inflight.set(
      key,
      get().finally(() => inflight.delete(key))
    )
  }
  const blob = await inflight.get(key)
  return file ? blob : JSON.parse(await blob.text())
}
export const currentScope = () => scope
export function indexDesigns(rows) {
  for (const row of rows) stamps.set(row.id, row)
}
function install(gallery) {
  const next = principal() + '|' + gallery.workspace
  if (next !== scope) {
    reset()
    scope = next
  }
  manifest = gallery
  stamps.clear()
  projects.clear()
  indexDesigns(gallery.designs)
  for (const x of gallery.projects) projects.set(x.id, x.uid)
}
function reset() {
  generation++
  scope = manifest = snapshotText = undefined
  stamps.clear()
  projects.clear()
  memory.clear()
  inflight.clear()
  bytes = 0
}
export function rememberLibrary(state) {
  const id = principal()
  if (!id || !state.gallery) return
  install(state.gallery)
  const messages = state.messages.filter((x) => x.task?.mode === 'design' && x.hasFile)
  const snapshot = { messages, gallery: state.gallery }
  const signature = JSON.stringify([state.gallery, ...messages.map((m) => [m.id, m.task.progress.time])])
  if (signature === snapshotText) return
  snapshotText = signature
  const token = generation
  void database()
    .then((db) => {
      if (token === generation)
        db.transaction('library', 'readwrite').objectStore('library').put(snapshot, id)
    })
    .catch(() => {})
}
export async function warmLibrary() {
  const id = principal(),
    token = generation
  if (!id || (!hosted && !localHost)) return
  const snapshot = await read('library', id).catch(() => null)
  if (!snapshot || scope || id !== principal() || token !== generation) return
  install(snapshot.gallery)
  return { ...snapshot, cached: true }
}
export function forgetLibrary() {
  const id = principal(),
    prior = scope
  reset()
  void database()
    .then((db) => {
      const tx = db.transaction(['assets', 'metadata', 'library'], 'readwrite')
      if (id) tx.objectStore('library').delete(id)
      if (!prior) return
      const range = IDBKeyRange.bound(prior + '|', prior + '|\uffff')
      for (const table of ['assets', 'metadata']) tx.objectStore(table).delete(range)
    })
    .catch(() => {})
}
window.addEventListener('workshop-forget', forgetLibrary)
