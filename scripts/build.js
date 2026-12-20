import { appIcons, buildWorker } from './pwa.js'
import { build } from 'esbuild'
import { readFileSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { generate, stl } from '../shared/geometry.js'
import { defaults, modelById } from '../shared/models.js'
mkdirSync('dist', { recursive: true })
for (const file of ['index.html', 'style.css', 'icon.svg', 'app.webmanifest', ...appIcons])
  copyFileSync('web/' + file, 'dist/' + file)
writeFileSync(
  'dist/style.css',
  readFileSync('web/style.css', 'utf8') +
    '\n' +
    readFileSync('web/references.css', 'utf8') +
    '\n' +
    readFileSync('web/commons.css', 'utf8') +
    '\n' +
    readFileSync('web/discovery.css', 'utf8') +
    '\n' +
    readFileSync('web/conversation.css', 'utf8') +
    '\n' +
    readFileSync('web/library.css', 'utf8') +
    '\n' +
    readFileSync('web/section.css', 'utf8') +
    '\n' +
    readFileSync('web/motion.css', 'utf8') +
    '\n' +
    readFileSync('web/sessions.css', 'utf8') +
    '\n' +
    readFileSync('web/studio.css', 'utf8') +
    '\n' +
    readFileSync('web/printer.css', 'utf8')
)
for (const subset of ['latin', 'hebrew'])
  copyFileSync(
    'node_modules/@fontsource-variable/heebo/files/heebo-' + subset + '-wght-normal.woff2',
    'dist/' + subset + '.woff2'
  )
copyFileSync('node_modules/manifold-3d/manifold.wasm', 'dist/manifold.wasm')
for (const entry of ['main', 'importer', 'physics', 'exporter']) {
  const {
    outputFiles: [file],
  } = await build({
    entryPoints: ['web/' + entry + '.js'],
    bundle: true,
    external: ['node:*'],
    write: false,
    format: 'esm',
    target: ['es2022'],
    minify: true,
  })
  writeFileSync('dist/' + entry + '.js', file.contents)
  console.log(entry + ' ' + (gzipSync(file.contents).length / 1024).toFixed(1) + ' KiB gzip')
}
mkdirSync('samples', { recursive: true })
writeFileSync('samples/test-20x3-hole5.stl', stl(generate('test', defaults(modelById('test')))))

await buildWorker('dist')
for (const name of [
  'sw.js',
  'index.html',
  'style.css',
  'main.js',
  'importer.js',
  'physics.js',
  'exporter.js',
  'manifold.wasm',
  'app.webmanifest',
  'icon.svg',
]) {
  const path = 'dist/' + name
  writeFileSync(path + '.gz', gzipSync(readFileSync(path), { level: 9 }))
}
