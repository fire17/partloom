import { projectStore } from './projects.js'
import { maintainVideoRuntime } from './video-runtime.js'
import { youtubeReference } from '../shared/youtube.js'
import { printers } from './printers.js'
import { strategies } from './intent.js'
import { MAX_BASE_BYTES, inspectBase } from './base.js'
import { validatedProgram } from './program.js'
import { buildModel } from './design.js'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { workshop } from './workshop.js'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync, existsSync, writeFileSync, readFileSync, statSync, createReadStream } from 'node:fs'
import { extname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { interpret } from '../shared/models.js'
import { suggest, aiEnabled } from './ai.js'

let previews = 0
const compress = promisify(gzip)
const dir = process.env.PARTLOOM_DATA || '.data',
  port = Number(process.env.PORT || 4317)
const socket = process.env.PARTLOOM_SOCKET
if (existsSync(join(dir, 'remote-host')))
  throw Error('This data directory is a retired host. Connect to the workshop instead.')
if (process.env.PARTLOOM_CLOUD === '1' && !socket) throw Error('Cloud service requires a private socket')
mkdirSync(dir, { recursive: true, mode: 0o700 })
function secret(name) {
  const path = join(dir, name + '.key')
  if (!existsSync(path))
    writeFileSync(path, randomBytes(24).toString('hex'), { mode: 0o600, flag: 'wx' })
  return readFileSync(path, 'utf8').trim()
}
const keys = { studio: secret('studio'), bridge: secret('bridge') }
const equal = (a, b) =>
  typeof a === 'string' &&
  a.length === 48 &&
  /^[a-f0-9]+$/.test(a) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b))
const configuredOrigin = process.env.PARTLOOM_ORIGIN
if (
  configuredOrigin &&
  (!configuredOrigin.startsWith('https://') || configuredOrigin !== new URL(configuredOrigin).origin)
)
  throw Error('PARTLOOM_ORIGIN must be an exact HTTPS origin')
const db = new DatabaseSync(join(dir, 'workspace.sqlite'))
db.exec(`PRAGMA journal_mode=WAL; PRAGMA journal_size_limit=4194304;
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, name TEXT, created INTEGER, status TEXT, size TEXT, material TEXT, color TEXT,
 hash TEXT, file BLOB, lease TEXT, until INTEGER);
CREATE TABLE IF NOT EXISTS frames(id TEXT,idx INTEGER,mime TEXT,data BLOB,PRIMARY KEY(id,idx));
CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY, file BLOB);
CREATE TABLE IF NOT EXISTS receipts(key TEXT, device TEXT, id TEXT UNIQUE, author TEXT, PRIMARY KEY(key,device));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, created INTEGER, body TEXT, reply TEXT, draft TEXT, mime TEXT, media BLOB);`)
const sql = (q) => db.prepare(q)
const worker = new Worker(new URL('./compute.js', import.meta.url))
const waiting = new Map()
worker.on('message', ({ id, result, error }) => {
  const p = waiting.get(id)
  waiting.delete(id)
  if (error) p.reject(problem(422, error))
  else p.resolve(result)
})
const compute = (op, data) =>
  new Promise((resolve, reject) => {
    if (waiting.size >= 10) return reject(problem(429, 'השרת עסוק, נסו שוב'))
    const id = randomUUID()
    waiting.set(id, { resolve, reject })
    worker.postMessage({ id, op, data })
  })
const problem = (status, message) => Object.assign(new Error(message), { status })
function ensure(ok, message = 'בקשה שגויה', status = 400) {
  if (!ok) throw problem(status, message)
}
const streams = new Set()
const collection = projectStore(db)
let gallery
function broadcast() {
  gallery = null
  for (const res of streams) res.write('data: updated\n\n')
}
// The SQL lookup remains the access/existence gate even for a hot representation.
const rendered = new Map()
let renderedBytes = 0
function reusableRender(op, key, data) {
  const id = op + ':' + key
  const known = rendered.get(id)
  if (known) {
    rendered.delete(id)
    rendered.set(id, known)
    return known.promise
  }
  const item = { bytes: 0 }
  item.promise = compute(op, data).then(
    (result) => {
      item.bytes = result.byteLength
      renderedBytes += item.bytes
      for (const [k, v] of rendered) {
        if (renderedBytes <= 48 * 1024 ** 2) break
        if (!v.bytes) continue
        renderedBytes -= v.bytes
        rendered.delete(k)
      }
      return result
    },
    (err) => {
      rendered.delete(id)
      throw err
    }
  )
  rendered.set(id, item)
  return item.promise
}
const genie = workshop(db, dir, broadcast)
if (genie.info(false).enabled) maintainVideoRuntime(dir)
// The physical operator can signal this chat once, within a window explicitly
// opened by the local host. Only the host chooses the message and target.
const assistance = genie.info(true).direct
  ? {
      start(station) {
        ensure(!genie.busy(), 'תור העבודה מלא', 429)
        const id = randomUUID()
        const body =
          'המפעיל ליד המדפסת ביקש עזרה בחיבור. מזהה התחנה בסדנה הוא ' +
          station +
          '. בדוק עכשיו את מצב התחנה הזו באמצעות npm run printer מתוך פרויקט Partloom. אפשר לבקש בדיקה חוזרת או הכנת דיסק בדיקה באמצעות check או prepare עם מזהה התחנה. דווח כאן מה הצליח ומה עדיין דורש פעולה ליד המדפסת. אין להתחיל הדפסה או לבצע פעולות אחרות במחשב המרוחק.'
        db.exec('BEGIN IMMEDIATE')
        try {
          sql('INSERT INTO messages(id,created,body,reply,draft) VALUES(?,?,?,?,?)').run(
            id,
            Date.now(),
            body,
            '',
            'null'
          )
          genie.enqueue({ id, mode: 'thread', body })
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        broadcast()
        return id
      },
      status(id) {
        const stage = genie.task(id)?.progress.stage
        if (stage === 'answered' || stage === 'ready') return 'answered'
        if (stage === 'working') return 'working'
        return ['queued', 'opening', 'inbox', 'routing', 'starting'].includes(stage) ? 'queued' : 'error'
      },
    }
  : undefined
const stations = printers(sql, broadcast, Date.now, assistance)
setInterval(stations.sweep, 5000).unref()
let lastSeen = 0
setInterval(() => {
  for (const res of streams) res.write(': heartbeat\n\n')
}, 15000).unref()
async function read(req, max = 16384) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    ensure(size <= max, 'קובץ גדול מדי', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function json(req, max) {
  try {
    return JSON.parse(await read(req, max))
  } catch {
    throw problem(400, 'בקשת JSON לא תקינה')
  }
}
async function form(req, max) {
  const body = await read(req, max)
  try {
    return await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'content-type': req.headers['content-type'] },
      body,
    }).formData()
  } catch {
    throw problem(400, 'העלאה לא תקינה')
  }
}
const types = {
  '.wasm': 'application/wasm',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
const imageTypes = ['image/jpeg', 'image/webp', 'image/png']
const mediaTypes = [...imageTypes, 'video/mp4', 'video/quicktime', 'video/webm']
const hash = (data) => createHash('sha256').update(data).digest('hex')
function canDelete(id, owner, sender) {
  if (owner || sql('SELECT 1 FROM receipts WHERE id=? AND device=?').get(id, sender)) return true
  return !sql(
    'SELECT 1 FROM results WHERE id=? UNION ALL SELECT 1 FROM build_frames WHERE id=? LIMIT 1'
  ).get(id, id)
}
// Reuse the same per-device receipts, permissions and discovery votes for
// archived branches. The SQL fragments here are fixed by the server.
function messageRows(owner, sender, selection, ...values) {
  return sql(
    'SELECT id,created,body,reply,draft,mime,(SELECT COUNT(*) FROM frames WHERE frames.id=messages.id) AS frameCount,(SELECT key FROM receipts WHERE receipts.id=messages.id AND device=?) AS submission,(SELECT author FROM receipts WHERE receipts.id=messages.id) AS author,EXISTS(SELECT 1 FROM results WHERE results.id=messages.id) AS hasFile FROM messages ' +
      selection
  )
    .all(sender, ...values)
    .map((m) => ({
      ...m,
      canDelete: canDelete(m.id, owner, sender),
      draft: JSON.parse(m.draft),
      task: genie.task(m.id, sender),
    }))
    .filter((m) => owner || m.task?.mode !== 'thread')
}
function branch(id, sender) {
  const ids = []
  while (id && !ids.includes(id) && ids.length < 60) {
    const task = sql(`SELECT COALESCE(c.prior,t.parent) AS prior FROM tasks t
      LEFT JOIN conversation c ON c.job=t.id WHERE t.id=? AND t.mode='design'`).get(id)
    if (!task) break
    ids.push(id)
    id = task.prior
  }
  ensure(ids.length, 'העבודה לא נמצאה', 404)
  const series = genie.task(ids.at(-1))?.series
  if (series)
    for (const { job } of sql('SELECT job FROM video_series WHERE group_id=?').all(series.id))
      ids.push(job)
  return messageRows(
    false,
    sender,
    'WHERE id IN (' + ids.map(() => '?').join(',') + ') ORDER BY created DESC,rowid DESC',
    ...ids
  )
}
// A conversation has one entry per independent branch. Model versions
// remain under that entry, including when two clients fork the same model.
function sessions(offset) {
  const rows = sql(`SELECT m.id,m.created,substr(m.body,1,180) AS body,r.author,
    t.parent,c.prior,t.revision,json_extract(t.progress,'$.stage') AS stage,
    substr(json_extract(t.progress,'$.label'),1,120) AS label,
    EXISTS(SELECT 1 FROM results WHERE results.id=m.id) AS hasFile
    FROM messages m JOIN tasks t ON m.id=t.id LEFT JOIN receipts r ON m.id=r.id
    LEFT JOIN conversation c ON c.job=m.id
    WHERE t.mode='design' AND (t.active>0 OR NOT EXISTS (
      SELECT 1 FROM tasks child WHERE child.mode='design' AND child.parent=t.id
      AND NOT EXISTS (SELECT 1 FROM conversation x WHERE x.job=child.id)
      UNION ALL SELECT 1 FROM conversation WHERE prior=t.id))
    ORDER BY m.created DESC,m.rowid DESC LIMIT 81 OFFSET ?`).all(offset)
  return {
    more: rows.length > 80,
    items: rows.slice(0, 80).map(({ stage, label, parent, prior, revision, ...m }) => ({
      ...m,
      task: { mode: 'design', parent, prior, revision, progress: { stage, label } },
    })),
  }
}
function state(owner, sender) {
  const jobs = sql(
    'SELECT id,name,status,size,material,color,created FROM jobs ORDER BY created DESC LIMIT 100'
  )
    .all()
    .map((j) => ({ ...j, size: JSON.parse(j.size) }))
  // Keep in-flight designs reachable even if the room has a busy message feed.
  const messages = messageRows(
    owner,
    sender,
    'WHERE id IN (SELECT id FROM messages ORDER BY created DESC,rowid DESC LIMIT 100) OR id IN (SELECT id FROM tasks WHERE active>0) ORDER BY created DESC,rowid DESC'
  )
  return {
    jobs,
    messages,
    gallery: (gallery ??= {
      workspace: collection.workspace,
      designs: genie.archive.list(),
      projects: collection.list(),
    }),
    genie: genie.info(owner),
    bridge: Date.now() - lastSeen < 18000 || stations.list().length > 0,
    printers: stations.list(),
    ai: aiEnabled(),
  }
}
async function design(req) {
  const type = req.headers['content-type'] || ''
  let data, material, color, name
  if (type.startsWith('multipart/form-data')) {
    const f = await form(req, 16 * 1024 ** 2)
    const file = f.get('file')
    ensure(file instanceof File)
    data = new Uint8Array(await file.arrayBuffer())
    material = f.get('material')
    color = f.get('color')
    name = file.name
  } else {
    data = await json(req)
    material = data.material
    color = data.color
    name = data.name
  }
  const part = await compute('stl', data)
  if (typeof name === 'string' && name.trim()) part.name = name.trim().slice(0, 80)
  return {
    ...part,
    material: ['PLA', 'PETG', 'ABS', 'ASA', 'TPU'].includes(material) ? material : 'PLA',
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : null,
  }
}
async function handle(req, res) {
  const { method, headers: h } = req,
    host = h.host
  const local =
    [`localhost:${port}`, `127.0.0.1:${port}`].includes(host) &&
    !h.forwarded &&
    !h['x-forwarded-for'] &&
    !h['x-forwarded-host'] &&
    !h['tailscale-user-login']
  let remote = configuredOrigin
  if (!local && !remote) {
    try {
      remote = readFileSync(join(dir, 'share-origin'), 'utf8').trim()
    } catch {}
  }
  ensure(local || (remote && 'https://' + host === remote), 'כתובת שרת לא מורשית', 403)
  const origin = local ? 'http://' + host : remote
  const landing =
    local &&
    method === 'GET' &&
    req.url === '/' &&
    h['sec-fetch-mode'] === 'navigate' &&
    h['sec-fetch-dest'] === 'document'
  ensure(landing || !h.origin || h.origin === origin, 'מקור לא מורשה', 403)
  ensure(
    landing || !h['sec-fetch-site'] || ['same-origin', 'none'].includes(h['sec-fetch-site']),
    'מקור לא מורשה',
    403
  )
  const url = new URL(req.url, origin),
    path = url.pathname
  const post = method === 'POST'
  ensure(post || method === 'GET' || method === 'HEAD', 'שיטה לא מורשית', 405)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://en.wikipedia.org https://he.wikipedia.org https://commons.wikimedia.org https://upload.wikimedia.org https://thumb.wikimedia.org; img-src 'self' blob: data: https://upload.wikimedia.org https://thumb.wikimedia.org; media-src 'self' blob:"
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const send = async (value) => {
    const raw = JSON.stringify(value)
    if (!post && !h['x-genie-role'] && path === '/api/state') {
      const tag = '"' + hash(raw) + '"'
      res.setHeader('ETag', tag)
      if (h['if-none-match'] === tag) {
        res.writeHead(304)
        return res.end()
      }
    }
    if (
      !h['x-genie-role'] &&
      raw.length > 4096 &&
      /(?:^|,\s*)gzip(?:,|$)/i.test(h['accept-encoding'] || '')
    ) {
      const bytes = await compress(raw, { level: 3 })
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-encoding': 'gzip',
        vary: 'Accept-Encoding',
      })
      return res.end(bytes)
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(raw)
  }
  const file = (bytes, filename, more = {}) => {
    res.writeHead(200, {
      'content-type': 'model/stl',
      'Content-Disposition': 'attachment; filename="' + filename + '.stl"',
      ...more,
    })
    res.end(bytes)
  }
  if (!path.startsWith('/api/')) {
    const asset = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    ensure(
      !post && /^[A-Za-z0-9._-]+$/.test(asset) && types[extname(asset)] && existsSync('dist/' + asset),
      'לא נמצא',
      404
    )
    const compressed = /\bgzip\b/.test(h['accept-encoding'] || '') && existsSync('dist/' + asset + '.gz')
    const assetPath = 'dist/' + asset + (compressed ? '.gz' : '')
    const stat = statSync(assetPath)
    const tag = 'W/"' + stat.size + '-' + stat.mtimeMs + '"'
    res.setHeader('Cache-Control', 'private, no-cache')
    res.setHeader('ETag', tag)
    res.setHeader('Vary', 'Accept-Encoding')
    if (h['if-none-match'] === tag) {
      res.writeHead(304)
      return res.end()
    }
    res.writeHead(200, {
      'Content-Type': types[extname(asset)],
      'Content-Length': stat.size,
      ...(compressed ? { 'Content-Encoding': 'gzip' } : {}),
    })
    return createReadStream(assetPath).pipe(res)
  }
  if (post) ensure(h['x-partloom'] === '1', 'נדרש לקוח מורשה', 403)
  const bearer = h.authorization?.replace(/^Bearer /, '')
  if (path.startsWith('/api/bridge/')) {
    ensure(post && equal(bearer, keys.bridge), 'מפתח גשר שגוי', 401)
    const now = Date.now(),
      wasOffline = now - lastSeen >= 18000
    lastSeen = now
    if (wasOffline) broadcast()
    if (path === '/api/bridge/next') {
      const job = sql(
        "SELECT * FROM jobs WHERE status='queued' OR (status='sending' AND until<?) ORDER BY created LIMIT 1"
      ).get(now)
      if (!job) {
        res.writeHead(204)
        return res.end()
      }
      const lease = randomUUID()
      sql("UPDATE jobs SET status='sending',lease=?,until=? WHERE id=?").run(lease, now + 120000, job.id)
      broadcast()
      return file(job.file, job.id, {
        'x-job': job.id,
        'x-lease': lease,
        'x-sha256': job.hash,
        'x-material': job.material,
        'x-color': job.color || '',
      })
    }
    if (path === '/api/bridge/ack') {
      const { id, lease, sha } = await json(req)
      const changed = sql(
        "UPDATE jobs SET status='delivered',lease=NULL WHERE id=? AND lease=? AND hash=? AND status='sending'"
      ).run(id, lease, sha)
      ensure(changed.changes === 1, 'אישור מסירה שגוי', 409)
      broadcast()
      return send({ ok: true })
    }
    throw problem(404, 'לא נמצא')
  }
  if (path === '/api/login' && post) {
    ensure(equal((await json(req)).key, keys.studio), 'מפתח שגוי', 401)
    res.setHeader(
      'Set-Cookie',
      '__Host-partloom=' + keys.studio + '; HttpOnly; Secure; Path=/; SameSite=Strict'
    )
    return send({ ok: true })
  }
  const cookie = h.cookie?.match(/(?:^|; )__Host-partloom=([a-f0-9]{48})(?:;|$)/)?.[1]
  ensure(local || equal(cookie, keys.studio) || equal(bearer, keys.studio), 'נדרש מפתח לסדנה', 401)
  const pack = local && h['x-genie-pack'] === '1'
  const hostOnly = local && !h['x-genie-role']
  const owner = hostOnly || (local && h['x-genie-role'] === 'owner')
  const device = local && h['x-genie-role'] ? h['x-genie-device'] : undefined
  const sender = device || (hostOnly ? 'host' : 'studio')
  if (path.startsWith('/api/video-turns/') && post) {
    ensure(hostOnly && genie.videoAgent && equal(bearer, keys.studio), 'Private connector only', 403)
    const key = path.slice('/api/video-turns/'.length)
    const data = await json(req, 512 * 1024)
    if (key === 'wait') {
      const result = await genie.videoAgent.wait(res)
      if (!res.destroyed) return send(result)
      return
    }
    ensure(/^[0-9a-f-]{36}$/.test(key), 'Invalid turn', 400)
    return send({ ok: genie.videoAgent.answer(key, data) })
  }
  if (path.startsWith('/api/video-helper/') && post) {
    ensure(hostOnly && genie.videoHelper && equal(bearer, keys.studio), 'Private connector only', 403)
    const key = path.slice('/api/video-helper/'.length)
    if (key === 'wait') {
      const result = await genie.videoHelper.wait(res)
      if (!res.destroyed) return send(result)
      return
    }
    ensure(/^[0-9a-f-]{36}$/.test(key), 'Invalid transfer', 400)
    return send({ ok: genie.videoHelper.accept(key, await read(req, 36 * 1024 ** 2 + 16385)) })
  }
  if (path === '/api/desktop' && post) {
    ensure(hostOnly && genie.desktop && equal(bearer, keys.studio), 'Desktop only', 403)
    const input = await json(req, 65536)
    const result = await genie.desktop.exchange(input, res)
    if (!res.destroyed) return send(result)
    return
  }
  if (local && h['x-genie-role'] === 'printer') {
    const download = /^\/api\/jobs\/([0-9a-f-]{36})\/file$/.exec(path)
    if (!post && download) return file(stations.file(device, download[1]), download[1])
    ensure(post && path.startsWith('/api/printer/'), 'Printer action required', 403)
    return send(stations.perform(device, path.slice('/api/printer/'.length), await json(req, 2048)))
  }
  if (path === '/api/printer/arm' && post) {
    ensure(hostOnly, 'Local service only', 403)
    return send(stations.arm((await json(req, 128)).enabled))
  }
  if (path === '/api/printer/status' && !post) return send({ printers: stations.list() })
  if (path === '/api/printer/control' && post)
    return send(stations.control(await json(req, 1024), owner))
  if (post && path === '/api/arrival') {
    ensure(hostOnly, 'Local service only', 403)
    const { id, label, pass } = await json(req)
    return send(genie.room.visit(id, label, pass))
  }
  if (post && path === '/api/room') {
    const action = await json(req)
    ensure(action.action !== 'personal' || hostOnly, 'Local only', 403)
    return send(genie.room.act(owner, device, action))
  }
  if (post && path === '/api/link') {
    ensure(hostOnly, 'Local pairing only', 403)
    const { role } = await json(req)
    ensure(['owner', 'studio', 'reset'].includes(role))
    return send(genie.local(role))
  }
  if (post && path === '/api/projects') {
    const result = await collection.append(
      await form(req, 45 * 1024 ** 2),
      sender,
      device ? genie.room.name(device) : undefined
    )
    if (result.added) broadcast()
    return send(result)
  }
  const projectRoute = /^\/api\/projects\/([a-f0-9-]{36})\/(\d{1,12})$/.exec(path)
  if (!post && projectRoute) return send(collection.steps(projectRoute[1], Number(projectRoute[2])))
  const part = /^\/api\/projects\/files\/([a-f0-9]{64})$/.exec(path)
  if (!post && part) {
    const stored = collection.file(part[1])
    ensure(stored, 'הקובץ לא נמצא', 404)
    res.writeHead(200, { 'content-type': stored.mime })
    return res.end(stored.data)
  }
  if (!post && /^\/api\/library(?:\/[0-9]{1,7})?$/.test(path))
    return send(genie.archive.list(Number(path.split('/')[3] || 0)))
  if (!post && /^\/api\/sessions\/[0-9]{1,7}$/.test(path))
    return send(sessions(Number(path.split('/')[3])))
  if (!post && path === '/api/state')
    return send({ ...state(owner, sender), hostOnly, room: genie.room.status(device, owner) })
  if (!post && path === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    res.write('retry: 3000\n\n')
    streams.add(res)
    res.on('close', () => streams.delete(res))
    return
  }
  if (!post && path === '/api/vehicles')
    return send(await compute('cars', (url.searchParams.get('q') || '').slice(0, 100)))
  if (!post && path === '/api/sources') {
    const load = (dir, name) =>
      JSON.parse(readFileSync('research/' + dir + '/' + name + '.json', 'utf8'))
    return send({
      models: load('models', 'sources'),
      examples: load('models', 'examples'),
      parts: load('parts', 'sources'),
      references: load('parts', 'examples'),
    })
  }
  if (post && path === '/api/sculta-export') {
    const data = await form(req, MAX_BASE_BYTES + 4096)
    const upload = data.get('file'),
      format = data.get('format')
    ensure(upload instanceof File && ['3mf', 'glb', 'svg'].includes(format), 'קובץ או פורמט שגוי', 400)
    const abort = new AbortController()
    res.once('close', () => {
      if (!res.writableFinished) abort.abort()
    })
    try {
      const { bytes } = await inspectBase(new Uint8Array(await upload.arrayBuffer()), abort.signal, {
        exportFormat: format,
      })
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="partloom.' + format + '"',
      })
      return res.end(bytes)
    } catch (e) {
      throw problem(422, String(e.message).slice(0, 220))
    }
  }
  if (post && path === '/api/cad') {
    ensure(genie.info(owner).enabled, 'Genie Link required', 409)
    const data = await json(req, 300000)
    ensure(previews < 3, 'הסטודיו עסוק. נסו שוב בעוד רגע.', 429)
    previews++
    try {
      const plan = validatedProgram(data)
      if (data.baseId !== undefined) {
        ensure(
          typeof data.baseId === 'string' && genie.task(data.baseId)?.mode === 'design',
          'Missing base',
          404
        )
        const base = genie.assets.input(data.baseId)
        ensure(base, 'Missing base', 404)
        plan.baseBytes = base.bytes
      }
      const abort = new AbortController()
      res.once('close', () => {
        if (!res.writableFinished) abort.abort()
      })
      const result = await buildModel(
        plan,
        AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
        () => {}
      )
      const { params, size, triangles, volume, instances, metrics } = result
      const info = Buffer.from(JSON.stringify({ params, size, triangles, volume, instances, metrics }))
      const len = Buffer.alloc(4)
      len.writeUInt32LE(info.length)
      const body = pack
        ? await compute('packed', result.bytes)
        : await compress(result.bytes, { level: 1 })
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(Buffer.concat([len, info, body]))
      return
    } catch (e) {
      throw problem(
        422,
        (e.geometry ? '#' + (e.index + 1) + ' · ' : '') + String(e.message).slice(0, 220)
      )
    } finally {
      previews--
    }
  }
  if (post && ['/api/export', '/api/jobs'].includes(path)) {
    const { bytes, size, name, material, color } = await design(req)
    if (path === '/api/export') return file(bytes, 'partloom')
    ensure(
      size.every((v) => v <= 256.001),
      'המודל חורג מנפח ההדפסה',
      422
    )
    const id = randomUUID()
    sql('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)').run(
      id,
      name,
      Date.now(),
      'queued',
      JSON.stringify(size),
      material,
      color,
      hash(bytes),
      bytes
    )
    broadcast()
    return send({ id, size })
  }
  const match = path.match(
    /^\/api\/(jobs|messages)\/([0-9a-f-]{36})\/(file|cancel|media|reply|remove|result|stop|stop-series|retry-part|preview|cover|history(?:\/[0-9]{1,6})?|program|origin|lineage|vote|pick|(?:original|asset|candidate)\/[0-9a-f-]{36}|transcript|overview|frames\/[0-7]|views\/[1-3])$/
  )
  if (match) {
    const [, kind, id, action] = match
    if (kind === 'messages') {
      ensure(owner || !genie.isPrivate(id), 'Private conversation', 403)
      if (!post && action === 'lineage') return send({ messages: branch(id, sender) })
      if (post && ['vote', 'pick'].includes(action)) {
        const { item, value } = await json(req)
        ensure(typeof item === 'string' && genie.task(id)?.mode === 'design', 'אין תוצאות כאלה', 404)
        if (action === 'pick') return send({ ok: genie.pick(id, item) })
        ensure(genie.assets.vote(id, item, sender, value), 'הפריט לא נמצא')
        return send({ ok: true })
      }
      if (!post && action === 'cover') {
        const sheet = sql('SELECT rowid,pass,png FROM sheets WHERE id=? ORDER BY pass DESC LIMIT 1').get(
          id
        )
        ensure(sheet, 'תצוגה לא זמינה', 404)
        const bytes = await reusableRender('cover', id + ':' + sheet.pass + ':' + sheet.rowid, sheet.png)
        res.writeHead(200, { 'content-type': 'image/png' })
        return res.end(bytes)
      }
      if (!post && action === 'history') {
        const timeline = genie.archive.detail(id)
        ensure(timeline, 'היסטוריה לא נמצאה', 404)
        return send(timeline)
      }
      if (!post && action.startsWith('history/')) {
        const data = genie.archive.get(id, Number(action.split('/')[1]))
        ensure(data, 'השלב לא נמצא', 404)
        res.writeHead(200, { 'content-type': 'application/gzip' })
        return res.end(data)
      }
      if (!post && action === 'origin') {
        const base = genie.assets.input(id)
        ensure(base, 'אין קובץ מקור', 404)
        return file(base.bytes, 'source-' + id)
      }
      if (!post && /^(?:original|asset|candidate)\//.test(action)) {
        const [type, item] = action.split('/')
        const original = type === 'original' && genie.assets.input(id, 'cad:' + item)
        if (original) {
          const ext = original.info.format.toLowerCase()
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-disposition': 'attachment; filename="source-' + item + '.' + ext + '"',
          })
          return res.end(original.bytes)
        }
        const record = genie.assets.resource(id, item, type !== 'asset')
        ensure(record, 'הפריט אינו זמין', 404)
        if (type === 'asset') {
          res.writeHead(200, { 'content-type': record.mime })
          return res.end(record.data)
        }
        ensure(record.item.kind === 'stl', 'אין קובץ STL', 404)
        if (type === 'original' || !pack) return file(record.data, 'source-' + item)
        const { bytes } = await compute('stl', record.data)
        const compact = await compute('packed', bytes)
        res.writeHead(200, { 'content-type': 'application/x-partloom-mesh' })
        return res.end(compact)
      }
      if (!post && action === 'program') {
        const data = genie.program(id)
        ensure(data, 'אין תוכנית למודל הזה', 404)
        return send(data)
      }
      if (!post && action === 'transcript') {
        const speech = genie.videos.metadata(id)?.speech
        ensure(speech?.segments?.length, 'אין תמלול זמין', 404)
        return send({ language: speech.language, segments: speech.segments })
      }
      if (!post && action === 'overview') {
        const row = sql('SELECT board FROM video_refs WHERE job=?').get(id)
        ensure(row?.board, 'רצף לא זמין', 404)
        res.writeHead(200, { 'content-type': 'image/jpeg' })
        return res.end(row.board)
      }
      if (!post && action.startsWith('frames/')) {
        const frame = sql('SELECT mime,data FROM frames WHERE id=? AND idx=?').get(
          id,
          Number(action.at(-1))
        )
        ensure(frame, 'תצוגה לא זמינה', 404)
        res.writeHead(200, { 'content-type': frame.mime })
        return res.end(frame.data)
      }
      if (!post && (action === 'preview' || action.startsWith('views/'))) {
        const sheet = action.startsWith('views/')
        const bytes = sheet
          ? sql('SELECT png FROM sheets WHERE id=? AND pass=?').get(id, Number(action.at(-1)))?.png
          : genie.preview(id)
        ensure(bytes, 'תצוגה לא זמינה', 404)
        const payload = !sheet && pack ? await compute('packedPreview', bytes) : bytes
        res.writeHead(200, { 'content-type': sheet ? 'image/png' : 'application/gzip' })
        return res.end(payload)
      }
      if (post && action === 'stop-series') return send({ ok: genie.stopSeries(id) })
      if (post && action === 'retry-part') {
        ensure(!genie.busy() && genie.retryPart(id), 'לא ניתן להפעיל את הדגם מחדש כעת', 409)
        return send({ ok: true })
      }
      if (post && action === 'stop') {
        ensure(!genie.isPrivate(id), 'Use Desktop to stop the turn', 409)
        return send({ ok: genie.cancel(id) })
      }
    }
    if (kind === 'jobs' && action === 'cancel' && post) {
      ensure(
        sql("UPDATE jobs SET status='cancelled',file=NULL WHERE id=? AND status='queued'").run(id)
          .changes,
        'העבודה כבר נמסרה או בטיפול',
        409
      )
      broadcast()
      return send({ ok: true })
    }
    if (kind === 'jobs' && action === 'file' && !post) {
      const job = sql('SELECT file FROM jobs WHERE id=?').get(id)
      ensure(job?.file, 'קובץ לא זמין', 404)
      return file(job.file, id)
    }
    if (kind === 'messages' && action === 'media' && !post) {
      const row = sql(
        'SELECT COALESCE(m.media,f.data) AS media,m.mime FROM messages m LEFT JOIN video_refs r ON m.id=r.job LEFT JOIN video_files f USING(source) WHERE m.id=?'
      ).get(id)
      ensure(row?.media, 'קובץ לא זמין', 404)
      const range = h.range?.match(/^bytes=(\d+)-(\d*)$/),
        len = row.media.length
      let start = 0,
        end = len - 1
      if (range) {
        start = Number(range[1])
        end = range[2] ? Math.min(end, Number(range[2])) : end
        ensure(start <= end, 'טווח שגוי', 416)
        res.setHeader('Content-Range', `bytes ${start}-${end}/${len}`)
      }
      res.writeHead(range ? 206 : 200, {
        'Content-Type': row.mime,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
      })
      return res.end(row.media.subarray(start, end + 1))
    }
    if (kind === 'messages' && post && ['reply', 'result'].includes(action)) {
      ensure(genie.task(id)?.mode !== 'design', 'Create a revision to change a generated model', 409)
    }
    if (kind === 'messages' && action === 'result') {
      if (!post) {
        const result = sql('SELECT file FROM results WHERE id=?').get(id)
        ensure(result, 'אין קובץ לתגובה זו', 404)
        if (pack && genie.task(id)?.mode === 'design') {
          const body = await reusableRender('packed', id, result.file)
          res.writeHead(200, { 'content-type': 'application/x-partloom-mesh' })
          return res.end(body)
        }
        return file(result.file, 'design-' + id)
      }
      const formData = await form(req, 16 * 1024 ** 2)
      const upload = formData.get('file'),
        reply = String(formData.get('reply') || '').trim()
      ensure(upload instanceof File && reply && reply.length <= 2500)
      const { bytes } = await compute('stl', new Uint8Array(await upload.arrayBuffer()))
      ensure(sql('SELECT 1 FROM messages WHERE id=?').get(id), 'בקשה חסרה', 404)
      sql('INSERT OR REPLACE INTO results VALUES(?,?)').run(id, bytes)
      sql('UPDATE messages SET reply=?,draft=NULL WHERE id=?').run(reply, id)
      broadcast()
      return send({ ok: true })
    }
    if (kind === 'messages' && action === 'reply' && post) {
      const { reply, draft } = await json(req)
      ensure(typeof reply === 'string' && reply.trim() && reply.length <= 2500)
      if (draft) await compute('stl', draft)
      ensure(
        sql('UPDATE messages SET reply=?,draft=COALESCE(?,draft) WHERE id=?').run(
          reply,
          draft ? JSON.stringify(draft) : null,
          id
        ).changes,
        'בקשה חסרה',
        404
      )
      broadcast()
      return send({ ok: true })
    }
    if (kind === 'messages' && action === 'remove' && post) {
      ensure(canDelete(id, owner, sender), 'רק יוצר הבקשה או בעל הסדנה יכולים למחוק אותה', 403)
      genie.cancel(id)
      genie.assets.forget(id)
      sql('DELETE FROM conversation WHERE job=?').run(id)
      sql('DELETE FROM tasks WHERE id=?').run(id)
      sql('DELETE FROM results WHERE id=?').run(id)
      sql('DELETE FROM sheets WHERE id=?').run(id)
      sql('DELETE FROM frames WHERE id=?').run(id)
      sql('DELETE FROM messages WHERE id=?').run(id)
      broadcast()
      return send({ ok: true })
    }
  }
  if (post && path === '/api/messages') {
    const f = await form(req, 48 * 1024 ** 2)
    const body = String(f.get('body') || '').trim(),
      media = f.get('media'),
      useAI = f.get('ai') === 'yes'
    ensure(body.length <= 2500 && (body || media), 'צריך להוסיף טקסט או קובץ')
    ensure(
      !media ||
        (media instanceof File && mediaTypes.includes(media.type) && media.size <= 40 * 1024 ** 2),
      'נדרשים תמונה או סרטון עד 40MB'
    )
    const mode = f.get('genie'),
      kernel = f.get('kernel') || undefined,
      parent = f.get('parent'),
      recheck = f.get('recheck') === 'yes',
      reasoning = f.get('reasoning') || 'high'
    ensure(['medium', 'high', 'max'].includes(reasoning), 'Invalid design effort')
    ensure(!kernel || ['classic', 'sculta'].includes(kernel), 'Unknown CAD engine')
    if (mode) {
      ensure(!useAI && genie.info(owner).enabled, 'Genie Link is not enabled', 409)
      ensure(
        mode === 'design' || (mode === 'thread' && genie.info(owner).direct && body && !media),
        'This mode requires owner access and a text message',
        403
      )

      if (parent)
        ensure(
          typeof parent === 'string' &&
            mode === 'design' &&
            genie.task(parent)?.mode === 'design' &&
            !!genie.task(parent)?.progress.size &&
            !(
              genie.task(parent).progress.source?.kind === 'stl' &&
              genie.task(parent).progress.source.editable === false
            ),
          'Missing original',
          404
        )
    }
    const strategy = f.get('strategy') || (parent ? 'edit' : 'auto')
    const choice = f.get('choice'),
      sourceTask = f.get('sourceTask'),
      baseFile = f.get('baseFile')
    const scale = Number(f.get('displayScale') || 100)
    ensure(
      strategies.includes(strategy) && Number.isFinite(scale) && scale > 0 && scale <= 10000,
      'מצב עבודה לא תקין'
    )
    const turn = f.get('turn')
    if (turn)
      ensure(
        mode === 'design' && typeof turn === 'string' && genie.task(turn)?.mode === 'design',
        'אין שיחה כזו'
      )
    if (sourceTask || choice) {
      ensure(
        mode === 'design' &&
          !parent &&
          !baseFile &&
          !f.has('program') &&
          !recheck &&
          typeof sourceTask === 'string' &&
          typeof choice === 'string' &&
          genie.task(sourceTask)?.mode === 'design' &&
          genie.assets.resource(sourceTask, choice),
        'הבחירה אינה זמינה',
        404
      )
    }
    let upload
    if (baseFile) {
      ensure(
        mode === 'design' &&
          !parent &&
          !recheck &&
          !f.has('program') &&
          baseFile instanceof File &&
          baseFile.size > 0 &&
          baseFile.size <= MAX_BASE_BYTES,
        'קובץ STL לא תקין או גדול מדי'
      )
      upload = {
        title: String(f.get('baseTitle') || 'STL').slice(0, 100),
        bytes: new Uint8Array(await baseFile.arrayBuffer()),
      }
    }
    let program
    if (f.has('program')) {
      const raw = f.get('program')
      ensure(
        mode === 'design' && !media && !recheck && typeof raw === 'string' && raw.length <= 100000,
        'Invalid CAD request'
      )
      try {
        program = validatedProgram(JSON.parse(raw))
      } catch {
        throw problem(400, 'Invalid CAD program')
      }
    }
    if (recheck) {
      const original = parent && sql('SELECT body,mime FROM messages WHERE id=?').get(parent)
      ensure(
        mode === 'design' &&
          original &&
          !media &&
          body === (original.body || 'בדיקה נוספת מול תמונות הייחוס'),
        'נדרש עיצוב מקורי'
      )
    }
    ensure(!useAI || aiEnabled(), 'ניתוח חיצוני לא הוגדר')
    const id = randomUUID(),
      draft = mode ? null : interpret(body),
      bytes = media ? Buffer.from(await media.arrayBuffer()) : null
    const images = [],
      frames = []
    if (media) {
      if (imageTypes.includes(media.type)) images.push({ mime: media.type, data: bytes })
      const extra = f.getAll('frame')
      ensure(extra.length + images.length <= 8, 'עד שמונה תמונות ייחוס')
      for (const frame of extra) {
        ensure(
          frame instanceof File &&
            imageTypes.includes(frame.type) &&
            frame.size > 0 &&
            frame.size <= 2 * 1024 ** 2,
          'תמונת ייחוס לא תקינה'
        )
        const item = { mime: frame.type, data: Buffer.from(await frame.arrayBuffer()) }
        frames.push(item)
        images.push(item)
      }
      if (useAI || (mode === 'design' && !media.type.startsWith('video/')))
        ensure(images.length, 'לא ניתן לדגום את הסרטון. אפשר לשלוח תמונה.')
    }
    // Keep the original design intent and the most recent reference set on revisions.
    const youtube = mode === 'design' && !program && !recheck && youtubeReference(body)
    ensure(!youtube?.error, youtube?.error || 'קישור לא תקין')
    ensure(!youtube || !media, 'שלחו קישור YouTube או קובץ בכל פעם')
    let video, priorVideo
    if (mode === 'design' && media?.type.startsWith('video/')) {
      const encoded = f.get('frameTimes')
      let times = frames.map(() => null)
      if (encoded) {
        ensure(typeof encoded === 'string' && encoded.length <= 256, 'זמני תמונות לא תקינים')
        try {
          times = JSON.parse(encoded)
        } catch {
          throw problem(400, 'זמני תמונות לא תקינים')
        }
        ensure(
          Array.isArray(times) &&
            times.length === frames.length &&
            times.every((t) => t === null || (Number.isFinite(t) && t >= 0 && t <= 86400)),
          'זמני תמונות לא תקינים'
        )
      }
      video = { times }
    }
    const context = [],
      priorImages = []
    for (let prior = turn || parent, n = 0; prior && n < 8; n++) {
      const row = sql(
        "SELECT messages.id,messages.body,messages.reply,messages.mime,COALESCE((SELECT prior FROM conversation WHERE job=messages.id),tasks.parent) AS parent FROM messages JOIN tasks USING(id) WHERE messages.id=? AND tasks.mode='design'"
      ).get(prior)
      if (!row) break
      context.unshift({ request: row.body, reply: row.reply?.slice(0, 1200) })
      if (row.mime && !images.length && !priorImages.length && !youtube) {
        if (row.mime.startsWith('video/')) priorVideo = prior
        if (imageTypes.includes(row.mime))
          priorImages.push({
            mime: row.mime,
            data: sql('SELECT media FROM messages WHERE id=?').get(prior).media,
          })
        priorImages.push(...sql('SELECT mime,data FROM frames WHERE id=? ORDER BY idx').all(prior))
      }
      prior = row.parent
    }
    const key = f.get('submission') || id
    ensure(typeof key === 'string' && /^[a-f0-9-]{36}$/.test(key), 'Invalid submission')
    // A response can be lost after commit. Return the receipt without starting work twice.
    const prior = sql('SELECT id FROM receipts WHERE key=? AND device=?').get(key, sender)
    if (prior) return send({ id: prior.id, duplicate: true })
    ensure(!mode || !genie.busy(), 'תור העבודה מלא. ממתין למקום', 429)
    const author = device ? genie.room.name(device) || null : null
    db.exec('BEGIN IMMEDIATE')
    try {
      sql('INSERT INTO messages VALUES(?,?,?,?,?,?,?)').run(
        id,
        Date.now(),
        body,
        useAI ? 'בניתוח חיצוני…' : '',
        JSON.stringify(draft),
        media?.type || null,
        bytes
      )
      sql('INSERT INTO receipts VALUES(?,?,?,?)').run(key, sender, id, author)
      for (const [i, frame] of frames.entries())
        sql('INSERT INTO frames VALUES(?,?,?,?)').run(id, i, frame.mime, frame.data)
      if (video) genie.videos.record(id, video)
      if (mode)
        genie.enqueue({
          youtube,
          video,
          priorVideo,
          id,
          mode,
          parent,
          images,
          body,
          recheck,
          program,
          context,
          reasoning,
          kernel,
          priorImages,
          strategy,
          sourceTask,
          choice,
          upload,
          scale,
          turn,
        })
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    broadcast()
    send({ id, draft })
    if (useAI) {
      const answer = await suggest(body || 'נא לבדוק את התמונה', images).catch(() => ({
        message: 'הניתוח לא הושלם. הבקשה נשמרה לבדיקה ידנית.',
        draft,
      }))
      sql('UPDATE messages SET reply=?,draft=? WHERE id=? AND reply=?').run(
        answer.message,
        JSON.stringify(answer.draft),
        id,
        'בניתוח חיצוני…'
      )
      broadcast()
    }
    return
  }
  throw problem(404, 'לא נמצא')
}
const server = createServer((req, res) =>
  handle(req, res).catch((error) => {
    if (!error.status) console.error(error.message)
    if (res.headersSent) return
    res.writeHead(error.status || 500, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: error.status ? error.message : 'שגיאה בשרת' }))
  })
)
server.listen(socket ? { path: socket } : { port, host: '127.0.0.1' }, () =>
  console.log(socket ? 'Partloom private socket' : 'Partloom http://127.0.0.1:' + port)
)
if (process.env.PARTLOOM_SUPERVISED === '1') {
  setInterval(() => console.log('partloom-up'), 5000).unref()
}
