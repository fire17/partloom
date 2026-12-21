import { downloadVideo } from './video-download.js'
import { fileURLToPath } from 'node:url'
import { downloader } from './video-runtime.js'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MiB = 1024 ** 2
const env = { PATH: process.env.PATH, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' }
const fail = (message) => Object.assign(Error(message), { video: true })
const tooLarge = 'לא נמצא עותק מתאים למגבלת הגודל במארח. נסו סרטון קצר יותר או העלו קטע ישירות.'
const unavailable = 'לא ניתן לקרוא את הסרטון מ־YouTube. בדקו שהוא זמין ללא כניסה או העלו קטע כקובץ.'
const formatError = 'לא ניתן לדגום את הסרטון. נסו להעלות קטע MP4 או תמונות.'
const tools = {
  speech: process.env.PARTLOOM_SPEECH_PYTHON || '/opt/partloom/toolchain/speech/bin/python',
  ffmpeg: process.env.PARTLOOM_FFMPEG || 'ffmpeg',
  ffprobe: process.env.PARTLOOM_FFPROBE || 'ffprobe',
}

// No shell, client-controlled flags, cookies, inherited service credentials or
// network protocols in the decoder. Bound even streams without Content-Length.
export async function run(command, args, cwd, signal, maxBytes, progress) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(tools[command], args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd },
    })
    let size = 0,
      stopped
    const chunks = []
    const stop = () => child.kill('SIGKILL')
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', (data) => {
      if (stopped || signal.aborted) return
      size += data.length
      if (size > maxBytes) {
        stopped = fail(formatError)
        return stop()
      }
      chunks.push(data)
      progress?.(size)
    })
    child.stderr.resume()
    child.on('error', () => {
      stopped = fail('כלי הווידאו אינם זמינים במארח. בדקו את yt-dlp ו־FFmpeg.')
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      if (stopped) return reject(stopped)
      if (code || !size) return reject(fail(formatError))
      resolve(Buffer.concat(chunks))
    })
  })
}

let blockedUntil = 0
async function download(id, cwd, signal, report, maxMiB, helper) {
  const budget = Math.max(1, Math.min(36, Math.floor(maxMiB)))
  if (!/^[\w-]{11}$/.test(id)) throw fail(unavailable)
  report('מאתר את הסרטון ואת פס הקול המקורי ב־YouTube')
  let tried = false
  async function match() {
    if (!helper || tried) return
    tried = true
    report('בודק זמינות של הסרטון הציבורי דרך המחשב המחובר')
    const packet = await helper.request(id, budget, signal)
    signal.throwIfAborted()
    if (packet) report('הסרטון התקבל מהמחשב המחובר · בודק קול ותמונה')
    return packet
  }
  if (blockedUntil > Date.now()) {
    const packet = await match()
    if (packet) return packet
  }
  try {
    return await downloadVideo(id, budget, {
      command: downloader(),
      signal: AbortSignal.any([signal, AbortSignal.timeout(50000)]),
      report,
    })
  } catch (e) {
    signal.throwIfAborted()
    if (e.reason === 'private') throw fail(unavailable)
    if (e.reason === 'throttle') blockedUntil = Date.now() + 15 * 60 * 1000
    const packet = await match()
    if (packet) return packet
    if (e.reason === 'throttle')
      throw fail(
        'YouTube הגביל את השרת ולא התקבל עותק מהמחשב המחובר. העלו קובץ וידאו עם קול או נסו מאוחר יותר.'
      )
    if (e.reason === 'size') throw fail(tooLarge)
    throw fail(unavailable)
  }
}

export function decoder(mime) {
  return [
    '-v',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    '-f',
    mime === 'video/webm' ? 'matroska' : 'mov',
    '-threads',
    '2',
  ]
}

export function speechRange(speech, start, end) {
  if (!speech?.segments) return speech
  const segments = speech.segments.filter(([a, b]) => b > start && a < end)
  return { ...speech, segments }
}
async function transcribe(cwd, ref, signal, report, input, seek, span) {
  if (ref.speech?.segments) return speechRange(ref.speech, ref.start, ref.start + span)
  report('מקשיב לפסקול · זיהוי שפה ותמלול לפי זמן')
  try {
    const limited = AbortSignal.any([signal, AbortSignal.timeout(140000)])
    // Decode in ffmpeg only. Never let the transcription library open an arbitrary
    // container or URL. Write at most one hour of 16 kHz mono PCM.
    await run(
      'ffmpeg',
      [
        '-nostdin',
        ...input,
        ...seek,
        '-map',
        '0:a:0',
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        's16le',
        '-fs',
        '115232000',
        'voice.s16',
        '-progress',
        'pipe:1',
      ],
      cwd,
      limited,
      512 * 1024
    )
    const bytes = await run(
      'speech',
      [
        fileURLToPath(new URL('./speech.py', import.meta.url)),
        process.env.PARTLOOM_SPEECH_MODEL || '/opt/partloom/toolchain/speech/model',
      ],
      cwd,
      limited,
      512 * 1024
    )
    const { language, segments } = JSON.parse(bytes)
    if (!Array.isArray(segments) || !segments.length) return { status: 'no-speech', segments: [] }
    let chars = 0
    const timed = []
    for (const [a, b, text] of segments) {
      if (
        !Number.isFinite(a) ||
        !Number.isFinite(b) ||
        b <= a ||
        a < 0 ||
        a >= span ||
        typeof text !== 'string'
      )
        continue
      if ((chars += text.length) > 60000) break
      timed.push([+(a + ref.start).toFixed(2), +(Math.min(span, b) + ref.start).toFixed(2), text])
    }
    report('התמלול מוכן · ' + timed.length + ' קטעי דיבור · ' + language)
    return { status: chars > 60000 ? 'partial' : 'ready', language, segments: timed }
  } catch {
    signal.throwIfAborted()
    report('התמלול לא זמין · מנסה להעביר שמע ישירות למודל')
    return { status: 'unavailable' }
  }
}

// Spread high resolution views across the clip. Score detail and change within
// each time band instead of filling every slot with the sharpest static scene.
export function chooseFrames(raster, side, maximum = 8) {
  const area = side * side
  const images = []
  for (let i = 0; i + area <= raster.length; i += area) images.push(raster.subarray(i, i + area))
  const count = Math.min(maximum, images.length)
  const chosen = []
  for (let j = 0; j < count; j++) {
    let best,
      score = -Infinity
    for (
      let n = Math.floor((j * images.length) / count);
      n < Math.floor(((j + 1) * images.length) / count);
      n++
    ) {
      const img = images[n]
      let contrast = 0,
        edges = 0,
        novelty = 255
      for (let i = side; i < area; i++) {
        contrast += Math.min(img[i], 255 - img[i])
        if (i % side) edges += Math.abs(img[i] - img[i - 1]) + Math.abs(img[i] - img[i - side])
      }
      for (const k of chosen) {
        let diff = 0
        for (let i = 0; i < area; i++) diff += Math.abs(img[i] - images[k][i])
        novelty = Math.min(novelty, diff / area)
      }
      const value = edges / area + 0.28 * Math.min(38, novelty) + (0.05 * contrast) / area
      if (value > score) {
        score = value
        best = n
      }
    }
    chosen.push(best)
  }
  return chosen
}

async function sample(cwd, ref, signal, report) {
  const input = decoder(ref.mime)
  const info = JSON.parse(
    await run(
      'ffprobe',
      [
        ...input,
        '-show_entries',
        'stream=codec_type,width,height,duration:format=duration',
        '-of',
        'json',
        'source.mp4',
      ],
      cwd,
      signal,
      8192
    )
  )
  const { width, height, duration: raw } = info.streams?.find((s) => s.codec_type === 'video') || {}
  const duration = Number(raw) || Number(info.format?.duration)
  if (!(
    duration > 0 &&
    duration <= 3601 &&
    width > 0 &&
    width <= 4096 &&
    height > 0 &&
    height <= 4096 &&
    width * height <= 9e6
  ))
    throw fail(formatError)
  if (ref.start >= duration) throw fail('זמן ההתחלה חורג מאורך הסרטון. בדקו את הקישור.')
  // A shared timestamp focuses the inspection on the demonstration at that point.
  const span = Math.min(
    duration - ref.start,
    ref.end != null ? ref.end - ref.start : ref.start ? 90 : duration
  )
  if (!(span > 0) || !Number.isFinite(ref.start) || ref.start < 0) throw fail(formatError)
  const hasAudio = info.streams.some((s) => s.codec_type === 'audio')
  const count = Math.min(48, Math.max(1, Math.floor(span * 5)))
  const columns = height > width ? 8 : 6,
    rows = Math.ceil(count / columns)
  const freq = count / span
  const seek = ['-ss', String(ref.start), '-t', String(span), '-i', 'source.mp4']
  report('סורק את שלבי התנועה · ' + width + '×' + height)
  const speechTask = hasAudio
    ? transcribe(cwd, ref, signal, report, input, seek, span)
    : Promise.resolve({ status: 'silent' })
  void speechTask.catch(() => {})
  const raster = await run(
    'ffmpeg',
    [
      '-nostdin',
      ...input,
      '-threads',
      '4',
      '-skip_loop_filter',
      'all',
      ...seek,
      '-filter_complex_threads',
      '2',
      '-filter_complex',
      '[0:v:0]fps=' +
        freq +
        ',trim=end_frame=' +
        count +
        ',split=2[a][b];' +
        '[a]scale=48:48:flags=area,format=gray[gray];' +
        '[b]scale=320:320:force_original_aspect_ratio=decrease,tile=' +
        columns +
        'x' +
        rows +
        ':padding=2[board]',
      '-map',
      '[board]',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      '-update',
      '1',
      'board.jpg',
      '-map',
      '[gray]',
      '-threads',
      '1',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    cwd,
    signal,
    48 * 48 * count
  )
  const board = await readFile(join(cwd, 'board.jpg'))
  const indices = chooseFrames(raster, 48)
  const candidates = indices.map((n) => +((n + 0.5) / freq + ref.start).toFixed(3))
  const images = [],
    times = []
  for (let i = 0; i < candidates.length; i += 2) {
    report('מכין תמונות מפורטות', i, candidates.length)
    const batch = await Promise.allSettled(
      candidates.slice(i, i + 2).map(async (time) => {
        const data = await run(
          'ffmpeg',
          [
            '-nostdin',
            ...input,
            '-ss',
            String(Math.max(0, Math.min(time, duration - 0.1))),
            '-i',
            'source.mp4',
            '-frames:v',
            '1',
            '-vf',
            'scale=min(1440\\,iw):min(1440\\,ih):force_original_aspect_ratio=decrease',
            '-c:v',
            'mjpeg',
            '-q:v',
            '3',
            '-f',
            'image2pipe',
            'pipe:1',
          ],
          cwd,
          signal,
          2 * MiB
        )
        return { time, image: { mime: 'image/jpeg', data } }
      })
    )
    signal.throwIfAborted()
    for (const r of batch)
      if (r.status === 'fulfilled') {
        images.push(r.value.image)
        times.push(r.value.time)
      }
  }
  if (!images.length) throw fail(formatError)
  const speech = await speechTask
  if (!hasAudio) report('אין ערוץ שמע בסרטון · מנתח את התמונה בלבד')
  return {
    images,
    board,
    video: {
      youtube: ref.id,
      hasAudio,
      speech,
      sourceInfo: ref.sourceInfo,
      width,
      height,
      duration,
      start: ref.start,
      end: ref.start + span,
      times,
      overview: { columns, rows, frames: raster.length / 2304, intervalSeconds: +(1 / freq).toFixed(4) },
    },
  }
}

export async function importYouTube(ref, { signal, emit, cached, maxMiB = 36, helper }) {
  const cwd = await mkdtemp(join(tmpdir(), 'partloom-video-'))
  const stop = new AbortController()
  const combined = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(285000)])
  const report = (label, done, total) => emit({ stage: 'video', label, done, total })
  try {
    const { media, metadata } = cached
      ? { media: cached, metadata: ref.sourceInfo }
      : await download(ref.id, cwd, combined, report, maxMiB, helper)
    await writeFile(join(cwd, 'source.mp4'), media, { mode: 0o600 })
    const result = await sample(cwd, { ...ref, sourceInfo: metadata }, combined, report)
    combined.throwIfAborted()
    return { ...result, media }
  } catch (e) {
    signal.throwIfAborted()
    if (combined.aborted) throw fail('טעינת הסרטון ארכה יותר מדי זמן. נסו קטע קצר יותר.')
    if (e.video) throw e
    throw fail(formatError)
  } finally {
    stop.abort()
    await rm(cwd, { recursive: true, force: true })
  }
}
