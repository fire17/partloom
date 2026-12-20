import { setTimeout as sleep } from 'node:timers/promises'
const url = 'http://127.0.0.1:' + (process.env.PORT || 4317) + '/api/printer/'
const [command = 'status', id] = process.argv.slice(2)
if (['arm', 'disarm'].includes(command)) {
  const r = await fetch(url + 'arm', {
    method: 'POST',
    headers: { 'x-partloom': '1' },
    body: JSON.stringify({ enabled: command === 'arm' }),
  })
  if (!r.ok) throw Error('Direct chat unavailable on this host')
  const { until } = await r.json()
  console.log(until ? new Date(until).toISOString() : 'Off')
  process.exit(0)
}
if (!['status', 'watch', 'check', 'prepare', 'disconnect'].includes(command))
  throw Error('Unknown action')
let last
do {
  const status = await (await fetch(url + 'status')).json()
  if (!['status', 'watch'].includes(command)) {
    const target = id || (status.printers.length === 1 && status.printers[0].id)
    if (!target) throw Error('Select a connected printer station by ID')
    const result = await fetch(url + 'control', {
      method: 'POST',
      headers: { 'x-partloom': '1' },
      body: JSON.stringify({ action: command, id: target }),
    })
    console.log(await result.json())
    if (!result.ok) process.exitCode = 1
    break
  }
  const text = JSON.stringify(status)
  if (text !== last) console.log(new Date().toISOString(), text)
  last = text
  if (command === 'watch') await sleep(1500)
} while (command === 'watch')
