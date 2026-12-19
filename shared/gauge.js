// Each station samples the same rounded remote with a different XY offset.
// A 0.35 mm entry bevel on each face leaves a 2.5 mm straight measuring land.
export const gauge = {
  title: 'מד התאמה לשלט · שלושה מרווחים',
  operations: [
    {
      label: 'מידות השלט ומסגרת עם שיפוע בשני הצדדים',
      code: `// מדדו רוחב, עובי ורדיוס באותו חתך של השלט. כל המידות במ״מ
const W = param('width', 43, 24, 75, 0.1)
const T = param('thickness', 17, 11, 34, 0.1)
const R = param('cornerRadius', 3.5, 0.5, 5, 0.1)
// המרווח לכל צד גדל במדרגה אחת לכל חריץ נוסף
const gap = param('firstGap', 0.15, 0, 0.6, 0.05)
const step = param('gapStep', 0.15, 0.05, 0.4, 0.05)
const H = 3.2, bevel = 0.35
const slots = [gap, gap + step, gap + 2 * step]
const pitch = T + 2 * slots[1] + 3.2
const X = 2 * pitch + T + 2 * slots[2] + 7.2
const Y = W + 2 * slots[2] + 7.2

// Rounded rectangle, with a true parallel offset at every corner.
function rounded(w, d, r, levels) {
  const cx = w / 2 - r, cy = d / 2 - r
  const signs = [[1,1], [-1,1], [-1,-1], [1,-1]]
  return { shape: 'rings', rows: levels.map(([z, offset]) =>
    signs.flatMap(([sx, sy], i) => sample(20, t => {
      const a = (i + t) * PI / 2
      return [sx * cx + (r + offset) * cos(a), sy * cy + (r + offset) * sin(a), z]
    }))
  )}
}
add(rounded(X, Y, 4.2, [
  [0, -bevel], [bevel, 0], [H - bevel, 0], [H, -bevel]
]))`,
    },
    {
      label: 'סימון כל פתח בחריץ אחד, שניים או שלושה',
      code: `const notchDepth = 1.3
for (let i = 0; i < 3; i++) {
  for (let j = 0; j <= i; j++) {
    const x = (i - 1) * pitch + (j - i / 2) * 4.2
    cut(box(2.5, 2 * notchDepth, H + 3, 0.85), [x, -Y / 2, H / 2])
  }
}
detail('חריצי זיהוי במישוש', 0, 38, 1.25, 0, 0.23 * Y / max(X, 0.62 * Y))
detail('פינות הפתח ושפת הכניסה', 0, 79, 2.9, 0, 0.35 * Y / max(X, Y))`,
    },
    {
      label: 'שלושה פתחים מדורגים ובדיקת מרווחים במילימטרים',
      code: `const mm = value => round(value * 10000) / 10000
for (const [i, c] of slots.entries()) {
  const x = (i - 1) * pitch
  cut(rounded(T, W, R, [
    [-1.5, c + bevel], [0, c + bevel], [bevel, c],
    [H - bevel, c], [H, c + bevel], [H + 1.5, c + bevel]
  ]), [x, 0, 0])
  const name = (i + 1) + ' · ' + mm(c) + ' מ״מ לכל צד'
  probe('מעבר ' + name, [x, 0, -1], [x, 0, H + 1], 0)
  const endWall = Y - W - 2 * c - (i === 1 ? 0 : notchDepth)
  probe('שוליים ' + name, [x + 0.2, -Y, H / 2], [x + 0.2, Y, H / 2], mm(endWall), 0.02)
}
probe('עובי המסגרת', [pitch / 2, 0, -1], [pitch / 2, 0, H + 1], H, 0.02)
probe('סך הדפנות לרוחב', [-X, 0, H / 2], [X, 0, H / 2], mm(X - 3 * (T + 2 * (gap + step))), 0.02)`,
    },
  ],
  reply:
    'מדדו את רוחב השלט, עוביו ורדיוס הפינות באותו חתך. הדפיסו שטוח בגודל 100% ובדקו ללא לחץ. חריץ אחד מסמן את המרווח הראשון לכל צד (firstGap), וכל חריץ נוסף מוסיף מדרגה (gapStep). הבדיקה מתייחסת לחתך הזה בלבד. גב קמור או שינוי בעובי לאורך השלט דורשים בדיקה נוספת.',
}
