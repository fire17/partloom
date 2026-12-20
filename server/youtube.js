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
  get downloader() {
    return downloader()
  },
  ffmpeg: process.env.PARTLOOM_FFMPEG || 'ffmpeg',
  ffprobe: process.env.PARTLOOM_FFPROBE || 'ffprobe',
}

// No shell, client-controlled flags, cookies, inherited service credentials or
// network protocols in the decoder. Bound even streams without Content-Length.
async function run(command, args, cwd, signal, maxBytes, progress) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(tools[command], args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd },
    })
    let size = 0,
      error = '',
      stopped
    const chunks = []
    const stop = () => child.kill('SIGKILL')
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', (data) => {
      if (stopped || signal.aborted) return
      size += data.length
      if (size > maxBytes) {
        stopped = fail(command === 'downloader' ? tooLarge : formatError)
        return stop()
      }
      chunks.push(data)
      progress?.(size)
    })
    child.stderr.on('data', (data) => {
      error = (error + data.toString()).slice(-2000)
    })
    child.on('error', () => {
      stopped = fail('כלי הווידאו אינם זמינים במארח. בדקו את yt-dlp ו־FFmpeg.')
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      if (stopped) return reject(stopped)
      if (command === 'downloader' && /sign in|login required|not a bot|private video/i.test(error))
        return reject(
          fail('YouTube דורש כניסה או אימות לסרטון הזה. אפשר להעלות את הסרטון כקובץ במקום הקישור.')
        )
      if (code || !size)
        return reject(
          fail(
            command !== 'downloader'
              ? formatError
              : /requested format is not available|larger than max/i.test(error)
                ? tooLarge
                : unavailable
          )
        )
      resolve(Buffer.concat(chunks))
    })
  })
}

async function download(id, cwd, signal, report, maxMiB) {
  const budget = Math.max(1, Math.min(36, Math.floor(maxMiB)))
  const filters = '[protocol=https][ext=mp4][width<=1920][height<=1920][filesize<=' + budget + 'M]'
  if (!/^[\w-]{11}$/.test(id)) throw fail(unavailable)
  report('מאתר וידאו זמין ב־YouTube')
  let last = 0
  return run(
    'downloader',
    [
      '--ignore-config',
      '--no-plugin-dirs',
      '--no-playlist',
      '--no-cache-dir',
      '--no-remote-components',
      '--js-runtimes',
      'node',
      '--no-warnings',
      '--no-progress',
      '--match-filters',
      '!is_live & duration <= 3600',
      '--max-filesize',
      budget + 'M',
      '--retries',
      '1',
      '--socket-timeout',
      '10',
      '-S',
      'res:1080',
      '-f',
      'bv*' + filters + '[vcodec^=avc][height>=480][width>=480]/bv*' + filters,
      '-o',
      '-',
      '--',
      'https://www.youtube.com/watch?v=' + id,
    ],
    cwd,
    signal,
    budget * MiB,
    (bytes) => {
      if (!last || bytes - last >= 2 * MiB) {
        report(
          bytes < 0.1 * MiB
            ? 'מתחיל להוריד מ־YouTube'
            : 'מוריד מ־YouTube · ' + (bytes / MiB).toFixed(1) + ' MB'
        )
        last = bytes
      }
    }
  )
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
  const format = ref.mime === 'video/webm' ? 'matroska' : 'mov'
  const input = ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-f', format, '-threads', '2']
  const info = JSON.parse(
    await run(
      'ffprobe',
      [
        ...input,
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,duration:format=duration',
        '-of',
        'json',
        'source.mp4',
      ],
      cwd,
      signal,
      8192
    )
  )
  const { width, height, duration: raw } = info.streams?.[0] || {}
  const duration = Number(raw ?? info.format?.duration)
  if (!(duration > 0 && duration <= 3601 && width > 0 && width <= 1920 && height > 0 && height <= 1920))
    throw fail(formatError)
  if (ref.start >= duration) throw fail('זמן ההתחלה חורג מאורך הסרטון. בדקו את הקישור.')
  // A shared timestamp focuses the inspection on the demonstration at that point.
  const span = Math.min(
    duration - ref.start,
    ref.end != null ? ref.end - ref.start : ref.start ? 90 : duration
  )
  if (!(span > 0) || !Number.isFinite(ref.start) || ref.start < 0) throw fail(formatError)
  const count = Math.min(48, Math.max(1, Math.floor(span * 5)))
  const columns = height > width ? 8 : 6,
    rows = Math.ceil(count / columns)
  const freq = count / span
  const seek = ['-ss', String(ref.start), '-t', String(span), '-i', 'source.mp4']
  report('סורק את שלבי התנועה · ' + width + '×' + height)
  const raster = await run(
    'ffmpeg',
    [
      '-nostdin',
      ...input,
      '-threads',
      '4',
      '-skip_frame',
      'bidir',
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
  const times = indices.map((n) => +((n + 0.5) / freq + ref.start).toFixed(3))
  const images = []
  for (let i = 0; i < times.length; i += 2) {
    report('מכין תמונות מפורטות', i, times.length)
    images.push(
      ...(await Promise.all(
        times.slice(i, i + 2).map(async (time) => {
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
          return { mime: 'image/jpeg', data }
        })
      ))
    )
  }
  return {
    images,
    board,
    video: {
      youtube: ref.id,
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

export async function importYouTube(ref, { signal, emit, cached, maxMiB = 36 }) {
  const cwd = await mkdtemp(join(tmpdir(), 'partloom-video-'))
  const stop = new AbortController()
  const combined = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(90000)])
  const report = (label, done, total) => emit({ stage: 'video', label, done, total })
  try {
    const media = cached || (await download(ref.id, cwd, combined, report, maxMiB))
    await writeFile(join(cwd, 'source.mp4'), media, { mode: 0o600 })
    const result = await sample(cwd, ref, combined, report)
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
