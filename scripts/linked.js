import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const file = join(process.env.PARTLOOM_DATA || '.data', 'thread.id')
const target =
  process.env.PARTLOOM_THREAD_ID || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')
if (target && !/^[0-9a-f-]{36}$/i.test(target)) throw Error('Invalid Desktop thread id')
const env = { ...process.env, PARTLOOM_GENIE: '1', PARTLOOM_THREAD_ID: target }
const server = spawn(process.execPath, ['server/index.js'], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
let link,
  stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  server.kill()
  link?.kill()
  process.exitCode = code ?? 1
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => stop(0))
server.once('exit', stop)
server.stdout.once('data', (msg) => {
  process.stdout.write(msg)
  link = spawn(process.env.PARTLOOM_PYTHON || 'python3', ['-u', 'server/genie.py'], {
    env,
    stdio: 'inherit',
  })
  link.on('error', () => stop(1))
  link.on('exit', stop)
})
