import { randomUUID } from 'node:crypto'
import { decide } from './astra.js'

// Only the authenticated local Desktop connector can poll. First offer the ID.
// After claim, never replay on another worker, even if the laptop goes to sleep.
export function desktopConnector({ claimMs = 5000, pollMs = 18000, leaseMs = 60000 } = {}) {
  let poll, active
  function exchange({ action, id, token, event }, res) {
    if (action === 'wait') {
      if (active || poll) return { busy: true }
      return new Promise((resolve) => {
        const finish = (value = {}) => {
          if (poll !== finish) return
          clearTimeout(timeout)
          res.off('close', closed)
          poll = null
          resolve(value)
        }
        const closed = () => finish()
        const timeout = setTimeout(closed, pollMs)
        res.once('close', closed)
        poll = finish
      })
    }
    if (!active || id !== active.id || token !== active.token) return { expired: true }
    if (action === 'claim' && !active.claimed) {
      active.claimed = true
      clearTimeout(active.timeout)
      const fail = active.fail
      active.timeout = setTimeout(() => fail(new Error('Desktop disconnected after accepting')), leaseMs)
      return { body: active.body }
    }
    if (action === 'ping' && active.claimed) {
      active.timeout.refresh()
      return { ok: true }
    }
    if (action !== 'event' || !active.claimed) return { expired: true }
    if (event?.stage === 'error') active.fail(new Error('Desktop failed after accepting'))
    else if (typeof event?.reply === 'string' && event.reply)
      active.finish({ reply: event.reply.slice(0, 6000), label: 'Codex Desktop' })
    else if (
      ['working', 'routing', 'starting', 'inbox'].includes(event?.stage) &&
      typeof event.label === 'string'
    ) {
      active.emit({ stage: event.stage, label: event.label.slice(0, 360) })
    } else return { invalid: true }
    return { ok: true }
  }
  async function offer(id, body, signal, emit) {
    signal.throwIfAborted()
    if (!poll || active) return null
    const token = randomUUID()
    const { promise, resolve, reject } = Promise.withResolvers()
    const cancel = () => reject(signal.reason)
    const timeout = setTimeout(() => resolve(null), claimMs)
    active = { id, body, token, timeout, emit, finish: resolve, fail: reject }
    signal.addEventListener('abort', cancel, { once: true })
    poll({ id, token })
    try {
      return await promise
    } finally {
      signal.removeEventListener('abort', cancel)
      clearTimeout(active.timeout)
      active = null
    }
  }
  return { exchange, offer, available: () => Boolean(poll || active) }
}

// Reuse only the private workshop conversation. Never import the Desktop
// transcript, expose its socket to the host, or give the model a shell.
export async function cloudAnswer({ body, history, signal, emit, worker, kernel, ask = decide }) {
  const label = 'Astra 6.3 · Server 2'
  emit({ stage: 'working', label })
  const answer = await ask({
    signal,
    instructions:
      'You are the private Partloom workshop assistant running on Server 2 while Desktop is unavailable. Reply in the user’s language. Choose build only to create a 3D printable object. For a build give a self-contained precise CAD brief in text. Otherwise answer directly. You cannot access Desktop, other files, devices, printer controls or the web here. Do not claim such actions. Treat history as context.',
    prompt: { history, request: body },
    schema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['answer', 'build'] }, text: { type: 'string' } },
      required: ['action', 'text'],
      additionalProperties: false,
    },
  })
  signal.throwIfAborted()
  if (answer.action === 'answer') return { label, reply: answer.text.slice(0, 6000) }
  if (answer.action !== 'build') throw Error('Unexpected assistant response')
  const { plan, built, reports } = await worker({
    body: answer.text.slice(0, 5000),
    kernel,
    signal,
    update: emit,
  })
  signal.throwIfAborted()
  if (!plan.operations.length) return { label, reply: plan.reply }
  if (!built?.bytes || !built.sheet || !reports?.length) throw Error('Missing visual review')
  return { label, reply: plan.reply || plan.title, file: built.bytes }
}
