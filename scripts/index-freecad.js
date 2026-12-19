// Source metadata only. Run with a new pinned revision to refresh the index.
// Models remain upstream, alongside the part-specific attribution history.
import { writeFile, readFile } from 'node:fs/promises'
import { MAX_STL } from '../server/stl-http.js'
const repo = 'FreeCAD/FreeCAD-library',
  revision = 'abe9eaf5243196137c68b25dda740b30dae6a423'
async function readTree() {
  if (process.argv[2]) return JSON.parse(await readFile(process.argv[2]))
  const response = await fetch(
    'https://api.github.com/repos/' + repo + '/git/trees/' + revision + '?recursive=1'
  )
  if (!response.ok) throw Error(String(response.status))
  return response.json()
}
const { tree, truncated, sha } = await readTree()
if (truncated || sha !== revision) throw Error('Incomplete catalog')
const paths = tree
  .filter(
    (f) =>
      f.type === 'blob' &&
      ['100644', '100755'].includes(f.mode) &&
      f.size > 150 &&
      f.size <= MAX_STL &&
      /\.(?:step|stp|igs|iges|stl)$/i.test(f.path) &&
      f.path.length < 300
  )
  .map((f) => f.path)
await writeFile(
  new URL('../server/freecad-index.json', import.meta.url),
  JSON.stringify({ repo, revision, paths }, null, 2) + '\n'
)
console.log(paths.length, 'public references')
