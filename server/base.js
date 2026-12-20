import { fork } from 'node:child_process'

// Enough for the full binary face budget plus headroom for ASCII models.
export const MAX_BASE_BYTES = 16 * 1024 * 1024
export function checkBaseBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw Error('נדרש קובץ STL')
  if (bytes.byteLength > MAX_BASE_BYTES) throw Error('גודל קובץ STL מוגבל ל־16 MiB')
}

// Bound aggregate memory even when multiple galleries request many previews.
let active = 0
const waiting = new Set()
function acquire(signal) {
  if (active < 2) {
    active++
    return
  }
  if (waiting.size >= 8) throw Error('תור בדיקת הקבצים מלא. נסו שוב בעוד רגע')
  return new Promise((resolve, reject) => {
    function cancel() {
      waiting.delete(start)
      reject(signal.reason)
    }
    function start() {
      waiting.delete(start)
      signal?.removeEventListener('abort', cancel)
      resolve()
    }
    waiting.add(start)
    signal?.addEventListener('abort', cancel, { once: true })
  })
}

// Never parse a downloaded mesh or run WASM in the request process. A bad
// import gets its own memory budget and cannot pin a worker indefinitely.
// Gallery callers can opt into read-only assemblies. This flag is never
// passed to the CAD program interpreter or to a build plan.
export async function inspectBase(
  bytes,
  signal,
  { allowAssembly = false, format, referenceOnly = false, exportFormat } = {}
) {
  signal?.throwIfAborted()
  if (format && (!allowAssembly || !['STEP', 'IGES'].includes(format)))
    throw Error('Unexpected CAD format')
  checkBaseBytes(bytes)
  await acquire(signal)
  let child, timer, abort
  try {
    signal?.throwIfAborted()
    child = fork(new URL('./solid.js', import.meta.url), [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: ['--max-old-space-size=300', ...(exportFormat ? ['--wasm-max-mem-pages=4096'] : [])],
    })
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      timer = setTimeout(() => reject(Error('בדיקת הקובץ ארכה זמן רב מדי')), format ? 50000 : 15000)
      signal?.addEventListener('abort', abort, { once: true })
      child.once('exit', () => reject(Error('בדיקת קובץ STL נעצרה')))
      child.once('error', reject)
      child.once('message', (msg) => {
        if (msg.bytes) resolve(msg)
        else reject(Object.assign(Error(msg.error || 'קובץ STL לא תקין'), { geometry: true }))
      })
      child.send({
        importBytes: bytes,
        exportFormat,
        allowAssembly: allowAssembly === true,
        format,
        referenceOnly: allowAssembly && referenceOnly,
      })
    })
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
    if (child?.exitCode === null && !child.killed) child.kill('SIGKILL')
    const next = waiting.values().next().value
    if (next) next()
    else active--
  }
}
