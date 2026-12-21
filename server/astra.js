import { openMovie } from './video-input.js'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { modelId, effort } from './model-id.js'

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
// The design, routing and ranking sessions never have search access.
// Only a separate public catalog session opts into web search results.
export async function withAstra({ signal, instructions, onWebResults, movie }, run) {
  signal.throwIfAborted()
  const cwd = await mkdtemp(join(tmpdir(), 'partloom-draft-'))
  const flags = [
    'model_provider="openai"',
    'analytics.enabled=false',
    'notify=[]',
    onWebResults ? 'web_search="live"' : 'web_search="disabled"',
    'approval_policy="never"',
    'sandbox_mode="read-only"',
    ...features.map((k) => 'features.' + k + '=false'),
  ]
  const env = Object.fromEntries(
    ['HOME', 'PATH', 'USER', 'LANG', 'TMPDIR', 'CODEX_HOME', 'SystemRoot']
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]])
  )
  const dedicated = process.env.PARTLOOM_WORKSHOP_LOGIN
  if (dedicated && existsSync(join(dedicated, 'auth.json'))) env.CODEX_HOME = dedicated
  const proc = spawn('codex', ['app-server', '--stdio', ...flags.flatMap((f) => ['-c', f])], {
    env,
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    signal,
  })
  proc.on('error', () => {})
  proc.stdin.on('error', () => {})
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  let video,
    sessionId,
    backup,
    seq = 0
  const send = (msg) => proc.stdin.write(JSON.stringify(msg) + '\n')
  const read = async () => {
    while (true) {
      const line = await lines.next()
      if (line.done) throw Error('Codex offline')
      const event = JSON.parse(line.value)
      if (event.method && event.id !== undefined) {
        if (
          video &&
          sessionId &&
          event.method === 'item/tool/call' &&
          event.params?.tool === 'inspect_video' &&
          event.params.threadId === sessionId
        ) {
          try {
            send({ id: event.id, result: await video.call(event.params.arguments) })
          } catch {
            signal.throwIfAborted()
            send({
              id: event.id,
              result: {
                success: false,
                contentItems: [
                  {
                    type: 'inputText',
                    text: 'Moment outside the available clip, unavailable, or inspection budget exhausted. Continue with supplied evidence.',
                  },
                ],
              },
            })
          }
        } else send({ id: event.id, error: { code: -32601, message: 'No tools' } })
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
    video = await openMovie(movie, cwd, signal)
    await rpc('initialize', {
      ...(video ? { capabilities: { experimentalApi: true } } : {}),
      clientInfo: { name: 'genie_partloom', version: '1.0' },
    })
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
      ...(video ? { dynamicTools: [video.tool] } : {}),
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
    sessionId = threadId
    let first = true
    const services = await rpc('mcpServerStatus/list', { threadId, limit: 100 })
    if (services.nextCursor || services.data.some((s) => s.tools?.length || s.runtimeStatus === 'ready'))
      throw Error('Unexpected tools')
    async function turnFor(input, outputSchema, onDelta, reasoning = effort) {
      if (backup) return backup.turn(input, outputSchema, reasoning, onDelta)
      const canMove = first && video && movie.turns
      const original = input
      if (first && video) input = [...input, ...video.input]
      first = false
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
        if (
          onWebResults &&
          msg.method === 'item/completed' &&
          p.turnId === turn &&
          p.item?.type === 'webSearch' &&
          Array.isArray(p.item.results)
        )
          onWebResults(p.item.results)
        if (msg.method === 'item/agentMessage/delta' && p.turnId === turn) {
          text += p.delta
          if (text.length > 90000) throw Error('Output too large')
          onDelta?.(p.delta)
        }
        if (msg.method === 'item/completed' && p.turnId === turn && p.item?.type === 'agentMessage')
          completed = p.item.text
        if (msg.method === 'turn/completed' && p.turn.id === turn) {
          if (
            /token.*revoked|refresh token|please log (?:in|out)|unauthorized|not authenticated/i.test(
              p.turn.error?.message || ''
            )
          ) {
            if (canMove) {
              backup = movie.turns.session({ movie, signal, cwd, instructions })
              return backup.turn(original, outputSchema, reasoning, onDelta)
            }
            throw Object.assign(Error('נדרשת כניסה מחדש ל־Codex במארח הסדנה.'), { auth: true })
          }
          if (p.turn.status !== 'completed')
            throw Error('Incomplete turn: ' + (p.turn.error?.message || p.turn.status).slice(0, 120))
          return JSON.parse(completed || text)
        }
      }
    }
    return await run({ turnFor, session, threadId, cwd })
  } finally {
    backup?.close()
    proc.stdin.end()
    proc.kill()
    await rm(cwd, { recursive: true, force: true })
  }
}

export async function decide({ signal, instructions, prompt, schema, images = [], movie }) {
  return withAstra({ signal, instructions, movie }, async ({ turnFor, cwd }) => {
    const input = [{ type: 'text', text: JSON.stringify(prompt) }]
    for (const [i, { mime, data }] of images.entries()) {
      const ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }[mime]
      if (!ext) throw Error('Unexpected reference format')
      const path = join(cwd, 'option-' + i + '.' + ext)
      await writeFile(path, data, { mode: 0o600 })
      input.push({ type: 'localImage', path })
    }
    return turnFor(input, schema, null, 'medium')
  })
}
