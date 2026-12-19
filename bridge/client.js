// Standalone Node 22+ client. No listening ports or printer credentials.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
const url = new URL(process.env.PARTLOOM_URL || 'http://127.0.0.1:4317')
if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname))
  throw Error('Remote connections require HTTPS')
const token =
  process.env.PARTLOOM_BRIDGE_KEY ||
  (await readFile(process.env.PARTLOOM_KEY_FILE || '.data/bridge.key', 'utf8')).trim()
if (!/^[0-9a-f]{48}$/.test(token)) throw Error('Invalid bridge key')
const out = resolve(process.env.PARTLOOM_INBOX || '.data/received')
await mkdir(out, { recursive: true, mode: 0o700 })
async function post(action, body) {
  const response = await fetch(new URL('/api/bridge/' + action, url), {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'X-Partloom': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw Error('Server returned ' + response.status)
  return response
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function poll() {
  const response = await post('next')
  if (response.status === 204) return
  const get = (name) => response.headers.get('x-' + name)
  const id = get('job'),
    lease = get('lease'),
    sha = get('sha256')
  if (![id, lease].every((v) => /^[0-9a-f-]{36}$/.test(v))) throw Error('Invalid receipt')
  const filename = join(out, id + '.stl')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (
    bytes.length < 84 ||
    bytes.length > 16 * 1024 ** 2 ||
    bytes.readUInt32LE(80) * 50 + 84 !== bytes.length ||
    digest(bytes) !== sha
  )
    throw Error('Invalid STL')
  const existing = await readFile(filename).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (existing && digest(existing) !== sha) throw Error('Local file differs. Move it before retrying.')
  if (!existing) {
    const temp = filename + '.' + lease + '.tmp'
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 })
    await rename(temp, filename)
  }
  if (digest(await readFile(filename)) !== sha) throw Error('Disk verification failed')
  await writeFile(
    filename + '.json',
    JSON.stringify({ id, sha, material: get('material'), previewColor: get('color') }, null, 2),
    { mode: 0o600 }
  )
  await post('ack', { id, lease, sha })
  console.log('Delivered for manual slicing:', filename)
  if (process.argv.includes('--studio') && !existing) {
    const mac = process.platform === 'darwin',
      exe = process.env.PARTLOOM_STUDIO
    if (!exe && !mac) {
      console.warn('Set PARTLOOM_STUDIO to open the slicer')
      return
    }
    const child = spawn(exe || '/usr/bin/open', exe ? [filename] : ['-a', 'BambuStudio', filename], {
      shell: false,
      stdio: 'ignore',
      detached: true,
    })
    child.on('error', () => console.warn('Open the STL manually in Bambu Studio'))
    child.unref()
  }
}
const once = process.argv.includes('--once')
do {
  try {
    await poll()
  } catch (error) {
    console.error(error.message)
    if (once) process.exitCode = 1
  }
  if (!once) await wait(5000)
} while (!once)
