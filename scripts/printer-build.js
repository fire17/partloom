// Portable desktop companion. No site, bridge or printer secret is packaged.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
const cwd = resolve('bridge/desktop')
const dir = join(cwd, 'assets')
mkdirSync('dist', { recursive: true })
mkdirSync(join(dir, 'link'), { recursive: true })
for (const f of ['index.html', 'station.css']) copyFileSync(join(cwd, f), join(dir, f))
for (const f of [
  'link/irohman_web.js',
  'link/irohman_web_bg.wasm',
  'link/LICENSE.txt',
  'icon.svg',
  'hebrew.woff2',
  'latin.woff2',
  'Heebo.txt',
])
  copyFileSync(join('docs', f), join(dir, f))
const { peer } = JSON.parse(readFileSync('docs/room.json'))
if (!/^[0-9a-f]{64}$/.test(peer)) throw Error('Missing public room endpoint')
writeFileSync(join(dir, 'room.json'), JSON.stringify({ peer }))
copyFileSync('web/printer.css', join(dir, 'printer.css'))
copyFileSync('samples/test-20x3-hole5.stl', join(dir, 'test.stl'))
await build({
  entryPoints: [join(cwd, 'station.js')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  outfile: join(dir, 'station.js'),
})
if (!process.argv.includes('--assets')) {
  const windows = process.argv.includes('--windows')
  const filename = windows ? 'Partloom-Printer-Windows.exe' : 'Partloom-Printer'
  const exe = resolve('dist', filename)
  execFileSync(
    'go',
    [
      'build',
      '-trimpath',
      '-buildvcs=false',
      '-ldflags',
      '-s -w' + (windows ? ' -H=windowsgui' : ''),
      '-o',
      exe,
      '.',
    ],
    {
      cwd,
      stdio: 'inherit',
      env: {
        ...process.env,
        CGO_ENABLED: '0',
        ...(windows ? { GOOS: 'windows', GOARCH: 'amd64' } : {}),
      },
    }
  )
  console.log(filename, createHash('sha256').update(readFileSync(exe)).digest('hex'))
}
