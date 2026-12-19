// Publish only the Iroh public routing address, never a member credential.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const { peer, time } = JSON.parse(
  readFileSync(join(process.env.PARTLOOM_DATA || '.data', 'endpoint.json'), 'utf8')
)
if (!/^[a-f0-9]{64}$/.test(peer) || Date.now() / 1000 - time > 20)
  throw Error('Run npm run linked before registering the room')
writeFileSync('docs/room.json', JSON.stringify({ peer }) + '\n')
