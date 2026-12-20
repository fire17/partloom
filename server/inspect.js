// One design session. Each change must pass the solid checks and be seen again.
// Edits address the original array, so unchanged features need no new tokens.
const limit = 3
export function revise(plan, edits) {
  const operations = plan.operations.slice()
  let boundary = operations.length + 1
  for (const { index, remove, insert } of [...edits].sort((a, b) => b.index - a.index)) {
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(remove) ||
      index < 0 ||
      index > operations.length ||
      remove < 0 ||
      index >= boundary ||
      index + remove > plan.operations.length ||
      index + remove > boundary ||
      !Array.isArray(insert) ||
      insert.length > 48
    )
      throw Error('Invalid design edit')
    operations.splice(index, remove, ...insert)
    boundary = index
  }
  if (
    !operations.length ||
    operations.length > 48 ||
    JSON.stringify(operations) === JSON.stringify(plan.operations)
  )
    throw Error('Unusable design edit')
  return { ...plan, count: operations.length, operations }
}

export async function inspect(initial, { build, review, update, signal }) {
  let plan = initial,
    fallback
  const reports = [],
    sheets = []
  for (let pass = 1; pass <= limit; pass++) {
    signal.throwIfAborted()
    let built, failure
    try {
      built = await build(plan, pass)
    } catch (e) {
      signal.throwIfAborted()
      if (!e.geometry) throw e
      failure = { error: e.message, completedOperations: e.index }
    }
    if (!built && pass === limit) {
      if (fallback) return fallback
      throw Error(failure.error)
    }
    signal.throwIfAborted()
    const stage = built ? 'reviewing' : 'repairing'
    const measured = built && {
      mm: built.size,
      volume: built.volume,
      triangles: built.triangles,
      instances: built.instances,
      ...built.metrics,
    }
    update({
      stage,
      pass,
      label: built
        ? plan.title.slice(0, 100) + (measured.cameras?.length ? ' · 6 זוויות' : ' · 4 זוויות')
        : failure.error,
    })
    const answer = await review({ pass, canEdit: pass < limit, measured, failure, plan }, built)
    signal.throwIfAborted()
    const note = answer.note.trim().slice(0, 500)
    if (!note) throw Error('Missing review')
    if (built) {
      const missed = built.metrics?.probes?.filter((p) => p.pass === false) || []
      const failedTravel = built.metrics?.travel?.ok === false
      const accepted =
        answer.decision === 'accept' && !answer.edits.length && !missed.length && !failedTravel
      reports.push({
        pass,
        cameras: measured.cameras,
        note: failedTravel
          ? ('בדיקת התנועה לא עברה · ' + note).slice(0, 500)
          : missed.length
            ? (
                'חריגה במדידה · ' +
                missed.map((p) => p.label + ' ' + p.materialMm + ' / ' + p.target + ' mm').join(', ')
              ).slice(0, 480)
            : note,
        accepted,
      })
      sheets.push({ pass, png: built.sheet })
      fallback = {
        plan: { ...plan, reply: answer.reply.trim() || note },
        built,
        reports: [...reports],
        sheets: [...sheets],
        accepted,
      }
      if (accepted || answer.decision !== 'refine' || pass === limit) return fallback
    } else if (answer.decision !== 'refine') {
      return (
        fallback || { plan: { title: plan.title, reply: answer.reply.trim() || note, operations: [] } }
      )
    }
    update({ stage: 'refining', pass, label: note })
    try {
      plan = revise(plan, answer.edits)
    } catch (e) {
      if (fallback) return fallback
      throw e
    }
  }
}
