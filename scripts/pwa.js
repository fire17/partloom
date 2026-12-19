import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

export const appIcons = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'maskable-512.png']

// Generate each target from its actual HTML. Pages uses versioned CSS and JS
// and a hosted shell. The local server has a separate, smaller asset set.
export async function buildWorker(dir) {
  const html = readFileSync(dir + '/index.html', 'utf8')
  const paths = [
    '/',
    ...html.match(/\/(?:main\.js|style\.css)(?:\?v=[a-f0-9]+)?/g),
    '/importer.js',
    '/physics.js',
    '/exporter.js',
    '/manifold.wasm',
    '/app.webmanifest',
    '/icon.svg',
    '/hebrew.woff2',
    '/latin.woff2',
    ...appIcons.map((name) => '/' + name),
    ...(dir === 'docs'
      ? ['/sources.json', '/vehicles.json', '/link/irohman_web.js', '/link/irohman_web_bg.wasm']
      : []),
  ]
  const hash = createHash('sha256')
  for (const path of paths)
    hash.update(readFileSync(dir + (path === '/' ? '/index.html' : path.split('?')[0])))
  const bundle = await build({
    entryPoints: ['web/sw.js'],
    bundle: true,
    write: false,
    minify: true,
    target: 'es2022',
    define: {
      SHELL_FILES: JSON.stringify(paths),
      SHELL_VERSION: JSON.stringify(hash.digest('hex').slice(0, 16)),
    },
  })
  writeFileSync(dir + '/sw.js', bundle.outputFiles[0].contents)
}
