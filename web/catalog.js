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
    stl: 'איזה דגם לחפש? למשל בנצ׳י או מגדלור',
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
            'חיפוש STL בסטודיו</button><div class="buttons">' +
            ['3DBenchy', 'אגרטל', 'פרש שחמט', 'Moon', 'מעמד לטלפון']
              .map((name) => '<button class="outline" data-topic="' + name + '">' + name + '</button>')
              .join('') +
            '</div><p>Genie מחפש במאגרים פתוחים, בודק את הקבצים ומציג אותם לפי ההתאמה לבקשה. אם אין דגם מתאים, אפשר לבחור תמונות להמשך העיצוב.</p><p>לחיפוש נשלחות מילות נושא למאגרים חיצוניים. בדקו את הרישיון והמידות לפני הדפסה או מכירה.</p></section>'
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
                  '">בקשת חלק' +
                  icon('ChevronLeft') +
                  '</button>'
              )
            )
            .join('') || empty)
        $$('[data-ref]').forEach(
          (b) =>
            (b.onclick = () => {
              const v = vehicles[b.dataset.ref]
              requestPart([v.make, v.model, v.year, v.code, v.trim].filter(Boolean).join(' '))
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
    if (group === 'stl' && e.key === 'Enter') {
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
    timer = setTimeout(show, 180)
  }
  return { show }
}
