import { execFileSync, spawn } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const dir = process.env.PARTLOOM_DATA || '.data'
const port = process.env.PORT || 4317
const url = 'http://127.0.0.1:' + port
if (!existsSync(join(dir, 'studio.key')) || !(await fetch(url + '/api/state').catch(() => null))?.ok) {
  throw Error('Start the private Partloom server with npm start first')
}
const ts = (...args) => JSON.parse(execFileSync('tailscale', args, { encoding: 'utf8' }))
const self = ts('status', '--json').Self
if (!self.Online || !self.DNSName) throw Error('Sign in to Tailscale and verify MagicDNS')
const config = ts('serve', 'status', '--json') || {}
if (config.TCP?.['8443'] || Object.values(config.AllowFunnel || {}).some(Boolean))
  throw Error('Review existing Tailscale Serve configuration before sharing')
const origin = 'https://' + self.DNSName.replace(/\.$/, '') + ':8443'
const file = join(dir, 'share-origin')
console.log('Private studio:', origin)
for (const role of ['studio', 'bridge'])
  console.log(role + ' key (keep private):', readFileSync(join(dir, role + '.key'), 'utf8').trim())
console.log('Ctrl+C stops the foreground HTTPS share. The host remains local.')
writeFileSync(file, origin, { mode: 0o600 })
const share = spawn('tailscale', ['serve', '--https=8443', url], { stdio: 'inherit' })
function stop() {
  if (existsSync(file)) unlinkSync(file)
}
process.on('exit', stop)
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, () => {
    stop()
    share.kill(sig)
  })
share.on('exit', (code) => {
  stop()
  process.exitCode = code ?? 0
})
