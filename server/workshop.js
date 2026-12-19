import { createRoom } from './room.js'
import { serialize, deserialize } from 'node:v8'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { design } from './design.js'
import { programOf } from './program.js'

const enabled = process.env.PARTLOOM_GENIE === '1'
const direct = enabled && Boolean(process.env.PARTLOOM_THREAD_ID)
export function workshop(db, dir, broadcast, worker = design) {
  const active = new Map()
  const available = (mode) => (mode === 'thread' ? direct : enabled)
  const query = (s) => db.prepare(s)
  db.exec(
    `CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,mode TEXT,parent TEXT,progress TEXT,plan TEXT,revision INTEGER,active INTEGER,checked INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sheets(id TEXT, pass INTEGER, png BLOB, PRIMARY KEY(id,pass));
    CREATE TABLE IF NOT EXISTS waiting(id TEXT PRIMARY KEY,mode TEXT,payload BLOB)`
  )
  const link = new DatabaseSync(join(dir, 'genie.sqlite'))
  link.exec(`PRAGMA busy_timeout=2000;
  CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,expires INTEGER,role TEXT);
  CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);`)
  const endpoint = () => {
    try {
      const data = JSON.parse(readFileSync(join(dir, 'endpoint.json'), 'utf8'))
      if (Date.now() / 1000 - data.time < 18 && /^[a-f0-9]{64}$/.test(data.peer)) return data.peer
    } catch {}
  }
  const room = createRoom(link, endpoint, broadcast)
  const info = (owner) => ({ enabled, direct: owner && direct, link: Boolean(endpoint()), owner })
  const local = (role) => {
    if (role === 'reset') {
      room.clear()
      return { ok: true }
    }
    const peer = endpoint()
    if (!peer) return { error: 'Genie Link is offline' }
    const token = randomBytes(24).toString('hex')
    link.prepare('DELETE FROM invites WHERE expires<=?').run(Math.floor(Date.now() / 1000))
    link
      .prepare('INSERT INTO invites VALUES(?,?,?)')
      .run(
        createHash('sha256').update(token).digest('hex'),
        Math.floor(Date.now() / 1000) + 300,
        role === 'owner' ? 'owner' : 'studio'
      )
    return { url: 'https://3d.akeyo.io/#link=' + peer + '.' + token }
  }
  function task(id) {
    const t = query('SELECT mode,parent,revision,progress,checked FROM tasks WHERE id=?').get(id)
    const ctrl = active.get(id)
    return t
      ? {
          ...t,
          progress: JSON.parse(t.progress),
          frame: ctrl && !ctrl.signal.aborted ? ctrl.frame : undefined,
          title: ctrl?.title,
          engine: ctrl?.engine,
        }
      : null
  }
  function isPrivate(id) {
    return Boolean(query("SELECT 1 FROM tasks WHERE id=? AND mode='thread'").get(id))
  }
  function update(id, event, finish = false) {
    const old = task(id)?.progress
    if (!old) return
    const history = old.history || []
    const item = { ...event, time: Date.now() }
    if (old.stage === event.stage && old.label === event.label && old.done === event.done) return
    history.push(item)
    query('UPDATE tasks SET progress=?,active=? WHERE id=?').run(
      JSON.stringify({ ...item, history: history.slice(-110) }),
      finish ? 0 : 1,
      id
    )
    broadcast()
  }
  for (const old of query('SELECT id FROM tasks WHERE active=1').all())
    update(
      old.id,
      { stage: 'interrupted', label: 'השרת הופעל מחדש. בדקו את הבקשה לפני ניסיון נוסף.' },
      true
    )
  function cancel(id) {
    if (query('DELETE FROM waiting WHERE id=?').run(id).changes) {
      update(id, { stage: 'stopped', label: 'הבקשה הוסרה מתור העבודה' }, true)
      return true
    }
    const ctrl = active.get(id)
    if (ctrl) {
      ctrl.abort()
      update(id, { stage: 'stopped', label: 'העבודה נעצרה' }, true)
    }
    return Boolean(ctrl)
  }
  async function route(id, body, signal) {
    const child = spawn(process.env.PARTLOOM_PYTHON || 'python3', ['server/thread.py'], {
      signal,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    child.on('error', () => {})
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ id, body }))
    for await (const line of createInterface({ input: child.stdout })) {
      const { reply, stage, label } = JSON.parse(line)
      signal.throwIfAborted()
      if (reply) {
        const file = query('SELECT 1 FROM results WHERE id=?').get(id)
        query('UPDATE messages SET reply=? WHERE id=?').run(reply, id)
        update(id, { stage: file ? 'ready' : 'answered', label, done: 1, total: 1 }, true)
        return
      }
      if (stage === 'error') break
      update(id, { stage, label })
    }
    throw Error('Check desktop chat before retrying')
  }
  // Write the work item in the same transaction as the message. Only requests
  // still waiting for a worker can be replayed on startup.
  function enqueue({ id, mode, parent, body, images, recheck, program, context, reasoning }) {
    const prev = parent && query('SELECT * FROM tasks WHERE id=?').get(parent)
    const previous = prev?.plan ? JSON.parse(prev.plan) : null
    const queued = { stage: 'queued', label: body.slice(0, 120) || 'תמונת ייחוס', time: Date.now() }
    query('INSERT INTO tasks (id,mode,parent,revision,progress,active) VALUES(?,?,?,?,?,2)').run(
      id,
      mode,
      prev?.id || null,
      (prev?.revision || 0) + 1,
      JSON.stringify({ ...queued, history: [queued] })
    )
    query('INSERT INTO waiting VALUES(?,?,?)').run(
      id,
      mode,
      serialize({ body, images, previous, recheck, program, context, reasoning })
    )
    queueMicrotask(dispatch)
  }
  function dispatch() {
    for (const mode of ['design', 'thread']) {
      if (!available(mode)) continue
      const capacity = mode === 'design' ? 3 : 1
      const free = capacity - [...active.values()].filter((c) => c.mode === mode).length
      for (let i = 0; i < free; i++) {
        const job = query('SELECT id,payload FROM waiting WHERE mode=? ORDER BY rowid LIMIT 1').get(mode)
        if (!job) break
        db.exec('BEGIN IMMEDIATE')
        try {
          query('DELETE FROM waiting WHERE id=?').run(job.id)
          query('UPDATE tasks SET active=1 WHERE id=?').run(job.id)
          db.exec('COMMIT')
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
        void start({ id: job.id, mode, ...deserialize(job.payload) })
      }
    }
  }
  dispatch()
  async function start({ id, mode, body, images, previous, recheck, program, context, reasoning }) {
    const ctrl = new AbortController()
    ctrl.mode = mode
    active.set(id, ctrl)
    const signal = ctrl.signal
    const timeout = setTimeout(() => ctrl.abort('timeout'), mode === 'thread' ? 3600000 : 480000)
    const emit = (event) => {
      if (!signal.aborted) {
        const { title, engine, ...progress } = event
        if (engine) ctrl.engine = engine
        if (title) ctrl.title = title
        update(id, progress)
      }
    }
    try {
      emit({ stage: 'opening', label: body.slice(0, 120) || 'תמונת ייחוס' })
      if (mode === 'thread') return await route(id, body, signal)
      const preview = (bytes) => {
        if (signal.aborted) return
        ctrl.bytes = bytes
        ctrl.frame = (ctrl.frame || 0) + 1
      }
      const previousSheet =
        previous && !recheck && !program
          ? query(
              'SELECT png FROM sheets WHERE id=(SELECT parent FROM tasks WHERE id=?) ORDER BY pass DESC LIMIT 1'
            ).get(id)?.png
          : undefined
      const { plan, built, reports, sheets, accepted, engine } = await worker({
        previousSheet,
        program,
        context,
        reasoning,
        body,
        previous,
        recheck,
        images,
        signal,
        update: emit,
        preview,
      })
      signal.throwIfAborted()
      if (!plan.operations.length) {
        query('UPDATE messages SET reply=? WHERE id=?').run(plan.reply.slice(0, 5000), id)
        update(id, { stage: 'answered', engine, label: plan.title, done: 1, total: 1 }, true)
        return
      }
      if (!built?.sheet || !reports?.length) throw Error('Missing visual review')
      delete ctrl.frame
      const count = plan.operations.length * 2 + 1
      db.exec('BEGIN IMMEDIATE')
      try {
        query('INSERT OR REPLACE INTO results VALUES(?,?)').run(id, built.bytes)
        for (const { pass, png } of sheets)
          query('INSERT OR REPLACE INTO sheets VALUES(?,?,?)').run(id, pass, png)
        query('UPDATE tasks SET plan=? WHERE id=?').run(
          JSON.stringify({ ...plan, params: built.params }),
          id
        )
        query('UPDATE messages SET reply=? WHERE id=?').run(plan.reply.slice(0, 5000), id)
        update(
          id,
          {
            stage: accepted ? 'ready' : 'draft',
            reports,
            engine,
            instances: built.instances,
            metrics: built.metrics,
            label: plan.title.slice(0, 110),
            done: count,
            total: count,
            size: built.size,
            volume: built.volume,
            triangles: built.triangles,
          },
          true
        )
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    } catch (e) {
      if (!signal.aborted || signal.reason === 'timeout') {
        if (process.env.PARTLOOM_DEBUG) console.warn(String(e.message).slice(0, 160))
        update(
          id,
          {
            stage: 'error',
            label:
              e.message === 'Astra 6.3 unavailable'
                ? 'Astra 6.3 אינו זמין. הבקשה נעצרה.'
                : mode === 'thread'
                  ? 'בדקו את השיחה במחשב לפני שליחה חוזרת'
                  : 'העיבוד לא הסתיים. נסו לפשט את הבקשה או לחדד את המידות.',
          },
          true
        )
      }
    } finally {
      active.delete(id)
      clearTimeout(timeout)
      queueMicrotask(dispatch)
    }
  }
  return {
    room,
    enqueue,
    task,
    info,
    local,
    cancel,
    isPrivate,
    program(id) {
      const t = query("SELECT plan FROM tasks WHERE id=? AND mode='design'").get(id)
      if (!t?.plan) return null
      const { title, operations, params = [], values } = programOf(JSON.parse(t.plan))
      return { title, operations, params, values }
    },
    preview(id) {
      const ctrl = active.get(id)
      return ctrl && !ctrl.signal.aborted && ctrl.frame ? ctrl.bytes : null
    },
    busy: () => query('SELECT count(*) AS n FROM waiting').get().n >= 60,
  }
}
