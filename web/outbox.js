import { hosted, identity, member } from './link.js'
import { $, api } from './ui.js'

let connection
function store(method, record) {
  connection ??= new Promise((resolve, reject) => {
    const open = indexedDB.open('partloom-outbox', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('pending', { keyPath: 'id' })
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  return connection.then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('pending', 'readwrite')
        const request = tx.objectStore('pending')[method](record)
        tx.oncomplete = () => resolve(request.result)
        tx.onabort = () => reject(tx.error)
      })
  )
}

// The host deduplicates the submission ID even if two tabs replay one record.
export function outbox(sync) {
  let loaded,
    draining,
    available = false
  const pending = new Map()
  function render() {
    const list = $('#outbox')
    list.replaceChildren()
    for (const job of pending.values()) {
      const item = document.createElement('div'),
        text = document.createElement('span')
      text.textContent =
        (job.error || (job.sending ? 'בשליחה…' : 'נשמר במכשיר · יישלח כשהחיבור יחזור')) +
        ' · ' +
        job.title
      const button = document.createElement('button')
      button.className = 'outline'
      button.textContent = 'ביטול ניסיון חוזר'
      button.disabled = !!job.sending
      button.onclick = async () => {
        await store('delete', job.id)
        pending.delete(job.id)
        window.dispatchEvent(new CustomEvent('outbox-cancel', { detail: job.id }))
        render()
      }
      item.append(text, button)
      list.append(item)
    }
  }
  async function init() {
    if (!hosted || !member() || !identity()) return
    if (!loaded)
      loaded = store('getAll')
        .then((rows) => {
          for (const job of rows.sort((a, b) => a.created - b.created))
            if (job.device === identity()) pending.set(job.id, job)
          render()
        })
        .catch(() => false)
    return loaded
  }
  async function drain() {
    if (draining || !available || !pending.size || !member()) return
    draining = true
    let delivered = false
    try {
      for (const job of pending.values()) {
        if (job.error || job.device !== identity()) continue
        const f = new FormData()
        for (const [key, v] of job.fields) f.append(key, v)
        job.sending = true
        render()
        try {
          const receipt = await api('messages', f)
          if (!receipt.id) throw Error('No receipt')
          pending.delete(job.id)
          await store('delete', job.id)
          delivered = true
        } catch (e) {
          if (!e.status || e.status >= 500 || e.status === 429) break
          job.error = e.message
          await store('put', { ...job, sending: false })
        } finally {
          job.sending = false
          render()
        }
      }
    } finally {
      draining = false
    }
    if (delivered) void sync()
  }
  return {
    async refresh(online) {
      available = online
      if (!hosted) return
      if (!member()) {
        pending.clear()
        loaded = null
        render()
        return
      }
      await init()
      await drain()
    },
    async send(form) {
      const id = form.get('submission') || crypto.randomUUID()
      form.set('submission', id)
      if (!hosted || !member() || !identity() || (await init()) === false) return api('messages', form)
      const job = {
        id,
        device: identity(),
        created: Date.now(),
        fields: [...form],
        title: String(form.get('body') || 'קובץ').slice(0, 85),
      }
      try {
        await store('put', job)
      } catch {
        return api('messages', form)
      }
      pending.set(id, job)
      render()
      if (available) void drain()
      return { stored: true }
    },
  }
}
