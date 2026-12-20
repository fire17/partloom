// The local history doubles as a durable outbox. A checkpoint and the mesh it
// references commit together, including edits made while a tab is offline.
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
export const projectCard = (id) => read('projects', id)
export const versions = (id) => read('versions', id, 'project')
export const geometry = (key) => read('meshes', key)
export async function commit(row, data, thumb, scope) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'versions', 'meshes'], 'readwrite')
    const cards = tx.objectStore('projects')
    const req = cards.get(row.id)
    let card
    req.onsuccess = () => {
      const old = req.result
      const { id, title, created, kind, color, size } = row
      const sync = scope
        ? old?.sync?.scope === scope
          ? old.sync
          : { scope, id: crypto.randomUUID(), ack: old?.count || 0 }
        : undefined
      card = {
        sync,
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
      }
      cards.put(card)
      if (data) tx.objectStore('meshes').put(data, row.meshKey)
      tx.objectStore('versions').add({ ...row, uid: crypto.randomUUID() })
    }
    tx.oncomplete = () => resolve(card)
    tx.onabort = () => reject(tx.error)
  })
}
export async function changeCheckpoint(id, modify) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', 'readwrite')
    const cards = tx.objectStore('projects')
    const req = cards.get(id)
    let changed
    req.onsuccess = () => {
      const card = req.result
      if (card && modify(card)) {
        cards.put(card)
        changed = card
      }
    }
    tx.oncomplete = () => resolve(changed)
    tx.onabort = () => reject(tx.error)
  })
}
export async function pendingRows(card) {
  const db = await open()
  const { ack } = card.sync
  return new Promise((resolve, reject) => {
    const req = db.transaction('versions').objectStore('versions').index('project').openCursor(card.id)
    let skip = ack,
      bytes = 0
    const rows = []
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor || rows.length >= Math.min(60, card.count - ack)) return resolve(rows)
      if (skip) {
        cursor.advance(skip)
        skip = 0
        return
      }
      const row = cursor.value
      bytes += JSON.stringify(row).length
      if (rows.length && (row.meshKey !== rows[0].meshKey || bytes > 800000)) return resolve(rows)
      if (!row.uid) {
        // Stable retry ID when explicitly migrating pre-sync revisions.
        row.uid = card.sync.id.slice(0, 24) + row.key.toString(16).padStart(12, '0')
      }
      rows.push(row)
      cursor.continue()
    }
  })
}
