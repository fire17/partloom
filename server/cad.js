import { readFileSync } from 'node:fs'
import { getQuickJS } from 'quickjs-emscripten'

const library = readFileSync(new URL('./cad-library.js', import.meta.url), 'utf8')
const identifier = /^[A-Za-z][A-Za-z0-9_]{0,31}$/
export function checkValues(obj = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.keys(obj).length > 20)
    throw Error('Invalid controls')
  for (const [name, v] of Object.entries(obj))
    if (!identifier.test(name) || !Number.isFinite(v) || Math.abs(v) > 10000)
      throw Error('Invalid parameter value')
  return obj
}
function controls(params) {
  if (!Array.isArray(params) || params.length > 20) throw Error('Use up to 20 controls')
  const used = new Set()
  return params.map(({ name, value, min, max, step }) => {
    if (
      typeof name !== 'string' ||
      !identifier.test(name) ||
      used.has(name) ||
      ![value, min, max, step].every((n) => Number.isFinite(n) && Math.abs(n) <= 10000) ||
      min >= max ||
      step < 0.0001 ||
      step > max - min ||
      value < min ||
      value > max
    )
      throw Error('Invalid parameter or range: ' + String(name).slice(0, 32))
    used.add(name)
    return { name, value, min, max, step }
  })
}
export async function interpreter(values, baseSize) {
  const engine = await getQuickJS()
  const runtime = engine.newRuntime()
  runtime.setMemoryLimit(40 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  let deadline,
    remaining = 1800,
    bytes = 0
  runtime.setInterruptHandler(() => performance.now() > deadline)
  const vm = runtime.newContext()
  function evaluate(src, read = false) {
    const start = performance.now()
    if (remaining <= 0) throw Error('Formula time limit')
    deadline = start + remaining
    const result = vm.evalCode(src, 'design.js', { type: 'global', strict: true })
    try {
      if (result.error) {
        if (vm.typeof(result.error) !== 'object' || vm.eq(result.error, vm.null))
          throw Error('CAD: Invalid formula')
        const message = vm.getProp(result.error, 'message')
        try {
          throw Error(
            'CAD: ' +
              (vm.typeof(message) === 'string' ? vm.getString(message).slice(0, 180) : 'Invalid formula')
          )
        } finally {
          message.dispose()
        }
      }
      if (read) {
        if (vm.typeof(result.value) !== 'string') throw Error('Invalid CAD output')
        const raw = vm.getString(result.value)
        bytes += raw.length
        if (bytes > 8000000) throw Error('Reduce CAD resolution')
        return JSON.parse(raw)
      }
    } finally {
      ;(result.error || result.value).dispose()
      remaining -= performance.now() - start
    }
  }
  // No Node objects or callbacks are exposed to the guest. Even guest output is
  // treated as untrusted input and checked again by the geometry worker.
  function close() {
    vm.dispose()
    runtime.dispose()
  }
  try {
    evaluate('const __plValues=' + JSON.stringify(checkValues(values)) + '\n' + library)
    // Don't reserve a lexical name in older scripts which use "base" for
    // another purpose. A mesh-backed program gets immutable dimensions.
    if (baseSize) {
      if (!Array.isArray(baseSize) || baseSize.length !== 3 || !baseSize.every(Number.isFinite))
        throw Error('Invalid base size')
      evaluate('const baseSize=Object.freeze(' + JSON.stringify(baseSize) + '), base=__plBase')
    } else evaluate('globalThis.base=__plBase')
  } catch (e) {
    close()
    throw e
  }
  return {
    run(code) {
      if (typeof code !== 'string' || code.length > 24000) throw Error('Invalid code block')
      evaluate(code)
      const { steps, params, checks, cameras, joint } = evaluate(
        'JSON.stringify({steps:__plSteps.splice(0),params:__plParams,checks:__plChecks,cameras:__plViews,joint:__plJoint})',
        true
      )
      if (!Array.isArray(steps) || steps.length > 512) throw Error('Invalid instance count')
      if (!Array.isArray(checks) || checks.length > 32) throw Error('Invalid measurement count')
      if (!Array.isArray(cameras) || cameras.length > 2) throw Error('Invalid detail cameras')
      if (
        joint !== null &&
        (!Number.isInteger(joint?.bodies) ||
          joint.bodies < 2 ||
          joint.bodies > 16 ||
          !['X', 'Y', 'Z'].includes(joint.axis))
      )
        throw Error('Expected mechanism(2..16, "X" | "Y" | "Z")')
      if (
        joint?.teeth !== undefined &&
        (joint.bodies !== 2 ||
          !Array.isArray(joint.teeth) ||
          joint.teeth.length !== 2 ||
          joint.teeth.some((n) => !Number.isInteger(n) || n < 3 || n > 300))
      )
        throw Error('Expected a tooth count from 3 to 300 for each of two gears')
      return {
        steps,
        params: controls(params),
        checks,
        cameras,
        joint: joint && {
          bodies: joint.bodies,
          axis: joint.axis,
          ...(joint.teeth ? { teeth: joint.teeth } : {}),
        },
      }
    },
    close,
  }
}
