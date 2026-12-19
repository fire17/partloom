// Exercise the real studio, reconnect loop, wire framing and IndexedDB outbox
// against a local stub. No test message goes to a workshop or model provider.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

const site = 'http://127.0.0.1:7331/'
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
const connector = `
export default async function init(){}
const bytes=value=>new TextEncoder().encode(JSON.stringify(value))
const packet=(header,value)=>{
 const body=value?bytes(value):new Uint8Array()
 const meta=bytes({...header,length:body.length})
 const output=new Uint8Array(4+meta.length+body.length)
 new DataView(output.buffer).setUint32(0,meta.length)
 output.set(meta,4)
 output.set(body,4+meta.length)
 return output
}
export class IrohLink {
 static async bind(secret){
   return new IrohLink()
 }
 nodeId(){return '2'.repeat(64)}
 close(){}
 async connect(peer){
   if(!window.testNetwork)throw Error('Test offline')
   window.connections++
   let input,request
   return {
    close(){},
    remoteId:()=>peer,
    async readExact(n){
      const part=input.slice(0,n)
      input=input.slice(n)
      return part
    },
    async write(chunk){
      if(!window.testNetwork)throw Error('Test offline')
      if(request){
        const job=await new Response(chunk,{headers:{'Content-Type':request.mime}}).formData()
        const id=job.get('submission')
        window.receipts.push([id,job.get('body')])
        input=packet({status:200},{id})
        request=null
        return
      }
      const h=JSON.parse(new TextDecoder().decode(chunk.slice(4)))
      if(h.discover)input=packet({status:200,scope:'studio',push:false})
      else if(h.path==='state')input=packet({status:200},{jobs:[],messages:[],genie:{enabled:true,link:true},room:{list:[]}})
      else if(h.path==='messages')request=h
      else input=packet({status:404},{error:'Unknown request'})
    }
   }
 }
}
`
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  context.setDefaultTimeout(15000)
  const p = await context.newPage()
  let imports = 0,
    lookups = 0
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await context.addInitScript(() => {
    window.testNetwork = !sessionStorage.getItem('testOffline')
    window.connections = 0
    window.receipts = []
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin + '/' !== site) return route.abort()
    if (url.pathname === '/room.json') {
      if (!lookups++) return route.abort()
      return route.fulfill({ json: { peer: '1'.repeat(64) } })
    }
    if (url.pathname === '/link/irohman_web.js') {
      if (!imports++) return route.abort()
      return route.fulfill({ contentType: 'text/javascript', body: connector })
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (!types[extname(file)]) return route.abort()
    return route.fulfill({
      contentType: types[extname(file)],
      body:
        file === 'index.html'
          ? readFileSync('dist/index.html', 'utf8').replace('<html ', '<html data-hosted ')
          : readFileSync('dist/' + file),
    })
  })
  await p.goto(site)
  await p.click('#link')
  await p.waitForSelector('#link.online')
  await p.waitForSelector('#dialog', { state: 'hidden' })
  assert(lookups >= 2 && imports >= 2)
  const connectionCount = () => p.evaluate(() => window.connections)
  const count = await connectionCount()
  await p.evaluate(() => {
    document.dispatchEvent(new Event('freeze'))
    document.dispatchEvent(new Event('resume'))
  })
  await p.waitForFunction((n) => window.connections > n, count)
  await p.evaluate(() => sessionStorage.setItem('testOffline', '1'))
  await p.reload()
  await p.waitForSelector('#modeBox')
  assert.equal(await p.inputValue('#mode'), 'design')
  await p.fill('#idea', 'sample queued while disconnected')
  await p.click('.send')
  await p.waitForSelector('#outbox button', { state: 'attached' })
  await p.reload()
  await p.waitForSelector('#outbox button', { state: 'attached' })
  await p.evaluate(() => {
    window.testNetwork = true
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
  })
  await p.waitForSelector('#link.online')
  await p.waitForFunction(() => window.receipts.length > 0 && !document.querySelector('#outbox button'))
  const receipts = await p.evaluate(() => window.receipts)
  assert.equal(receipts.length, 1)
  assert.match(receipts[0][0], /^[0-9a-f-]{36}$/)
  assert.equal(receipts[0][1], 'sample queued while disconnected')
  // A second tab must not bind a second endpoint to the same identity.
  // Submit through the first tab, then close it and take over the connection.
  const other = await context.newPage()
  other.on('pageerror', (e) => errors.push(e.message))
  await other.goto(site)
  await other.waitForSelector('#link.online')
  assert.equal(await other.evaluate(() => window.connections), 0)
  await other.click('#newWork')
  await other.fill('#idea', 'second tab via shared transport')
  await other.click('.send')
  await p.waitForFunction(() => window.receipts.length === 2)
  await other.waitForFunction(() => !document.querySelector('#outbox button'))
  assert.equal(await p.evaluate(() => window.receipts[1][1]), 'second tab via shared transport')
  await p.close()
  await other.waitForFunction(() => window.connections === 1)
  await other.waitForSelector('#link.online')
  await other.click('#newWork')
  await other.fill('#idea', 'second tab after takeover')
  await other.click('.send')
  await other.waitForFunction(() => window.receipts.length === 1)
  assert.equal(await other.evaluate(() => window.receipts[0][1]), 'second tab after takeover')
  console.log('Shared relay, form delivery and takeover after the first tab closed passed')
  assert.deepEqual(errors, [])
  console.log('Discovery, connector retries, freeze, offline reload and single outbox delivery passed')
} finally {
  await browser.close()
}
