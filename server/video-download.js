// Shared by the workshop and the optional private Mac connector.
// Only a validated public ID and a byte budget enter this process.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const MiB = 1024 ** 2
export const validVideoId = (id) => typeof id === 'string' && /^[\w-]{11}$/.test(id)
const failure = (reason) => Object.assign(new Error(reason), { reason })
export function formatList(mb, fallback = false) {
  const v = '[protocol=https][ext=mp4][height<=1920][width<=1920]'
  const budget = '[filesize<=?' + mb + 'M]'
  const audio = 'ba[protocol=https][ext=m4a][filesize<=?' + Math.max(1, Math.floor(mb / 4)) + 'M]'
  const video = 'bv' + v + '[filesize<=?' + Math.floor(mb * 0.75) + 'M]'
  // Separate tracks generally give the original language and a much sharper
  // video than the single muxed stream. An unknown size is bounded at runtime.
  const muxed = 'b' + v + budget
  return fallback
    ? muxed
    : [
        video + '[vcodec^=avc]+' + audio + '[format_note*=original]',
        video + '[vcodec^=avc]+' + audio,
        video + '+' + audio,
        muxed,
      ].join('/')
}
async function attempt(id, mb, cwd, { command, signal, report }, fallback) {
  signal.throwIfAborted()
  const stem = fallback ? 'retry' : 'clip'
  const args = [
    '--ignore-config',
    '--no-plugin-dirs',
    '--no-playlist',
    '--no-cache-dir',
    '--no-remote-components',
    '--js-runtimes',
    'node',
    '--no-progress',
    '--no-warnings',
    '--no-simulate',
    '--no-keep-video',
    '--match-filters',
    '!is_live & duration <= 3600',
    '--max-filesize',
    mb + 'M',
    '--retries',
    '2',
    '--fragment-retries',
    '1',
    '--socket-timeout',
    '10',
    '-S',
    'lang,res:1080',
    '-f',
    formatList(mb, fallback),
    '--merge-output-format',
    'mp4',
    '--print',
    'after_move:%(.{title,channel,language,description})j',
    '-o',
    stem + '.%(ext)s',
    '--',
    'https://www.youtube.com/watch?v=' + id,
  ]
  const result = await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        LANG: 'C.UTF-8',
        PYTHONUTF8: '1',
        HOME: cwd,
        TMPDIR: cwd,
        TEMP: cwd,
        TMP: cwd,
      },
    })
    let err = '',
      out = '',
      failed,
      last = 0,
      busy = false
    const stop = () => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {}
    }
    signal.addEventListener('abort', stop, { once: true })
    const monitor = setInterval(async () => {
      if (busy) return
      busy = true
      try {
        const files = (await readdir(cwd).catch(() => [])).filter((f) => f.startsWith(stem + '.'))
        let sum = 0
        for (const f of files) sum += (await stat(join(cwd, f)).catch(() => null))?.size || 0
        if (sum > 2 * mb * MiB + MiB) {
          failed = 'size'
          stop()
        }
        if (!failed && sum > last + MiB && sum <= mb * MiB && child.exitCode === null) {
          last = sum
          report?.('מוריד וידאו ושמע · ' + (sum / MiB).toFixed(1) + ' MB')
        }
      } finally {
        busy = false
      }
    }, 350)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (s) => {
      out += s
      if (out.length > 65536) {
        failed = 'metadata'
        stop()
      }
    })
    child.stderr.on('data', (s) => {
      err = (err + s).slice(-3000)
    })
    child.on('error', () => {
      failed = 'tools'
    })
    child.once('close', (code) => {
      clearInterval(monitor)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      if (failed) return reject(failure(failed))
      if (code || !out.trim()) {
        const kind = /private video|members.only|age.restricted|confirm your age/i.test(err)
          ? 'private'
          : /429|not a bot|confirm you.re/i.test(err)
            ? 'throttle'
            : /sign in|login required/i.test(err)
              ? 'private'
              : /format is not available|larger than max|file size/i.test(err)
                ? 'format'
                : 'unavailable'
        return reject(failure(kind))
      }
      try {
        resolve(JSON.parse(out.trim()))
      } catch {
        reject(failure('metadata'))
      }
    })
  })
  const path = join(cwd, stem + '.mp4')
  const size = (await stat(path).catch(() => null))?.size
  if (!size || size > mb * MiB) throw failure('size')
  const metadata = {}
  for (const k of ['title', 'channel', 'language', 'description'])
    if (typeof result[k] === 'string') metadata[k] = result[k].slice(0, k === 'description' ? 1800 : 180)
  return { media: await readFile(path, { signal }), metadata }
}
export async function downloadVideo(
  id,
  mb,
  { command = 'yt-dlp', signal = AbortSignal.timeout(85000), report } = {}
) {
  if (!validVideoId(id) || !Number.isInteger(mb) || mb < 1 || mb > 36) throw failure('invalid')
  const dir = await mkdtemp(join(tmpdir(), 'partloom-public-'))
  try {
    try {
      return await attempt(id, mb, dir, { command, signal, report }, false)
    } catch (e) {
      signal.throwIfAborted()
      if (!['format', 'size'].includes(e.reason)) throw e
      report?.('בודק איכות חלופית עם שמע')
      return await attempt(id, mb, dir, { command, signal, report }, true)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { media, metadata } = await downloadVideo(process.argv[2], Number(process.argv[3]))
    process.stdout.write(JSON.stringify(metadata) + '\n')
    process.stdout.write(media)
  } catch (e) {
    console.error(e.reason || 'unavailable')
    process.exitCode = 1
  }
}
