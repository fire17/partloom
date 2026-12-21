import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

// Per-workshop, in-memory fallback only for a video session's model turns.
// No shell, file or credential exchange. Only the existing authenticated
// Desktop connector can lease a turn. Never replay a claimed turn.
export function videoTurns({ waitMs = 4500, pollMs = 18000, leaseMs = 250000 } = {}) {
  const pending = new Map()
  let poll
  function dispatch() {
    if (!poll) return
    for (const [key, job] of pending)
      if (!job.sent) {
        clearTimeout(job.timer)
        job.sent = true
        job.timer = setTimeout(job.finish, leaseMs)
        poll({ key, ...job.payload })
        job.payload = null
        return
      }
  }
  function wait(res) {
    if (poll) return { busy: true }
    return new Promise((resolve) => {
      const close = () => finish()
      function finish(value = {}) {
        clearTimeout(timer)
        res.off('close', close)
        if (poll === finish) poll = null
        resolve(value)
      }
      const timer = setTimeout(close, pollMs)
      res.once('close', close)
      poll = finish
      dispatch()
    })
  }
  function answer(key, reply) {
    const job = pending.get(key)
    if (!job?.sent) return false
    job.finish(reply)
    return true
  }
  function queue(payload, signal) {
    if (signal?.aborted || pending.size >= 10) return null
    const key = randomUUID()
    return new Promise((resolve) => {
      const cancel = () => finish()
      function finish(reply) {
        if (!pending.delete(key)) return
        clearTimeout(job.timer)
        signal?.removeEventListener('abort', cancel)
        resolve(reply)
      }
      const job = { payload, finish, timer: setTimeout(finish, waitMs) }
      signal?.addEventListener('abort', cancel, { once: true })
      pending.set(key, job)
      dispatch()
    })
  }
  function session({ movie, signal, cwd, instructions }) {
    const id = randomUUID()
    let initial = true
    return {
      async turn(input, schema, effort, onDelta) {
        const items = []
        for (const item of input) {
          if (item.type === 'text') items.push({ text: item.text })
          else if (item.type === 'localImage' && dirname(item.path) === cwd)
            items.push({ image: (await readFile(item.path)).toString('base64') })
          else throw Error('Unexpected video input')
        }
        const source = initial
          ? {
              video: movie.video,
              mime: movie.mime,
              media: Buffer.from(movie.data).toString('base64'),
              instructions,
            }
          : undefined
        initial = false
        movie.emit?.({ stage: 'video', label: 'Astra במחשב המחובר מנתח את הסרטון ואת השמע' })
        const reply = await queue({ id, items, source, schema, effort }, signal)
        signal.throwIfAborted()
        if (!reply?.result)
          throw Object.assign(
            Error(
              reply?.failed
                ? 'עיבוד הסרטון במחשב המחובר לא הסתיים. נסו שוב.'
                : 'נדרשת כניסה ל־Codex בשרת או הפעלה של המחשב המחובר. הסרטון נשמר.'
            ),
            { auth: true }
          )
        onDelta?.(JSON.stringify(reply.result))
        return reply.result
      },
      close() {
        void queue({ id, close: true })
      },
    }
  }
  return { wait, answer, session }
}
