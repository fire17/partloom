import { $, $$, esc, api, icon, link } from './ui.js'
import { models } from '../shared/models.js'

export function initCatalog(tiles, navigate) {
  const results = $('#results'),
    query = $('#query')
  let group = 'stl',
    sources,
    serial = 0,
    timer
  const placeholders = {
    stl: 'דגם, חלק או שרטוט · למשל בלוק מנוע V8',
    models: 'חיפוש לפי שם או קטגוריה',
    vehicles: 'יצרן, דגם, שנתון או קוד דגם, למשל Corolla 2020',
    parts: 'מק״ט, שם חלק, דגם רכב או ספק',
    online: 'מה לחפש באתרי המודלים? מומלץ לכתוב באנגלית',
  }
  const empty = '<p>לא נמצאו התאמות. נסו שם אחר או חיפוש ברשת.</p>'
  async function show() {
    const id = ++serial,
      q = query.value.trim()
    const match = (string) =>
      q
        .toLowerCase()
        .split(/\s+/)
        .every((term) => string.toLowerCase().replaceAll('-', '').includes(term.replaceAll('-', '')))
    const entry = (title, info, actions) =>
      '<article class="entry"><div><h3>' +
      esc(title) +
      '</h3><p>' +
      esc(info) +
      '</p></div><div class="buttons">' +
      actions +
      '</div></article>'
    try {
      if (group === 'stl') {
        if (!$('#searchSTL')) {
          results.innerHTML =
            '<section class="stlSearch"><button id="searchSTL" class="primary">' +
            icon('Search') +
            'חיפוש STL ו־CAD בסטודיו</button><div class="buttons">' +
            ['3DBenchy', 'מנוע', 'בלוק מנוע V8', 'שרטוט גל ארכובה', 'מיסב 6201', 'אגרטל']
              .map((name) => '<button class="outline" data-topic="' + name + '">' + name + '</button>')
              .join('') +
            '</div><p>קובצי STL, STEP ו־IGES שנפתחו בהצלחה יוצגו בסטודיו. ב״מקורות״ תמצאו דפי דגמים ושרטוטים מאתרים נוספים.</p><p>לחיפוש נשלחות מילות נושא למאגרים חיצוניים. בדקו את הרישיון והמידות לפני הדפסה או מכירה.</p></section>'
          $('#searchSTL').onclick = () => lookup()
          for (const button of $$('[data-topic]'))
            button.onclick = () => {
              query.value = button.dataset.topic
              lookup()
            }
        }
        return
      }
      if (group === 'models') {
        const list = models.filter(
          (m) => match([m.name, m.category, m.id].join(' ')) || (q && m.match.test(q))
        )
        results.innerHTML = '<div class="gallery"></div><div id="outside"></div>'
        tiles($('.gallery'), list)
      }
      if (group === 'vehicles') {
        const { count, total, results: vehicles } = await api('vehicles?q=' + encodeURIComponent(q))
        if (id !== serial) return
        results.innerHTML =
          '<p>' +
          count.toLocaleString('he-IL') +
          ' התאמות מתוך ' +
          total.toLocaleString('he-IL') +
          ' רשומות רכב. ' +
          (count > 50 ? 'מוצגות 50 הראשונות. ' : '') +
          'הזיהוי הוא לפי דגם, ללא אישור התאמה של חלק.</p><div class="buttons">' +
          link(
            'https://data.gov.il/datasets/ministry_of_transport/degem-rechev-wltp',
            'משרד התחבורה והבטיחות בדרכים · data.gov.il'
          ) +
          link('https://vpic.nhtsa.dot.gov/api/', 'NHTSA vPIC') +
          '</div>' +
          (vehicles
            .map((v, i) =>
              entry(
                [v.make, v.model || v.code, v.year].join(' '),
                [v.trim, v.body, v.code, v.source === 'il' ? 'ישראל · שנת ייצור' : 'ארה״ב · שנת דגם']
                  .filter(Boolean)
                  .join(' · '),
                '<button class="outline" data-ref="' +
                  i +
                  '">חיפוש חלק' +
                  icon('ChevronLeft') +
                  '</button>'
              )
            )
            .join('') || empty)
        $$('[data-ref]').forEach(
          (b) =>
            (b.onclick = () => {
              const v = vehicles[b.dataset.ref]
              $('[data-group="parts"]').click()
              query.value = [v.make, v.model || v.code, v.year].filter(Boolean).join(' ') + ' '
              query.focus()
              query.scrollIntoView({ block: 'center' })
              show()
            })
        )
        return
      }
      sources ??= await api('sources')
      if (id !== serial) return
      if (group === 'models') {
        const examples = sources.examples.filter((x) =>
          match([x.name, x.category, x.description, x.id].join(' '))
        )
        $('#outside').innerHTML =
          '<h2>דגמים ממקורות חיצוניים</h2><p>לפני ייצור או מכירה יש לבדוק את הרישיון ואת התאמת המידות.</p>' +
          (examples
            .map((x) =>
              entry(
                x.name,
                x.description + ' · ' + x.author + ' · ' + x.formats.join(', '),
                link(x.licenseUrl, x.license) + link(x.url, 'למקור')
              )
            )
            .join('') || empty)
      } else if (group === 'online') {
        results.innerHTML =
          '<p>החיפוש נפתח באתר של כל מאגר. ודאו שרישיון המודל מתיר את השימוש המתוכנן.</p>' +
          sources.models
            .map((x) =>
              entry(
                x.name,
                x.description + ' ' + x.license,
                link(
                  q && x.searchUrl ? x.searchUrl.replace('{query}', encodeURIComponent(q)) : x.url,
                  q && x.searchUrl ? 'חיפוש באתר' : 'פתיחת האתר'
                )
              )
            )
            .join('')
      } else if (group === 'parts') {
        const parts = sources.references.parts.filter((x) => match(JSON.stringify(x)))
        const providers = sources.parts.sources.filter((x) => match(x.name + ' ' + x.notesHe))
        results.innerHTML =
          '<section class="stlSearch"><button class="primary" id="searchSTL">' +
          icon('Search') +
          'חיפוש קובץ או שרטוט לחלק</button><p>הזינו יצרן, דגם, שנתון ושם חלק, או מק״ט. אין להזין מספר רכב או שלדה. מילות החיפוש נשלחות למאגרים חיצוניים.</p><div class="buttons">' +
          ['Honda B16A1', 'Peugeot 205 oil filler neck', 'Enkei RPF1 center cap']
            .map((q) => '<button class="outline" data-topic="' + q + '">' + q + '</button>')
            .join('') +
          '</div></section>' +
          '<h2>דוגמאות מזוהות לפי מק״ט</h2><p>דוגמאות למחקר בלבד. אין כאן קבצי ייצור מאומתים. חלקי בטיחות דורשים בדיקה מקצועית.</p>' +
          (parts
            .map((x, i) => {
              const source = sources.parts.sources.find((s) => s.id === x.sourceId)
              const dims = x.dimensionsMm
              return entry(
                [x.vehicle.make, x.vehicle.model, x.vehicle.generation, x.nameHe]
                  .filter(Boolean)
                  .join(' · '),
                [
                  x.originalOeNumber,
                  x.reissueOeNumber,
                  x.noteHe,
                  dims
                    ? 'מידות התחליף במ״מ לפי הספק בלבד. קוטר ראש ' +
                      dims.headDiameter +
                      ', אורך גבעול ' +
                      dims.stemLength +
                      ', חור ' +
                      dims.holeSize
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
                link(source.url, 'למקור') +
                  '<button class="outline" data-part="' +
                  i +
                  '">בקשת מדידה</button>'
              )
            })
            .join('') || empty) +
          '<h2>ספקים ומאגרי מידע</h2>' +
          providers.map((s) => entry(s.name, s.notesHe, link(s.url, 'לאתר'))).join('')
        $('#searchSTL').onclick = () => lookup()
        for (const button of $$('[data-topic]'))
          button.onclick = () => {
            query.value = button.dataset.topic
            lookup()
          }
        $$('[data-part]').forEach(
          (b) =>
            (b.onclick = () => {
              const part = parts[b.dataset.part]
              requestPart(part.originalOeNumber + ' ' + part.nameHe)
            })
        )
      }
    } catch (e) {
      if (id === serial) results.textContent = e.message
    }
  }
  function lookup() {
    const q = query.value.trim()
    if (!q) return query.focus()
    window.dispatchEvent(new CustomEvent('studio-search', { detail: q }))
  }
  query.onkeydown = (e) => {
    if (['stl', 'parts'].includes(group) && e.key === 'Enter') {
      e.preventDefault()
      lookup()
    }
  }
  function requestPart(text) {
    navigate('studio')
    $('#idea').value = 'בדיקת חלק עבור ' + text + ' — '
    $('#idea').focus()
  }
  $$('[data-group]').forEach(
    (b) =>
      (b.onclick = () => {
        clearTimeout(timer)
        $$('[data-group]').forEach((t) => t.classList.toggle('selected', t === b))
        group = b.dataset.group
        query.value = ''
        query.placeholder = placeholders[group]
        results.replaceChildren()
        show()
      })
  )
  query.oninput = () => {
    clearTimeout(timer)
    // Immediately retire stale vehicle buttons, including in-flight results.
    // Otherwise a rapid selection can start a parts lookup for the previous car.
    if (group === 'vehicles') {
      ++serial
      results.textContent = 'מחפש כלי רכב…'
    }
    timer = setTimeout(show, 180)
  }
  return { show }
}
