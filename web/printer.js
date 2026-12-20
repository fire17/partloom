import { $, modal, api, toast, icon, esc } from './ui.js'
import { operatingSystem, progress, printerArt } from '../shared/printer-view.js'
const site = 'https://3d.akeyo.io/'
const download = {
  windows: 'Partloom-Printer-Windows.exe',
}
const mobile =
  /Android|iPhone|iPad/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const platform = 'windows'
const control = (name, label, disabled = false) =>
  '<button class="outline" data-station="' +
  name +
  '" ' +
  (disabled ? 'disabled' : '') +
  '>' +
  label +
  '</button>'
export function setupPrinter(sync) {
  let state,
    selected,
    downloaded = false,
    extra = false,
    offline = false,
    previous = ''
  const button = $('#printerConnect')
  function render() {
    const panel = $('#pr-panel')
    if (!panel || !$('#dialog').open) return
    const devices = state?.printers || []
    const current = devices.find((x) => x.id === selected) || devices[0]
    if (current) selected = current.id
    const key = JSON.stringify([
      current,
      devices.map((x) => x.id),
      state?.genie?.link,
      state?.genie?.owner,
      state?.room?.autoAccept,
      state?.bridge,
      downloaded,
      extra,
      offline,
    ])
    if (previous === key) return
    previous = key
    let html = ''
    if (current && !extra) {
      if (devices.length > 1)
        html +=
          '<select id="pr-select" aria-label="מחשב הדפסה">' +
          devices
            .map(
              (x, i) =>
                '<option value="' +
                esc(x.id) +
                '" ' +
                (selected === x.id ? 'selected' : '') +
                '>' +
                operatingSystem[x.os] +
                ' · ' +
                (i + 1) +
                '</option>'
            )
            .join('') +
          '</select>'
      html += progress(current)
      if (current.pending) html += '<p class="pr-note" role="status">ממתין לתשובה ממחשב ההדפסה…</p>'
      if (state?.genie?.owner)
        html +=
          '<div class="pr-actions">' +
          control('check', 'בדיקה מחדש', current.pending || current.scan === 'searching') +
          control(
            'prepare',
            'הכנת דיסק בדיקה',
            current.pending || current.test !== 'idle' || !current.inbox
          ) +
          control('disconnect', 'ניתוק') +
          '</div>'
      html +=
        '<p class="pr-detail">פתיחת הדגם, חיתוך ואישור ההדפסה מתבצעים במחשב שליד המדפסת.</p><div class="pr-options"><button class="pr-link" data-more>חיבור מחשב נוסף</button><button class="pr-link" data-queue>תור ההדפסה</button></div>'
    } else {
      const link = (os, primary) =>
        '<a data-pr-download class="' +
        (primary ? 'primary' : 'pr-link') +
        '" download href="' +
        site +
        download[os] +
        '">' +
        (primary ? icon('Download') : '') +
        'הורדת הגשר ל־' +
        operatingSystem[os] +
        '</a>'
      const ready = state?.genie?.link
      html +=
        '<div class="pr-hero">' +
        printerArt +
        '<div><small dir="ltr">Bambu Lab P2S</small><h3>' +
        (downloaded ? 'ממתין להפעלת הגשר' : mobile ? 'חיבור מחשב ההדפסה' : 'חיבור המדפסת לסדנה') +
        '</h3><span class="pr-detail">' +
        (ready ? 'Genie Link מחובר' : offline ? 'הסדנה אינה זמינה כרגע' : 'מתחבר ל־Genie Link…') +
        '</span></div></div>'
      if (state?.bridge && !devices.length)
        html += '<p class="pr-note">גשר הקבצים הישן מחובר. לבדיקות חיות יש להפעיל את הגשר החדש.</p>'
      if (state?.room?.autoAccept === false)
        html +=
          '<p class="pr-alert">ההצטרפות האוטומטית סגורה. בעל הסדנה יכול לפתוח אותה דרך Genie Link.</p>'
      if (mobile)
        html +=
          '<p>פתחו את הקישור הזה במחשב שבו מותקן Bambu Studio. מכאן תוכלו לעקוב אחרי כל שלב.</p><button id="pr-copy" class="primary">' +
          icon('ArrowUpLeft') +
          'העתקת קישור למחשב</button>'
      else {
        html +=
          '<p>במחשב Windows שמחובר למדפסת, הורידו את הגשר ופתחו אותו. חלון הבדיקות ייפתח אוטומטית. אין צורך בקוד.</p>' +
          link(platform, true)
        html +=
          '<div class="pr-options"><button id="pr-copy" class="pr-link">העתקת קישור למחשב ההדפסה</button></div>'
      }
      if (downloaded)
        html +=
          '<p role="status" class="pr-note"><b>פתחו את Partloom Printer מתיקיית ההורדות.</b> אחרי הפתיחה השאירו את חלון הבדיקות פתוח.</p>'
      html +=
        '<p class="pr-note">הגשר משתף עם הסדנה את תוצאות הבדיקה. בעל הסדנה יכול לבקש בדיקה חוזרת, הכנת קובץ בדיקה או ניתוק. ההדפסה מחייבת אישור מקומי ב־Bambu Studio.</p>'
      html +=
        '<div class="pr-options">' +
        (current ? '<button class="pr-link" data-more>חזרה למעקב</button>' : '') +
        '<a class="pr-link" target="_blank" rel="noopener noreferrer" href="https://bambulab.com/en/download/studio">הורדת Bambu Studio</a></div>'
    }
    panel.innerHTML = html
    if ($('#pr-select'))
      $('#pr-select').onchange = (e) => {
        selected = e.target.value
        render()
      }
  }
  function open() {
    extra = false
    previous = ''
    modal('חיבור למדפסת', '<section id="pr-panel"></section>')
    render()
    $('#pr-panel').onclick = async (e) => {
      const t = e.target.closest('button,a')
      if (!t) return
      if (t.hasAttribute('data-more')) {
        extra = !extra
        render()
      }
      if (t.hasAttribute('data-queue')) {
        $('#dialog').close()
        $('nav [data-page="queue"]').click()
      }
      if (t.hasAttribute('data-pr-download')) {
        downloaded = true
        setTimeout(render, 100)
      }
      if (t.id === 'pr-copy') {
        try {
          await navigator.clipboard.writeText(site + '#printer')
          t.textContent = 'הקישור הועתק'
        } catch {
          t.textContent = site + '#printer'
        }
      }
      if (t.dataset.station) {
        t.disabled = true
        try {
          await api('printer/control', { action: t.dataset.station, id: selected })
          await sync()
        } catch (e) {
          t.disabled = false
          toast(e.message)
        }
      }
    }
    void sync()
  }
  button.onclick = open
  $('#pr-queue').onclick = open
  function deepLink() {
    if (location.hash !== '#printer') return
    history.replaceState(null, '', location.pathname + location.search)
    open()
  }
  window.addEventListener('hashchange', deepLink)
  queueMicrotask(deepLink)
  return (s) => {
    const was = state?.printers || []
    state = s
    offline = !s || !!s.offline
    const printers = state?.printers || []
    if (printers.length > was.length) {
      extra = false
      downloaded = false
      selected = printers.find((p) => !was.some((x) => x.id === p.id))?.id
    }
    button.classList.toggle('live', printers.length > 0)
    button.title = printers.length ? 'מעקב אחרי מחשב ההדפסה' : 'חיבור למדפסת תלת־ממד'
    button.querySelector('span').textContent = printers.length ? 'מחשב הדפסה' : 'חיבור מדפסת'
    render()
  }
}
