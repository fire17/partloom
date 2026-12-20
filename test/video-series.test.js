import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { segments, scanDesigns } from '../server/video-series.js'
import { spawnSync } from 'node:child_process'
import { importYouTube } from '../server/youtube.js'

const items = Array.from({ length: 7 }, (_, n) => ({
  title: 'דגם ' + (n + 1),
  description: 'בדיקה',
  start: n * 2,
  end: n * 2 + 2,
}))
const video = { youtube: 'EK123456789', start: 0, end: 14, overview: { frames: 48 }, times: [2] }
const board = Buffer.of(42)
const jpeg = (t) => ({ mime: 'image/jpeg', data: Buffer.of(t) })
const tick = () => new Promise((done) => setImmediate(done))

test('chronological designs, not camera cuts, respect explicit selection and bounds', async () => {
  assert.deepEqual(segments([items[2], items[0], items[2], { ...items[6], end: 18 }], video), [
    items[0],
    items[2],
    items[6],
  ])
  assert.throws(() => segments([{ ...items[0], end: -1 }], video), /זיהוי/)
  const chosen = await scanDesigns(
    { video, board, images: [jpeg(1)], body: 'רק הרביעי', signal: new AbortController().signal },
    async (input) => {
      assert.equal(input.prompt.request, 'רק הרביעי')
      assert.equal(input.images[0].data, board)
      assert.equal(input.images.length, 2)
      return { items: [items[3]] }
    }
  )
  assert.deepEqual(chosen, [items[3]])
})

async function setup(t, local = false, selection = items) {
  const dir = mkdtempSync(join(tmpdir(), 'partloom-series-'))
  const db = new DatabaseSync(':memory:')
  const old = process.env.PARTLOOM_GENIE
  process.env.PARTLOOM_GENIE = '1'
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    if (old == null) delete process.env.PARTLOOM_GENIE
    else process.env.PARTLOOM_GENIE = old
  })
  db.exec(`CREATE TABLE messages(id TEXT PRIMARY KEY,created INTEGER,body TEXT,reply TEXT,draft TEXT,mime TEXT,media BLOB);
 CREATE TABLE frames(id TEXT,idx INTEGER,mime TEXT,data BLOB,PRIMARY KEY(id,idx));
 CREATE TABLE receipts(key TEXT,device TEXT,id TEXT UNIQUE,author TEXT,PRIMARY KEY(key,device));
 INSERT INTO messages VALUES('first',0,'request','','null',null,null),('other',1,'other','','null',null,null);
 INSERT INTO receipts VALUES('s','phone','first','אב');`)
  const { workshop } = await import('../server/workshop.js')
  const runs = [],
    scans = []
  const started = Promise.withResolvers()
  const worker = (args) =>
    new Promise((resolve, reject) => {
      const done = () => resolve({ plan: { title: 'done', reply: 'done', operations: [] } })
      runs.push({ ...args, done, fail: () => reject(Error('intentional')) })
      started.resolve()
      args.signal.addEventListener('abort', () => reject(args.signal.reason), { once: true })
    })
  const w = workshop(db, dir, () => {}, worker, {
    importYouTube: async () => ({ video, images: [jpeg(2)], board, media: Buffer.of(4) }),
    decodeVideo: async ({ start, end, mime }, { cached }) => {
      assert.equal(cached[0], 4)
      assert.equal(mime, 'video/mp4')
      return {
        video: { ...video, youtube: undefined, start, end: end ?? 14, times: [Math.floor(start) + 1] },
        images: [jpeg(Math.floor(start) + 1)],
        board,
      }
    },
    scanDesigns: async (input) => {
      scans.push(input)
      return { items: selection }
    },
  })
  const job = {
    id: 'first',
    body: 'request',
    mode: 'design',
    images: [],
    strategy: 'auto',
    kernel: 'sculta',
  }
  if (local) {
    db.exec("UPDATE messages SET mime='video/mp4',media=X'04' WHERE id='first'")
    job.video = { times: [0] }
    job.images = [jpeg(0)]
    w.videos.record('first', job.video)
  } else job.youtube = { id: video.youtube, start: 0, prompt: '' }
  w.enqueue(job)
  // The upload path awaits statfs before scanning. A single setImmediate can
  // run first on a busy host, before the rows have even been inserted.
  const timeout = setTimeout(
    () => started.reject(Error('Worker did not start: ' + w.task(job.id)?.progress.stage)),
    5000
  )
  try {
    await started.promise
  } finally {
    clearTimeout(timeout)
  }
  const group = () =>
    db
      .prepare('SELECT job FROM video_series ORDER BY position')
      .all()
      .map((r) => r.job)
  return { w, runs, scans, db, ids: group() }
}

test('seven designs on one source run serially, other sessions are concurrent, failed items retry in isolation', async (t) => {
  const { w, runs, scans, db, ids } = await setup(t)
  assert.equal(ids.length, 7)
  assert(ids.every((id) => w.task(id).progress.kernel === 'sculta'))
  assert.equal(runs.length, 1)
  assert.equal(ids[0], 'first')
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE author='אב'").get().n, 7)
  assert.equal(w.task(ids[1]).progress.stage, 'queued')
  assert.equal(w.task(ids[6]).series.position, 7)
  w.enqueue({ id: 'other', mode: 'design', body: 'other', images: [] })
  await tick()
  assert.equal(runs[1].body, 'other')
  assert.equal(runs[1].kernel, 'classic')
  assert.equal(runs[0].kernel, 'sculta')
  runs[1].done()
  runs[0].fail()
  await tick()
  assert.equal(w.task('first').progress.stage, 'error')
  assert.equal(runs[2].video.focus.position, 2)
  assert(w.retryPart('first'))
  assert(!w.retryPart('first'))
  await tick()
  assert.equal(runs.length, 3)
  runs[2].done()
  await tick()
  assert.equal(runs[3].video.focus.position, 1)
  assert.equal(runs[3].kernel, 'sculta')
  assert.equal(w.cancel(ids[3]), true)
  for (const n of [1, 3, 5, 6, 7]) {
    const r = runs.at(-1)
    assert.equal(r.video.focus.position, n)
    assert.equal(r.images[0].data[0], 2 * n - 1)
    assert.equal(r.video.times[0], 2 * n - 1)
    r.done()
    await tick()
  }
  assert.equal(scans.length, 1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_files').get().n, 1)
  assert.equal(w.task(ids[3]).progress.stage, 'stopped')
  assert.equal(db.prepare('SELECT count(*) AS n FROM waiting').get().n, 0)
  db.exec('DELETE FROM tasks')
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_files').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_series').get().n, 0)
})
test('uploads share one original, whole-series stop leaves no orphan jobs', async (t) => {
  const { w, db, runs, ids } = await setup(t, true)
  assert.equal(ids.length, 7)
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages WHERE media IS NOT NULL').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_files').get().n, 1)
  assert(w.stopSeries(ids[4]))
  await tick()
  assert.equal(runs.length, 1)
  for (const id of ids) assert.equal(w.task(id).progress.stage, 'stopped')
})
test('single object keeps the original overview without spawning jobs', async (t) => {
  const { runs, ids } = await setup(t, false, [])
  assert.equal(ids.length, 0)
  assert.equal(runs[0].video.times[0], 2)
  runs[0].done()
  await tick()
})

test('real clip boundaries isolate red and blue scenes in MP4 and WebM', async (t) => {
  if (['ffmpeg', 'ffprobe'].some((cmd) => spawnSync(cmd, ['-version']).error))
    return t.skip('FFmpeg unavailable')
  for (const mime of ['video/mp4', 'video/webm']) {
    const movie = spawnSync('ffmpeg', [
      '-v',
      'error',
      ...['red', 'blue'].flatMap((c) => ['-f', 'lavfi', '-i', 'color=c=' + c + ':s=80x128:r=10:d=2']),
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0',
      '-c:v',
      ...(mime.endsWith('mp4')
        ? ['mpeg4', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4']
        : ['libvpx-vp9', '-f', 'webm']),
      'pipe:1',
    ])
    if (movie.status && mime.endsWith('webm') && movie.stderr.toString().includes('Unknown encoder'))
      continue
    assert.equal(movie.status, 0, movie.stderr.toString())
    const opts = { cached: movie.stdout, signal: AbortSignal.timeout(15000), emit() {} }
    // Streaming WebM often omits duration. Remux to a seekable file for the browser fixture.
    if (mime.endsWith('webm')) {
      const dir = mkdtempSync(join(tmpdir(), 'series-webm-'))
      t.after(() => rmSync(dir, { recursive: true, force: true }))
      const { readFileSync } = await import('node:fs')
      const path = join(dir, 'movie.webm')
      assert.equal(
        spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-c', 'copy', path], { input: opts.cached })
          .status,
        0
      )
      opts.cached = readFileSync(path)
    }
    const a = await importYouTube({ start: 0.1, end: 1.8, mime }, opts)
    const b = await importYouTube({ start: 2.2, end: 3.9, mime }, opts)
    assert(a.video.times.every((x) => x >= 0.1 && x < 1.8))
    assert(b.video.times.every((x) => x >= 2.2 && x < 3.9))
    assert.notDeepEqual(a.board, b.board)
    assert.notDeepEqual(a.images[0].data, b.images[0].data)
  }
})
