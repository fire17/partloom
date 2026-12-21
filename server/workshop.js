import { videoTurns } from './video-turns.js'
import { videoBridge } from './video-bridge.js'
import { videoSeries } from './video-series.js'
import { desktopConnector, cloudAnswer } from './desktop.js'
import { videoStore } from './video-store.js'
import { designHistory } from './history.js'
import { createRoom } from './room.js'
import { serialize, deserialize } from 'node:v8'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createAssets } from './assets.js'
import { resolveDesign } from './workflow.js'
import { design } from './design.js'
import { programOf } from './program.js'

const enabled = process.env.PARTLOOM_GENIE === '1'
const cloud = process.env.PARTLOOM_CLOUD === '1'
const direct = enabled && (cloud || Boolean(process.env.PARTLOOM_THREAD_ID))
export function workshop(db, dir, broadcast, worker = design, deps = {}) {
  const assets = createAssets(db, broadcast)
  const active = new Map()
  const desktop = cloud && enabled ? desktopConnector() : undefined
  const available = (mode) => (mode === 'thread' ? direct : enabled)
  const query = (s) => db.prepare(s)
  db.exec(
    `CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,mode TEXT,parent TEXT,progress TEXT,plan TEXT,revision INTEGER,active INTEGER,checked INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS motion_pairs(released TEXT PRIMARY KEY,bridged TEXT UNIQUE);
    CREATE TRIGGER IF NOT EXISTS clear_motion AFTER DELETE ON tasks BEGIN
     DELETE FROM motion_pairs WHERE released=old.id OR bridged=old.id;
    END;
    CREATE TABLE IF NOT EXISTS sheets(id TEXT, pass INTEGER, png BLOB, PRIMARY KEY(id,pass));
    CREATE TABLE IF NOT EXISTS conversation(job TEXT PRIMARY KEY,prior TEXT);
    CREATE INDEX IF NOT EXISTS task_parent ON tasks(parent);
    CREATE INDEX IF NOT EXISTS turn_prior ON conversation(prior);
    CREATE TABLE IF NOT EXISTS waiting(id TEXT PRIMARY KEY,mode TEXT,payload BLOB)`
  )
  const videoHelper = cloud && enabled ? videoBridge() : undefined
  const videoAgent = videoHelper ? videoTurns() : undefined
  const videos = videoStore(db, dir, deps.importYouTube, videoHelper, videoAgent)
  const series = videoSeries(db, enqueue, deps)
  const archive = designHistory(db)
  const link = new DatabaseSync(join(dir, 'genie.sqlite'))
  link.exec(`PRAGMA busy_timeout=2000;
  CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,expires INTEGER,role TEXT);
  CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,role TEXT,created INTEGER);`)
  let lastArrival = 0
  const endpoint = () => {
    try {
      const data = JSON.parse(readFileSync(join(dir, 'endpoint.json'), 'utf8'))
      if (Date.now() / 1000 - Math.max(data.time, lastArrival) < 18 && /^[a-f0-9]{64}$/.test(data.peer))
        return data.peer
    } catch {}
  }
  const room = createRoom(link, endpoint, broadcast)
  // A live arrival from the local relay is direct evidence of connectivity,
  // including when the relay could not update its discovery file on disk.
  const visit = room.visit
  room.visit = (...args) => {
    const guest = visit(...args)
    lastArrival = Date.now() / 1000
    return guest
  }
  const info = (owner) => ({
    enabled,
    direct: owner && direct,
    link: Boolean(endpoint()),
    owner,
    ...(desktop ? { cloud: true, ...(owner ? { desktop: desktop.available() } : {}) } : {}),
  })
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
  function task(id, voter) {
    const t = query('SELECT mode,parent,revision,progress,checked FROM tasks WHERE id=?').get(id)
    const ctrl = active.get(id)
    return t
      ? {
          ...t,
          video: videos.summary(id),
          series: series.get(id),
          motionPair: query(
            'SELECT released,bridged FROM motion_pairs WHERE released=? OR bridged=?'
          ).get(id, id),
          discovery: voter ? assets.state(id, voter) : undefined,
          prior: query('SELECT prior FROM conversation WHERE job=?').get(id)?.prior,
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
    const current = task(id)
    const old = current?.progress
    if (!old) return
    const history = old.history || []
    const item = { ...event, time: Date.now(), ...(old.kernel ? { kernel: old.kernel } : {}) }
    if (old.stage === event.stage && old.label === event.label && old.done === event.done) return
    if (current.mode === 'design') {
      try {
        archive.event(id, item)
      } catch {
        item.historyIncomplete = true
      }
      if (active.get(id)?.historyIncomplete || old.historyIncomplete) item.historyIncomplete = true
    }
    history.push(item)
    query('UPDATE tasks SET progress=?,active=? WHERE id=?').run(
      JSON.stringify({ ...item, history: history.slice(-110) }),
      finish ? 0 : 1,
      id
    )
    broadcast()
  }
  for (const old of query('SELECT id FROM tasks WHERE active=1').all()) {
    if (assets.current(old.id))
      assets.set(old.id, { stage: 'stopped', label: 'החיפוש נעצר עם הפעלת המארח מחדש' })
    update(
      old.id,
      { stage: 'interrupted', label: 'השרת הופעל מחדש. בדקו את הבקשה לפני ניסיון נוסף.' },
      true
    )
  }
  function cancel(id) {
    if (query('DELETE FROM waiting WHERE id=?').run(id).changes) {
      update(id, { stage: 'stopped', label: 'הבקשה הוסרה מתור העבודה' }, true)
      queueMicrotask(dispatch)
      return true
    }
    const ctrl = active.get(id)
    if (ctrl) {
      ctrl.abort()
      update(id, { stage: 'stopped', label: 'העבודה נעצרה' }, true)
    }
    return Boolean(ctrl)
  }
  function retryPart(id) {
    if (!available('design') || active.has(id) || !series.get(id) || !videos.metadata(id)?.focus)
      return false
    const current = task(id)
    if (!['stopped', 'interrupted', 'error'].includes(current?.progress.stage)) return false
    const { body } = query('SELECT body FROM messages WHERE id=?').get(id)
    const kernel = current.progress.kernel
    const queued = {
      stage: 'queued',
      label: 'ניסיון נוסף · ' + current.series.title,
      time: Date.now(),
      kernel,
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      query('INSERT INTO waiting VALUES(?,?,?)').run(
        id,
        'design',
        serialize({ body, strategy: 'create', clip: true, kernel })
      )
      query('UPDATE tasks SET active=2,progress=? WHERE id=?').run(
        JSON.stringify({
          ...queued,
          history: [...(current.progress.history || []).slice(-109), queued],
        }),
        id
      )
      archive.event(id, queued)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    broadcast()
    queueMicrotask(dispatch)
    return true
  }
  async function route(id, body, signal, kernel) {
    const desktopBody =
      kernel === 'sculta'
        ? body +
          '\n\nFor 3D modeling requests, use Partloom’s sculta() geometry helper directly in the project. No MCP.'
        : body
    if (desktop) {
      const emit = (event) => update(id, event)
      let result = await desktop.offer(id, desktopBody, signal, emit)
      signal.throwIfAborted()
      if (!result) {
        const history = query(
          "SELECT m.body,m.reply FROM messages m JOIN tasks t ON t.id=m.id WHERE t.mode='thread' AND m.id<>? AND length(m.reply)>0 ORDER BY m.created DESC LIMIT 6"
        )
          .all(id)
          .reverse()
        result = await cloudAnswer({ body, signal, history, emit, worker, kernel })
      }
      signal.throwIfAborted()
      db.exec('BEGIN IMMEDIATE')
      try {
        if (result.file) query('INSERT OR REPLACE INTO results VALUES(?,?)').run(id, result.file)
        const file = query('SELECT 1 FROM results WHERE id=?').get(id)
        query('UPDATE messages SET reply=? WHERE id=?').run(result.reply.slice(0, 6000), id)
        update(id, { stage: file ? 'ready' : 'answered', label: result.label, done: 1, total: 1 }, true)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return
    }
    const child = spawn(process.env.PARTLOOM_PYTHON || 'python3', ['server/thread.py'], {
      signal,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    child.on('error', () => {})
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ id, body: desktopBody }))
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
  function enqueue({ id, mode, parent, body, ...options }) {
    const prev = parent && query('SELECT * FROM tasks WHERE id=?').get(parent)
    const previous = prev?.plan ? JSON.parse(prev.plan) : null
    options.kernel ??= (prev && JSON.parse(prev.progress).kernel) || 'classic'
    const queued = {
      stage: 'queued',
      label: body.slice(0, 120) || 'תמונת ייחוס',
      time: Date.now(),
      kernel: options.kernel,
    }
    query('INSERT INTO tasks (id,mode,parent,revision,progress,active) VALUES(?,?,?,?,?,2)').run(
      id,
      mode,
      prev?.id || null,
      (prev?.revision || 0) + 1,
      JSON.stringify({ ...queued, history: [queued] })
    )
    if (mode === 'design') archive.event(id, queued)
    if (options.turn && options.turn !== parent)
      query('INSERT INTO conversation VALUES(?,?)').run(id, options.turn)
    query('INSERT INTO waiting VALUES(?,?,?)').run(
      id,
      mode,
      serialize({ body, parent, previous, ...options })
    )
    queueMicrotask(dispatch)
  }
  function dispatch() {
    for (const mode of ['design', 'thread']) {
      if (!available(mode)) continue
      const capacity = mode === 'design' ? 3 : 1
      const free = capacity - [...active.values()].filter((c) => c.mode === mode).length
      for (let i = 0; i < free; i++) {
        const job = query(`SELECT w.id,w.payload FROM waiting w WHERE w.mode=? AND NOT EXISTS (
          SELECT 1 FROM video_series mine JOIN video_series sibling ON sibling.group_id=mine.group_id
          JOIN tasks t ON t.id=sibling.job
          WHERE mine.job=w.id AND (t.active=1 OR (t.active=2 AND sibling.position<mine.position))
        ) ORDER BY w.rowid LIMIT 1`).get(mode)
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
  async function start({ id, mode, body, previous, recheck, program, reasoning, ...options }) {
    const ctrl = new AbortController()
    ctrl.mode = mode
    active.set(id, ctrl)
    const signal = ctrl.signal
    const timeout = setTimeout(() => ctrl.abort('timeout'), mode === 'thread' ? 3600000 : 480000)
    // A dense model can still be making progress at the original deadline.
    // Only a real geometry or review milestone earns more time.
    const hardLimit = mode === 'design' ? setTimeout(() => ctrl.abort('timeout'), 960000) : null
    const emit = (event) => {
      if (!signal.aborted) {
        const { title, engine, ...progress } = event
        if (
          hardLimit &&
          ['video', 'building', 'checking', 'reviewing', 'refining'].includes(event.stage)
        )
          timeout.refresh()
        if (engine) ctrl.engine = engine
        if (title) ctrl.title = title
        update(id, progress)
      }
    }
    try {
      emit({ stage: 'opening', label: body.slice(0, 120) || 'תמונת ייחוס' })
      if (mode === 'thread') return await route(id, body, signal, options.kernel)
      const preview = (bytes, progress, archiveOnly = false) => {
        if (signal.aborted) return
        try {
          archive.append(id, bytes, progress || { ...task(id).progress, time: Date.now() })
        } catch {
          // A full disk must not replace a successful build with an unhandled IPC error.
          ctrl.historyIncomplete = true
        }
        if (archiveOnly) return
        ctrl.bytes = bytes
        ctrl.frame = (ctrl.frame || 0) + 1
      }
      if (options.youtube) {
        const ref = options.youtube
        Object.assign(options, await videos.attach(id, ref, signal, emit))
        signal.throwIfAborted()
        body = ref.prompt
      }
      if (options.clip || (options.video && !program && !recheck)) {
        body = await series.prepare({
          id,
          body,
          reasoning,
          options,
          signal,
          emit,
          source: videos.source,
        })
        signal.throwIfAborted()
      }
      if (options.video && !body) {
        body =
          'שחזר את הדגם הסופי שמודגם בסרטון לפרטי פרטים. אם יש מנגנון, תכנן את חלקיו לפעולה והרכבה, פרט הנחות ובדיקות נדרשות.'
      }
      const previousSheet =
        previous && !recheck && !program
          ? query(
              'SELECT png FROM sheets WHERE id=(SELECT parent FROM tasks WHERE id=?) ORDER BY pass DESC LIMIT 1'
            ).get(id)?.png
          : undefined
      const reset = () => {
        query('UPDATE tasks SET revision=1,parent=NULL WHERE id=?').run(id)
        query('DELETE FROM conversation WHERE job=?').run(id)
      }
      const resolved = await resolveDesign(
        {
          ...options,
          body,
          id,
          previous,
          previousSheet,
          program,
          recheck,
          reset,
          assets,
          emit,
          ctrl,
          preview,
        },
        deps
      )
      signal.throwIfAborted()
      if (resolved.reply) {
        query('UPDATE messages SET reply=? WHERE id=?').run(resolved.reply, id)
        update(id, { stage: 'answered', label: resolved.label, done: 1, total: 1 }, true)
        return
      }
      const reuseVideo = options.priorVideo && resolved.args?.images === options.priorImages
      if (reuseVideo) {
        options.video = videos.metadata(options.priorVideo)
        options.board = query('SELECT board FROM video_refs WHERE job=?').get(options.priorVideo)?.board
      }
      const { plan, built, reports, sheets, accepted, engine, sourced } =
        resolved.result ||
        (await worker({
          ...resolved.args,
          kernel: options.kernel,
          video: options.video,
          movie: videos.source(reuseVideo ? options.priorVideo : id, options.video, emit),
          board: options.board,
          program,
          reasoning,
          recheck,
          signal,
          update: emit,
          preview,
        }))
      signal.throwIfAborted()
      if (!plan.operations.length) {
        query('UPDATE messages SET reply=? WHERE id=?').run(plan.reply.slice(0, 5000), id)
        update(id, { stage: 'answered', engine, label: plan.title, done: 1, total: 1 }, true)
        return
      }
      if (!built?.sheet || (!sourced && !reports?.length)) throw Error('Missing visual review')
      delete ctrl.frame
      const count = plan.operations.length * 2 + 1
      db.exec('BEGIN IMMEDIATE')
      try {
        query('INSERT OR REPLACE INTO results VALUES(?,?)').run(id, built.bytes)
        for (const { pass, png } of sheets)
          query('INSERT OR REPLACE INTO sheets VALUES(?,?,?)').run(id, pass, png)
        query('UPDATE tasks SET plan=? WHERE id=?').run(
          resolved.source?.kind === 'stl' && resolved.source.editable === false
            ? null
            : JSON.stringify({ ...plan, params: built.params }),
          id
        )
        query('UPDATE messages SET reply=? WHERE id=?').run(plan.reply.slice(0, 5000), id)
        update(
          id,
          {
            stage: sourced ? 'sourced' : accepted ? 'ready' : 'draft',
            source: resolved.source,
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
              signal.reason === 'timeout' && mode === 'design'
                ? 'תם זמן העיבוד. אפשר לנסות שוב או לפצל את השינוי.'
                : e.video || e.auth
                  ? e.message
                  : e.geometry && /[א-ת]/.test(e.message)
                    ? e.message.slice(0, 180)
                    : e.message === 'Astra 6.3 unavailable'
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
      clearTimeout(hardLimit)
      queueMicrotask(dispatch)
    }
  }
  return {
    room,
    videoHelper,
    videoAgent,
    desktop,
    videos,
    archive,
    assets,
    pick: (job, item) => Boolean(active.get(job)?.pick?.(item)),
    enqueue,
    task,
    info,
    local,
    cancel,
    retryPart,
    stopSeries(id) {
      const group = series.get(id)
      if (!group) return false
      for (const row of query(
        'SELECT job FROM video_series WHERE group_id=? ORDER BY position DESC'
      ).all(group.id))
        cancel(row.job)
      return true
    },
    isPrivate,
    program(id) {
      const t = query("SELECT plan FROM tasks WHERE id=? AND mode='design'").get(id)
      if (!t?.plan) return null
      const { title, operations, params = [], values } = programOf(JSON.parse(t.plan))
      return {
        title,
        operations,
        params,
        values,
        baseId: query("SELECT 1 FROM design_inputs WHERE job=? AND kind='stl'").get(id) ? id : undefined,
      }
    },
    preview(id) {
      const ctrl = active.get(id)
      return ctrl && !ctrl.signal.aborted && ctrl.frame ? ctrl.bytes : null
    },
    busy: () => query('SELECT count(*) AS n FROM waiting').get().n >= 60,
  }
}
