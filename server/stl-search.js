import { formatOf } from './engineering.js'
import { fileLabel, githubFile } from './stl-catalogs.js'
import { getJSON, MAX_STL } from './stl-http.js'

// Cache small metadata lists only. Per-request downloads and abort signals
// never leak between callers. Do not cache failed requests.
function cache(max, ttl) {
  const entries = new Map()
  return async (key, get) => {
    const hit = entries.get(key)
    if (hit?.expires > Date.now()) return hit.data
    const data = await get()
    if (entries.size >= max) entries.delete(entries.keys().next().value)
    entries.set(key, { expires: Date.now() + ttl, data })
    return data
  }
}
const queries = cache(16, 15 * 60 * 1000)
const trees = cache(20, 60 * 60 * 1000)
const categories = cache(20, 6 * 60 * 60 * 1000)
const ghLicenses = new Set([
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
])

async function publicTree(repo, signal) {
  const id = repo.full_name
  const branch = repo.default_branch
  return trees(id + '@' + branch, async () => {
    const data = await getJSON(
      'https://api.github.com/repos/' + id + '/git/trees/' + branch + '?recursive=1',
      signal
    )
    if (!/^[0-9a-f]{40}$/.test(data.sha)) throw Error('Missing revision')
    const license = repo.license.spdx_id
    const repoName = fileLabel(id)
    return data.tree
      .filter(
        (f) =>
          f.type === 'blob' &&
          /^100(644|755)$/.test(f.mode) &&
          f.size >= 84 &&
          f.size <= MAX_STL &&
          f.path.length < 300 &&
          /\.(stl|step|stp|iges|igs)$/i.test(f.path) &&
          !f.path.split('/').some((p) => !p || p === '.' || p === '..') &&
          !/[<>\\\x00-\x1f]/.test(f.path)
      )
      .slice(0, 120)
      .map((f) => {
        const name = fileLabel(f.path).replace(/\.(step|stp|iges|igs)$/i, '')
        return {
          name,
          format: formatOf(f.path),
          title: name,
          group: id,
          tags: repoName + ' ' + (repo.topics || []).join(' '),
          author: repo.owner.login,
          source: 'GitHub',
          license: license + ' · מאגר',
          licenseUrl: 'https://github.com/' + id,
          verified: false,
          exact: false,
          description: 'מתוך ' + id + '. הרישיון זוהה ברמת המאגר. יש לוודא שהוא חל גם על הקובץ.',
          ...githubFile(id, data.sha, f.path),
          size: f.size,
        }
      })
  })
}

export async function github(signal, terms) {
  const text = terms.join(' ')
  return queries('gh:' + text, async () => {
    const q =
      text +
      ' in:name,description,topics is:public fork:false license:cc0-1.0 license:cc-by-4.0 license:cc-by-sa-4.0 license:mit license:apache-2.0 license:bsd-2-clause license:bsd-3-clause'
    const params = new URLSearchParams({ q, per_page: '20' })
    const data = await getJSON('https://api.github.com/search/repositories?' + params, signal)
    const repos = data.items.filter(
      (r) =>
        r.private === false &&
        r.visibility === 'public' &&
        !r.fork &&
        !r.disabled &&
        ghLicenses.has(r.license?.spdx_id) &&
        /^[\w-]+\/[\w.-]+$/.test(r.full_name) &&
        r.full_name.split('/')[0] === r.owner?.login &&
        /^[\w.-]{1,80}$/.test(r.default_branch) &&
        r.default_branch !== '.' &&
        r.default_branch !== '..'
    )
    const relevant = (r) =>
      /(?:3d|stl|scad|cad|print|thingiverse|makerworld|fusion360|3mf|solidworks|iges|step file)/i.test(
        [r.full_name, r.description, r.language, ...(r.topics || [])].join(' ')
      )
    const selected = repos.sort((a, b) => Number(relevant(b)) - Number(relevant(a))).slice(0, 4)
    const sets = await Promise.allSettled(selected.map((r) => publicTree(r, signal)))
    if (sets.length && sets.every((s) => s.status === 'rejected')) throw Error('GitHub unavailable')
    return sets.flatMap((s) => s.value || [])
  })
}

const wikipedia = 'https://commons.wikimedia.org/'
async function commonsQuery(parameters, signal) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    ...parameters,
  })
  const data = await getJSON(wikipedia + 'w/api.php?' + params, signal)
  if (data.error) throw Error('Commons search unavailable')
  return data.query
}

// File names and artist strings are user-contributed. No HTML, executable
// content, arbitrary hosts or license URLs pass through to the application.
function plain(s) {
  return String(s ?? '')
    .slice(0, 1600)
    .replace(/<[^>]{0,400}>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[<>\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function wikimediaFile(page) {
  const f = page.imageinfo?.[0]
  if (
    !f ||
    !['model/stl', 'application/sla'].includes(f.mime) ||
    !(f.size >= 84 && f.size <= MAX_STL) ||
    !/^File:.+\.stl$/i.test(page.title) ||
    !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^?#]+$/i.test(f.descriptionurl)
  )
    return
  let file
  try {
    file = new URL(f.url)
  } catch {
    return
  }
  if (
    file.origin !== 'https://upload.wikimedia.org' ||
    file.username ||
    file.password ||
    !/^\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\.stl$/i.test(file.pathname)
  )
    return
  const info = f.extmetadata
  const author = plain(info?.Artist?.value)
  const license = plain(info?.LicenseShortName?.value)
  const terms = /^CC (BY|BY-SA) (1\.0|2\.0|2\.5|3\.0|4\.0)$/i.exec(license)
  if (!author || (!terms && !['Public domain', 'CC0'].includes(license))) return
  const licenseUrl = terms
    ? 'https://creativecommons.org/licenses/' + terms[1].toLowerCase() + '/' + terms[2] + '/'
    : license === 'CC0'
      ? 'https://creativecommons.org/publicdomain/zero/1.0/'
      : f.descriptionurl
  return {
    title: fileLabel(plain(page.title.slice(5))),
    source: 'Wikimedia Commons',
    url: f.descriptionurl,
    author,
    license,
    licenseUrl,
    verified: true,
    exact: false,
    description: 'קובץ STL מוויקישיתוף. פרטי היוצר והרישיון מופיעים בדף המקור.',
    download: file.origin + file.pathname,
    size: f.size,
  }
}

async function members(category, signal) {
  return categories(category, async () => {
    const result = await commonsQuery(
      { list: 'categorymembers', cmtype: 'file', cmtitle: 'Category:' + category, cmlimit: '500' },
      signal
    )
    return (
      result?.categorymembers
        ?.filter((m) => m.ns === 6 && /\.stl$/i.test(m.title))
        .map((m) => ({ id: m.pageid, title: fileLabel(m.title.slice(5)) })) || []
    )
  })
}
const wikiTopics = [
  ['chess king queen pawn rook bishop knight', '3D models of chess pieces'],
  ['rocket spacecraft', '3D models of rockets'],
  ['house tower cathedral building castle', 'STL files of buildings'],
  ['skull bone skeleton', 'STL files of skeletons'],
  ['anatomy heart ear nose hand head', 'STL files of body parts'],
  ['tetrahedron dodecahedron icosahedron polyhedron cube sphere', 'STL files of geometric shapes'],
  ['fractal torus knot mobius', 'STL mathematics'],
  ['airplane helicopter aircraft plane', '3D models of aircraft'],
  ['tool wrench hammer', 'STL files of tools'],
]
let searchUnavailableUntil = 0
export async function commons(signal, terms, match) {
  return queries('wiki:' + terms.join(' '), async () => {
    let found = []
    if (searchUnavailableUntil < Date.now()) {
      try {
        const data = await commonsQuery(
          {
            list: 'search',
            srnamespace: '6',
            srsearch: terms.join(' ') + ' filetype:3d',
            srlimit: '25',
          },
          signal
        )
        found = (data?.search || [])
          .filter((m) => m.ns === 6 && /\.stl$/i.test(m.title))
          .map((m) => ({ id: m.pageid, title: fileLabel(m.title.slice(5)) }))
      } catch {
        signal.throwIfAborted()
        searchUnavailableUntil = Date.now() + 5 * 60 * 1000
      }
    }
    // CirrusSearch is sometimes overloaded. Fall back to real file lists,
    // then query provenance only for the most relevant matches.
    if (!found.length) {
      const topic = wikiTopics.find(([keys]) => keys.split(' ').some((key) => terms.includes(key)))
      const names = ['STL files of objects', 'STL files from Thingiverse']
      if (topic) names.push(topic[1])
      const indexes = await Promise.allSettled(names.map((c) => members(c, signal)))
      if (indexes.every((x) => x.status === 'rejected')) throw Error('Commons unavailable')
      found = indexes.flatMap((x) => x.value || [])
    }
    const selected = found
      .map((f) => ({ id: f.id, score: match(f, terms)?.score || 0 }))
      .filter((f) => Number.isInteger(f.id) && f.id > 0 && f.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 14)
    if (!selected.length) return []
    const pages = await commonsQuery(
      {
        pageids: selected.map((m) => m.id).join('|'),
        prop: 'imageinfo',
        iiprop: 'url|mime|size|extmetadata',
        iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
      },
      signal
    )
    return (pages?.pages || []).map(wikimediaFile).filter(Boolean)
  })
}
