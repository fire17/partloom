import { sharedLink } from './tabs.js'
import { unpackSTL } from '../shared/packed.js'
import { generate, stl } from '../shared/geometry.js'
import { interpret } from '../shared/models.js'
export const hosted =
  location.hostname === '3d.akeyo.io' || document.documentElement.hasAttribute('data-hosted')
export async function standalone(path, body) {
  if (path === 'state') return { jobs: [], messages: [], bridge: false, offline: true }
  if (path === 'sources') return (await fetch('/sources.json')).json()
  if (path.startsWith('vehicles?')) {
    const { vehicles } = await (await fetch('/vehicles.json')).json()
    const query = new URLSearchParams(path.split('?')[1]).get('q').toLowerCase().split(/\s+/)
    const rows = vehicles.filter((v) =>
      query.every((t) =>
        [v.make, v.model, v.year, v.code, v.trim, v.body].join(' ').toLowerCase().includes(t)
      )
    )
    return { total: vehicles.length, count: rows.length, results: rows.slice(0, 50) }
  }
  if (path === 'messages' && !body.get('media') && !body.get('genie')) {
    const draft = interpret(body.get('body') || '')
    if (draft) return { draft }
  }
  if (path === 'export')
    return body instanceof FormData
      ? body.get('file')
      : new Blob([stl(generate(body.id, body.p))], { type: 'model/stl' })
  throw Error('כדי לעבוד עם הסדנה הפרטית צריך לחבר את Genie Link')
}

const printerSession = document.documentElement.hasAttribute('data-printer-session')
const storage = 'partloom.device.v1'
const utf8 = new TextEncoder(),
  decode = new TextDecoder()
const valid = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
// Fallback for legacy hosts and non-persistent file types.
const files = new Map()
function reusable(response) {
  if (response.status === 304) {
    const item = files.get(response.contentTag)
    if (!item) throw Error('הקובץ השתנה. נסו שוב.')
    files.delete(response.contentTag)
    files.set(response.contentTag, item)
    return item
  }
  if (response.status !== 200 || !valid(response.contentTag) || response.data.length > 12 * 1024 ** 2)
    return response
  files.set(response.contentTag, response)
  let bytes = 0
  for (const f of files.values()) bytes += f.data.length
  while (files.size > 12 || bytes > 12 * 1024 ** 2) {
    const first = files.keys().next().value
    bytes -= files.get(first).data.length
    files.delete(first)
  }
  return response
}
let lastState,
  etag,
  saved,
  invite,
  pass,
  peer,
  endpoint,
  session,
  waiting = false,
  blocked = false,
  tail = Promise.resolve()
const change = () => window.dispatchEvent(new Event('genie-update'))
const label = () =>
  /iPhone/.test(navigator.userAgent)
    ? 'iPhone'
    : /iPad/.test(navigator.userAgent)
      ? 'iPad'
      : /Android/.test(navigator.userAgent)
        ? 'Android'
        : /Macintosh/.test(navigator.userAgent)
          ? 'Mac'
          : /Windows/.test(navigator.userAgent)
            ? 'Windows'
            : 'Browser'
if (hosted) {
  try {
    if (!printerSession) saved = JSON.parse(localStorage.getItem(storage))
  } catch {}
  if (!valid(saved?.secret) || !valid(saved?.peer)) saved = null
  peer = saved?.peer
  if (/^#(link|room)=/.test(location.hash)) {
    const match = /^#(link|room)=([\da-f]{64})\.([\da-f]{48})$/.exec(location.hash)
    history.replaceState(null, '', location.pathname + location.search)
    if (match && (!peer || peer === match[2] || confirm('לעבור לסדנה אחרת?'))) {
      if (peer !== match[2]) saved = null
      peer = match[2]
      if (match[1] === 'link') invite = match[3]
      else pass = match[3]
    }
  }
  window.addEventListener('hashchange', () => {
    if (/^#(link|room)=/.test(location.hash)) location.reload()
  })
}
let discovering
async function discover() {
  if (!hosted || peer || !location.protocol.startsWith('http')) return
  if (!discovering) {
    discovering = fetch('/room.json', { cache: 'no-cache', signal: AbortSignal.timeout(5000) })
      .then((r) => r.json())
      .then((config) => {
        if (valid(config.peer)) peer = config.peer
      })
      .catch(() => {})
      .finally(() => {
        discovering = undefined
      })
  }
  return discovering
}
export const linked = () => Boolean(peer && !blocked)
export const identity = () => (saved?.client ? peer + '.' + saved.client : null)
export const member = () => Boolean(saved?.joined && !blocked && !waiting)
export function forget() {
  window.dispatchEvent(new Event('workshop-forget'))
  files.clear()
  localStorage.removeItem(storage)
  location.reload()
}
let lastTraffic = 0
function traffic() {
  lastTraffic = Date.now()
}
// Phones can freeze a network session without an offline event. Don't put
// the first state check behind a stale socket or an old thumbnail download.
export function resumeTransport() {
  if (hosted && lastTraffic && Date.now() - lastTraffic > 24000 && !session?.sending) {
    resetTransport()
    lastTraffic = 0
  }
}
async function receive(conn) {
  const raw = await conn.readExact(4)
  traffic()
  const n = new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0)
  if (n > 4096) throw Error('Invalid header')
  const result = JSON.parse(decode.decode(await conn.readExact(n)))
  if (!Number.isInteger(result.length) || result.length < 0 || result.length > 48 * 1024 ** 2)
    throw Error('Invalid response')
  const data = new Uint8Array(result.length)
  for (let i = 0; i < data.length; i += 65536) {
    data.set(await conn.readExact(Math.min(65536, data.length - i)), i)
    traffic()
  }
  return { ...result, data }
}
async function send(conn, meta, bytes) {
  const header = utf8.encode(JSON.stringify({ ...meta, length: bytes?.length || 0 }))
  const frame = new Uint8Array(4 + header.length)
  new DataView(frame.buffer).setUint32(0, header.length)
  frame.set(header, 4)
  await conn.write(frame)
  traffic()
  for (let i = 0; i < bytes?.length; i += 65536) {
    await conn.write(bytes.subarray(i, i + 65536))
    traffic()
  }
}
// A connection belongs to the current page lifetime. Never keep a dead
// relay across a restored page, and keep the original device identity.
let lifecycle = new AbortController()
let boot,
  importAttempt = 0
function resetTransport() {
  lifecycle.abort()
  lifecycle = new AbortController()
  disconnect()
  try {
    endpoint?.close()
  } catch {}
  endpoint = null
}
if (hosted) {
  window.addEventListener('pagehide', leaveBrowser)
  window.addEventListener('offline', leaveBrowser)
  document.addEventListener('freeze', leaveBrowser)
  window.addEventListener('storage', (e) => {
    if (e.key === storage && !e.newValue) {
      window.dispatchEvent(new Event('workshop-forget'))
      leaveBrowser()
      location.reload()
    }
  })
}
function disconnect(s = session) {
  if (!s) return
  if (session === s) session = null
  s.reply?.reject(Error('Offline'))
  for (const reply of s.pending.values()) reply.reject(Error('Offline'))
  s.pending.clear()
  try {
    s.conn.close()
  } catch {}
}
async function listen(s) {
  try {
    while (session === s) {
      const response = await receive(s.conn)
      if (response.change) {
        change()
        pool?.changed()
        continue
      }
      if (s.fast) {
        const reply = s.pending.get(response.request)
        if (!reply) throw Error('Unexpected response')
        s.pending.delete(response.request)
        reply.resolve(response)
        continue
      }
      if (!s.reply) throw Error('Unexpected response')
      s.reply.resolve(response)
      s.reply = null
    }
  } catch {
    if (session === s) {
      resetTransport()
      setTimeout(change, 400)
    }
  }
}
async function exchange(s, meta, bytes) {
  if (s.fast) {
    const request = ++s.sequence
    const response = new Promise((resolve, reject) => s.pending.set(request, { resolve, reject }))
    s.writing = s.writing.then(() => send(s.conn, { ...meta, request }, bytes))
    return (await Promise.all([response, s.writing]))[0]
  }
  if (!s.push) {
    await send(s.conn, meta, bytes)
    return receive(s.conn)
  }
  const response = new Promise((resolve, reject) => {
    s.reply = { resolve, reject }
  })
  return (await Promise.all([response, send(s.conn, meta, bytes)]))[0]
}
function remember(joined) {
  if (printerSession) return
  saved.joined = joined
  try {
    localStorage.setItem(storage, JSON.stringify(saved))
  } catch {}
}
function revoked() {
  window.dispatchEvent(new Event('workshop-forget'))
  files.clear()
  blocked = true
  remember(false)
  lastState = etag = undefined
  disconnect()
  throw Object.assign(Error('הגישה לסדנה בוטלה'), { status: 403 })
}
async function connect(initial) {
  if (session) return session
  if (!endpoint) {
    if (!boot) {
      const url = '/link/irohman_web.js' + (importAttempt ? '?retry=' + importAttempt : '')
      boot = import(url).then(async (mod) => {
        await mod.default()
        return mod
      })
    }
    let mod
    try {
      mod = await deadline(boot, 10000)
    } catch (e) {
      // A browser can remember a failed dynamic import for this entire page.
      boot = null
      importAttempt++
      throw e
    }
    saved ??= {
      peer,
      secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
        v.toString(16).padStart(2, '0')
      ).join(''),
    }
    endpoint = await deadline(mod.IrohLink.bind(saved.secret, '{}'), 8000, true)
    saved.client = endpoint.nodeId()
  }
  const conn = await deadline(endpoint.connect(peer, 'genie/partloom/1'), 10000, true)
  try {
    if (conn.remoteId() !== peer) throw Error('Unexpected host')
    await deadline(
      send(conn, {
        invite,
        pass,
        discover: true,
        printer: printerSession,
        push: true,
        fast: typeof DecompressionStream === 'function',
        initial,
        since: initial ? etag : undefined,
        label:
          label() +
          ' ' +
          [
            'Mint',
            'Olive',
            'Sky',
            'Coral',
            'Peach',
            'Lime',
            'Amber',
            'Lilac',
            'Ocean',
            'Berry',
            'Iris',
            'Rose',
            'Indigo',
            'Gold',
            'Teal',
            'Pearl',
          ][parseInt(saved.client.slice(0, 1), 16)],
      }),
      5000
    )
    const hello = await deadline(receive(conn), 6000)
    if (hello.status === 403) revoked()
    if (printerSession && hello.scope !== 'printer') throw Error('Update host')
    if (hello.status !== 200) throw Error('Unavailable')
    invite = pass = undefined
    waiting = hello.scope === 'waiting'
    if (waiting && saved?.joined) window.dispatchEvent(new Event('workshop-forget'))
    remember(!waiting)
    session = {
      conn,
      push: hello.push,
      fast: hello.fast,
      sequence: 0,
      pending: new Map(),
      writing: Promise.resolve(),
      initial: hello.initial && { ...hello.initial, data: hello.data },
    }
    if (hello.push) void listen(session)
    return session
  } catch (e) {
    conn.close()
    throw e
  }
}
async function deadline(p, ms, closeLate = false) {
  const { signal } = lifecycle
  let timer, cancel
  try {
    return await Promise.race([
      p,
      new Promise((_, fail) => {
        cancel = () => fail(Error('Disconnected'))
        signal.addEventListener('abort', cancel, { once: true })
        timer = setTimeout(() => fail(Error('Timeout')), ms)
      }),
    ])
  } catch (e) {
    if (closeLate) void p.then((resource) => resource.close()).catch(() => {})
    throw e
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
function mergeRows(old, patch) {
  const byId = new Map(old.map((row) => [row.id, row]))
  for (const row of patch.changed) byId.set(row.id, row)
  return patch.order.map((id) => byId.get(id))
}
async function invoke(path, body, file) {
  const epoch = lifecycle
  let mime = 'application/json',
    bytes,
    response
  if (body instanceof FormData) {
    const payload = new Response(body)
    mime = payload.headers.get('content-type')
    bytes = new Uint8Array(await payload.arrayBuffer())
  } else if (body) bytes = utf8.encode(JSON.stringify(body))
  try {
    if (epoch !== lifecycle) throw Error('Disconnected')
    const s = await connect(path === 'state')
    if (waiting && path !== 'state') return standalone(path, body)
    if (body) s.sending = true
    if (path === 'state' && s.initial) {
      response = s.initial
      s.initial = null
    } else
      response = await deadline(
        exchange(
          s,
          {
            method: body ? 'POST' : 'GET',
            path,
            mime,
            pack: true,
            cadGzip: file && path.includes('/original/') && typeof DecompressionStream === 'function',
            reuse: file && !body ? (s.fast ? [] : [...files.keys()]) : undefined,
            since: path === 'state' ? etag : undefined,
          },
          bytes
        ),
        path === 'state' ? 7500 : bytes?.length > 1000000 || file ? 145000 : 35000
      )
    if (body) s.sending = false
  } catch (e) {
    if (epoch === lifecycle) resetTransport()
    if (e?.status) throw e
    throw Error('אין חיבור ל־Genie Link. מנסים להתחבר מחדש לסדנה.')
  }
  if (response.waiting) {
    if (!waiting) {
      window.dispatchEvent(new Event('workshop-forget'))
      remember(false)
      lastState = etag = undefined
    }
    waiting = true
    return { ...(await standalone('state')), waiting: true, deviceName: response.name }
  }
  if (waiting) {
    waiting = false
    remember(true)
  }
  if (response.status === 304 && path === 'state' && lastState) return lastState
  if (response.status >= 400) {
    if (response.status === 403 && path === 'state') revoked()
    const message = JSON.parse(decode.decode(response.data)).error
    throw Object.assign(Error(message || 'הפעולה נכשלה'), { status: response.status })
  }
  if (file && !body) response = reusable(response)
  if (file && response.compressed && ['model/stl', 'application/octet-stream'].includes(response.mime)) {
    const stream = new Blob([response.data]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream, { headers: { 'content-type': response.mime } }).blob()
  }
  if (file && response.mime === 'application/x-partloom-mesh') {
    const stream = new Blob([response.data]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Blob([unpackSTL(new Uint8Array(await new Response(stream).arrayBuffer()))], {
      type: 'model/stl',
    })
  }
  if (file) return new Blob([response.data], { type: response.mime })
  if (response.jsonGzip)
    response.data = await new Response(
      new Blob([response.data]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).arrayBuffer()
  const data = JSON.parse(decode.decode(response.data))
  if (path === 'state') {
    if (response.base) {
      if (response.base !== etag || !lastState?.gallery) {
        etag = undefined
        throw Error('State changed')
      }
      data.messages = mergeRows(lastState.messages, data.messages)
      for (const field of ['projects', 'designs'])
        data.gallery[field] = mergeRows(lastState.gallery[field], data.gallery[field])
    }
    if (![...data.messages, ...data.jobs].every((m) => /^[a-f0-9-]{36}$/.test(m.id)))
      throw Error('Invalid response')
    data.hostOnly = false
    lastState = data
    etag = response.etag
  }
  return data
}
export async function remote(path, body, file) {
  if (path === 'export' || path === 'sources') return standalone(path, body)
  await discover()
  if (!linked() || (waiting && path !== 'state')) return standalone(path, body)
  if (printerSession || !navigator.locks || typeof BroadcastChannel === 'undefined')
    return serialized(path, body, file)
  pool ??= sharedLink(peer, {
    invoke: serialized,
    changed: change,
    close: resetTransport,
    identify: () => saved?.client,
    reload: reloadIdentity,
  })
  try {
    const result = await pool.call(path, body, file, !!(invite || pass))
    if (path === 'state') waiting = !!result.waiting
    return result
  } catch (e) {
    if (e.status === 403 && path === 'state' && !blocked && saved) revoked()
    throw e
  }
}
let pool
function reloadIdentity() {
  try {
    const record = JSON.parse(localStorage.getItem(storage))
    if (record?.peer === peer && valid(record.secret) && valid(record.client)) saved = record
  } catch {}
}
export function leaveBrowser() {
  pool?.dispose()
  pool = null
  resetTransport()
}
const lanes = [Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()]
let cursor = 0
function serialized(path, body, file) {
  const epoch = lifecycle
  const lane = session?.fast && !waiting && !body && path !== 'state' ? cursor++ % lanes.length : -1
  const next = (lane < 0 ? tail : lanes[lane]).then(() => {
    // A stale queued download should not hold up reconnection. Let the
    // outbox retain unsent submissions with their original submission IDs.
    if (epoch !== lifecycle) throw Error('החיבור מתחדש. נסו שוב.')
    if (blocked) return standalone(path, body)
    return invoke(path, body, file)
  })
  if (lane < 0) tail = next.catch(() => {})
  else lanes[lane] = next.catch(() => {})
  return next
}
