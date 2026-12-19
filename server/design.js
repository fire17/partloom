import { spawn, fork } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { modelId, effort, reviewEffort, instructions, programOf, validatedProgram } from './program.js'
import { inspect, revise } from './inspect.js'
import { gzipSync } from 'node:zlib'

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const string = { type: 'string' }
const operation = object({ label: string, code: string })
export const shapeSchema = object({
  title: string,
  count: { type: 'integer' },
  operations: { type: 'array', items: operation },
  reply: string,
})
const reviewSchema = object({
  decision: { type: 'string', enum: ['accept', 'refine', 'limited'] },
  note: string,
  reply: string,
  edits: {
    type: 'array',
    items: object({
      index: { type: 'integer' },
      remove: { type: 'integer' },
      insert: { type: 'array', items: operation },
    }),
  },
})
const revisionSchema = object({
  title: string,
  set: { type: 'array', items: object({ name: string, value: { type: 'number' } }) },
  edits: reviewSchema.properties.edits,
  reply: string,
})
// A revision can change several dimensions without regenerating any program text.
export function patchProgram(previous, { title, set, edits, reply }) {
  if (!set.length && !edits.length) return { title, reply, operations: [], count: 0 }
  const plan = edits.length ? revise(previous, edits) : previous
  const values = { ...plan.values }
  for (const { name, value } of set) {
    if (!previous.params?.some((p) => p.name === name)) throw Error('Unknown control')
    values[name] = value
  }
  return { ...validatedProgram({ ...plan, title, values }), reply }
}
const features = [
  'shell_tool',
  'unified_exec',
  'shell_snapshot',
  'multi_agent',
  'plugins',
  'hooks',
  'apps',
  'memories',
  'in_app_browser',
  'view_image',
  'goals',
  'skill_mcp_dependency_install',
  'remote_plugin',
  'mcp_connection_sharing',
  'tool_suggest',
]
// Parse only complete, flat operation objects, never braces inside JSON strings.
export function operationStream(append) {
  let quoted = false,
    escaped = false,
    depth = 0,
    chunk = '',
    meta,
    header = ''
  return (delta) => {
    for (const c of delta) {
      if (depth === 2) chunk += c
      if (depth === 1 && !meta) header += c
      if (quoted) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === '{') {
        if (++depth === 2) {
          chunk = '{'
          meta ??= JSON.parse('{' + header.slice(0, -1) + ']}')
        }
      } else if (c === '}' && --depth === 1) append(JSON.parse(chunk), meta.count, meta.title)
    }
  }
}
export async function design({
  body,
  images = [],
  previous,
  previousSheet,
  reasoning = effort,
  recheck,
  program,
  context,
  signal,
  update,
  preview = () => {},
}) {
  const cwd = await mkdtemp(join(tmpdir(), 'partloom-draft-'))
  const flags = [
    'model_provider="openai"',
    'analytics.enabled=false',
    'notify=[]',
    'web_search="disabled"',
    'approval_policy="never"',
    'sandbox_mode="read-only"',
    ...features.map((k) => 'features.' + k + '=false'),
  ]
  const env = Object.fromEntries(
    ['HOME', 'PATH', 'USER', 'LANG', 'TMPDIR', 'CODEX_HOME', 'SystemRoot']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  const proc = spawn('codex', ['app-server', '--stdio', ...flags.flatMap((f) => ['-c', f])], {
    env,
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    signal,
  })
  proc.on('error', () => {})
  proc.stdin.on('error', () => {})
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  let seq = 0
  const send = (msg) => proc.stdin.write(JSON.stringify(msg) + '\n')
  const read = async () => {
    while (true) {
      const line = await lines.next()
      if (line.done) throw Error('Codex offline')
      const event = JSON.parse(line.value)
      if (event.method && event.id !== undefined) {
        send({ id: event.id, error: { code: -32601, message: 'No tools' } })
        continue
      }
      return event
    }
  }
  const early = []
  async function rpc(method, params) {
    const id = ++seq
    send({ id, method, params })
    while (true) {
      const event = await read()
      if (event.id === id) {
        if (event.error) throw Error(method + ': ' + String(event.error.message).slice(0, 180))
        return event.result
      }
      if (method === 'turn/start') early.push(event)
    }
  }
  try {
    await rpc('initialize', { clientInfo: { name: 'genie_partloom', version: '1.0' } })
    send({ method: 'initialized', params: {} })
    const cfg = (await rpc('config/read', {})).config
    const config = {}
    for (const name of Object.keys(cfg.mcp_servers || {})) {
      if (!/^[a-z0-9_-]+$/i.test(name)) throw Error('Invalid MCP name')
      config['mcp_servers.' + name + '.enabled'] = false
    }
    const session = await rpc('thread/start', {
      cwd,
      ephemeral: true,
      model: modelId,
      modelProvider: 'openai',
      approvalPolicy: 'never',
      sandbox: 'read-only',
      config,
      developerInstructions: instructions,
    })
    if (
      session.sandbox?.type !== 'readOnly' ||
      session.sandbox.networkAccess !== false ||
      session.approvalPolicy !== 'never'
    )
      throw Error('Expected isolated session')
    if (session.model !== modelId || session.modelProvider !== 'openai')
      throw Error('Astra 6.3 unavailable')
    const threadId = session.thread.id
    const engine = {
      model: session.model,
      provider: session.modelProvider,
      effort: recheck || program ? reviewEffort : reasoning,
      reviewEffort,
      session: threadId.slice(0, 8),
    }
    previous = previous && programOf(previous)
    const services = await rpc('mcpServerStatus/list', { threadId, limit: 100 })
    if (services.nextCursor || services.data.some((s) => s.tools?.length || s.runtimeStatus === 'ready'))
      throw Error('Unexpected tools')
    const input = [
      {
        type: 'text',
        text: JSON.stringify({ request: body, context, priorDesign: previous || undefined }),
      },
    ]
    for (const [i, img] of images.entries()) {
      const path = join(
        cwd,
        'reference-' +
          i +
          '.' +
          { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.mime]
      )
      await writeFile(path, img.data, { mode: 0o600 })
      input.push({ type: 'localImage', path })
    }
    if (previousSheet && !program && !recheck) {
      const path = join(cwd, 'previous-version.png')
      await writeFile(path, previousSheet, { mode: 0o600 })
      input.push(
        {
          type: 'text',
          text: 'The following sheet is the PREVIOUS version before this edit. Preserve details unless explicitly changed.',
        },
        { type: 'localImage', path }
      )
    }
    async function turnFor(input, outputSchema, onDelta, reasoning = effort) {
      const turn = (
        await rpc('turn/start', {
          threadId,
          input,
          model: modelId,
          effort: reasoning,
          outputSchema,
          approvalPolicy: 'never',
          sandboxPolicy: { type: 'readOnly', networkAccess: false },
        })
      ).turn.id
      let text = '',
        completed = ''
      while (true) {
        const msg = early.shift() || (await read()),
          p = msg.params || {}
        if (p.threadId !== threadId) continue
        if (msg.method === 'model/rerouted' && p.toModel !== modelId)
          throw Error('Astra 6.3 unavailable')
        if (msg.method === 'item/agentMessage/delta' && p.turnId === turn) {
          text += p.delta
          if (text.length > 90000) throw Error('Output too large')
          onDelta?.(p.delta)
        }
        if (msg.method === 'item/completed' && p.turnId === turn && p.item?.type === 'agentMessage')
          completed = p.item.text
        if (msg.method === 'turn/completed' && p.turn.id === turn) {
          if (p.turn.status !== 'completed')
            throw Error('Incomplete turn: ' + (p.turn.error?.message || p.turn.status).slice(0, 120))
          return JSON.parse(completed || text)
        }
      }
    }
    update({ engine, stage: 'designing', label: body.slice(0, 94) || 'תמונת ייחוס', done: 0, total: 0 })
    let stream
    try {
      const append = operationStream((op, count, title) => {
        stream ??= builder(signal, (p) => update({ ...p, title: title?.slice(0, 100) }), preview)
        stream.append(op, count)
      })
      let plan = program
      if (!plan) {
        if (recheck) plan = previous
        else if (previous) {
          input.push({
            type: 'text',
            text: 'Revision. Use set for changes to existing parameter values within their ranges. Only send the minimum necessary zero-based block edits (index, remove, insert). Unchanged code and current parameter overrides persist automatically. For new controls set defaults in code. To answer a question without a model, leave set and edits empty. Rebuilds get their own visual review.',
          })
          plan = patchProgram(previous, await turnFor(input, revisionSchema, undefined, reasoning))
        } else plan = await turnFor(input, shapeSchema, append, reasoning)
      }
      if (!plan.operations.length) return { plan, engine }
      const result = await inspect(plan, {
        update,
        signal,
        build: async (plan, pass) => {
          const job =
            pass === 1 && stream
              ? stream
              : builder(signal, (p) => update({ ...p, pass, title: plan.title.slice(0, 100) }), preview)
          const built = await job.finish(plan, true)
          if (built.triangles <= 80000) preview(gzipSync(built.bytes, { level: 1 }))
          return built
        },
        review: async (data, built) => {
          const reviewInput = [
            ...((recheck || program) && data.pass === 1 ? input : []),
            {
              type: 'text',
              text: JSON.stringify({
                task: 'Review the current design against the original request',
                request: body,
                ...data,
              }),
            },
          ]
          if (built) {
            const path = join(cwd, 'review-' + data.pass + '.png')
            await writeFile(path, built.sheet, { mode: 0o600 })
            reviewInput.push({ type: 'localImage', path })
          }
          let partial = '',
            announced = false
          return turnFor(
            reviewInput,
            reviewSchema,
            (delta) => {
              if (announced || !data.canEdit) return
              partial += delta
              const note = partial.match(
                /^\s*\{\s*"decision"\s*:\s*"refine"\s*,\s*"note"\s*:\s*("(?:[^"\\]|\\.)*")/
              )
              if (note) {
                announced = true
                update({
                  stage: 'refining',
                  pass: data.pass,
                  label: JSON.parse(note[1]).trim().slice(0, 500),
                })
              }
            },
            reviewEffort
          )
        },
      })
      return { ...result, engine }
    } finally {
      stream?.close()
    }
  } finally {
    proc.stdin.end()
    proc.kill()
    await rm(cwd, { recursive: true, force: true })
  }
}

// The isolated worker interprets each block in QuickJS and validates its emitted geometry.
function builder(signal, update, preview) {
  signal.throwIfAborted()
  const child = fork(new URL('./solid.js', import.meta.url), [], {
    signal,
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=300'],
  })
  let ended = false
  const result = new Promise((resolve, reject) => {
    child.on('message', (msg) => {
      if (signal.aborted || ended) return
      if (msg.progress) {
        if (msg.preview) preview(msg.preview)
        update(msg.progress)
      } else {
        ended = true
        if (msg.bytes) resolve(msg)
        else
          reject(
            Object.assign(Error(msg.error || 'Invalid shape'), { geometry: true, index: msg.index })
          )
      }
    })
    child.on('error', reject)
    child.on('exit', () => reject(Error('Shape generation stopped')))
  })
  // The child can reject a feature while the rest of the plan is still streaming.
  result.catch(() => {
    ended = true
  })
  return {
    append(op, count) {
      if (!ended && child.connected) child.send({ op, count })
    },
    async finish(plan, inspect) {
      const timer = setTimeout(() => child.kill(), 26000)
      try {
        if (!ended && child.connected) child.send({ plan, inspect })
        return await result
      } finally {
        clearTimeout(timer)
      }
    },
    close() {
      if (!ended) child.kill()
    },
  }
}
export function buildModel(plan, signal, update) {
  return builder(signal, update).finish(plan, false)
}
