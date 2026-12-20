import { navigateCanvas } from './space.js'
import { matrices, transformMesh, joinMeshes } from '../shared/motion.js'
import { cadMenu } from './cad-files.js'
import { $, api, esc, icon, mm, toast } from './ui.js'
import { readMesh } from './live.js'
import { render, home } from './render.js'
import { models, colors } from '../shared/models.js'
import { generate, fit, stl } from '../shared/geometry.js'
import { projects, versions, geometry, commit } from './versions.js'
import { labels } from './genie.js'
import { currentScope, indexDesigns } from './cache.js'
import { projectSync, sharedFile, sharedMesh, sharedSteps } from './project-sync.js'

const when = (t) =>
  new Date(t).toLocaleString('he-IL', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const stepName = (f) => (f.replay ? 'שחזור · ' : '') + (f.label || labels[f.stage] || '')
const remotePath = (id) => 'messages/' + id + '/'
const remoteId = (id) => /^[0-9a-f-]{36}$/.test(id)
export function library({ navigate, restore, inspect }) {
  const canvas = $('#versionCanvas'),
    saved = $('#saved'),
    grid = $('#libraryGrid')
  let active,
    edit,
    sourceSaved = false,
    serial = Promise.resolve(),
    stamp = 0,
    connected = false,
    gallery,
    shared = [],
    remote = [],
    local = [],
    urls = [],
    epoch = 0
  let project,
    steps = [],
    events = [],
    position = 0,
    frame,
    cam = home(),
    timer,
    playing = false,
    pending,
    loading = false,
    renderId,
    revision = 0
  const beforeJoin = new Map()
  const uploads = projectSync((card) => {
    const i = local.findIndex((x) => x.id === card.id)
    if (i >= 0) local[i] = card
    else local.push(card)
    if (saved.dataset.project === card.id && !previewing && saved.textContent !== 'שומר…')
      status(locationLabel(card), card.id)
    if (!$('#library').hidden && !project) cards()
  })
  function locationLabel(card) {
    if (card.shared || (!card.local && !card.sync)) return 'בסדנה'
    if (!card.sync || card.sync.scope !== currentScope()) return 'נשמר במכשיר'
    if (uploads.failed.has(card.id)) return 'במכשיר · ננסה שוב'
    if (card.sync.ack < card.count) return connected ? 'מסנכרן…' : 'ממתין לחיבור'
    return 'נשמר בסדנה'
  }
  const mini = document.createElement('canvas')
  mini.width = 224
  mini.height = 166
  function thumbnail(mesh, color) {
    if (!mesh) return
    render(mini, mesh, colors[color] || colors[0], home(), true, true)
    return mini.toDataURL('image/webp', 0.75)
  }
  function status(text, id) {
    saved.hidden = !text
    saved.textContent = text
    saved.dataset.project = id || ''
  }
  function begin(id) {
    previewing = null
    edit = undefined
    sourceSaved = false
    active = id
    stamp++
    status(id ? 'נשמר בסדנה' : '', id)
  }
  let previewing
  function live(id) {
    if (id) {
      if (!previewing) previewing = [saved.textContent, saved.dataset.project]
      status('היסטוריית הבנייה', id)
    } else if (previewing) {
      status(...previewing)
      previewing = null
    }
  }
  function resume(row) {
    edit = { id: row.id, from: row.from, last: JSON.stringify([row.p, row.title, row.color]) }
    sourceSaved = row.kind === 'import' && !row.fork
    active = row.from
    stamp++
    status(
      row.fork ? 'עריכת עותק' : locationLabel(local.find((x) => x.id === row.id) || { local: true }),
      row.fork ? row.origin : row.id
    )
  }
  function write(row, source, mesh) {
    const scope = currentScope()
    const assembly = row.kind === 'assembly'
    const ticket = assembly ? -1 : ++stamp
    if (!assembly) status('שומר…', row.id)
    serial = serial
      .then(async () => {
        // An entire slider drag can be queued before the next paint. Generate
        // one cover for the last state but keep every parameter change.
        let cover
        if ((assembly || ticket === stamp) && mesh)
          try {
            cover = thumbnail(assembly ? mesh : source || mesh, row.color)
          } catch {}
        const saveSource = row.kind === 'import' && edit?.id === row.id
        const alreadyStored = saveSource && sourceSaved
        const card = await commit(row, alreadyStored ? null : source, cover, scope || currentScope())
        const idx = local.findIndex((x) => x.id === row.id)
        if (idx === -1) local.push(card)
        else local[idx] = card
        if (!$('#library').hidden && !project) cards()
        if (card.sync) uploads.schedule()
        else if (!beforeJoin.has(card.id)) beforeJoin.set(card.id, card.count - 1)
        if (saveSource && edit?.id === row.id) sourceSaved = true
        if (ticket === stamp) status(locationLabel(card), row.id)
        return true
      })
      .catch(() => {
        if (ticket === stamp) status('השמירה נכשלה', null)
        toast('לא נשמר במכשיר. בדקו מקום פנוי והרשאות אחסון. הורידו עותק STL.')
        return false
      })
    return serial
  }
  function makeAssembly({ state, angle }, meshes) {
    return fit(joinMeshes(matrices(state, angle).map((m, i) => transformMesh(meshes[i], m))))
  }
  function saveAssembly({ meshes, printMesh, ...pose }) {
    const mesh = printMesh || makeAssembly(pose, meshes)
    const row = {
      id: pose.projectId,
      title: 'הרכבה · ' + pose.title,
      kind: 'assembly',
      created: Date.now(),
      label: printMesh ? 'גשרי הדפסה' : 'הרכבה · ' + Number(pose.angle.toFixed(1)) + '°',
      meshKey: printMesh ? crypto.randomUUID() : pose.assetsKey,
      size: mesh.size,
      color: 0,
      pose,
    }
    return write(row, printMesh ? { parts: meshes, printMesh } : meshes, mesh)
  }
  function change({ model, p, title, color, mesh, source, label }) {
    if (!mesh) return
    if (!edit) edit = { id: 'local-' + crypto.randomUUID(), from: active }
    const row = {
      ...edit,
      kind: model.id,
      created: Date.now(),
      title,
      color,
      size: mesh.size,
      p: { ...p },
      label,
    }
    if (source) row.meshKey = row.id
    const signature = JSON.stringify([row.p, title, color])
    if (edit.last === signature) return
    edit.last = signature
    delete row.last
    write(row, source, mesh)
  }
  function code(s, mesh) {
    const id = 'code-' + s.key
    const row = {
      id,
      created: Date.now(),
      title: s.title,
      kind: 'code',
      program: structuredClone(s.program),
      parent: s.parent,
      color: 0,
      size: mesh?.size,
      codeKey: s.key,
      label: mesh ? 'עריכת קוד' : 'טיוטת קוד',
    }
    if (mesh) row.meshKey = crypto.randomUUID()
    write(row, mesh, mesh)
  }
  function stop() {
    playing = false
    clearTimeout(timer)
    $('#versionPlay').innerHTML = icon('Play')
    $('#versionPlay').setAttribute('aria-label', 'ניגון שלבי הבנייה')
  }
  function clearGrid() {
    queue = []
    observer.disconnect()
    urls.forEach((url) => URL.revokeObjectURL(url))
    urls = []
    grid.replaceChildren()
  }
  function leave() {
    stop()
    epoch++
    revision++
    pending = frame = project = null
    steps = []
    clearGrid()
    $('#timeMachine').hidden = true
  }
  let queue = [],
    busy = 0
  async function fetchCovers() {
    while (busy < 4 && queue.length) {
      const image = queue.shift()
      if (!image.isConnected || project || $('#library').hidden) continue
      busy++
      api(image.dataset.path, null, true)
        .then((data) => {
          if (!image.isConnected) return
          image.src = URL.createObjectURL(data)
          urls.push(image.src)
        })
        .catch(() => {
          image.dataset.retry = '1'
        })
        .finally(() => {
          busy--
          void fetchCovers()
        })
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          observer.unobserve(e.target)
          queue.push(e.target)
        }
      void fetchCovers()
    },
    { rootMargin: '150px 0px' }
  )
  function allCards() {
    const owned = new Set(local.filter((x) => x.sync?.scope === currentScope()).map((x) => x.sync?.id))
    return [...local, ...shared.filter((x) => !owned.has(x.networkId)), ...remote].sort(
      (a, b) => b.created - a.created
    )
  }
  function hint() {
    const pending = local.filter(
      (x) => x.sync && x.sync.scope === currentScope() && x.sync.ack < x.count
    ).length
    const old = local.filter((x) => !x.sync)
    $('#shareOlder').hidden = !connected || !gallery || !old.length
    $('#shareOlder').textContent = 'שיתוף עבודות קודמות מהמכשיר (' + old.length + ')'
    $('#libraryHint').textContent =
      (connected
        ? 'מחובר · עריכות חדשות משותפות עם כל חברי הסדנה'
        : gallery
          ? 'עותק מקומי · הסנכרון ימשיך עם חזרת החיבור.'
          : 'עבודות מהמכשיר · ספריית הסדנה תופיע עם החיבור.') +
      (pending ? ' ממתינות לסנכרון · ' + pending : '')
  }
  $('#shareOlder').onclick = async () => {
    const old = local.filter((x) => !x.sync)
    if (
      !connected ||
      !old.length ||
      !confirm(
        'לשתף עם כל חברי הסדנה את ' + old.length + ' העבודות המקומיות, כולל הקבצים וכל שלבי העריכה?'
      )
    )
      return
    for (const card of old) await uploads.share(card)
  }
  function cards() {
    hint()
    const q = $('#librarySearch').value.trim().toLowerCase()
    const rows = allCards().filter((x) =>
      [x.title, x.body, x.label, x.author, x.sculta ? 'sculta sculpta' : '']
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
    $('#libraryCount').textContent = rows.length + ' דגמים'
    $('#noDesigns').hidden = !!rows.length
    const retained = new Map([...grid.children].map((node) => [node.dataset.id, node]))
    let index = 0
    for (const x of rows) {
      const count = x.local ? x.count : x.frames + x.final
      const title = x.title || (x.final ? x.label : x.body || x.label)
      const tag = x.active
        ? 'בבנייה'
        : x.shared && x.author
          ? x.author
          : x.local
            ? locationLabel(x)
            : x.revision > 1
              ? 'גרסה ' + Number(x.revision)
              : x.author || 'בסדנה'
      const signature = JSON.stringify([
        x.sculta,
        x.created,
        x.stamp,
        x.sheet,
        x.uid,
        title,
        count,
        tag,
        x.cover,
        !!x.thumb,
        (x.kind === 'code' || (x.local && !x.shared && !x.sync)) && connected,
      ])
      const prior = retained.get(x.id)
      if (prior?.signature === signature) {
        retained.delete(x.id)
        const missing = prior.querySelector('img[data-retry]')
        if (connected && missing) {
          delete missing.dataset.retry
          observer.observe(missing)
        }
        if (grid.children[index] !== prior) grid.insertBefore(prior, grid.children[index])
        index++
        continue
      }
      const wrapper = document.createElement('div')
      wrapper.className = 'libraryItem'
      wrapper.dataset.id = x.id
      wrapper.signature = signature
      const b = document.createElement('button')
      b.className = 'designCard'
      b.dataset.project = x.id
      b.title = 'היסטוריית גרסאות · ' + title
      b.innerHTML =
        '<div class="designThumb">' +
        icon(x.local ? 'Box' : 'Layers') +
        '<span>' +
        esc(tag) +
        '</span></div><b dir="auto">' +
        esc(title) +
        '</b><small>' +
        (x.sculta ? 'Sculta · ' : '') +
        esc(when(x.created)) +
        ' · ' +
        (count === 1 ? 'שלב אחד' : count + ' שלבים') +
        '</small>' +
        (x.size ? '<bdi>' + esc(mm(x.size)) + '</bdi>' : '')
      b.onclick = () => open(x)
      wrapper.append(b)
      if (x.thumb || x.sheet || x.cover) {
        const img = document.createElement('img')
        img.alt = ''
        b.firstChild.append(img)
        if (x.thumb) img.src = x.thumb
        else {
          img.className = 'sheetCover'
          img.dataset.path = x.cover ? sharedFile(x.cover) : remotePath(x.id) + 'cover'
          observer.observe(img)
        }
      }
      const actions = document.createElement('div')
      actions.className = 'itemActions'
      const history = document.createElement('button')
      history.title = history.ariaLabel = 'היסטוריית גרסאות'
      history.innerHTML = icon('Layers')
      history.onclick = b.onclick
      actions.append(history)
      const quick = document.createElement('button')
      quick.textContent =
        x.kind === 'code' ? 'Code Mode' : x.kind === 'assembly' ? 'פתיחה בהרכבה' : 'פתיחה בסטודיו'
      quick.disabled = (!x.local && !x.final && !x.frames) || (x.kind === 'code' && !connected)
      quick.onclick = () => quickOpen(x, quick)
      actions.append(quick)
      if (x.local && !x.shared && connected && gallery && (!x.sync || uploads.failed.has(x.id))) {
        const publish = document.createElement('button')
        publish.title = publish.ariaLabel = x.sync
          ? 'ניסיון סנכרון נוסף'
          : 'שיתוף בסדנה עם כל שלבי העריכה'
        publish.innerHTML = icon(x.sync ? 'RefreshCw' : 'Upload')
        publish.onclick = () => uploads.share(x)
        actions.append(publish)
      }
      wrapper.append(actions)
      grid.insertBefore(wrapper, grid.children[index++] || null)
    }
    for (const node of retained.values()) {
      const img = node.querySelector('img')
      if (img) {
        observer.unobserve(img)
        if (img.src.startsWith('blob:')) {
          URL.revokeObjectURL(img.src)
          urls = urls.filter((url) => url !== img.src)
        }
      }
      node.remove()
    }
  }
  let paged
  async function loadMore() {
    if (!connected || (paged === gallery && gallery)) return
    const current = gallery
    const results = current ? [...current.designs] : []
    if (current && results.length < 200) return
    for (;;) {
      const batch = await api('library/' + results.length)
      if (current !== gallery || !connected) return
      if (!Array.isArray(batch)) throw Error()
      results.push(...batch.filter((x) => remoteId(x.id)))
      if (batch.length < 200) break
    }
    paged = current
    remote = results
    indexDesigns(remote)
  }
  async function list(wanted, wantedStep) {
    leave()
    const n = epoch
    $('#libraryList').hidden = false
    $('#noDesigns').hidden = true
    if (!wanted) cards()
    try {
      await serial
      local = await projects()
      if (n !== epoch) return
      if (!wanted) cards()
      await loadMore()
      if (n !== epoch) return
      const item =
        wanted &&
        allCards().find((x) => x.id === wanted || x.sync?.id === wanted?.replace('shared-', ''))
      if (item) return open(item, false, wantedStep)
      cards()
    } catch {
      if (n !== epoch) return
      cards()
      $('#libraryHint').textContent = 'חלק מהספרייה לא זמין. נסו לרענן.'
    }
  }

  async function timeline(x) {
    if (x.local) return { events: [], frames: x.shared ? await sharedSteps(x) : await versions(x.id) }
    const h = await api(remotePath(x.id) + 'history')
    if (x.final)
      h.frames.push({ final: true, label: x.label, created: h.events.at(-1)?.created || x.created })
    return h
  }
  async function open(x, refresh = false, requested) {
    const n = ++epoch
    if (!refresh) {
      clearGrid()
      stop()
      revision++
      cam = home()
      frame = null
      pending = null
      $('#timeMachine').hidden = false
      $('#libraryList').hidden = true
      $('#versionTitle').textContent = x.title || (x.final ? x.label : x.body)
      $('#versionNote').textContent = 'טוען היסטוריה…'
      $('#versionContent').hidden = true
      window.scrollTo(0, 0)
    }
    project = x
    $('#copyTimeline').hidden = !!(x.local && !x.shared && !x.sync?.id)
    try {
      const h = await timeline(x)
      if (n !== epoch) return
      const follow = refresh && position === steps.length - 1
      events = h.events
      steps = h.frames
      const note = x.incomplete
        ? 'חלק משלבי הבנייה לא נשמרו.'
        : x.active
          ? 'הבנייה נמשכת · שלבים נוספים יופיעו כאן'
          : x.local
            ? x.shared
              ? 'פתיחה ועריכה ייצרו עותק חדש. המקור יישאר בסדנה.'
              : locationLabel(x)
            : x.frames
              ? 'עותק מכל שלב זמין. פתיחת שלב קודם לא משנה את המקור.'
              : 'הדגם נשמר לפני שהופעל תיעוד שלבי הבנייה.'
      $('#versionNote').textContent = note
      const chain = $('#related')
      chain.replaceChildren()
      for (const r of remote.filter((r) => r.id === (x.parent || x.from) || r.parent === x.id)) {
        const btn = document.createElement('button')
        btn.className = 'outline'
        btn.textContent = 'גרסה ' + r.revision + ' · ' + r.label
        btn.onclick = () => open(r)
        chain.append(btn)
      }
      $('#versionLog').hidden = !events.length
      $('#versionLog summary').textContent = 'יומן הבנייה · ' + events.length
      const log = $('#versionLog div')
      log.replaceChildren()
      for (const e of events) {
        const b = document.createElement('button')
        const i =
          x.final && ['ready', 'draft', 'sourced'].includes(e.stage) ? steps.length - 1 : e.frame - 1
        b.disabled = i < 0 || i >= steps.length
        b.textContent = (labels[e.stage] || e.stage) + ' · ' + e.label
        b.onclick = () => {
          stop()
          seek(i)
          canvas.scrollIntoView({ block: 'center' })
        }
        log.append(b)
      }
      $('#versionContent').hidden = !steps.length
      if (!steps.length) return
      $('#versionRange').max = steps.length - 1
      $('#versionSteps').replaceChildren(
        ...steps.map((f, i) => new Option(i + 1 + ' · ' + stepName(f), i))
      )
      if (!refresh || follow) seek(requested === undefined ? steps.length - 1 : clampStep(requested))
      else $('#versionSteps').value = position
    } catch {
      if (n === epoch) $('#versionNote').textContent = 'הטעינה נכשלה. חזרו לספרייה ונסו שוב.'
    }
  }
  function draw(fast = false) {
    cancelAnimationFrame(renderId)
    renderId = requestAnimationFrame(() => {
      if (!frame || !frame.mesh || !canvas.clientWidth) return
      const scale = fast ? 1 : Math.min(2, devicePixelRatio, 1550 / canvas.clientWidth)
      canvas.width = canvas.clientWidth * scale
      canvas.height = canvas.clientHeight * scale
      render(canvas, frame.mesh, colors[frame.step.color] || colors[0], cam, false, fast)
    })
  }
  new ResizeObserver(() => draw()).observe(canvas)
  navigateCanvas(
    canvas,
    () => cam,
    draw,
    () => {
      cam = home()
      draw()
    }
  )
  function clampStep(n) {
    return Math.max(0, Math.min(steps.length - 1, n))
  }
  function seek(i) {
    if (!steps[i]) return
    position = i
    frame = null
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
    $('#versionSteps').value = $('#versionRange').value = i
    $('#versionCounter').textContent = i + 1 + ' / ' + steps.length
    $('#versionCaption').textContent = 'טוען…'
    $('#versionOpen').disabled = $('#versionInspect').disabled = $('#versionDownload').disabled = true
    $('#versionPrev').disabled = i === 0
    $('#versionNext').disabled = i === steps.length - 1
    pending = { token: ++revision, x: project, step: steps[i] }
    void process()
  }
  async function loadStep(x, step, token) {
    let mesh, source, originalFile
    if (!x.local) {
      const file = await api(
        remotePath(x.id) + (step.final ? 'result' : 'history/' + step.seq),
        null,
        true
      )
      if (token !== revision) return null
      if (step.final) originalFile = file
      mesh = await readMesh(file, !step.final)
    } else if (step.meshKey) {
      source = x.shared ? await sharedMesh(step.meshKey) : await geometry(step.meshKey)
      mesh =
        step.kind === 'assembly'
          ? source.printMesh || makeAssembly(step.pose, source)
          : step.kind === 'import'
            ? fit(
                source,
                source.size.map((n) => (n * step.p.scale) / 100)
              )
            : source
    } else if (step.kind !== 'code' && models.some((m) => m.id === step.kind))
      mesh = generate(step.kind, step.p)

    return { x, step, mesh, source, originalFile }
  }
  function enterStudio(data) {
    const { x } = data
    if (x.shared) {
      const key = crypto.randomUUID()
      const step = { ...data.step, id: 'local-' + key, codeKey: key, fork: true, origin: x.id }
      if (step.pose)
        step.pose = { ...step.pose, projectId: 'assembly-' + key, assetsKey: crypto.randomUUID() }
      data = { ...data, step }
    }
    navigate('studio')
    restore(data)
  }
  async function quickOpen(x, button) {
    const token = ++revision,
      label = button.textContent
    button.disabled = true
    button.textContent = 'פותח…'
    try {
      const step = x.final
        ? { final: true, label: x.label }
        : x.shared
          ? (await sharedSteps(x, true)).at(-1)
          : (await timeline(x)).frames.at(-1)
      if (!step) throw Error()
      const loaded = await loadStep(x, step, token)
      if (!loaded || token !== revision || $('#library').hidden) return
      enterStudio(loaded)
    } catch {
      if (token === revision) toast('הדגם אינו זמין כרגע. נסו שוב כשהסדנה מחוברת.')
    } finally {
      button.disabled = false
      button.textContent = label
    }
  }
  async function process() {
    if (loading || !pending) return
    loading = true
    const { token, x, step } = pending
    pending = null
    try {
      const loaded = await loadStep(x, step, token)
      if (!loaded) return
      const { mesh, source, originalFile } = loaded
      if (token !== revision) return
      frame = { x, step, mesh, source, originalFile }
      $('#versionCaption').textContent =
        (mesh ? mm(mesh.size) : 'טיוטה ללא תצוגה') + ' · ' + when(step.created)
      $('#versionOpen').disabled = step.kind === 'code' ? !connected : !mesh
      $('#versionOpen').textContent =
        step.kind === 'assembly'
          ? 'פתיחה בהרכבה'
          : step.kind === 'code'
            ? 'פתיחה ב־Code Mode'
            : !x.local && !step.final
              ? 'עריכת עותק בסטודיו'
              : 'פתיחה בסטודיו'
      $('#versionDownload').disabled = $('#versionInspect').disabled = !mesh
      draw()
      if (playing) {
        if (position + 1 < steps.length) timer = setTimeout(() => seek(position + 1), 850)
        else stop()
      }
    } catch {
      if (token === revision) {
        stop()
        $('#versionCaption').textContent = 'לא ניתן לטעון את השלב. נסו שוב.'
      }
    } finally {
      loading = false
      void process()
    }
  }
  $('#versionPlay').onclick = () => {
    if (playing) return stop()
    playing = true
    $('#versionPlay').innerHTML = icon('Pause')
    $('#versionPlay').setAttribute('aria-label', 'השהיה')
    seek(position === steps.length - 1 ? 0 : position)
  }
  $('#versionNext').onclick = () => {
    stop()
    seek(position + 1)
  }
  $('#versionPrev').onclick = () => {
    stop()
    seek(position - 1)
  }
  $('#versionRange').oninput = $('#versionSteps').onchange = (e) => {
    stop()
    seek(+e.target.value)
  }
  $('#versionInspect').onclick = () => {
    if (frame?.mesh) {
      stop()
      inspect(frame.mesh)
    }
  }
  $('#copyTimeline').onclick = async () => {
    if (!project || (project.local && !project.shared && !project.sync)) return
    try {
      await navigator.clipboard.writeText(
        'https://3d.akeyo.io/#history=' +
          (project.sync ? 'shared-' + project.sync.id : project.id) +
          '.' +
          (position + 1)
      )
      toast('הקישור לשלב הועתק')
    } catch {
      toast('ההעתקה נכשלה')
    }
  }
  $('#versionCAD').onclick = () => {
    if (!frame) return
    stop()
    const { step, x, mesh } = frame
    cadMenu({
      mesh,
      title: step.title || step.label,
      id: step.final ? x.id : null,
      program: step.program,
    })
  }
  $('#versionDownload').onclick = () => {
    if (!frame?.mesh) return
    stop()
    const file = frame.originalFile || new Blob([stl(frame.mesh)], { type: 'model/stl' })
    const url = URL.createObjectURL(file),
      a = document.createElement('a')
    a.download = 'Partloom-' + (frame.step.final ? 'final' : 'step-' + (position + 1)) + '.stl'
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  $('#versionOpen').onclick = () => {
    if (frame) {
      enterStudio(frame)
    }
  }
  $('#libraryBack').onclick = () => list()
  $('#refreshLibrary').onclick = () => {
    paged = undefined
    window.dispatchEvent(new Event('genie-update'))
    uploads.schedule(0)
    void list()
  }
  $('#librarySearch').oninput = cards
  let target, targetStep
  function linkedTimeline() {
    const m = /^#history=((?:shared-)?[a-f0-9-]{36})(?:\.(\d{1,6}))?$/.exec(location.hash)
    if ((!connected && !gallery) || !m) return false
    history.replaceState(null, '', location.pathname + location.search)
    target = m[1]
    targetStep = m[2] ? Number(m[2]) - 1 : undefined
    navigate('library')
    return true
  }
  window.addEventListener('hashchange', linkedTimeline)
  saved.onclick = () => {
    target = saved.dataset.project
    navigate('library')
  }
  let last = ''
  function disconnected() {
    connected = false
    uploads.connect(null)
    if (!$('#library').hidden && !project) hint()
  }
  function sync(s) {
    const wasConnected = connected
    connected = !s.cached && !!(s.gallery || s.genie?.enabled)
    const signature = JSON.stringify(
      s.gallery ||
        s.messages
          .filter((m) => m.task?.mode === 'design')
          .map((m) => [m.id, m.task.progress.time, m.hasFile])
    )
    uploads.connect(connected && s.gallery?.workspace)
    if (s.waiting) beforeJoin.clear()
    if (connected && s.gallery && beforeJoin.size) {
      for (const [id, start] of beforeJoin) void uploads.share({ id }, start).catch(() => {})
      beforeJoin.clear()
    }
    if (s.waiting || (!currentScope() && !s.genie?.enabled && !s.gallery)) {
      gallery = null
      remote = shared = []
      if (project && (!project.local || project.shared)) void list()
    }
    if (s.gallery && signature !== last) {
      gallery = s.gallery
      remote = gallery.designs
      shared = gallery.projects.map((x) => ({
        ...x,
        networkId: x.id,
        id: 'shared-' + x.id,
        local: true,
        shared: true,
      }))
    }
    if (linkedTimeline()) {
      last = signature
      return
    }
    const changed = signature !== last || wasConnected !== connected
    last = signature
    if (!changed || $('#library').hidden) return
    if (!project) {
      cards()
      void loadMore()
        .then(() => {
          if (!project && !$('#library').hidden) cards()
        })
        .catch(() => {})
      return
    }
    const next = allCards().find((x) => x.id === project.id)
    if (!next && (!project.local || project.shared)) return list()
    if (!playing && next && (project.active || (project.shared && project.uid !== next.uid)))
      void open(next, true)
  }
  return {
    disconnected,
    assembly: saveAssembly,
    begin,
    resume,
    change,
    code,
    sync,
    live,
    leave,
    show() {
      $('#toast').hidden = true
      const id = target,
        i = targetStep
      target = targetStep = undefined
      void list(id, i)
    },
  }
}
