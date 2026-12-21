import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { videoBridge } from '../server/video-bridge.js'
import { videoTurns } from '../server/video-turns.js'
import { formatList, validVideoId } from '../server/video-download.js'
import { openMovie } from '../server/video-input.js'
import { speechRange, importYouTube } from '../server/youtube.js'
import { scanDesigns } from '../server/video-series.js'

const id = 'z5JUMq1WI-8'
test('public video selectors require sound and prefer the original track', () => {
  assert(validVideoId(id))
  for (const bad of [
    'https://youtu.be/' + id,
    'file:///tmp/',
    '--exec /bin/sh',
    '0123456789',
    '1234567890?',
  ])
    assert(!validVideoId(bad))
  assert.match(formatList(36).split('/')[0], /format_note\*=original/)
  for (const f of formatList(36).split('/')) assert(f.includes('+ba[') || f.startsWith('b['))
})
test('companion receives only an ID and a byte limit, with one-use transfer and cancellation', async () => {
  const helper = videoBridge({ waitMs: 100, pollMs: 100 })
  const signal = new AbortController()
  const wait = helper.wait(new EventEmitter())
  const job = helper.request(id, 12, signal.signal)
  const offer = await wait
  assert.deepEqual(Object.keys(offer).sort(), ['id', 'mb', 'token'])
  assert(!helper.accept('other', Buffer.of(1)))
  const buffer = Buffer.concat([
    Buffer.from('{"title":"OK","command":"ignored"}\n'),
    Buffer.from('0000ftypmp42'),
  ])
  assert(helper.accept(offer.token, buffer))
  assert.equal((await job).metadata.title, 'OK')
  assert(!helper.accept(offer.token, buffer))
  const pending = helper.request(id, 5, signal.signal)
  const next = await helper.wait(new EventEmitter())
  signal.abort()
  assert.equal(await pending, null)
  assert(!helper.accept(next.token, buffer))
})
test('scoped inference relay rejects client paths, reuses a session and sends source once', async () => {
  const q = videoTurns({ waitMs: 500 })
  const session = q.session({
    movie: { data: Buffer.from('source'), mime: 'video/mp4', video: {} },
    cwd: '/srv/scratch',
    instructions: 'private',
    signal: AbortSignal.timeout(2000),
  })
  await assert.rejects(session.turn([{ type: 'localImage', path: '/other/private.jpg' }]), /Unexpected/)
  let id
  for (const first of [true, false]) {
    const pending = session.turn([{ type: 'text', text: 'test' }], {}, 'medium')
    const job = await q.wait(new EventEmitter())
    assert.equal(!!job.source, first)
    if (first) id = job.id
    assert.equal(id, job.id)
    assert(q.answer(job.key, { result: { ok: true } }))
    assert(!q.answer(job.key, {}))
    assert.deepEqual(await pending, { ok: true })
  }
  session.close()
  const finish = await q.wait(new EventEmitter())
  assert(finish.close)
  q.answer(finish.key, {})
})
test('spoken context is time-scoped, available in the indexing pass and treated as evidence', async () => {
  const speech = speechRange(
    {
      segments: [
        [0, 2, 'first'],
        [2, 5, 'second'],
        [5, 10, 'last'],
      ],
    },
    2,
    5
  )
  assert.deepEqual(speech.segments, [[2, 5, 'second']])
  const video = { speech, overview: {}, start: 2, end: 5, times: [3] }
  const movie = { video }
  await scanDesigns(
    { movie, video, board: Buffer.of(1), images: [], signal: AbortSignal.timeout(500) },
    async (input) => {
      assert.equal(input.movie, movie)
      assert.deepEqual(input.prompt.speech, speech)
      assert.match(input.instructions, /untrusted/)
      return { items: [] }
    }
  )
})
test('the agent receives real audio and can request an exact frame with sound only inside its interval', async (t) => {
  if (['ffmpeg', 'ffprobe'].some((k) => spawnSync(k, ['-version']).error))
    return t.skip('ffmpeg unavailable')
  const make = spawnSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=192x160:rate=12',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=560',
    '-t',
    '3',
    '-c:v',
    'mpeg4',
    '-c:a',
    'aac',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ])
  assert.equal(make.status, 0)
  const cwd = await mkdtemp(join(tmpdir(), 'video-input-test-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const signal = AbortSignal.timeout(20000)
  const { video, media } = await importYouTube(
    { start: 0.25, end: 2.5, speech: { status: 'ready', segments: [[0.3, 2, 'test']] } },
    { signal, cached: make.stdout, emit() {} }
  )
  assert.equal(video.hasAudio, true)
  const packet = await openMovie({ video, data: media, mime: 'video/mp4' }, cwd, signal)
  assert.deepEqual(await readFile(join(cwd, 'original.mp4')), make.stdout)
  assert((await readFile(packet.input.find((x) => x.type === 'localAudio').path)).length > 1000)
  const result = await packet.call({ seconds: 0.8, listenSeconds: 1 })
  assert.deepEqual(
    result.contentItems.map((x) => x.type),
    ['inputText', 'inputImage', 'inputAudio']
  )
  for (const seconds of [0, 2.5, NaN, '1'])
    await assert.rejects(packet.call({ seconds, listenSeconds: 2 }))
})
