import { remote, leaveBrowser } from '../../web/link.js'
import { progress, errors } from '../../shared/printer-view.js'
const $ = (selector) => document.querySelector(selector)
const test = 'Partloom-20x3-hole5'
const token = location.hash.slice(1) || sessionStorage.getItem('session')
history.replaceState(null, '', '/')
if (token) sessionStorage.setItem('session', token)
let online = false,
  stopped = false,
  scanning = false,
  checking = false,
  dirty = false,
  reporting = false,
  manual = false,
  help = false,
  busy = false,
  ack,
  jobs = [],
  jobKey = '',
  timer
const state = {
  version: 1,
  scan: 'searching',
  test: 'idle',
  error: '',
  confirmed: false,
  reachable: false,
  count: 0,
}
const post = (action, body = {}) => remote('printer/' + action, body)
const say = (text) => {
  $('#event').textContent = text
}
async function local(command, id = '', data, sha = '') {
  if (stopped) throw Error('Disconnected')
  const r = await fetch('/local/' + command, {
    method: 'POST',
    headers: { 'X-Session': token, 'X-Job': id, 'X-Digest': sha },
    body: data,
    signal: AbortSignal.timeout(command === 'search' ? 15000 : 10000),
  })
  if (!r.ok) throw Error('Disconnected')
  const v = await r.json()
  if (!v.ok) throw Object.assign(Error(v.error), { reason: v.error })
  return v
}
const action = (id, text, primary = false) =>
  '<button data-action="' + id + '" class="' + (primary ? 'primary' : '') + '">' + text + '</button>'
function guide() {
  if (!state.inbox)
    return (
      '<h2>בדקו את תיקיית המסמכים</h2><p>' +
      errors.storage +
      '</p><p>אחרי התיקון, הפעילו מחדש את הגשר.</p>'
    )
  if (!state.studio && !manual)
    return (
      '<h2>האם Bambu Studio כבר מותקנת?</h2><p>לא מצאנו אותה במיקום הרגיל. אם היא מותקנת במקום אחר, תוכלו לפתוח בה את הקובץ ידנית.</p>' +
      action('manual', 'כן, אפתח אותה בעצמי', true) +
      '<a target="_blank" rel="noopener" href="https://bambulab.com/en/download/studio">התקנה מאתר Bambu Lab</a>'
    )
  if (!state.confirmed) {
    if (help)
      return (
        '<h2>בדיקת המדפסת</h2><p>ודאו שהמדפסת דולקת. ב־Bambu Studio פתחו את Device ובחרו את ה־P2S. אם כבר הדפסתם מהמחשב, השתמשו בחיבור הקיים. אם צריך, השלימו את הקישור של Bambu לפי ההוראות שלה.</p><p>לזיהוי מקומי ודאו ששני המכשירים באותה רשת ביתית, ללא בידוד אורחים.</p>' +
        action('yes', 'עכשיו המדפסת זמינה', true) +
        action('back', 'חזרה')
      )
    return (
      '<h2>ה־P2S מופיעה כמחוברת?</h2><p>בדקו בלשונית Device ב־Bambu Studio. אם המדפסת זמינה שם אפשר להמשיך גם בלי גילוי ברשת הביתית.</p>' +
      action('yes', 'כן, המדפסת מחוברת', true) +
      (state.studio ? action('studio', 'פתיחת Bambu Studio') : '') +
      action('help', 'המדפסת לא מופיעה')
    )
  }
  if (state.test === 'done')
    return '<h2>הדפסת הבדיקה הצליחה</h2><p>לאחר הקירור אפשר למדוד את הדיסק. קוטר 20 מ״מ, גובה 3 מ״מ וחור 5 מ״מ.</p><p>אפשר לקבל עבודות נוספות מהתור או לנתק את הגשר.</p>'
  if (state.test === 'printing')
    return (
      '<h2>איך יצאה ההדפסה?</h2><p>עקבו אחרי ההתקדמות ב־Bambu Studio. דווחו כאן כשההדפסה הסתיימה.</p>' +
      action('done', 'ההדפסה הסתיימה בהצלחה', true) +
      action('fail', 'יש תקלה')
    )
  if (state.test === 'opened')
    return (
      '<h2>בדיקה לפני ההדפסה</h2><p>בחרו P2S, דיזה, משטח וחומר תואמים. בדקו שהדיסק בקוטר 20 מ״מ והמשטח פנוי. לחצו על Slice plate ובדקו את השכבות. שלחו דרך Print plate ב־Studio רק כשמוכנים.</p>' +
      action('printing', 'התחלתי להדפיס ב־Studio', true) +
      action('fail', 'הקובץ לא נפתח או שיש תקלה')
    )
  if (state.test === 'failed')
    return (
      '<h2>ניסיון ההדפסה נעצר</h2><p>בדקו את ההודעה ב־Bambu Studio ואת מצב המדפסת לפני ניסיון חוזר. אפשר לנתק את הגשר בכל רגע.</p>' +
      action('reset', 'חזרה לבדיקת החיבור', true)
    )
  if (manual && state.test === 'ready')
    return (
      '<h2>פתיחה ידנית</h2><p>פתחו את הקובץ <bdi>' +
      test +
      '.stl</bdi> ב־Bambu Studio.</p>' +
      action('folder', 'פתיחת התיקייה', true) +
      action('opened', 'פתחתי את הדיסק ב־Studio')
    )
  return (
    '<h2>דיסק בדיקה קטן</h2><p>קוטר 20 מ״מ, גובה 3 מ״מ, חור 5 מ״מ. הגשר מוודא שהקובץ נשמר בשלמותו. פתיחתו לא תתחיל הדפסה.</p>' +
    action('test', manual ? 'הכנת דיסק בדיקה' : 'פתיחת דיסק בדיקה ב־Studio', true) +
    action('reset', 'בדיקת החיבור שוב')
  )
}
function display() {
  if (stopped) return
  const status = progress({ ...state, studio: state.studio || manual, manual }, online)
  if (status !== display.status) {
    $('#status').innerHTML = status
    display.status = status
  }
  $('#signal').textContent = online ? 'Genie Link מחובר' : 'מנסה להתחבר לסדנה…'
  $('#signal').classList.toggle('good', online)
  $('#check').disabled = scanning
  $('#check').textContent = scanning ? 'מחפש ברשת המקומית…' : 'בדיקה מחדש'
  const next = guide()
  if (next !== display.next) {
    $('#next').innerHTML = next
    display.next = next
  }
  const key = JSON.stringify([jobs, busy, online])
  if (jobKey !== key) {
    jobKey = key
    const list = $('#jobs')
    list.textContent = busy
      ? 'מעביר ובודק קובץ…'
      : !online
        ? 'ממתין לחיבור לסדנה'
        : jobs.length
          ? ''
          : 'אין עבודות שממתינות כרגע.'
    if (online && !busy)
      for (const j of jobs) {
        const row = document.createElement('article')
        const title = document.createElement('b')
        const receive = document.createElement('button')
        title.textContent = j.name + ' · ' + j.material
        receive.textContent = 'קבלת STL לתיקייה'
        receive.onclick = () => delivery(j)
        row.append(title, receive)
        list.append(row)
      }
  }
}
function changed() {
  display()
  if (!state.os || stopped) return
  dirty = true
  if (!reporting && !busy) void report()
}
function assistance(stage) {
  $('#assist').hidden = stage !== 'available'
  $('#support').textContent =
    {
      queued: 'בקשת העזרה ממתינה בצ׳אט של הסדנה.',
      working: 'בקשת העזרה בטיפול בצ׳אט של הסדנה.',
      answered: 'התשובה זמינה לבעל הסדנה בצ׳אט.',
      error: 'לא התקבל אישור מהצ׳אט. פנו לבעל הסדנה.',
    }[stage] || ''
}
$('#assist').onclick = async () => {
  $('#assist').disabled = true
  try {
    assistance((await post('help')).help)
  } catch {
    assistance('error')
  } finally {
    $('#assist').disabled = false
  }
}
async function report() {
  if (reporting || busy || stopped || !state.os) return
  reporting = true
  dirty = false
  clearTimeout(timer)
  try {
    const r = await post('report', { ...state, studio: state.studio || manual, manual, ack })
    if (stopped) return
    if (!r?.ok && !r?.command) throw Error('Offline')
    online = true
    jobs = r.jobs || []
    assistance(r.help)
    const c = r.command
    if (c?.action === 'disconnect') return void disconnect(true)
    if (c && c.id !== ack) {
      ack = c.id
      if (c.action === 'check') {
        say('הסדנה ביקשה בדיקה חוזרת של המחשב והמדפסת.')
        void check()
      } else if (c.action === 'prepare' && state.test === 'idle') {
        say('הסדנה ביקשה להכין את דיסק הבדיקה.')
        await prepare(false)
      }
      dirty = true
    }
  } catch (e) {
    online = false
    $('#assist').hidden = true
    if (e.status === 403)
      say('הסדנה סגורה לחיבור. בקשו מבעל הסדנה לבדוק את מצב ההצטרפות והפעילו מחדש את הגשר.')
  } finally {
    reporting = false
    display()
    if (!stopped) timer = setTimeout(report, dirty ? 120 : online ? 2500 : 4500)
  }
}
async function prepare(open) {
  try {
    await local('test')
    state.test = 'ready'
    state.error = ''
    say('דיסק הבדיקה נשמר ונבדק.')
    if (open && !manual) {
      await local('open', test)
      state.test = 'opened'
      say('נשלחה בקשת פתיחה ל־Bambu Studio.')
    }
  } catch (e) {
    state.error = e.reason || 'file'
    if (e.reason === 'open') manual = true
  }
  changed()
}
async function check() {
  if (scanning || stopped) return
  scanning = true
  state.scan = 'searching'
  state.reachable = false
  state.count = 0
  state.error = ''
  display()
  try {
    const { os, inbox, studio } = await local('status')
    Object.assign(state, { os, inbox, studio })
    if (studio) manual = false
    if (!studio && !manual) state.confirmed = false
    changed()
    const { scan, count, reachable } = await local('search')
    Object.assign(state, { scan, count, reachable })
  } catch {
    if (!state.os) return void endPage()
    state.scan = 'blocked'
  } finally {
    scanning = false
    changed()
  }
}
async function delivery(j) {
  if (busy || !online || stopped) return
  busy = true
  display()
  let grant,
    saved = false
  try {
    grant = await post('claim', { id: j.id })
    const file = await remote('jobs/' + j.id + '/file', null, true)
    const receipt = await local('receive', j.id, file, grant.sha)
    if (receipt.sha !== grant.sha) throw Error('file')
    saved = true
    await post('ack', { id: j.id, ...grant })
    jobs = jobs.filter((x) => x.id !== j.id)
    const box = $('#arrival')
    box.textContent = 'הקובץ נשמר ונבדק · ' + j.name
    if (state.studio) {
      const open = document.createElement('button')
      open.textContent = 'פתיחה ב־Bambu Studio'
      open.onclick = () => local('open', j.id).catch(() => say(errors.open))
      box.append(open)
    }
    state.error = ''
  } catch (e) {
    if (grant && !saved) await post('release', { id: j.id, ...grant }).catch(() => {})
    state.error = e.reason || 'queue'
  } finally {
    busy = false
    changed()
  }
}
function endPage() {
  stopped = true
  clearTimeout(timer)
  clearInterval(pulse)
  sessionStorage.removeItem('session')
  leaveBrowser()
  $('main').innerHTML =
    '<div class="card"><h1>הגשר מנותק</h1><p>כדי להתחבר שוב פתחו את Partloom Printer. ניתוק הגשר אינו עוצר הדפסה.</p></div>'
  $('#stop').disabled = true
}
async function disconnect(remoteStop = false) {
  if (stopped) return
  const close = local('stop').catch(() => {})
  const end = online && !remoteStop ? post('end').catch(() => {}) : Promise.resolve()
  stopped = true
  await Promise.race([Promise.all([close, end]), new Promise((r) => setTimeout(r, 900))])
  endPage()
}
$('#next').onclick = async (e) => {
  const act = e.target.dataset.action
  if (!act || checking || stopped) return
  checking = true
  state.error = ''
  say('')
  try {
    switch (act) {
      case 'yes':
        state.confirmed = true
        help = false
        break
      case 'manual':
        manual = true
        break
      case 'help':
        help = true
        break
      case 'back':
        help = false
        break
      case 'studio':
        await local('open')
        break
      case 'test':
        await prepare(true)
        break
      case 'folder':
        await local('inbox')
        break
      case 'opened':
        state.test = 'opened'
        break
      case 'printing':
        state.test = 'printing'
        break
      case 'done':
        state.test = 'done'
        break
      case 'fail':
        state.test = 'failed'
        break
      case 'reset':
        state.test = 'idle'
        state.confirmed = false
        break
    }
  } catch (e) {
    state.error = e.reason || 'open'
  } finally {
    checking = false
    changed()
  }
}
$('#check').onclick = () => check()
$('#folder').onclick = () => local('inbox').catch(() => say(errors.storage))
$('#stop').onclick = () => disconnect()
const pulse = setInterval(async () => {
  try {
    const v = await local('status')
    if (v.studio !== state.studio || v.inbox !== state.inbox) void check()
  } catch {
    if (!stopped) endPage()
  }
}, 12000)
void check()
