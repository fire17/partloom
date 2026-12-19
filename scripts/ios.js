import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const read = (name) => readFileSync('dist/' + name, 'utf8')
const inline = (name, type) =>
  'data:' + type + ';base64,' + readFileSync('dist/' + name).toString('base64')
const styles = read('style.css').replace(/\/(hebrew|latin)\.woff2/g, (_, name) =>
  inline(name + '.woff2', 'font/woff2')
)
const worker = JSON.stringify(read('importer.js'))
const app = read('main.js').replaceAll(
  'new Worker("/importer.js",{type:"module"})',
  'new Worker(localWorker)'
)
if (!app.includes('new Worker(localWorker)')) throw Error('Check the offline STL importer')
const html = read('index.html')
  .replace('<html ', '<html data-hosted ')
  .replace(/<link [^>]*>/g, '')
  .replace('</head>', () => '<style>' + styles + ' #install {display:none!important}</style></head>')
  .replaceAll('/icon.svg', inline('icon.svg', 'image/svg+xml'))
  .replace(
    '<script type="module" src="/main.js"></script>',
    () =>
      '<script type="module">const localWorker=URL.createObjectURL(new Blob([' +
      worker +
      '],{type:"application/javascript"}));' +
      app +
      '</script>'
  )
writeFileSync('ios/Studio.html', html)
copyFileSync('samples/test-20x3-hole5.stl', 'ios/sample.stl')
