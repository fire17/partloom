import { api } from './ui.js'
import { currentScope } from './cache.js'
import { changeCheckpoint, pendingRows, projects, projectCard, geometry } from './versions.js'
import { bundle, unbundle } from '../shared/bundle.js'

export const sharedFile = (hash) => 'projects/files/' + hash
const decoded = new WeakMap()
export async function sharedMesh(hash) {
  const file = await api(sharedFile(hash), null, true)
  if (!decoded.has(file)) decoded.set(file, decode(file))
  return decoded.get(file)
}
async function decode(file) {
  const buffer = await new Response(
    file.stream().pipeThrough(new DecompressionStream('gzip'))
  ).arrayBuffer()
  return unbundle(buffer)
}
export async function sharedSteps(card, latest = false) {
  const rows = []
  while (rows.length < card.count) {
    const batch = await api('projects/' + card.networkId + '/' + (rows.at(-1)?.seq || 0))
    if (!batch.length) break
    rows.push(...batch)
    if (latest) break
  }
  return rows.reverse()
}
function thumbnail(url) {
  const bytes = atob(url.split(',')[1])
  return new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type: 'image/webp' })
}

export function projectSync(update) {
  let online = false,
    workspace,
    timer,
    running = false,
    dirty = false,
    failures = 0
  const failed = new Set()
  // Another tab may have acquired the upload lock and acknowledged our edits.
  const receipts =
    typeof BroadcastChannel === 'function' ? new BroadcastChannel('partloom.checkpoints.v1') : null
  if (receipts)
    receipts.onmessage = async ({ data }) => {
      if (data?.scope !== currentScope() || !data?.id) return
      const card = await projectCard(data.id).catch(() => null)
      if (card?.sync?.scope === currentScope() && card?.sync) {
        failed.delete(data.id)
        update(card)
      }
    }
  function schedule(delay = 350) {
    dirty = true
    if (online && !running && !timer) timer = setTimeout(run, delay)
  }
  async function send(card) {
    const { id, ack, scope, source } = card.sync
    const rows = await pendingRows(card)
    if (!rows.length) throw Error('Missing revision')
    const key = rows[0].meshKey
    const body = new FormData()
    body.set('project', id)
    body.set('workspace', workspace)
    body.set('rows', JSON.stringify(rows))
    if (key) {
      body.set('source', key)
      if (key !== source) {
        const mesh = bundle(await geometry(key))
        const compressed = await new Response(
          mesh.stream().pipeThrough(new CompressionStream('gzip'))
        ).blob()
        body.set('mesh', compressed, 'geometry.gz')
      }
    }
    if (card.thumb?.startsWith('data:image/webp;') && ack + rows.length === card.count) {
      const image = thumbnail(card.thumb)
      const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer())
      const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
      if (card.sync.cover !== hash) body.set('cover', image, 'cover.webp')
    }
    if (!online || scope !== currentScope()) return
    const result = await api('projects', body)
    if (result?.card?.id !== id) throw Error('Missing receipt')
    const updated = await changeCheckpoint(card.id, (x) => {
      if (x.sync?.id !== id || x.sync.ack !== ack) return false
      x.sync.ack += rows.length
      x.sync.source = key
      x.sync.cover = result.card.cover
      return true
    })
    if (updated) {
      failed.delete(card.id)
      if (updated.count > updated.sync.ack) dirty = true
      update(updated)
      receipts?.postMessage({ scope, id: updated.id })
    }
  }
  async function flush() {
    do {
      dirty = false
      const pending = (await projects()).filter(
        (x) => x.sync && x.sync.scope === currentScope() && x.sync.ack < x.count
      )
      for (const card of pending) {
        if (!online) return
        if (failed.has(card.id)) continue
        try {
          await send(card)
        } catch {
          failed.add(card.id)
          update(card)
        }
      }
    } while (online && dirty)
  }
  async function run() {
    timer = null
    if (!online || running) return
    running = true
    failed.clear()
    try {
      if (navigator.locks) await navigator.locks.request('partloom.upload.' + workspace, flush)
      else await flush()
    } catch {
      failures++
      dirty = true
    } finally {
      running = false
      if (failed.size || dirty) schedule(Math.min(60000, 2000 * 2 ** Math.min(failures++, 5)))
      else failures = 0
    }
  }
  return {
    schedule,
    failed,
    connect(id) {
      const start = !!id && (!online || id !== workspace)
      online = !!id
      workspace = id
      if (start) {
        clearTimeout(timer)
        timer = null
        failures = 0
        schedule(50)
      }
    },
    async share(card, first = 0) {
      const scope = currentScope()
      if (!scope) return
      const updated = await changeCheckpoint(card.id, (x) => {
        if (x.sync?.scope === scope) return false
        x.sync = { scope, id: crypto.randomUUID(), ack: first }
        return true
      })
      if (updated) update(updated)
      clearTimeout(timer)
      timer = null
      schedule(0)
    },
  }
}
