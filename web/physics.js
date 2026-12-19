import Module from 'manifold-3d'
import { split, gears, asGeometry, checkPose, sweep, backlash } from '../shared/mechanics.js'
import { matrices } from '../shared/motion.js'
import { MAX_FACES } from '../shared/geometry.js'
// Register the message listener synchronously, even on a cold WASM load.
const engine = Module({ locateFile: () => '/manifold.wasm' }).then((mod) => {
  mod.setup()
  return mod
})
let solids = [],
  meshes = [],
  run = 0
function install(next, preserve = false) {
  const merged = preserve ? [...solids, ...next] : next
  if (merged.length > 16 || merged.reduce((n, b) => n + b.numTri(), 0) > MAX_FACES) {
    next.forEach((s) => s.delete())
    throw Error('מקסימום 16 גופים ו־250,000 משולשים להרכבה')
  }
  if (!preserve) solids.forEach((s) => s.delete())
  solids = merged
  meshes = solids.map(asGeometry)
  return meshes
}
self.onmessage = async ({ data }) => {
  const { id, action, mesh, state, angle } = data
  const send = (value) => postMessage({ id, value })
  try {
    const mod = await engine
    if (action === 'lash') {
      send(backlash(solids, state, angle))
      return
    }
    if (action === 'cancel') {
      run++
      return
    }
    if (action === 'restore') {
      run++
      const bodies = []
      try {
        for (const m of mesh) {
          const parts = split(mod, m)
          bodies.push(...parts)
          if (parts.length !== 1) throw Error('הגוף השמור אינו תקין')
        }
      } catch (e) {
        bodies.forEach((b) => b.delete())
        throw e
      }
      send(install(bodies))
      return
    }
    if (action === 'initialize' || action === 'add' || action === 'gears') {
      run++
      const parts = action === 'gears' ? gears(mod) : split(mod, mesh)
      send(install(parts, action === 'add'))
    } else if (action === 'remove') {
      run++
      if (solids.length <= 1 || !solids[data.index]) throw Error('אין גוף נוסף')
      solids.splice(data.index, 1)[0].delete()
      meshes.splice(data.index, 1)
      send(meshes)
    } else if (action === 'check') {
      send(checkPose(solids, state, angle))
    } else if (action === 'sweep') {
      const ticket = ++run
      send(
        await sweep(
          solids,
          meshes,
          state,
          data.steps,
          (i, n) => postMessage({ id, progress: [i, n] }),
          () => ticket !== run
        )
      )
    } else if (action === 'tie') {
      const { size, at } = data
      if (![...size, ...at].every(Number.isFinite) || size.some((x) => x < 0.1 || x > 256))
        throw Error('מידות לא תקינות')
      const block = mod.Manifold.cube(size, true)
      const tie = block.translate(at)
      block.delete()
      const posed = matrices(state, angle).map((m, i) => solids[i].transform(m))
      let joined
      try {
        let count = 0
        for (const s of posed) {
          const common = s.intersect(tie)
          if (common.volume() > 1e-6) count++
          common.delete()
        }
        if (count < 2) throw Error('הגשר חייב לחדור לשני גופים לפחות. עדכנו את מיקומו ומידותיו.')
        joined = mod.Manifold.union([...posed, tie])
        if (joined.status() !== 'NoError' || joined.numTri() > MAX_FACES)
          throw Error('לא ניתן לאחד את הגופים')
        send(asGeometry(joined))
      } finally {
        joined?.delete()
        tie.delete()
        posed.forEach((s) => s.delete())
      }
    }
  } catch (e) {
    postMessage({ id, error: e.message || 'חישוב הגאומטריה נכשל' })
  }
}
