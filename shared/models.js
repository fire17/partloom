// Every length is in mm. Z is up. Each parameter tuple is [label, min, max, default, unit].
const diameter = (v, min = 30) => ['קוטר חיצוני', min, 256, v, 'mm']
const height = (v, min = 5) => ['גובה', min, 256, v, 'mm']
const twist = (v) => ['זווית פיתול', -150, 150, v, '°']
const ribs = (v) => ['מספר צלעות', 6, 36, v, '']
export const colors = ['#ff803c', '#e8e5db', '#63656e', '#8d84ed', '#52b4ed', '#52c7a6', '#eb648b']
export const models = [
  {
    id: 'vase',
    name: 'אגרטל ספירלי',
    category: 'בית',
    color: 0,
    match: /אגרטל|ואזה|(?:^|\s)כד(?:\s|$)|vase/i,
    params: { h: height(148, 80), d: diameter(106, 54), twist: twist(82), ribs: ribs(20) },
  },
  {
    id: 'gear',
    name: 'גלגל שיניים',
    category: 'מכניקה',
    color: 3,
    match: /שינ[יי]*ם|gear|גלגל/i,
    params: {
      d: diameter(70, 26),
      h: height(14, 3),
      hole: ['קוטר חור', 3, 50, 16, 'mm'],
      teeth: ['מספר שיניים', 8, 36, 16, ''],
    },
  },
  {
    id: 'pot',
    name: 'עציץ מחורץ',
    category: 'גינה',
    color: 5,
    match: /עציץ|שתיל|צמח|planter|pot/i,
    params: { h: height(86, 30), d: diameter(108, 35), ribs: ribs(26), twist: twist(0) },
  },
  {
    id: 'pawn',
    name: 'חייל שחמט',
    category: 'משחקים',
    color: 1,
    match: /שחמט|חייל|בובה|pawn|chess|figurine/i,
    params: { h: height(68, 30), d: diameter(38, 20) },
  },
  {
    id: 'adapter',
    name: 'מתאם צינור',
    category: 'מכניקה',
    color: 4,
    match: /צינור|מתאם|pipe|adapter|tube/i,
    params: {
      d: diameter(54, 18),
      h: height(62, 25),
      neck: ['קוטר עליון', 12, 156, 34, 'mm'],
      wall: ['עובי דופן', 1, 5, 3, 'mm'],
    },
  },
  {
    id: 'dish',
    name: 'קערת פרח',
    category: 'בית',
    color: 6,
    match: /קער|צלחת|bowl|dish/i,
    params: { d: diameter(130, 45), h: height(54, 20), ribs: ribs(10), twist: twist(26) },
  },
  {
    id: 'test',
    name: 'דיסק בדיקה',
    category: 'בדיקה',
    color: 0,
    match: /דיסק|טבעת|שייבה|\b(?:test|washer|ring)\b/i,
    params: { d: diameter(20, 8), h: ['גובה', 1, 50, 3, 'mm'], hole: ['קוטר חור', 2, 70, 5, 'mm'] },
  },
  {
    id: 'cap',
    name: 'כיסוי עגול',
    category: 'רכב',
    color: 2,
    match: /מכסה|כיסוי|פקק|cap|cover/i,
    params: { d: diameter(32, 14), h: height(12, 4), wall: ['עובי דופן', 1, 5, 2, 'mm'] },
  },
  {
    id: 'cube',
    name: 'קוביית כיול',
    category: 'בדיקה',
    color: 5,
    match: /קובי|מלבן|תיבה|cube|box/i,
    params: { w: ['רוחב', 2, 256, 20, 'mm'], l: ['אורך', 2, 256, 20, 'mm'], h: height(20, 2) },
  },
]
export const modelById = (id) => models.find((m) => m.id === id)
export const defaults = (m) => Object.fromEntries(Object.entries(m.params).map(([k, v]) => [k, v[3]]))
export function checkParams(m, p) {
  if (!m || !p) throw Error('דגם חסר')
  if (Object.keys(p).some((k) => !Object.hasOwn(m.params, k))) throw Error('פרמטר לא מוכר')
  for (const [k, [label, min, max, , unit]] of Object.entries(m.params)) {
    const factor = unit === 'mm' ? 100 : 1
    if (
      !Number.isFinite(p[k]) ||
      p[k] < min ||
      p[k] > max ||
      Math.abs(p[k] * factor - Math.round(p[k] * factor)) > 1e-7
    )
      throw Error(label + ' מחוץ לטווח')
  }
  if (p.hole && p.hole > p.d * (m.id === 'gear' ? 0.55 : 1) - 3)
    throw Error('החור גדול מדי ביחס לקוטר החיצוני')
  if (p.neck && p.neck > p.d) throw Error('הקוטר העליון גדול מהקוטר החיצוני')
  if (m.id === 'cap' && p.wall >= p.h - 1) throw Error('הגובה קטן מדי לעובי הדופן')
}
// Local parser deliberately leaves ambiguous requests in the shared inbox.
export function interpret(text) {
  if (/בדיקת חלק עבור|מק[״"]?ט|בדיקת התאמה|שלדה/.test(text)) return null
  const m = models.find((m) => m.match.test(text))
  if (!m || /בלמ|הגה|airbag|כרית אוויר|brake|מתלה|דלק|seatbelt/i.test(text)) return null
  const p = defaults(m)
  const fields = {
    h: 'גובה|גבוה|height',
    hole: 'חור|hole',
    neck: 'קוטר עליון|neck',
    d: 'קוטר(?: חיצוני)?|diameter',
    twist: 'פיתול|סיבוב|twist',
    ribs: 'צלעות|קפלים|ribs',
    teeth: 'שיניים|teeth',
    wall: 'דופן|wall',
    w: 'רוחב|width',
    l: 'אורך|length',
  }
  let rest = text
  for (const [k, words] of Object.entries(fields)) {
    if (!(k in p)) continue
    const hit = rest.match(
      new RegExp('(?:' + words + ')\\s*(?:של|=|:)?\\s*(-?\\d+(?:[.,]\\d+)?)\\s*(ס["״]?מ|cm)?', 'i')
    )
    if (hit) {
      p[k] = Number(hit[1].replace(',', '.')) * (hit[2] ? 10 : 1)
      rest = rest.replace(hit[0], '')
    }
  }
  try {
    checkParams(m, p)
  } catch {
    return null
  }
  const color = [
    /כתום|orange/i,
    /לבן|white/i,
    /אפור|gray/i,
    /סגול|purple/i,
    /כחול|blue/i,
    /ירוק|green/i,
    /ורוד|pink/i,
  ].findIndex((x) => x.test(text))
  return { id: m.id, p, color: color < 0 ? m.color : color }
}
