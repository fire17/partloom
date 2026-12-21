import { fork } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withAstra } from './astra.js'
import { effort, reviewEffort, instructions, programOf, validatedProgram } from './program.js'
import { checkTravel } from './travel.js'
import { inspect, revise } from './inspect.js'
import { scultaGuide, preserveSculta, contextGuide } from './sculta-guide.js'
import { scultaExamples } from '../shared/sculta-examples.js'
import { gzipSync, gzip } from 'node:zlib'
import { promisify } from 'node:util'
const compressMesh = promisify(gzip)

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const string = { type: 'string' }
const operation = object({ label: string, code: string })
export const shapeSchema = object({
  title: string,
  count: { type: 'integer' },
  operations: { type: 'array', items: operation },
  reply: string,
})
const reviewSchema = object({
  decision: { type: 'string', enum: ['accept', 'refine', 'limited'] },
  note: string,
  reply: string,
  edits: {
    type: 'array',
    items: object({
      index: { type: 'integer' },
      remove: { type: 'integer' },
      insert: { type: 'array', items: operation },
    }),
  },
})
const revisionSchema = object({
  title: string,
  set: { type: 'array', items: object({ name: string, value: { type: 'number' } }) },
  edits: reviewSchema.properties.edits,
  reply: string,
})
// A revision can change several dimensions without regenerating any program text.
export function patchProgram(previous, { title, set, edits, reply }) {
  if (!set.length && !edits.length) return { title, reply, operations: [], count: 0 }
  const plan = edits.length ? revise(previous, edits) : previous
  const values = { ...plan.values }
  for (const { name, value } of set) {
    if (!previous.params?.some((p) => p.name === name)) throw Error('Unknown control')
    values[name] = value
  }
  return { ...validatedProgram({ ...plan, title, values }), reply }
}
// Parse only complete, flat operation objects, never braces inside JSON strings.
export function operationStream(append) {
  let quoted = false,
    escaped = false,
    depth = 0,
    chunk = '',
    meta,
    header = ''
  return (delta) => {
    for (const c of delta) {
      if (depth === 2) chunk += c
      if (depth === 1 && !meta) header += c
      if (quoted) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === '{') {
        if (++depth === 2) {
          chunk = '{'
          meta ??= JSON.parse('{' + header.slice(0, -1) + ']}')
        }
      } else if (c === '}' && --depth === 1) append(JSON.parse(chunk), meta.count, meta.title)
    }
  }
}
export async function design({
  body,
  images = [],
  video,
  movie,
  board,
  previous,
  previousSheet,
  baseBytes,
  origin,
  reference,
  kernel = 'classic',
  reasoning = effort,
  recheck,
  program,
  context,
  signal,
  update,
  preview = () => {},
}) {
  const enhanced = kernel === 'sculta'
  const replay = [previous, program].some((p) =>
    p?.operations?.some((op) => /\bsculta\s*\(/.test(op.code))
  )
  const guide = enhanced
    ? scultaGuide + contextGuide(body, scultaExamples)
    : replay
      ? preserveSculta
      : ''
  const config = { signal, movie, instructions: instructions + guide }
  return withAstra(config, async ({ session, threadId, cwd, turnFor }) => {
    const engine = {
      model: session.model,
      provider: session.modelProvider,
      effort: recheck || program ? reviewEffort : reasoning,
      reviewEffort,
      session: threadId.slice(0, 8),
      kernel,
    }
    previous = previous && programOf(previous)
    const input = [
      {
        type: 'text',
        text: JSON.stringify({
          request: body,
          context,
          importedBase: origin,
          webReference: reference,
          videoReference: video || undefined,
          priorDesign: previous || undefined,
        }),
      },
    ]
    if (board) {
      const path = join(cwd, 'sequence.jpg')
      await writeFile(path, board, { mode: 0o600 })
      input.push(
        {
          type: 'text',
          text: 'First the chronological overview (left to right across each row, top to bottom), then detail views in videoReference.times order, seconds from the start of the original.',
        },
        { type: 'localImage', path }
      )
    }
    for (const [i, img] of images.entries()) {
      const path = join(
        cwd,
        'reference-' +
          i +
          '.' +
          { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.mime]
      )
      await writeFile(path, img.data, { mode: 0o600 })
      input.push({ type: 'localImage', path })
    }
    if (previousSheet && !program && !recheck) {
      const path = join(cwd, 'previous-version.png')
      await writeFile(path, previousSheet, { mode: 0o600 })
      input.push(
        {
          type: 'text',
          text: 'The following sheet is the PREVIOUS version before this edit. Preserve details unless explicitly changed.',
        },
        { type: 'localImage', path }
      )
    }
    // For new designs based on web photos, get a first measurable silhouette
    // in the same session before the more expensive detail pass. This geometry
    // can only go to the temporary viewer, never to results or the printer.
    let designInput = input
    let sketch
    if (reference && images.length && !previous && !recheck && !program && reasoning !== 'medium') {
      update({
        engine,
        stage: 'sketching',
        label: 'בונה סקיצה מהתמונה · ' + reference.title.slice(0, 80),
      })
      const instruction =
        'First provide a quick temporary 3D study of the main silhouette and proportions from the web reference, preserving specified scale. ONE short self-contained CAD block, under 900 characters, with the defining contours and major negative space. No controls, probes, surface details, accessories or long loops in this temporary study. It must be one joined solid. Return zero blocks for a question, ambiguous fit or unsafe request. A subsequent turn will handle the detailed design. This is not the final model.'
      const draft = await turnFor(
        [...input, { type: 'text', text: instruction }],
        shapeSchema,
        undefined,
        'medium'
      )
      if (!draft.operations.length) return { plan: draft, engine }
      try {
        if (draft.operations.length > 2 || JSON.stringify(draft.operations).length > 4000)
          throw Error('Skip complex sketch')
        const temp = validatedProgram(draft)
        const shape = await builder(
          signal,
          () => {},
          () => {}
        ).finish(temp, true)
        signal.throwIfAborted()
        if (shape.triangles <= 80000) {
          const path = join(cwd, 'proportions.png')
          await writeFile(path, shape.sheet, { mode: 0o600 })
          sketch = { path, mm: shape.size.map((d) => +d.toFixed(2)), title: temp.title }
          preview(gzipSync(shape.bytes, { level: 1 }), { stage: 'sketching', label: temp.title })
        }
      } catch {
        signal.throwIfAborted()
      }
      designInput = [
        {
          type: 'text',
          text: JSON.stringify({
            task: 'Now create the full detailed final design for the original request. The preliminary study is disposable. Return the entire program from the beginning, including all geometry. Reuse useful contours, fix proportions and add fine details, controls and checks as appropriate. Prioritize the user request and real web reference over the study. Never call an automatically found photo a user upload.',
            request: body,
            temporaryStudyMm: sketch?.mm,
            studyRenderAttached: !!sketch,
          }),
        },
      ]
      if (sketch) designInput.push({ type: 'localImage', path: sketch.path })
    }
    update({
      engine,
      stage: 'designing',
      title: sketch ? 'סקיצה · ' + sketch.title : origin?.title,
      label: video
        ? 'מנתח תנועה ומבנה · ' +
          images.length +
          ' תצוגות' +
          (video.hasAudio ? ' · שמע' + (video.speech?.segments?.length ? ' ותמלול' : '') : '')
        : sketch
          ? 'סקיצה ראשונית · ' + sketch.mm.join(' × ') + ' מ״מ · מתכנן פרטים'
          : origin
            ? 'עורך ' + origin.triangles + ' משולשים · ' + body.slice(0, 72)
            : body.slice(0, 94) || 'תמונת ייחוס',
      done: 0,
      total: 0,
    })
    let stream
    try {
      const append = operationStream((op, count, title) => {
        const first = !stream
        stream ??= builder(signal, (p) => update({ ...p, title: title?.slice(0, 100) }), preview)
        stream.append(op, count, first ? baseBytes : undefined)
      })
      let plan = program
      if (!plan) {
        if (recheck) plan = previous
        else if (previous) {
          input.push({
            type: 'text',
            text: 'Revision. Use set for changes to existing parameter values within their ranges. Only send the minimum necessary zero-based block edits (index, remove, insert). Unchanged code and current parameter overrides persist automatically. For new controls set defaults in code. To answer a question without a model, leave set and edits empty. Rebuilds get their own visual review.',
          })
          plan = patchProgram(previous, await turnFor(input, revisionSchema, undefined, reasoning))
        } else plan = await turnFor(designInput, shapeSchema, append, reasoning)
      }
      if (!plan.operations.length) return { plan, engine }
      const result = await inspect(plan, {
        update,
        signal,
        build: async (plan, pass) => {
          const job =
            pass === 1 && stream
              ? stream
              : builder(signal, (p) => update({ ...p, pass, title: plan.title.slice(0, 100) }), preview)
          const built = await job.finish(
            baseBytes && job !== stream ? { ...plan, baseBytes } : plan,
            true
          )
          if (
            enhanced &&
            !program &&
            !recheck &&
            !built.metrics.sculta &&
            (!previous || (plan.operations.length > previous.operations.length && !replay))
          )
            throw Object.assign(
              Error(
                'Sculta was selected. Implement the main shape or a meaningful added feature with add(sculta("...")) or cut(sculta("...")).'
              ),
              { geometry: true, index: 0 }
            )
          if (built.triangles <= 80000 || baseBytes)
            preview(await compressMesh(built.bytes, { level: 1 }), {
              stage: 'reviewing',
              label: plan.title + ' · ' + pass,
            })
          if (built.metrics.mechanism) {
            const travel = await checkTravel(baseBytes ? { ...plan, baseBytes } : plan, built, {
              build: buildModel,
              signal,
              update,
              pass,
            })
            if (travel) built.metrics.travel = travel
          }
          return built
        },
        review: async (data, built) => {
          const reviewInput = [
            ...((recheck || program) && data.pass === 1 ? input : []),
            {
              type: 'text',
              text: JSON.stringify({
                task: video
                  ? 'Compare the actual rendered design to the reference sequence. Check final variant, counts, ratios, moving interfaces, assembly order, travel limits, retention and clearances. Refine discrepancies. Identify untested behavior. Cite a supporting reference time when available.'
                  : 'Review the current design against the original request',
                request: body,
                ...data,
              }),
            },
          ]
          if (built) {
            const path = join(cwd, 'review-' + data.pass + '.png')
            await writeFile(path, built.sheet, { mode: 0o600 })
            reviewInput.push({ type: 'localImage', path })
          }
          let partial = '',
            announced = false
          return turnFor(
            reviewInput,
            reviewSchema,
            (delta) => {
              if (announced || !data.canEdit) return
              partial += delta
              const note = partial.match(
                /^\s*\{\s*"decision"\s*:\s*"refine"\s*,\s*"note"\s*:\s*("(?:[^"\\]|\\.)*")/
              )
              if (note) {
                announced = true
                update({
                  stage: 'refining',
                  pass: data.pass,
                  label: JSON.parse(note[1]).trim().slice(0, 500),
                })
              }
            },
            reviewEffort
          )
        },
      })
      return { ...result, engine }
    } finally {
      stream?.close()
    }
  })
}

// The isolated worker interprets each block in QuickJS and validates its emitted geometry.
function builder(signal, update, preview) {
  signal.throwIfAborted()
  const child = fork(new URL('./solid.js', import.meta.url), [], {
    signal,
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=300', '--wasm-max-mem-pages=4096'],
  })
  let ended = false
  let featureTimer
  child.once('exit', () => clearTimeout(featureTimer))
  const result = new Promise((resolve, reject) => {
    child.on('message', (msg) => {
      if (signal.aborted || ended) return
      if (msg.scultaStart !== undefined) {
        featureTimer = setTimeout(() => {
          reject(
            Object.assign(Error('Sculta · split this feature into simpler Pipe expressions'), {
              geometry: true,
              index: msg.scultaStart,
            })
          )
          child.kill('SIGKILL')
        }, 8000)
        return
      }
      if (msg.scultaDone) {
        clearTimeout(featureTimer)
        return
      }
      if (msg.progress) {
        if (msg.preview && preview) preview(msg.preview, msg.progress, msg.archiveOnly)
        update(msg.progress)
      } else {
        ended = true
        if (msg.bytes) resolve(msg)
        else
          reject(
            Object.assign(Error(msg.error || 'Invalid shape'), { geometry: true, index: msg.index })
          )
      }
    })
    child.on('error', reject)
    child.on('exit', () => reject(Error('Shape generation stopped')))
  })
  // The child can reject a feature while the rest of the plan is still streaming.
  result.catch(() => {
    ended = true
  })
  return {
    append(op, count, baseBytes) {
      if (!ended && child.connected) child.send({ op, count, baseBytes })
    },
    async finish(plan, inspect) {
      const timer = setTimeout(() => child.kill(), 26000)
      try {
        if (!ended && child.connected) child.send({ plan, inspect, snapshots: !!preview && inspect })
        return await result
      } finally {
        clearTimeout(timer)
        if (child.exitCode === null && !child.killed) child.kill()
      }
    },
    close() {
      if (!ended) child.kill()
    },
  }
}
export function buildModel(plan, signal, update) {
  return builder(signal, update).finish(plan, false)
}
