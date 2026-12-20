import { $, api, icon, modal, toast } from './ui.js'
import { stl } from '../shared/geometry.js'
import { pipeBlock, pipeText } from './kernel.js'
export function downloadFile(blob, title, ext) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download =
    (title || 'Partloom')
      .replace(/\.stl$/i, '')
      .replace(/[^\p{L}\p{N}_ .-]/gu, '_')
      .slice(0, 80) +
    '.' +
    ext
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 45000)
}
export async function exportCad(meshes, title, format) {
  const w = new Worker('/exporter.js', { type: 'module' })
  try {
    const file = await new Promise((ok, fail) => {
      w.onerror = () => fail(Error('הייצוא נכשל. נסו מודל קטן יותר'))
      w.onmessage = ({ data }) => (data.file ? ok(data.file) : fail(Error(data.error)))
      w.postMessage({ meshes, format })
    })
    downloadFile(file, title, format)
  } finally {
    w.terminate()
  }
}
export function cadMenu({ mesh, title, id, program, restore }) {
  const raw = program?.operations?.length === 1 ? pipeText(program.operations[0]) : undefined
  modal(
    'CAD · ייצוא ועריכה',
    `<section id="cadFiles">
 <p>הגאומטריה הנוכחית במילימטרים. ייצוא של מודל מפורט עשוי להימשך כמה שניות.</p>
 <button class="outline" id="exportStep">${icon('Download')} STEP · משטחים מישוריים</button>
 <button class="outline" id="exportScad">${icon('Download')} OpenSCAD · רשת וקנה מידה</button>
 <p>שני הקבצים משמרים את הפאות והמידות. לעריכת הנוסחאות המקוריות השתמשו בקובץ הפרויקט.</p>
 ${restore ? '<p>Sculta · המרה בשרת של הרשת המוצגת במילימטרים</p><div class="buttons scultaFormats" dir="ltr">' + ['3MF', 'GLB', 'SVG'].map((f) => '<button class="outline" id="export' + f + '" data-format="' + f.toLowerCase() + '">' + icon('Download') + ' ' + f + '</button>').join('') + '</div><p>3MF להדפסה · GLB לתצוגה · SVG לשרטוט עם מידות</p>' : ''}
 ${raw !== undefined ? '<button class="outline" id="exportPipe">' + icon('Download') + ' Sculta-Pipe</button>' : ''}
 ${program || id ? '<button class="outline" id="exportProgram">' + icon('Download') + ' קוד המקור · Partloom JSON</button><p>הפרויקט כולל את הנוסחאות המקוריות לפני שינויי קנה מידה בסטודיו. עריכה על בסיס STL דורשת גישה למקור השמור בסדנה.</p>' : ''}
 ${restore ? '<button class="outline" id="importProgram">' + icon('Upload') + ' פתיחת פרויקט או קובץ Sculta-Pipe</button><input hidden type="file" id="programFile" accept=".json,.sculta,.pipe">' : ''}
 <output role="status" id="cadMessage"></output><div id="drawingView" hidden><img alt="שרטוט Sculta עם מידות בשלושה מבטים ובמבט איזומטרי" /></div></section>`
  )
  const box = $('#cadFiles'),
    status = $('#cadMessage')
  let blueprint
  const drawing = $('#drawingView')
  const diagram = drawing.querySelector('img')
  diagram.onclick = () => drawing.classList.toggle('zoomed')
  diagram.onload = () => drawing.scrollIntoView({ block: 'center' })
  $('#dialog').addEventListener(
    'close',
    () => {
      if (diagram.src) URL.revokeObjectURL(diagram.src)
    },
    { once: true }
  )
  if (raw !== undefined)
    $('#exportPipe').onclick = () =>
      downloadFile(new Blob([raw], { type: 'text/plain' }), title, 'sculta')
  for (const button of box.querySelectorAll('[data-format]')) {
    button.disabled = !mesh
    button.onclick = async () => {
      const format = button.dataset.format
      if (format === 'svg' && blueprint) return downloadFile(blueprint, title, format)
      box.inert = true
      status.textContent = 'Sculta · ממיר את הרשת…'
      try {
        const form = new FormData()
        form.set('format', format)
        form.set('file', new Blob([stl(mesh)], { type: 'model/stl' }), 'part.stl')
        const bytes = await api('sculta-export', form, true)
        if (!box.isConnected || !$('#dialog').open) return
        if (format === 'svg') {
          blueprint = new Blob([bytes], { type: 'image/svg+xml' })
          diagram.src = URL.createObjectURL(blueprint)
          drawing.hidden = false
        }
        downloadFile(bytes, title, format)
        status.textContent = 'הקובץ מוכן'
      } catch (e) {
        status.textContent = 'לא ניתן לייצא · ' + e.message
      } finally {
        box.inert = false
      }
    }
  }
  for (const format of ['step', 'scad', 'program']) {
    const b = $('#export' + format[0].toUpperCase() + format.slice(1))
    if (!b) continue
    b.disabled = format !== 'program' && !mesh
    b.onclick = async () => {
      box.inert = true
      status.textContent = 'מכין קובץ…'
      try {
        if (format === 'program') {
          const data = program || (await api('messages/' + id + '/program'))
          downloadFile(
            new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
            title,
            'partloom.json'
          )
        } else await exportCad([mesh], title, format)
        status.textContent = 'הקובץ מוכן'
      } catch (e) {
        status.textContent = 'לא ניתן לייצא · ' + e.message
      } finally {
        box.inert = false
      }
    }
  }
  if (!restore) return
  const input = $('#programFile')
  $('#importProgram').onclick = () => input.click()
  input.onchange = () => {
    const file = input.files[0]
    input.value = ''
    return openProgram(file, restore)
  }
}
export async function openProgram(f, restore) {
  try {
    if (!f) return
    if (f.size > 300000) throw Error()
    const text = await f.text()
    const { operations, values, title, baseId } = /\.(sculta|pipe)$/i.test(f.name)
      ? { operations: [pipeBlock(text)], title: f.name }
      : JSON.parse(text)
    if (
      !Array.isArray(operations) ||
      !operations.length ||
      operations.length > 48 ||
      operations.some(
        (o) => typeof o?.code !== 'string' || typeof o?.label !== 'string' || o.code.length > 24000
      )
    )
      throw Error()
    if (baseId && !/^[0-9a-f-]{36}$/.test(baseId)) throw Error()
    const program = { operations, values, title: String(title || f.name).slice(0, 100), baseId }
    if ($('#dialog').open) $('#dialog').close()
    restore({ codeKey: crypto.randomUUID(), program, title: program.title, imported: true })
  } catch {
    toast('בחרו פרויקט Partloom או קובץ Sculta-Pipe תקין')
  }
}
