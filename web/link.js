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

const storage = 'partloom.device.v1'
let lastState,
  etag,
  saved,
  invite,
  peer,
  endpoint,
  session,
  tail = Promise.resolve()
if (hosted) {
  try {
    saved = JSON.parse(localStorage.getItem(storage))
  } catch {}
  if (!/^[\da-f]{64}$/.test(saved?.secret) || !/^[\da-f]{64}$/.test(saved?.peer)) saved = null
  peer = saved?.peer
  if (location.hash.startsWith('#link=')) {
    const token = /^#link=([\da-f]{64})\.([\da-f]{48})$/.exec(location.hash)
    history.replaceState(null, '', location.pathname + location.search)
    if (token && (!peer || peer === token[1] || confirm('להחליף את החיבור לסדנה אחרת?'))) {
      if (peer !== token[1]) saved = null
      peer = token[1]
      invite = token[2]
    }
  }
}
export const linked = () => Boolean(peer)
function disconnect() {
  try {
    session?.close()
  } catch {}
  session = null
}
export function forget() {
  disconnect()
  localStorage.removeItem(storage)
  location.reload()
}
const utf8 = new TextEncoder(),
  decode = new TextDecoder()
async function exchange(conn, meta, bytes) {
  const header = utf8.encode(JSON.stringify({ ...meta, length: bytes?.length || 0 }))
  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, header.length)
  await conn.write(size)
  await conn.write(header)
  for (let i = 0; i < bytes?.length; i += 65536) await conn.write(bytes.subarray(i, i + 65536))
  const raw = await conn.readExact(4)
  const n = new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0)
  if (n > 4096) throw Error()
  const result = JSON.parse(decode.decode(await conn.readExact(n)))
  if (!Number.isInteger(result.length) || result.length < 0 || result.length > 48 * 1024 ** 2)
    throw Error()
  const data = new Uint8Array(result.length)
  for (let i = 0; i < data.length; i += 65536)
    data.set(await conn.readExact(Math.min(65536, data.length - i)), i)
  return { ...result, data }
}
async function connect() {
  if (session) return session
  if (!endpoint) {
    const url = '/link/irohman_web.js'
    const mod = await import(url)
    await mod.default()
    saved ??= {
      peer,
      secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
        v.toString(16).padStart(2, '0')
      ).join(''),
    }
    endpoint = await mod.IrohLink.bind(saved.secret, '{}')
  }
  const conn = await endpoint.connect(peer, 'genie/partloom/1')
  if (conn.remoteId() !== peer) {
    conn.close()
    throw Error()
  }
  const { status } = await exchange(conn, { invite })
  if (status !== 200) {
    conn.close()
    try {
      if (JSON.parse(localStorage.getItem(storage))?.peer === peer) localStorage.removeItem(storage)
    } catch {}
    peer = undefined
    throw Object.assign(Error('הקישור פג או שהגישה בוטלה. צרו חיבור חדש במחשב המארח.'), { status })
  }
  invite = undefined
  try {
    localStorage.setItem(storage, JSON.stringify(saved))
  } catch {}
  return (session = conn)
}
async function deadline(p, ms) {
  let timer
  try {
    return await Promise.race([
      p,
      new Promise((_, fail) => {
        timer = setTimeout(() => fail(Error()), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
async function invoke(path, body, file) {
  let mime = 'application/json',
    bytes,
    response
  if (body instanceof FormData) {
    const payload = new Response(body)
    mime = payload.headers.get('content-type')
    bytes = new Uint8Array(await payload.arrayBuffer())
  } else if (body) bytes = utf8.encode(JSON.stringify(body))
  try {
    const conn = await deadline(connect(), 24000)
    response = await deadline(
      exchange(
        conn,
        { method: body ? 'POST' : 'GET', path, mime, since: path === 'state' ? etag : undefined },
        bytes
      ),
      bytes?.length > 1000000 ? 145000 : 45000
    )
  } catch (e) {
    disconnect()
    if (e?.status) throw e
    throw Error('אין חיבור ל־Genie Link. בדקו שהמחשב המארח פעיל.')
  }
  if (response.status === 304 && path === 'state' && lastState) return lastState
  if (response.status >= 400) {
    const message = JSON.parse(decode.decode(response.data)).error
    throw Object.assign(Error(message || 'הפעולה נכשלה'), { status: response.status })
  }
  if (file) return new Blob([response.data], { type: response.mime })
  const data = JSON.parse(decode.decode(response.data))
  if (path === 'state') {
    if (![...data.messages, ...data.jobs].every((m) => /^[a-f0-9-]{36}$/.test(m.id)))
      throw Error('Invalid response')
    data.hostOnly = false
    lastState = data
    etag = response.etag
  }
  return data
}
export function remote(path, body, file) {
  if (!peer || path === 'export' || path === 'sources') return standalone(path, body)
  const next = tail.then(() => invoke(path, body, file))
  tail = next.catch(() => {})
  return next
}
