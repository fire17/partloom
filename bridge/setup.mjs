// Run once per session, from the extracted bridge folder.
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
const folder = fileURLToPath(new URL('.', import.meta.url))
const settings = join(folder, '.data', 'pair.json')
let config
const rl = createInterface({ input: stdin, output: stdout })
try {
  if (!process.argv.includes('--pair')) {
    try {
      config = JSON.parse(await readFile(settings, 'utf8'))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  if (!config) {
    const url = new URL((await rl.question('Private HTTPS studio address: ')).trim())
    if (url.protocol !== 'https:' || url.username || url.password)
      throw Error('Expected an HTTPS origin')
    const key = (await rl.question('Bridge key (private, visible while typing): ')).trim()
    if (!/^[0-9a-f]{48}$/.test(key)) throw Error('Expected a 48-character key')
    config = { origin: url.origin, key }
    await mkdir(join(folder, '.data'), { recursive: true, mode: 0o700 })
    await writeFile(settings, JSON.stringify(config), { mode: 0o600 })
  }
} finally {
  rl.close()
}
process.env.PARTLOOM_URL = config.origin
process.env.PARTLOOM_BRIDGE_KEY = config.key
process.env.PARTLOOM_INBOX = join(homedir(), 'Documents', 'Partloom', 'Inbox')
console.log('Partloom bridge', config.origin)
console.log('Incoming STL files:', process.env.PARTLOOM_INBOX)
console.log('Keep this window open. Press Ctrl+C to disconnect. No automatic print.')
await import('./client.js')
