export const maxSTL = 15 * 1024 ** 2
export const isSTL = (file) => file && /\.stl$/i.test(file.name) && file.size > 0 && file.size <= maxSTL

// A share POST and its redirect may run in different worker instances.
// Keep each handoff isolated, consume it once, and discard abandoned entries.
const lifetime = 120000
export async function exchange(token, file) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('partloom.incoming', 1)
    request.onupgradeneeded = () =>
      request.result.createObjectStore('files').createIndex('expires', 'expires')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite')
      const store = tx.objectStore('files')
      const now = Date.now()
      let incoming
      const expired = store.index('expires').openKeyCursor(IDBKeyRange.upperBound(now))
      expired.onsuccess = () => {
        const cursor = expired.result
        if (cursor) {
          store.delete(cursor.primaryKey)
          cursor.continue()
        }
      }
      if (file) store.add({ file, expires: now + lifetime }, token)
      else if (token) {
        const item = store.get(token)
        item.onsuccess = () => {
          if (item.result?.expires > now) incoming = item.result.file
          store.delete(token)
        }
      }
      tx.oncomplete = () => resolve(incoming)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
