// The workshop updates a private wheel-only installation in the background.
// Never update a global tool or wait for PyPI on a design turn.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const exec = promisify(execFile)
let current = process.env.PARTLOOM_YTDLP || 'yt-dlp'
export const downloader = () => current

export function maintainVideoRuntime(dir) {
  const uv = process.env.PARTLOOM_VIDEO_UV
  if (!uv) return
  const base = resolve(dir, 'video-tools')
  const bin = join(base, 'bin')
  const tool = join(bin, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')
  if (existsSync(tool)) current = tool
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    UV_TOOL_DIR: join(base, 'tools'),
    UV_TOOL_BIN_DIR: bin,
  }
  const version = async (command) => {
    const result = await exec(command, ['--ignore-config', '--no-plugin-dirs', '--version'], {
      env,
      timeout: 7000,
    })
    return result.stdout.trim()
  }
  async function check() {
    try {
      const response = await fetch('https://pypi.org/pypi/yt-dlp/json', {
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) throw Error()
      const latest = (await response.json())?.info?.version
      if (!/^20\d{2}\.\d{1,2}\.\d{1,2}(?:\.\d+)?$/.test(latest)) throw Error()
      const installed = await version(current).catch(() => '')
      const compare = new Intl.Collator('en', { numeric: true })
      if (installed && compare.compare(installed, latest) >= 0) return
      await exec(
        uv,
        [
          'tool',
          'install',
          '--no-config',
          '--no-python-downloads',
          '--no-build',
          '--default-index',
          'https://pypi.org/simple',
          '--upgrade',
          'yt-dlp[default]==' + latest,
        ],
        { env, timeout: 120000 }
      )
      if (compare.compare(await version(tool), latest) !== 0) throw Error()
      current = tool
    } catch {
      console.warn('yt-dlp update unavailable. Keeping the installed release.')
    }
  }
  void check()
  setInterval(check, 24 * 60 * 60 * 1000).unref()
}
