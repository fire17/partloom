import { $, esc, api, toast, modal, close, mm } from './ui.js'
import { hosted, linked, forget } from './link.js'

export function setupLink() {
  let state,
    initialized = false
  const button = $('#link'),
    mode = $('#mode')
  function hint() {
    const thread = mode.value === 'thread'
    $('#attach').hidden = thread
    if (!$('#modeBox').hidden)
      $('#idea').placeholder = thread
        ? 'הודעה ישירה ל־Codex במחשב'
        : mode.value === 'design'
          ? 'תארו מה ליצור, כולל מידות במ״מ'
          : 'בחרו תבנית ומידות'
  }
  mode.onchange = hint
  function status(s) {
    state = s
    const g = s?.genie
    button.classList.toggle('online', !!g?.link)
    button.classList.toggle('waiting', !!(hosted && linked() && !g))
    button.title = g?.link
      ? 'Genie Link מחובר'
      : button.classList.contains('waiting')
        ? 'מתחבר לסדנה…'
        : 'חיבור לסדנה'
    if (g?.enabled) {
      mode.querySelector('[value="thread"]').disabled = !g.direct
      mode.querySelector('[value="thread"]').hidden = !g.direct
      if (!initialized) {
        mode.value = 'design'
        initialized = true
      }
      if (!g.direct && mode.value === 'thread') mode.value = 'design'
      $('#modeBox').hidden = false
      $('#spark').hidden = true
      hint()
    } else if (!hosted || !linked()) {
      mode.value = ''
      $('#modeBox').hidden = true
      $('#spark').hidden = false
      $('#attach').hidden = false
    }
  }
  status()
  async function issue(role) {
    const result = await api('link', { role })
    if (result.error) throw Error(result.error)
    return result.url
  }
  button.onclick = () => {
    const g = state?.genie
    if (state?.hostOnly && g.link) {
      modal(
        'Genie Link',
        '<h3>הסדנה מחוברת</h3><p>פתחו את 3d.akeyo.io בדפדפן אישי בלבד. חיבור בעלים נותן גישה לבקשות פרטיות ולשליחת משימות לשיחת Codex במחשב.</p><button id="pairOwner" class="primary">פתיחת האתר כבעלים</button><h3>טלפון או מחשב נוסף</h3><p>גישה משותפת למודלים, לקבצים ולתור. תכנון עם Genie משתמש בחשבון Codex של המארח. הצ׳אט הפרטי נשאר במכשירי הבעלים.</p><button id="pairStudio" class="outline">יצירת קוד לסדנה</button><button id="pairPersonal" class="plain">חיבור טלפון אישי כבעלים</button><div id="invite"></div><button class="plain" id="resetPairs">ביטול גישה לכל המכשירים</button>'
      )
      $('#pairOwner').onclick = async (e) => {
        e.target.disabled = true
        try {
          location.assign(await issue('owner'))
        } catch (err) {
          close()
          toast(err.message)
        }
      }
      $('#pairStudio').onclick = () => makeCode('studio')
      $('#pairPersonal').onclick = () => {
        if (
          confirm(
            'קוד בעלים נותן גישה לצ׳אט ולשליחת משימות למחשב שלכם. לסריקה בטלפון האישי בלבד. להציג קוד?'
          )
        )
          makeCode('owner')
      }
      async function makeCode(role) {
        try {
          const src = '/qr.js',
            qr = await import(src),
            url = await issue(role)
          $('#invite').innerHTML =
            role === 'owner'
              ? '<canvas></canvas><p>קוד בעלים אישי ל־5 דקות. אין לשתף אותו.</p>'
              : '<canvas></canvas><p>קוד חד־פעמי ל־5 דקות. שתפו רק עם אדם מהימן.</p><button class="outline">העתקת קישור</button>'
          const canvas = $('#invite canvas')
          await qr.show(canvas, url)
          const invite = $('#invite')
          if (!invite) return
          invite.scrollIntoView({ block: 'nearest' })
          setTimeout(() => {
            if ($('#invite') === invite && invite.querySelector('canvas') === canvas)
              invite.replaceChildren()
          }, 300000)
          if (role === 'owner') return
          $('#invite button').onclick = async (e) => {
            try {
              await navigator.clipboard.writeText(url)
              e.target.textContent = 'הועתק'
            } catch {
              toast('סרקו את הקוד במצלמה')
            }
          }
        } catch (err) {
          close()
          toast(err.message)
        }
      }
      $('#resetPairs').onclick = async () => {
        if (!confirm('לבטל את הגישה מכל הדפדפנים המחוברים?')) return
        try {
          await issue('reset')
          close()
          toast('כל המכשירים נותקו')
        } catch (err) {
          toast(err.message)
        }
      }
    } else if (hosted && linked()) {
      modal(
        'Genie Link',
        '<h3>' +
          (g ? (g.owner ? 'מחובר כבעלים' : 'מחובר לסדנה') : 'ממתין למחשב המארח') +
          '</h3><p>בחרו Genie לתכנון מודל לפי הטקסט והתמונות באמצעות Codex. הקובץ ימתין לכם בבקשות לבדיקת מידות ולאישור.</p>' +
          (g?.direct
            ? '<p>בחרו צ׳אט לשליחת טקסט ישירות לשיחה במחשב, עם ההרשאות של אותו מחשב. כשהשיחה סגורה או עסוקה, ההודעה יכולה להמתין בתור. לקבלת תשובה מהירה לתכנון בחרו Genie.</p>'
            : '') +
          '<p>ניתוק ידרוש קוד חדש לחיבור מחדש.</p><button id="forget" class="outline">ניתוק הדפדפן</button>'
      )
      $('#forget').onclick = forget
    } else {
      modal(
        'Genie Link',
        '<h3>חיבור לסדנה פרטית</h3><p>במחשב המארח הפעילו <bdi>npm run linked</bdi> ופתחו בדפדפן את <a href="http://127.0.0.1:4317/" target="_blank" rel="noreferrer"><bdi>http://127.0.0.1:4317</bdi></a>. בתפריט Genie Link בחרו פתיחת האתר כבעלים, או סרקו קוד גישה לסדנה במכשיר נוסף.</p><p>אפשר לעצב לפי תבניות, לייבא קבצים ולהוריד STL גם בלי להתחבר.</p>'
      )
    }
  }
  return status
}
const labels = {
  opening: 'התקבל',
  designing: 'תכנון',
  building: 'יצירת גוף',
  checking: 'בדיקת המודל',
  ready: 'מוכן לבדיקה',
  working: 'בעבודה',
  inbox: 'בתור לשיחה',
  answered: 'התקבלה תשובה',
  error: 'נדרשת בדיקה',
  stopped: 'נעצר',
  interrupted: 'הופסק',
}
export const running = (t) =>
  t && ['opening', 'designing', 'building', 'checking', 'working', 'inbox'].includes(t.progress.stage)
export function activity(m) {
  const t = m.task
  if (!t) return ''
  const p = t.progress,
    busy = running(t)
  const report = (x) => '<strong>' + esc(labels[x.stage]) + '</strong> · <bdi>' + esc(x.label) + '</bdi>'
  const percent = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : null
  return (
    '<section class="task"><div class="taskTitle"><span>' +
    (t.mode === 'thread' ? 'Codex · צ׳אט פרטי' : 'Genie · גרסה ' + Number(t.revision)) +
    '</span><span>' +
    (percent === null ? '' : percent + '%') +
    '</span></div>' +
    '<div aria-live="polite">' +
    report(p) +
    '</div>' +
    (busy || p.total
      ? '<progress aria-label="התקדמות" max="100" ' +
        (percent === null ? '' : 'value="' + percent + '"') +
        '></progress>'
      : '') +
    (p.size
      ? '<bdi dir="ltr">' +
        mm(p.size) +
        ' · ' +
        (p.volume / 1000).toFixed(2) +
        ' cm³ · ' +
        Number(p.triangles) +
        ' △</bdi>'
      : '') +
    '<details data-log="' +
    m.id +
    '"><summary>יומן פעילות · ' +
    p.history.length +
    '</summary>' +
    p.history
      .map(
        (x) =>
          '<div><time>' +
          new Date(x.time).toLocaleTimeString('he-IL') +
          '</time> ' +
          report(x) +
          '</div>'
      )
      .join('') +
    '</details></section>'
  )
}
