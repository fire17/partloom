import { DATASET, getBytes } from './stl-http.js'
import nasaFiles from './stl-nasa.json' with { type: 'json' }

const BENCHY_REV = 'b542785f9642ab39db8a778a0ccc934b3ebd829a'
const NASA_REV = '11ebb4ee043715aefbba6aeec8a61746fad67fa7'
const HF = 'https://huggingface.co/datasets/Thingi10K/Thingi10K/'
const ids = /^\d{1,10}$/
const clean = (text) =>
  text
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
export function fileLabel(path) {
  return clean(
    path
      .split('/')
      .at(-1)
      .replace(/\.stl$/i, '')
      .replace(/[_+]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
  )
}

export function githubFile(repo, revision, path) {
  const rel = path.split('/').map(encodeURIComponent).join('/')
  return {
    url: 'https://github.com/' + repo + '/blob/' + revision + '/' + rel,
    download: 'https://raw.githubusercontent.com/' + repo + '/' + revision + '/' + rel,
  }
}

// The first is the complete original single-material boat. Other STLs are
// distinct official parts, never represented as other complete boats.
const benchies = [
  ['', '6ab57f1c3f8e86bc3cbd302c6fa6270acf06277c6335454e922419c25d42e97e'],
  ['Hull', '6cc572a7fcfcf7717286887430f6fd5126a9f216bae69d1edaca4d098c3c63a0'],
  ['Bridge roof', '9a5e4a1dee5c32b925c6186b06c44cfaef5f3e504dc02623bb5baf5f3791418a'],
  ['Wheel', 'd229ff677f3e5ac8bf56c5364b10441ff9bec8e738983aa4da120d2840a73f9e'],
]
export function benchyOptions(terms) {
  const requested = terms.includes('benchy')
  if (!requested && !terms.some((t) => ['boat', 'tugboat', 'tug'].includes(t))) return []
  const allowed = [
    'benchy',
    'boat',
    'tugboat',
    'tug',
    'single',
    'original',
    'classic',
    'calibration',
    'test',
    'benchmark',
    'printer',
    'standard',
    'official',
    'creative',
    'tools',
    'full',
    'complete',
    'the',
  ]
  const extras = terms.filter(
    (t) => !allowed.includes(t) && !(t === 'steering' && terms.includes('wheel'))
  )
  return benchies.flatMap(([part, digest], i) => {
    const partRequested =
      part &&
      extras.includes(part.toLowerCase().split(' ').at(-1)) &&
      extras.every((t) => part.toLowerCase().split(' ').includes(t))
    if (part && (!requested || (extras.length && !partRequested))) return []
    const path = part
      ? 'Multi-part/#3DBenchy - Multi-part - Single - ' + part + ' - (3DBenchy.com).stl'
      : 'Single-part/3DBenchy.stl'
    const exact = Boolean(requested && (part ? partRequested : !extras.length))
    return [
      {
        title: part ? '3DBenchy · ' + part + ' (חלק בלבד)' : '#3DBenchy',
        source: 'Creative Tools',
        author: 'Daniel Norée · Creative Tools',
        license: 'Public domain',
        licenseUrl: 'https://www.nti-group.com/home/news/3dbenchy/',
        verified: true,
        exact,
        score: exact ? 100 : part ? 62 - i : requested ? 75 : extras.length ? 52 : 84,
        description: part
          ? 'רכיב בודד מהערכה המקורית להדפסה בכמה חומרים'
          : 'סירת הכיול המקורית של Creative Tools להדפסה בחומר אחד',
        reason: part ? 'חלק נפרד מהדגם המקורי' : 'הקובץ המקורי של היוצר, מאומת לפי תוכן',
        ...githubFile('CreativeTools/3DBenchy', BENCHY_REV, path),
        digest,
      },
    ]
  })
}

// Read only the three small CSV indexes, pinned to the same revision as
// the raw files. This revision has no multiline cells. Never fetch CSV URLs.
async function rows(name, fields, signal) {
  const bytes = await getBytes(HF + 'raw/' + DATASET + '/metadata/' + name + '.csv', signal, 2_100_000)
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/)
  if (lines.length > 15000 || lines[0] !== fields) throw Error('Unknown Thingi10K index')
  const width = fields.split(',').length
  const records = []
  for (const line of lines.slice(1)) {
    if (!line || line.length > 1024) continue
    const row = []
    let quoted = false,
      value = ''
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          value += '"'
          i++
        } else quoted = !quoted
      } else if (c === ',' && !quoted) {
        row.push(value.trim())
        value = ''
      } else value += c
    }
    row.push(value.trim())
    if (!quoted && row.length === width && ids.test(row[0])) records.push(row)
  }
  return records
}
const licenses = new Map([
  ['Creative Commons - Attribution - Share Alike', 'CC BY-SA'],
  ['Creative Commons - Attribution', 'CC BY'],
  ['Public Domain', 'Public domain'],
  ['Creative Commons - Public Domain Dedication', 'CC public domain dedication'],
])
let thingIndex
export async function thingi10k(signal) {
  if (thingIndex) return thingIndex
  const [context, tags, files] = await Promise.all([
    rows('contextual_data', 'Thing ID,Date,Category,Sub-category,Name,Author,License', signal),
    rows('tag_data', 'Thing ID,Tag', signal),
    rows(
      'input_summary',
      'ID,Thing ID,License,Link,No duplicated faces,Closed,Edge manifold,No degenerate faces,Vertex manifold,Single Component,PWN',
      signal
    ),
  ])
  const things = new Map()
  for (const [id, , cat, sub, title, author, license] of context) {
    if (!licenses.has(license) || !title || !author) continue
    things.set(id, {
      title: clean(title),
      author: clean(author),
      license,
      tags: [cat, sub].filter((x) => x !== 'None'),
    })
  }
  for (const [id, tag] of tags) {
    const meta = things.get(id)
    if (meta && meta.tags.length < 32) meta.tags.push(tag)
  }
  const counts = new Map()
  for (const [, id] of files) counts.set(id, (counts.get(id) || 0) + 1)
  const candidates = []
  for (const [file, id, license, path, , closed, edge, , vertex, single] of files) {
    const meta = things.get(id)
    if (
      !meta ||
      meta.license !== license ||
      !/\.stl$/i.test(path) ||
      closed !== 'TRUE' ||
      edge !== 'TRUE' ||
      vertex !== 'TRUE'
    )
      continue
    let name
    try {
      name = fileLabel(decodeURIComponent(path))
    } catch {
      continue
    }
    const url = 'https://www.thingiverse.com/thing:' + id
    candidates.push({
      name,
      title: meta.title,
      collection: counts.get(id) > 1,
      single: single === 'TRUE',
      tags: meta.tags.join(' '),
      author: meta.author,
      group: id,
      source: 'Thingi10K · Thingiverse',
      license: licenses.get(license),
      licenseUrl: url,
      url,
      verified: true,
      exact: false,
      download: HF + 'resolve/' + DATASET + '/raw_meshes/' + file + '.stl',
      description:
        name +
        ' · ' +
        (single === 'TRUE' ? 'רשת סגורה לפי הקטלוג' : 'קובץ הכולל כמה גופים') +
        ' · יש לבדוק את גרסת הרישיון במקור',
    })
  }
  if (!candidates.length) throw Error('Empty catalog')
  thingIndex = candidates
  return candidates
}

let nasaIndex
export async function nasa(signal) {
  if (nasaIndex) return nasaIndex
  const repo = 'nasa/NASA-3D-Resources'
  signal.throwIfAborted()
  // A filename/length index from NASA_REV avoids spending the anonymous
  // GitHub quota on a static tree. Actual files are fetched on demand.
  nasaIndex = Object.entries(nasaFiles).map(([relative, size]) => {
    const path = '3D Printing/' + relative
    const parent = path.split('/').at(-2)
    const name = fileLabel(path)
    return {
      name,
      title: parent === name ? name : parent + ' · ' + name,
      collection: parent !== name,
      group: parent,
      tags: 'NASA space ' + path.slice(12).replace(/\.stl$/i, ''),
      author: 'NASA',
      source: 'NASA 3D Resources',
      verified: true,
      exact: false,
      license: 'NASA media guidelines',
      licenseUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
      description: 'מאוסף ההדפסה של נאס״א. יש לבדוק קנה מידה, חלקים נלווים והנחיות שימוש.',
      ...githubFile(repo, NASA_REV, path),
      size,
    }
  })
  return nasaIndex
}

// Selected models already listed in research/models/examples.json. Keep
// file-level attribution and file hashes independent of live repository search.
export const featured = [
  {
    title: 'Hexvåhl · hexagonal vase for IKEA Påhl',
    tags: 'pencil holder desk pen cup',
    source: 'GitHub · acme',
    author: 'Leon Brocard',
    verified: true,
    exact: false,
    license: 'CC0 1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    description: 'אגרטל משושה עם פינות מעוגלות. היוצר ממליץ להדפיס במצב אגרטל.',
    ...githubFile('acme/hexvahl', 'b0d45895bad21f3229f0744c2a89b40ef0561e0c', 'hexvahl.stl'),
    digest: '0db7ba5e6b6d8ee0321fbce603a014a4eac2bd9934dd20991de798de076823b2',
  },
  {
    title: 'Framework Laptop 16 · Centered touchpad panel · 351.6 mm',
    tags: 'palmrest trackpad',
    source: 'Framework Computer',
    author: '© 2025 Framework Computer Inc.',
    verified: true,
    exact: false,
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    description: 'לוח היצרן למשטח מגע מרכזי. באורך 351.6 מ״מ הוא חורג מרוחב משטח ההדפסה של P2S.',
    ...githubFile(
      'FrameworkComputer/Framework-Laptop-16',
      '790482ba30cae5cabca4506f91c361cb836eac53',
      'Touchpad/one_piece_tp_mid_0909.stl'
    ),
    digest: 'a0e94a0fdb61c0e10a8b4f3065e642797c21e6979179c820a89a98b0820c485b',
  },
]
