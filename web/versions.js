// Browser-only work stays on this device. The immutable import is shared by
// all its scale/name/colour edits. A revision and its mesh commit together.
let ready
function open() {
  if (!ready)
    ready = new Promise((resolve, reject) => {
      const req = indexedDB.open('partloom.versions', 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('projects', { keyPath: 'id' })
        db.createObjectStore('versions', { keyPath: 'key', autoIncrement: true }).createIndex(
          'project',
          'id'
        )
        db.createObjectStore('meshes')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  return ready
}
async function read(store, key, index) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const table = db.transaction(store).objectStore(store)
    const req = index ? table.index(index).getAll(key) : key ? table.get(key) : table.getAll()
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export const projects = () => read('projects')
export const versions = (id) => read('versions', id, 'project')
export const geometry = (key) => read('meshes', key)
export async function commit(row, data, thumb) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'versions', 'meshes'], 'readwrite')
    const cards = tx.objectStore('projects')
    const req = cards.get(row.id)
    req.onsuccess = () => {
      const old = req.result
      const { id, title, created, kind, color, size } = row
      cards.put({
        id,
        title,
        from: row.from,
        parent: row.parent,
        created,
        kind,
        color,
        size,
        thumb: thumb || old?.thumb,
        count: (old?.count || 0) + 1,
        local: true,
      })
      if (data) tx.objectStore('meshes').put(data, row.meshKey)
      tx.objectStore('versions').add(row)
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
