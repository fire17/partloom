import { $, modal, close, toast, icon } from './ui.js'
import { exchange, isSTL } from './incoming.js'

const apple =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const android = /Android/i.test(navigator.userAgent)
const standalone = matchMedia('(display-mode: standalone)')
const installed = () => standalone.matches || navigator.standalone === true
let promptEvent
const button = $('#install')
function paint() {
  button.hidden = installed() || !window.isSecureContext
  button.dataset.ready = String(!!promptEvent)
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  promptEvent = e
  paint()
})
window.addEventListener('appinstalled', () => {
  button.hidden = true
  promptEvent = null
  if ($('#installGuide')) close()
  toast('Partloom הותקנה במכשיר')
})
standalone.addEventListener('change', paint)

function offerFile() {
  close()
  $('#stl').click()
}
export function installGuide() {
  const steps = apple
    ? [
        'פתחו את האתר ב־Safari ולחצו על שיתוף.',
        'בחרו ״הוספה למסך הבית״.',
        'הפעילו ״פתיחה כיישום אינטרנט״ אם האפשרות מופיעה ולחצו ״הוספה״.',
      ]
    : android
      ? ['פתחו את האתר ב־Chrome ולחצו על תפריט ⋮.', 'בחרו ״הוספה למסך הבית״ ואז ״התקנה״.']
      : [
          'פתחו את האתר ב־Chrome או ב־Edge.',
          'לחצו על סמל ההתקנה בשורת הכתובת או בחרו בהתקנת האפליקציה מתפריט הדפדפן.',
        ]
  const open = apple
    ? 'באייפון פתחו את Partloom, לחצו על ייבוא ובחרו מודל מתוך ״קבצים״. iOS אינו מאפשר להגדיר יישום אינטרנט כברירת מחדל לקובצי STL.'
    : android
      ? 'אחרי התקנה מ־Chrome, בחרו קובץ STL במנהל הקבצים ולחצו על שיתוף ← Partloom. אפשר גם לייבא קובץ מתוך היישום.'
      : 'לאחר ההתקנה בדפדפן תומך, לחצו לחיצה ימנית על קובץ STL ובחרו ״פתח באמצעות״ ← Partloom. כדי לשמור את הבחירה הגדירו אותה כברירת המחדל במערכת.'
  modal(
    'Partloom Studio',
    '<section id="installGuide">' +
      (android
        ? '<h3>אפליקציה לאנדרואיד</h3><p>פתחו קובצי STL, ZIP ו־GZ גם ללא אינטרנט. התחברו לסדנה דרך Genie Link כדי לבקש דגם ולעקוב אחר ההתקדמות.</p><a class="outline" href="https://3d.akeyo.io/Partloom-STL.apk" download="Partloom-STL.apk">הורדת Partloom STL ‏(APK)</a><p>התקינו את הקובץ ובחרו ״פתיחה באמצעות״ ← Partloom STL ← ״תמיד״ אם האפשרות מוצגת.</p>'
        : '') +
      (!installed()
        ? '<h3>התקנת הסטודיו דרך הדפדפן</h3>' +
          (android && promptEvent
            ? '<button class="outline" id="installWeb">התקנה דרך הדפדפן</button>'
            : '<ol>' + steps.map((step) => '<li>' + step + '</li>').join('') + '</ol>')
        : '') +
      '<h3>פתיחת קובץ STL בסטודיו</h3><p>' +
      open +
      '</p><p>הקובץ נפתח במכשיר. אפשר לצפות בו גם בלי חיבור לסדנה.</p>' +
      '<button class="outline" id="openLocal">' +
      icon('Upload') +
      'פתיחת קובץ STL</button>' +
      '</section>'
  )
  $('#openLocal').onclick = offerFile
  if ($('#installWeb')) $('#installWeb').onclick = install
}
async function install() {
  if (!promptEvent) return installGuide()
  const event = promptEvent
  promptEvent = null
  try {
    await event.prompt()
    if ((await event.userChoice).outcome === 'accepted') button.hidden = true
  } catch {
    installGuide()
  }
}
function picker(message) {
  modal(
    'פתיחת קובץ STL',
    '<p>' +
      message +
      '</p><button class="primary" id="openLocal">' +
      icon('Upload') +
      'בחירת קובץ</button>'
  )
  $('#openLocal').onclick = offerFile
}
export function initInstall(openFile) {
  button.onclick = android ? installGuide : install
  paint()
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
  }
  async function receive() {
    const hash = location.hash
    const token = /^#receive=([a-f0-9-]{36}|invalid|unsupported|failed)$/.exec(hash)?.[1]
    if (!token && hash !== '#open-stl') return
    history.replaceState(null, '', location.pathname)
    if (!token) return picker('בחרו קובץ STL מהמכשיר, עד 15MB.')
    if (token === 'unsupported') return toast('אפשר לשתף קישור ל־YouTube או קובץ STL')
    if (token === 'invalid') return picker('בחרו קובץ STL אחד, עד 15MB.')
    const file = await exchange(token).catch(() => null)
    if (
      /^[\w-]{11}$/.test(file?.youtube || '') &&
      Number.isInteger(file.start) &&
      file.start >= 0 &&
      file.start <= 86400
    ) {
      const url = 'https://youtu.be/' + file.youtube + (file.start ? '?t=' + file.start : '')
      window.dispatchEvent(new CustomEvent('studio-share-video', { detail: url }))
      return
    }
    if (!isSTL(file)) return picker('השיתוף לא הושלם. אפשר לפתוח את הקובץ ישירות מהמכשיר.')
    openFile(file)
  }
  if (window.launchQueue?.setConsumer) {
    window.launchQueue.setConsumer(async ({ files }) => {
      if (!files?.length) return
      try {
        openFile(await files[0].getFile())
      } catch {
        picker('לא התקבלה הרשאת קריאה. בחרו את קובץ ה־STL מהמכשיר.')
      }
    })
  }
  window.addEventListener('hashchange', receive)
  if (location.hash.startsWith('#receive=')) void receive()
  else {
    if ('indexedDB' in window) void exchange().catch(() => {})
    void receive()
  }
}
