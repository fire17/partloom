// Opt-in CAD control. Rebuild the same constrained assembly through its travel,
// including followers and linkages. A rotation of every shell around a single
// pivot would give misleading results for cams, carriages and springs.
export async function checkTravel(plan, built, { build, signal, update, pass }) {
  const mechanism = built.metrics.mechanism
  const control = built.params.find((p) => p.name === 'motion' && p.min === 0 && p.max === 1)
  if (!mechanism || !control) return
  const samples = []
  const positions = [0, 0.25, 0.5, 0.75, 1]
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(24000)])
  let changed = false
  for (const value of positions) {
    signal.throwIfAborted()
    update({
      stage: 'checking',
      pass,
      label: 'בדיקת המנגנון · ' + 100 * value + '% מהמהלך',
      done: samples.length,
      total: positions.length,
    })
    try {
      const pose =
        value === control.value
          ? built
          : await build({ ...plan, values: { ...plan.values, motion: value } }, deadline, () => {})
      if (pose.metrics.mechanism?.bodies !== mechanism.bodies) throw Error('Moving body count changed')
      const missed = pose.metrics.probes?.filter((p) => p.pass === false).map((p) => p.label)
      const gap = pose.metrics.staticGap
      changed ||= !Buffer.from(built.bytes).equals(pose.bytes)
      samples.push({ value, gap, missed, ok: gap.mm > 0 && !missed?.length })
    } catch (e) {
      signal.throwIfAborted()
      samples.push({
        value,
        ok: false,
        reason: deadline.aborted ? 'Time budget exceeded' : String(e.message).slice(0, 180),
      })
      if (deadline.aborted) break
    }
  }
  return {
    samples,
    changed,
    ok: changed && samples.length === positions.length && samples.every((p) => p.ok),
  }
}
