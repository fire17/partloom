// Shared between the public studio and the receiver's loopback-only dashboard.
export const operatingSystem = { windows: 'Windows', darwin: 'Mac', linux: 'Linux' }
export const printerArt = `<svg class="pr-art" viewBox="0 0 118 108" fill="none" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">
<ellipse cx="60" cy="94" rx="47" ry="8" fill="#0c1015" opacity=".58"/>
<path d="M22 17 47 6l50 9-24 12Z" fill="#53616d" stroke="#8693a0"/>
<path d="M22 17 73 27v72l-51-9Z" fill="#37414a" stroke="#82909a"/>
<path d="m73 27 24-12v68L73 99Z" fill="#293039" stroke="#65717a"/>
<path d="m79 35 12-7v51l-12 8Z" fill="#1d252d"/>
<path d="m28 32 39 7v51l-39-7Z" fill="#11191f" stroke="#697482"/>
<path d="m31 71 13-7 20 4-12 8Z" fill="#5f7381" stroke="#9cafb6"/>
<path d="M31 71v3l21 5 12-8v-3" stroke="#a8b7c2"/>
<path d="M40 68v-4a8 3 8 1 1 16 2v4c0 4-16 2-16-2" fill="#ed813d" stroke="#ffb879"/>
<ellipse cx="48" cy="65" rx="8" ry="3" transform="rotate(8 48 65)" fill="#ffb072"/>
<ellipse cx="48" cy="65" rx="2.7" ry="1.1" fill="#91411e"/>
<path d="m29 42 37 7" stroke="#919fa6" stroke-width="2"/><path d="m42 41 12 2v11l-6 5-6-7Z" fill="#506372" stroke="#afbfca"/>
<path d="M48 59v3" stroke="#ff995f" stroke-width="2"/><path d="M48 30l17 3" stroke="#182028" stroke-width="6"/><path d="M52 30.5l6 1" stroke="#82e5d1" stroke-width="2"/>
</svg>`
export const errors = {
  storage: 'אין גישה לתיקיית המסמכים. בדקו שיש מקום פנוי והרשאת כתיבה.',
  open: 'לא ניתן לפתוח את Bambu Studio. אפשר לפתוח את ה־STL ידנית מתיקיית הקבצים.',
  file: 'שמירת הקובץ או בדיקת התקינות נכשלה. בדקו מקום פנוי והרשאות.',
  queue: 'מסירת העבודה לא אושרה. בדקו את התור ואת תיקיית הקבצים לפני ניסיון נוסף.',
  studio: 'Bambu Studio לא זוהתה בנתיב הרגיל.',
}
export function progress(p, online = true) {
  const found = p.scan === 'found'
  const observed = p.confirmed
  const opened = ['opened', 'printing', 'done', 'failed'].includes(p.test)
  const finished = p.test === 'done'
  const discovery = {
    searching: 'מחפש שידור מהמדפסת ברשת המקומית…',
    found:
      p.count > 1
        ? 'זוהו כמה מדפסות P2S. בחרו את הנכונה ב־Studio.'
        : p.reachable
          ? 'ה־P2S ענתה ברשת. בדקו את החיבור ב־Studio.'
          : 'נקלט שידור P2S. בדקו את החיבור ב־Studio.',
    other: 'נמצאה מדפסת Bambu אחרת. ודאו שה־P2S דולקת.',
    absent: 'לא נקלט שידור P2S. בדקו שהמחשב והמדפסת באותה רשת. אפשר להמשיך דרך Studio.',
    offline: 'לא נמצאה רשת מקומית פעילה. בדקו את חיבור המחשב לרשת.',
    blocked: 'האזנה ברשת אינה זמינה. בדקו את הרשאת הרשת המקומית.',
  }
  const steps = [
    [online, 'חיבור לסדנה', online ? 'Genie Link מחובר' : 'מנסה להתחבר ל־Genie Link…'],
    [
      p.studio && p.inbox,
      'מחשב ההדפסה',
      !p.inbox
        ? errors.storage
        : p.manual
          ? 'פתיחה ידנית של קבצים ב־Studio'
          : p.studio
            ? 'Bambu Studio ותיקיית הקבצים זמינות'
            : errors.studio,
    ],
    [
      found || observed,
      'זיהוי המדפסת',
      found ? discovery.found : observed ? 'זוהתה דרך Bambu Studio' : discovery[p.scan],
    ],
    [
      observed,
      'חיבור ב־Bambu Studio',
      observed ? 'החיבור אושר ליד המדפסת' : 'ממתין לאימות בלשונית Device',
    ],
    [
      opened,
      'דיסק בדיקה',
      opened
        ? p.manual
          ? 'הפתיחה אושרה ידנית'
          : 'בקשת הפתיחה נשלחה ל־Studio'
        : p.test === 'ready'
          ? 'הקובץ מוכן לפתיחה'
          : 'קוטר 20 מ״מ · גובה 3 מ״מ · חור 5 מ״מ',
    ],
    [
      finished,
      'הדפסת ניסיון',
      {
        printing: 'ההדפסה החלה לפי דיווח המפעיל',
        done: 'המפעיל אישר שההדפסה הצליחה',
        failed: 'המפעיל דיווח על תקלה',
      }[p.test] || 'התחלה ואישור ליד המדפסת',
    ],
  ]
  const n = steps.filter((x) => x[0]).length
  const title = finished
    ? 'הניסיון הסתיים'
    : p.test === 'failed'
      ? 'יש תקלה בהדפסה'
      : p.test === 'printing'
        ? 'הדפסת ניסיון'
        : observed
          ? 'החיבור אומת'
          : p.scan === 'searching'
            ? 'מחפש את ה־P2S'
            : found
              ? 'המדפסת זוהתה'
              : 'בדיקת חיבור'
  return `<div class="pr-hero">${printerArt}<div><small dir="ltr">Bambu Lab P2S · ${operatingSystem[p.os] || 'PC'}</small><h3>${title}</h3><div class="pr-meter"><progress aria-label="שלבי הכנה" max="6" value="${n}"></progress><b>${n} מתוך 6</b></div></div></div>
 <ol class="pr-steps">${steps.map(([ok, title, info], i) => `<li class="${ok ? 'good' : (i === 2 && p.scan === 'searching') || (i === 0 && !online) ? 'running' : i === 1 || i === 2 || (i === 5 && p.test === 'failed') ? 'attention' : ''}"><span>${ok ? '✓' : i + 1}</span><div><b>${title}</b><small>${info}</small></div></li>`).join('')}</ol>${p.error ? '<p class="pr-alert">' + errors[p.error] + '</p>' : ''}`
}
