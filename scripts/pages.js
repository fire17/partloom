import { appIcons, buildWorker } from './pwa.js'
import { readFileSync, copyFileSync, writeFileSync } from 'node:fs'
for (const file of [
  'index.html',
  'style.css',
  'main.js',
  'importer.js',
  'exporter.js',
  'physics.js',
  'manifold.wasm',
  'icon.svg',
  'app.webmanifest',
  'hebrew.woff2',
  'latin.woff2',
  ...appIcons,
])
  copyFileSync('dist/' + file, 'docs/' + file)
copyFileSync('node_modules/manifold-3d/LICENSE', 'docs/Manifold.txt')
for (const name of ['Heebo', 'Lucide'])
  copyFileSync('licenses/' + name + '.txt', 'docs/' + name + '.txt')
const read = (path) => JSON.parse(readFileSync('research/' + path + '.json'))
writeFileSync(
  'docs/sources.json',
  JSON.stringify({
    models: read('models/sources'),
    examples: read('models/examples'),
    parts: read('parts/sources'),
    references: read('parts/examples'),
  })
)
copyFileSync('research/vehicles/sample.json', 'docs/vehicles.json')
import { createHash } from 'node:crypto'
const versioned = readFileSync('dist/index.html', 'utf8')
  .replace('<html ', '<html data-hosted ')
  .replace(
    '</head>',
    '<link rel="modulepreload" href="/link/irohman_web.js"><link rel="preload" href="/link/irohman_web_bg.wasm" as="fetch" crossorigin></head>'
  )
  .replace(
    /\/(main\.js|style\.css)"/g,
    (_, name) =>
      '/' +
      name +
      '?v=' +
      createHash('sha256')
        .update(readFileSync('dist/' + name))
        .digest('hex')
        .slice(0, 12) +
      '"'
  )
writeFileSync('docs/index.html', versioned)

await buildWorker('docs')
