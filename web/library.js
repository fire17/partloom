import { matrices, transformMesh, joinMeshes } from '../shared/motion.js'
import { cadMenu } from './cad-files.js'
import { $, api, esc, icon, mm, toast } from './ui.js'
import { readMesh } from './live.js'
import { render, home } from './render.js'
import { models, colors } from '../shared/models.js'
import { generate, fit, stl } from '../shared/geometry.js'
import { projects, versions, geometry, commit } from './versions.js'
import { labels } from './genie.js'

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
    sourceSaved = row.kind === 'import'
    active = row.from
    stamp++
    status('נשמר במכשיר', row.id)
  }
  function write(row, source, mesh) {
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
        await commit(row, alreadyStored ? null : source, cover)
        if (saveSource && edit?.id === row.id) sourceSaved = true
        if (ticket === stamp) status('נשמר במכשיר', row.id)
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
  const covers = new Map()
  // Serialize image loads. Keep the Genie channel available to interactions
  // instead of enqueuing a request for every card in a large collection.
  let queue = [],
    busy = false
  async function fetchCovers() {
    if (busy) return
    busy = true
    try {
      while (queue.length) {
        const image = queue.shift()
        if (!image.isConnected || project || $('#library').hidden) continue
        const path = image.dataset.path
        try {
          let data = covers.get(path)
          if (!data) {
            data = await api(path, null, true)
            if (covers.size >= 10) covers.delete(covers.keys().next().value)
            covers.set(path, data)
          }
          if (!image.isConnected) continue
          const url = URL.createObjectURL(data)
          urls.push(url)
          image.src = url
        } catch {}
      }
    } finally {
      busy = false
    }
  }
  const observer = new IntersectionObserver((entries) => {
    for (const e of entries)
      if (e.isIntersecting) {
        observer.unobserve(e.target)
        queue.push(e.target)
      }
    void fetchCovers()
  })
  function cards() {
    clearGrid()
    const q = $('#librarySearch').value.trim().toLowerCase()
    const all = [...local, ...remote].sort((a, b) => b.created - a.created)
    const rows = all.filter((x) =>
      [x.title, x.body, x.label, x.author].join(' ').toLowerCase().includes(q)
    )
    $('#libraryCount').textContent = rows.length + ' דגמים'
    $('#noDesigns').hidden = !!rows.length
    for (const x of rows) {
      const b = document.createElement('button')
      b.className = 'designCard'
      b.dataset.project = x.id
      const count = x.local ? x.count : x.frames + x.final
      const title = x.title || (x.final ? x.label : x.body || x.label)
      b.innerHTML =
        '<div class="designThumb">' +
        icon(x.local ? 'Box' : 'Layers') +
        '<span>' +
        (x.local ? 'במכשיר' : x.active ? 'בבנייה' : 'בסדנה · ' + Number(x.revision)) +
        '</span></div><b dir="auto">' +
        esc(title) +
        '</b><small>' +
        esc(when(x.created)) +
        ' · ' +
        (count === 1 ? 'שלב אחד' : count + ' שלבים') +
        '</small>' +
        (x.size ? '<bdi>' + esc(mm(x.size)) + '</bdi>' : '')
      b.onclick = () => open(x)
      grid.append(b)
      if (x.thumb || x.sheet) {
        const img = document.createElement('img')
        img.alt = ''
        b.firstChild.append(img)
        if (x.thumb) img.src = x.thumb
        else {
          img.className = 'sheetCover'
          img.dataset.path = remotePath(x.id) + 'cover'
          observer.observe(img)
        }
      }
    }
  }
  async function list(wanted, wantedStep) {
    leave()
    const n = epoch
    $('#libraryList').hidden = false
    $('#libraryHint').textContent = 'טוען את הספרייה…'
    $('#noDesigns').hidden = true
    await serial
    let error = false
    try {
      local = await projects()
    } catch {
      error = true
    }
    if (n !== epoch) return
    remote = []
    if (!wanted) cards()
    if (connected) {
      try {
        const results = []
        for (;;) {
          const batch = await api('library/' + results.length)
          if (n !== epoch) return
          if (!Array.isArray(batch)) throw Error()
          results.push(...batch.filter((x) => remoteId(x.id)))
          if (batch.length < 200) break
        }
        remote = results
      } catch {
        error = true
      }
    }
    if (n !== epoch) return
    $('#libraryHint').textContent = error
      ? 'חלק מהספרייה לא זמין. נסו לרענן.'
      : connected
        ? 'עבודות Genie משותפות בסדנה. ייבוא, שינויי מידות וטיוטות קוד נשמרים בדפדפן הזה.'
        : 'מוצגים דגמים מהמכשיר. עבודות הסדנה יופיעו כשיתחבר Genie Link.'
    const item = wanted && [...local, ...remote].find((x) => x.id === wanted)
    if (item) return open(item, false, wantedStep)
    cards()
  }
  async function timeline(x) {
    if (x.local) return { events: [], frames: await versions(x.id) }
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
    $('#copyTimeline').hidden = x.local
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
            ? 'נשמר בדפדפן הזה'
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
  let drag
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = e
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    cam.yaw += (e.clientX - drag.clientX) * 0.009
    cam.tilt = Math.max(-1.56, Math.min(1.56, cam.tilt + (e.clientY - drag.clientY) * 0.009))
    drag = e
    draw(true)
  }
  canvas.onlostpointercapture = () => {
    drag = null
    draw()
  }
  canvas.ondblclick = () => {
    cam = home()
    draw()
  }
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
  async function process() {
    if (loading || !pending) return
    loading = true
    const { token, x, step } = pending
    pending = null
    try {
      let mesh, source, originalFile
      if (!x.local) {
        const file = await api(
          remotePath(x.id) + (step.final ? 'result' : 'history/' + step.seq),
          null,
          true
        )
        if (token !== revision) return
        if (step.final) originalFile = file
        mesh = await readMesh(file, !step.final)
      } else if (step.meshKey) {
        source = await geometry(step.meshKey)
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
    if (!project || project.local) return
    try {
      await navigator.clipboard.writeText(
        'https://3d.akeyo.io/#history=' + project.id + '.' + (position + 1)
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
      const data = frame
      navigate('studio')
      restore(data)
    }
  }
  $('#libraryBack').onclick = $('#refreshLibrary').onclick = () => list()
  $('#librarySearch').oninput = cards
  let target, targetStep
  function linkedTimeline() {
    const m = /^#history=([a-f0-9-]{36})(?:\.(\d{1,6}))?$/.exec(location.hash)
    if (!connected || !m) return false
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
  function sync(s) {
    const online = !!s.genie?.enabled
    const signature = JSON.stringify([
      online,
      ...s.messages
        .filter((m) => m.task?.mode === 'design')
        .map((m) => [m.id, m.task.progress.time, m.hasFile]),
    ])
    connected = online
    if (!online) {
      remote = []
      covers.clear()
    }
    if (linkedTimeline()) {
      last = signature
      return
    }
    if (signature === last) return
    last = signature
    if ($('#library').hidden) return
    if (!project || (!online && !project.local)) return list()
    if (project.active && !playing) {
      const m = s.messages.find((m) => m.id === project.id)
      if (m)
        void open(
          {
            ...project,
            frames: m.task.frame || project.frames,
            active:
              !m.hasFile &&
              !['error', 'stopped', 'interrupted', 'answered'].includes(m.task.progress.stage),
            final: +m.hasFile,
            label: m.task.progress.label,
          },
          true
        )
    }
  }
  return {
    assembly: saveAssembly,
    begin,
    resume,
    change,
    code,
    sync,
    live,
    leave,
    show() {
      const id = target,
        i = targetStep
      target = targetStep = undefined
      void list(id, i)
    },
  }
}
