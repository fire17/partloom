// Terminal interface to the same workspace that the phone sees.
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { defaults, modelById } from '../shared/models.js'
const [command = 'list', arg, ...rest] = process.argv.slice(2)
const base = 'http://127.0.0.1:' + (process.env.PORT || 4317) + '/api/'
async function call(path, body) {
  const r = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-partloom': '1' },
    body: body instanceof FormData ? body : JSON.stringify(body),
  })
  if (!r.ok) throw Error((await r.json()).error)
  return r.json()
}
function spec(key, options) {
  const m = modelById(key)
  if (!m) throw Error('Unknown template')
  return { id: key, p: { ...defaults(m), ...JSON.parse(options || '{}') }, color: m.color }
}
let result
switch (command) {
  case 'list':
    result = await call('state')
    break
  case 'ask': {
    const f = new FormData()
    f.set('body', [arg, ...rest].join(' '))
    result = await call('messages', f)
    break
  }
  case 'reply':
    result = await call('messages/' + arg + '/reply', {
      reply: rest[0],
      draft: rest[1] ? spec(rest[1], rest[2]) : null,
    })
    break
  case 'queue':
    result = await call('jobs', spec(arg, rest[0]))
    break
  case 'deliver': {
    const f = new FormData()
    f.set('file', new Blob([await readFile(rest[0])]), basename(rest[0]))
    f.set('reply', rest.slice(1).join(' ') || 'קובץ לעיון ולבדיקת מידות')
    result = await call('messages/' + arg + '/result', f)
    break
  }
  case 'upload': {
    const f = new FormData()
    f.set('file', new Blob([await readFile(arg)]), basename(arg))
    result = await call('jobs', f)
    break
  }
  case 'watch': {
    console.log(await call('state'))
    const stream = await fetch(base + 'events')
    for await (const chunk of stream.body)
      if (new TextDecoder().decode(chunk).includes('data:')) console.log(await call('state'))
    break
  }
  default:
    throw Error(
      'list | watch | ask TEXT | reply ID TEXT [TEMPLATE JSON] | queue TEMPLATE [JSON] | deliver ID PATH TEXT | upload PATH'
    )
}
if (result) console.log(JSON.stringify(result, null, 2))
