import { randomUUID } from 'node:crypto'
import { validVideoId } from './video-download.js'

// Pull-only. No supplied URLs, commands, local paths or account cookies.
export function videoBridge({ pollMs = 18000, waitMs = 2600, leaseMs = 95000 } = {}) {
  const queue = new Map()
  let poll
  function send() {
    if (!poll) return
    for (const [token, job] of queue)
      if (!job.sent) {
        job.sent = true
        clearTimeout(job.timer)
        job.timer = setTimeout(() => job.finish(), leaseMs)
        poll({ token, id: job.id, mb: job.mb })
        return
      }
  }
  function wait(res) {
    if (poll) return { busy: true }
    return new Promise((resolve) => {
      const finish = (payload = {}) => {
        if (poll === finish) poll = null
        clearTimeout(timer)
        res.off('close', close)
        resolve(payload)
      }
      const close = () => finish()
      const timer = setTimeout(close, pollMs)
      res.once('close', close)
      poll = finish
      send()
    })
  }
  function request(id, mb, signal) {
    signal.throwIfAborted()
    if (!validVideoId(id) || !Number.isInteger(mb) || mb < 1 || mb > 36 || queue.size >= 5) return null
    return new Promise((resolve) => {
      const token = randomUUID()
      const finish = (value) => {
        if (!queue.delete(token)) return
        clearTimeout(job.timer)
        signal.removeEventListener('abort', cancel)
        resolve(value || null)
      }
      const cancel = () => finish()
      const job = {
        id,
        mb,
        finish,
        sent: false,
        timer: setTimeout(cancel, [...queue.values()].some((j) => j.sent) ? leaseMs : waitMs),
      }
      queue.set(token, job)
      signal.addEventListener('abort', cancel, { once: true })
      send()
    })
  }
  function accept(token, data) {
    const job = queue.get(token)
    if (!job?.sent) return false
    let packet
    try {
      const n = data.indexOf(10)
      if (n < 2 || n > 16384 || data.length - n - 1 > job.mb * 1024 ** 2) return false
      const raw = JSON.parse(data.subarray(0, n))
      const metadata = {}
      for (const k of ['title', 'description', 'channel', 'language'])
        if (typeof raw[k] === 'string') metadata[k] = raw[k].slice(0, k === 'description' ? 1800 : 180)
      const media = data.subarray(n + 1)
      if (media.toString('ascii', 4, 8) !== 'ftyp') return false
      packet = { media, metadata }
      return true
    } catch {
      return false
    } finally {
      job.finish(packet)
    }
  }
  return { request, wait, accept }
}
