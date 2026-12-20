import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { youtubeReference } from '../shared/youtube.js'
import { importYouTube, chooseFrames } from '../server/youtube.js'
import { videoStore } from '../server/video-store.js'
import { resolveDesign } from '../server/workflow.js'

const id = 'a9-00000_Xa'
const url = 'https://youtube.com/shorts/' + id
const ref = { id, start: 0 }

test('video links preserve instructions and timestamp, stripping playlist and tracking data', () => {
  for (const link of [
    url + '?si=abc',
    'youtu.be/' + id,
    'www.youtube.com/watch?list=123&v=' + id,
    'https://m.youtube.com/watch?v=' + id,
    'https://youtube-nocookie.com/embed/' + id,
    'https://youtube.com/live/' + id,
  ]) {
    const video = youtubeReference('שחזר את זה ' + link + '.')
    assert.equal(video.id, id)
    assert.equal(video.prompt, 'שחזר את זה')
  }
  assert.equal(youtubeReference('[' + url + '](' + url + ')').prompt, '')
  assert.equal(youtubeReference('demo (' + url + '?t=1m17s)').start, 77)
  assert.equal(youtubeReference(url + '#t=27s').start, 27)
  assert.equal(youtubeReference(url + '?start=111').start, 111)
  assert(youtubeReference(url + ' https://youtu.be/Q1234567890').error)
  for (const bad of [
    'https://youtube.com/playlist?list=test',
    url + 'x',
    'youtu.be/short',
    'youtube.com/watch?v=../test',
  ])
    assert(youtubeReference(bad)?.error)
  for (const bad of [
    'https://example.com/?v=' + id,
    'file://youtube.com/watch?v=' + id,
    'https://notyoutube.com/watch?v=' + id,
    'https://youtube.com.invalid/shorts/' + id,
    'https://youtube.com@example.org/watch?v=' + id,
    'https://evil.net/youtube.com/shorts/' + id,
    'https://youtube.com:8443/watch?v=' + id,
  ])
    assert.equal(youtubeReference(bad), null)
})

test('temporal bins choose detail over blank frames in each part of the motion', () => {
  const raster = Buffer.from([0, 0, 0, 0, 20, 120, 60, 190, 5, 175, 34, 170, 0, 0, 0, 0])
  assert.deepEqual(chooseFrames(raster, 2, 2), [1, 2])
  assert.deepEqual(chooseFrames(raster.subarray(0, 4), 2), [0])
})

test('video is the design source even when the previous item and a stale selection are sent', async () => {
  const images = [{ mime: 'image/jpeg', data: Buffer.of(1) }]
  let reset = 0
  const input = {
    ctrl: new AbortController(),
    parent: 'old',
    previous: { operations: [] },
    body: 'model this',
    strategy: 'auto',
    video: { youtube: id },
    youtube: ref,
    sourceTask: 'old',
    images,
    assets: {
      input() {},
      inherit() {},
      resource() {
        return { item: { kind: 'image' } }
      },
    },
    reset() {
      reset++
    },
    emit() {},
  }
  const deps = {
    classify() {
      assert.fail('video should not trigger a web lookup')
    },
  }
  const fresh = await resolveDesign(input, deps)
  assert.equal(fresh.args.previous, undefined)
  assert.equal(fresh.args.images, images)
  const edit = await resolveDesign({ ...input, strategy: 'edit' }, deps)
  assert.equal(edit.args.previous, input.previous)
  assert.equal(edit.args.images, images)
  assert.equal(reset, 1)
})

test('per-job references reuse video bytes and stills and expire on final deletion', async (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE tasks(id TEXT PRIMARY KEY); CREATE TABLE messages(id TEXT PRIMARY KEY,mime TEXT);
  CREATE TABLE frames(id TEXT,idx INTEGER,mime TEXT,data BLOB,PRIMARY KEY(id,idx));
  INSERT INTO tasks VALUES('a'),('b'),('c');INSERT INTO messages SELECT id,NULL FROM tasks;`)
  let calls = 0
  const store = videoStore(db, tmpdir(), async (ref, { cached }) => {
    calls++
    assert.deepEqual([...cached], [7, 8])
    return {
      images: [{ mime: 'image/jpeg', data: Buffer.of(1) }],
      board: Buffer.of(2),
      media: cached,
      video: { youtube: ref.id, start: ref.start, times: [ref.start + 1], overview: { frames: 4 } },
    }
  })
  db.prepare('INSERT INTO video_files VALUES(?,?)').run(id, Buffer.of(7, 8))
  const attach = (job, start = 0) =>
    store.attach(job, { id, start }, new AbortController().signal, () => {})
  await attach('a')
  await attach('b')
  assert.equal(calls, 1)
  await attach('c', 12)
  assert.equal(calls, 2)
  assert.deepEqual(store.metadata('c').times, [13])
  assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE mime='video/mp4'").get().n, 3)
  db.exec("DELETE FROM tasks WHERE id!='b'")
  assert.equal(store.metadata('a'), null)
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_files').get().n, 1)
  db.exec('DELETE FROM tasks')
  assert.equal(db.prepare('SELECT count(*) AS n FROM video_files').get().n, 0)
})

test('cancellation ends processing before starting any network tool', async () => {
  await assert.rejects(importYouTube(ref, { signal: AbortSignal.abort(), emit() {} }), {
    name: 'AbortError',
  })
})

test('real MP4 decoding delivers a chronological sheet and timestamped detail JPEGs offline', async (t) => {
  if (['ffmpeg', 'ffprobe'].some((cmd) => spawnSync(cmd, ['-version']).error?.code === 'ENOENT'))
    return t.skip('FFmpeg not installed')
  const movie = spawnSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=256x144:rate=10',
    '-t',
    '4',
    '-c:v',
    'mpeg4',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ])
  assert.equal(movie.status, 0)
  const events = []
  const opts = { signal: AbortSignal.timeout(15000), cached: movie.stdout, emit: (e) => events.push(e) }
  const result = await importYouTube({ id, start: 1 }, opts)
  assert.equal(result.images.length, 8)
  assert.equal(result.video.width, 256)
  assert.equal(result.video.overview.frames, 15)
  assert(result.video.times.every((v, i, all) => v >= 1 && v < 4 && (!i || v > all[i - 1])))
  assert(events.some((e) => e.done > 0))
  for (const data of [result.board, ...result.images.map((img) => img.data)])
    assert.equal(data.readUInt16BE(0), 0xffd8)
  await assert.rejects(importYouTube({ id, start: 10 }, opts), /זמן ההתחלה/)
})
