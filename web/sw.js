import { youtubeReference } from '../shared/youtube.js'
import { exchange, isSTL, maxSTL } from './incoming.js'
const name = 'partloom-shell-' + SHELL_VERSION
const assets = new Set(SHELL_FILES)
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name)
      await cache.addAll(SHELL_FILES.map((path) => new Request(path, { cache: 'reload' })))
      await self.skipWaiting()
    })()
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await Promise.all(
        (await caches.keys())
          .filter((key) => key.startsWith('partloom-shell-') && key !== name)
          .map((key) => caches.delete(key))
      )
      await self.clients.claim()
    })()
  )
})

async function sharedFile(request) {
  const redirect = (token) => Response.redirect(self.location.origin + '/#receive=' + token, 303)
  try {
    const site = request.headers.get('sec-fetch-site')
    const origin = request.headers.get('origin')
    if (
      (site && !['none', 'same-origin'].includes(site)) ||
      (origin && origin !== 'null' && origin !== self.location.origin)
    )
      return redirect('invalid')
    if (Number(request.headers.get('content-length')) > maxSTL + 65536) return redirect('invalid')
    const form = await request.formData()
    const files = form.getAll('model')
    if (!files.length) {
      const shared = [form.get('text'), form.get('url')]
        .filter((value) => typeof value === 'string')
        .join(' ')
      const video = shared.length <= 2500 && youtubeReference(shared)
      if (!video?.id) return redirect('unsupported')
      const token = crypto.randomUUID()
      await exchange(token, { youtube: video.id, start: video.start })
      return redirect(token)
    }
    if (files.length !== 1 || !isSTL(files[0])) return redirect('invalid')
    const token = crypto.randomUUID()
    await exchange(token, files[0])
    return redirect(token)
  } catch {
    return redirect('failed')
  }
}
self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.method === 'POST' && url.pathname === '/share-stl') {
    event.respondWith(sharedFile(request))
    return
  }
  if (request.method !== 'GET') return
  // Only serve the prebuilt public shell. No API, model, message, or user
  // media response is added to Cache Storage at runtime.
  if (request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match('/', { cacheName: name })
        return cached || fetch(request)
      })()
    )
    return
  }
  if (!assets.has(url.pathname + url.search)) return
  event.respondWith(caches.match(request, { cacheName: name }).then((hit) => hit || fetch(request)))
})
