import { $, api, icon, modal, toast } from './ui.js'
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
  modal(
    'CAD · ייצוא ועריכה',
    `<section id="cadFiles">
 <p>הגאומטריה הנוכחית במילימטרים. ייצוא של מודל מפורט עשוי להימשך כמה שניות.</p>
 <button class="outline" id="exportStep">${icon('Download')} STEP · משטחים מישוריים</button>
 <button class="outline" id="exportScad">${icon('Download')} OpenSCAD · רשת וקנה מידה</button>
 <p>שני הקבצים משמרים את הפאות והמידות. לעריכת הנוסחאות המקוריות השתמשו בקובץ הפרויקט.</p>
 ${program || id ? '<button class="outline" id="exportProgram">' + icon('Download') + ' קוד המקור · Partloom JSON</button><p>הפרויקט כולל את הנוסחאות המקוריות לפני שינויי קנה מידה בסטודיו. עריכה על בסיס STL דורשת גישה למקור השמור בסדנה.</p>' : ''}
 ${restore ? '<button class="outline" id="importProgram">' + icon('Upload') + ' פתיחת פרויקט ב־Code Mode</button><input hidden type="file" id="programFile" accept=".json">' : ''}
 <output role="status" id="cadMessage"></output></section>`
  )
  const box = $('#cadFiles'),
    status = $('#cadMessage')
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
  input.onchange = async () => {
    try {
      const f = input.files[0]
      if (!f) return
      if (f.size > 300000) throw Error()
      const { operations, values, title, baseId } = JSON.parse(await f.text())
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
      $('#dialog').close()
      restore({ codeKey: crypto.randomUUID(), program, title: program.title })
    } catch {
      toast('בחרו פרויקט Partloom עם קטעי קוד תקינים')
    }
  }
}
