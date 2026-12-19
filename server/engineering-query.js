import known from '../research/parts/examples.json' with { type: 'json' }

// A number in a conversation is not in itself a part number. Match the
// cross-reference list locally or require an explicitly labelled part code.
export function partNumber(text) {
  const match =
    text.match(
      /(?:^|\s)(?:(oem|oe|part number|part no\.?|מק[״"׳']?ט|מספר חלק)\s*[:#-]?\s*)?([a-z0-9]{2,7}(?:-[a-z0-9]{2,7}){1,3}|[a-z0-9]{7,15})(?=\s|[.,!?]|$)/gi
    ) || []
  for (const piece of match) {
    const value = piece.trim().toUpperCase()
    const code = value.replace(/^(OEM|OE|PART NUMBER|PART NO\.?|מק[״"׳']?ט|מספר חלק)\s*[:#-]?\s*/, '')
    const compact = code.replaceAll('-', '')
    if (!/\d/.test(code) || compact.length < 6 || compact.length > 15) continue
    const reference = known.parts.find((x) =>
      [x.originalOeNumber, x.reissueOeNumber].some((y) => y && y.replaceAll('-', '') === compact)
    )
    if (reference) return { code: reference.originalOeNumber, reference, piece }
    if (
      code !== value &&
      (/^[0-9]{5}-[0-9A-Z]{5}$/.test(code) || (/[A-Z]/.test(code) && /\d.*\d/.test(code)))
    )
      return { code, piece }
  }
}
const technical =
  /\b(?:engine|v[468]|v1[02]|motor|car|automotive|vehicle|piston|crankshaft|camshaft|cylinder head|connecting rod|turbocharger|wheel|gearbox|bearing|alternator|radiator|manifold|gasket|sprocket|bolt|pulley|screw|washer|bracket|flange|bushing|coupling|solenoid|actuator|stepper|gear|servo|axle|carburetor|intake|clutch|fender|bumper|grille|headlight|dashboard|cup ?holder|oem|ford|tesla|enkei|toyota|mazda|miata|bmw|honda|mercedes|vw|volkswagen|golf|kia|subaru|nissan|suzuki|daihatsu|skoda|hyundai|peugeot|renault|citroen|seat|audi|porsche|lexus|volvo|dodge|chevrolet|jeep|fiat|mitsubishi|mini cooper|land rover)\b/i
const cad = /\b(?:cad|steps?|stp|igs|iges|solidworks|freecad)\b|קאד|סולידוורקס/i
const drawing =
  /\b(?:blueprints?|schematics?|(?:technical |engineering |dimensioned |assembly )?drawings?|exploded (?:view|diagram)|diagrams?|dxf|dwg)\b|שרטוט|סרטוט|תרשים|בלו ?פרינט|מבט מפורק/i
export function preferences(text, query) {
  const drawings = drawing.test(text)
  const files = cad.test(text) || /\bstls?\b|קבצי תלת|קובץ תלת|קובץ דגם/i.test(text)
  const hardware =
    technical.test(query + ' ' + text) || /מנוע|רכב|חלקי חילוף|בוכנה|מיסב|גל ארכובה|מק[״"]ט/.test(text)
  const drawingsOnly =
    drawings && (!files || /only (?:technical )?(?:blueprints?|drawings?)|שרטוטים בלבד/i.test(text))
  const cadOnly =
    (cad.test(text) && /(?:without|no|not|exclude|בלי|ללא)\s+(?:an?\s+)?stls?\b/i.test(text)) ||
    /\b(?:only (?:cad|step|iges)|(?:cad|step|iges) only)\b|(?:רק (?:קובץ )?(?:cad|step|iges)|(?:cad|step|iges) בלבד)/i.test(
      text
    )
  return {
    engineering: hardware || drawings || cad.test(text),
    drawings,
    drawingsOnly,
    cadOnly,
    preferCAD: cad.test(text) && (!/\bstl\b/i.test(text) || cadOnly),
  }
}
const names = [
  [
    /^(?:(?:full|complete|assembled|car|automotive|combustion|internal combustion) )?engine(?: assembly)?$|^מנוע(?: של רכב| לרכב| רכב| בעירה פנימית| שלם| מכונית)?$/i,
    'engine',
  ],
  [/^מנוע קיטור$/, 'steam engine'],
  [/^מנוע (?:כוכבי|רדיאלי)$/, 'radial engine'],
  [/^מנוע חשמלי$/, 'electric motor'],
  [/^מנוע צעד$/, 'stepper motor'],
  [/^(?:בלוק מנוע|בלוק המנוע|מנוע בלוק)$/, 'engine block'],
  [/^ראש מנוע$/, 'cylinder head'],
  [/^בוכנ(?:ה|ת מנוע|ות)$/, 'piston'],
  [/^גל ארכובה$/, 'crankshaft'],
  [/^טלטל$/, 'connecting rod'],
  [/^מיסב(?: כדורי)?$/, 'bearing'],
  [/^מסנן שמן$/, 'oil filter'],
  [/^אגן שמן$/, 'oil pan'],
  [/^מכסה (?:מרכזי |מרכז )?(?:ל)?גלגל$/, 'wheel center cap'],
]
export function mechanicalTopic(text) {
  const clean = text
    .trim()
    .replace(/[.!?,:]+$/, '')
    .replace(/(?:without|no|not|exclude|בלי|ללא)\s+(?:an?\s+)?stls?\b/gi, ' ')
    .replace(/[,;]|\bonly\b|בלבד/g, ' ')
    .replace(
      /\b(?:stls?|steps?|stp|cad|iges|igs|3d|blueprints?|technical drawings?|engineering drawings?|drawings?|schematics?|files?|models?|of|for|an?|the|existing|original|please|search|find|look up|download|get|me|show|online|i need|i want)\b/gi,
      ' '
    )
    .replace(
      /(?:^|\s)(?:תחפש|חפש|תמצא|מצא|תביא|לי|את|של|קובץ|קבצי|קבצים|מודל|דגם|בבקשה|להדפסה|שרטוטים|שרטוט|תרשים|בלופרינט|באינטרנט|ברשת|אני|צריך|רוצה|מקורי|להורדה)(?=\s|$)/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()
  const bearing = clean.match(/^(?:מיסב(?: כדורי)?|(?:ball )?bearing) (\d{3,5}(?:-2RS)?)$/i)
  if (bearing) return 'bearing ' + bearing[1]
  const type = clean.match(/(?:^|\s)(V[468]|V10|V12)(?:$|\s)/i)?.[1]
  const term = type ? clean.replace(type, '').trim() : clean
  let query = names.find(([r]) => r.test(term))?.[1] || ''
  if (/^(?:car|automotive|מנוע(?: של רכב| לרכב| רכב| מכונית))/i.test(term) && query === 'engine')
    query = 'car engine'
  if (
    !query &&
    /^(?:engine block|crankshaft|connecting rod|piston|engine piston|oil pan|bearing|wheel center cap|radial engine|steam engine|electric motor|piston pin|camshaft|engine mount|cylinder head)$/i.test(
      term
    )
  )
    query = term.toLowerCase()
  if (type && !term) query = 'engine'
  return query && (type ? type.toUpperCase() + ' ' : '') + query
}
