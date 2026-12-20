import { spawn } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createServer, createConnection } from 'node:net'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const file = join(process.env.PARTLOOM_DATA || '.data', 'thread.id')
if (existsSync(join(process.env.PARTLOOM_DATA || '.data', 'remote-host')))
  throw Error('This workshop has moved to a remote server.')
const target =
  process.env.PARTLOOM_THREAD_ID || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')
if (target && !/^[0-9a-f-]{36}$/i.test(target)) throw Error('Invalid Desktop thread id')
const env = { ...process.env, PARTLOOM_GENIE: '1', PARTLOOM_THREAD_ID: target, PARTLOOM_SUPERVISED: '1' }

// A second copy must not open the live workspace and interrupt active tasks.
const port = Number(env.PORT || 4317)
const busy = async () => {
  if (env.PARTLOOM_SOCKET) {
    const path = env.PARTLOOM_SOCKET
    const client = createConnection(path)
    try {
      await once(client, 'connect')
      return true
    } catch (error) {
      if (error.code === 'ECONNREFUSED') unlinkSync(path)
      else if (error.code !== 'ENOENT') throw error
      return false
    } finally {
      client.destroy()
    }
  }
  const test = createServer()
  try {
    test.listen(port, '127.0.0.1')
    await once(test, 'listening')
    await new Promise((resolve) => test.close(resolve))
    return false
  } catch (e) {
    if (e.code === 'EADDRINUSE') return true
    throw e
  }
}
if (await busy()) {
  console.error('Partloom port ' + port + ' is already in use. Start only one host.')
  process.exit(1)
}
let stopping = false
const log = (message) => console.error(new Date().toISOString(), message)
const api = { name: 'studio', args: [process.execPath, 'server/index.js'] }
const relay = { name: 'relay', args: [env.PARTLOOM_PYTHON || 'python3', '-u', 'server/genie.py'] }
function stopChild(slot) {
  const child = slot.child
  if (!child) return
  child.kill('SIGTERM')
  slot.grace = setTimeout(() => {
    if (slot.child === child) child.kill('SIGKILL')
  }, 3500)
  slot.grace.unref()
}
function stop() {
  if (stopping) return
  stopping = true
  for (const slot of [api, relay]) {
    clearTimeout(slot.retry)
    stopChild(slot)
  }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, stop)

function start(slot) {
  if (stopping || slot.child) return
  const [path, ...args] = slot.args
  const child = (slot.child = spawn(path, args, { env, stdio: ['ignore', 'pipe', 'inherit'] }))
  let misses = 0,
    down = 0,
    healthy = 0
  const lines = createInterface({ input: child.stdout })
  lines.on('line', (line) => {
    if (slot.child !== child || stopping) return
    if (slot === api && line.startsWith('Partloom ')) {
      console.log(line)
      if (!relay.child && !relay.retry) start(relay)
    }
    if (line !== 'partloom-up' && line !== 'partloom-down') return
    misses = 0
    if (line === 'partloom-up') {
      if (++healthy >= 3) slot.failures = 0
      down = 0
    } else if (++down === 12) {
      log('No usable home relay for a minute. Restarting the relay.')
      stopChild(slot)
    }
  })
  // Count missed polls rather than wall time. Sleeping the Mac should not
  // kill an in-progress build when the event loop resumes.
  const monitor = setInterval(() => {
    if (!stopping && ++misses === (slot === api ? 16 : 8)) {
      log(slot.name + ' stopped responding. Restarting it.')
      stopChild(slot)
    }
  }, 5000)
  child.on('error', (e) => log(slot.name + ' ' + e.code))
  child.once('close', (code, signal) => {
    clearInterval(monitor)
    clearTimeout(slot.grace)
    lines.close()
    slot.child = null
    if (stopping) return
    if (slot === api) stopChild(relay)
    slot.failures = (slot.failures || 0) + 1
    const delay = Math.min(20000, 750 * 2 ** Math.min(slot.failures - 1, 5))
    log(slot.name + ' exited (' + (signal || code) + '). Retrying in ' + delay + ' ms.')
    slot.retry = setTimeout(async () => {
      slot.retry = null
      if (stopping) return
      if (slot === api && (await busy())) {
        log('Port in use. Stopping duplicate host.')
        stop()
        process.exitCode = 1
        return
      }
      if (slot === api || api.child) start(slot)
    }, delay)
  })
}
start(api)
