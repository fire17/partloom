// Each entry is a standalone Partloom program. Dimensions are in millimeters.
const lamp = {
  title: 'עששית עלי כותרת',
  operations: [
    {
      label: 'מעטפת מדורגת של עלי כותרת',
      code: `const H = param('height', 132, 110, 165, 1)
const R = param('radius', 44, 38, 54, 0.5)
const wall = param('wall', 2.1, 1.8, 3, 0.1)
const petals = param('petals', 14, 12, 16, 1)
const twist = rad(param('twist', 24, -32, 32, 1))
const profile = (t) =>
  R * (0.66 + 0.39 * sin(PI * t) - 0.28 * exp(-(((t - 0.87) / 0.17) ** 2)))
function radius(t, a) {
  const u = petals * (a - twist * t)
  const fade = max(0, min(1, 10 * (t - 0.065), 10 * (0.925 - t)))
  return profile(t) - 1.65 * fade * cos(u)
}
add(vessel(H, radius, wall, 3.2, 56, 144))`,
    },
    {
      label: 'חלונות מחודדים לאורך נתיב פיתול',
      code: `const width = param('aperture', 0.5, 0.35, 0.52, 0.01)
const pitch = H * 0.112
for (let j = 0; j < 6; j++) {
  const t = 0.18 + 0.112 * j
  const r = profile(t)
  const q = pitch * 0.67
  const w = (width * PI * (r - 2)) / petals
  const edge = bezier(
    [0, -q],
    [1.25 * w, -q * 0.22],
    [1.25 * w, q * 0.22],
    [0, q],
    10,
  )
  const leaf = extrude(
    [
      ...edge,
      ...edge
        .slice(1, -1)
        .reverse()
        .map(([x, y]) => [-x, y]),
    ],
    30,
  )
  ring(petals, (angle) => {
    const a = angle + (PI * (j % 2)) / petals + twist * t
    cut(
      leaf,
      [(r + 15) * cos(a), (r + 15) * sin(a), H * t],
      [90, 0, (a * 180) / PI - 90],
    )
  })
}`,
    },
    {
      label: 'שפת כתר וטבעות בבסיס',
      code: `function bead(t, size) {
  const r = profile(t)
  const section = ring(12, (a) => [
    r + 0.15 + size * cos(a),
    H * t + size * sin(a),
  ])
  add(revolve(section, 112))
}
bead(0.014, 1.45)
bead(0.04, 1.05)
bead(0.95, 1.3)
bead(0.985, 1.6)
probe("Floor", [0, 0, -5], [0, 0, H+5], 3.2)
detail("Apertures", 10, 7, 2.35)
detail("Crown", 36, 52, 1.9, 0, -0.21)`,
    },
  ],
  reply: 'עששית נוי עם פתחים בצורת עלים. מיועדת לנר לד קר בלבד.',
}

const tug = {
  title: 'גוררת נמל קלאסית',
  operations: [
    {
      label: 'מידות הגוררת וקנה המידה',
      code: `detail("Wheelhouse", -32, 19, 2.4, 0, -0.05)
detail("Deck and rigging", 138, 36, 1.85)
const S = param('length', 124, 100, 160, 1) / 123.45
const windowR = param('portRadius', 2.55, 2, 2.9, 0.05)
const bridgeH = param('bridgeHeight', 15, 12, 18, 0.5)
const stackH = param('stackHeight', 27, 22, 35, 0.5)
const tires = param('fenders', 3, 2, 4, 1)
const scaled = (p) => p.map((v) => v * S)
const sides = [-1, 1]
function resize(shape) {
  const out = { ...shape }
  if (out.size) out.size = scaled(out.size)
  if (out.radius) out.radius *= S
  if (out.points) out.points = out.points.map(scaled)
  if (out.height) out.height *= S
  if (out.rows) out.rows = out.rows.map((row) => row.map(scaled))
  return out
}
const put = (part, p = [0, 0, 0], rot) => add(resize(part), scaled(p), rot)
const bore = (part, p = [0, 0, 0], rot) => cut(resize(part), scaled(p), rot)
const pin = (r, h, n = 24) => cylinder(r, h, r, n)
const hoop = (r, t, n = 32) =>
  revolve(
    ring(10, (a) => [r + t * cos(a), t * sin(a)]),
    n,
  )`,
    },
    {
      label: 'גוף מתרחב, סיפון ושפה בקו חרטום עולה',
      code: `const freeboard = (u) => 4 + 8 * max(u, 0) ** 3 + 1.5 * max(-u, 0) ** 4
function frame(a, floor, inset, lip = 0, keel = 0) {
  const u = cos(a)
  const x = u * (60 - inset * 1.5 - 12 * keel) - 5 * keel
  const y =
    sin(a) * (25 - inset - 9 * keel) * (1 + 0.43 * u * u) * (1 - 0.16 * u)
  return [x, y, floor + lip * freeboard(u)]
}
const sections = [
  ...spline(
    [
      [0, 0, 0, 1],
      [4, 0, 0, 0.77],
      [11, 0, 0, 0.42],
      [17, 0, 0, 0.18],
      [21, 0, 0, 0.04],
    ],
    3,
  ),
  [22, 0],
  [23, -1.15],
  [24.6, -1.15],
  [25.2, 0],
  [25, 0, 0.76],
  [25, -0.45, 0.92],
  [25, -0.45, 1],
  [25, 2.1, 1],
  [25, 2.1, 0.86],
  [25, 1.7, 0.75],
  [25, 1.7],
]
put({
  shape: 'rings',
  rows: sections.map((s) => ring(144, (a) => frame(a, ...s))),
})`,
    },
    {
      label: 'חריצים עדינים בין לוחות הסיפון',
      code: `for (let i = -6; i <= 6; i++) {
  const y = i * 3.35
  const x = 56.8 * sqrt(1 - (y / 23.6) ** 2)
  bore(box(2 * x, 0.7, 0.92), [0, y, 25.04])
}`,
    },
    {
      label: 'בתי הסיפון, סף דלת וקרניז מעוגל',
      code: `const cabin = (w, d, h, r, x, z) => put(box(w, d, h, r), [x, 0, z])
cabin(57, 29, 2.6, 5, -1, 26)
cabin(55, 27, 16.2, 4, -1, 33.4)
cabin(57, 29, 1.7, 4, -1, 41)
cabin(58.5, 30.5, 1.4, 4.5, -1, 42.2)
bore(box(51, 23, 14, 2.8), [-1, 0, 33.4])
const cross = [90, 0, 0]
const along = [0, 90, 0]
bore(box(8, 35, 8), [-3, 0, 31])
bore(pin(4, 35, 36), [-3, 0, 35], cross)`,
    },
    {
      label: 'אשנבים דו־צדדיים עם מסגרות עגולות',
      code: `const ports = [-19, -11, 6, 15]
const rim = hoop(windowR + 0.38, 0.64, 28)
for (const x of ports) {
  for (const s of sides) put(rim, [x, s * 13.54, 34.6], cross)
}
for (const x of ports) bore(pin(windowR, 34, 28), [x, 0, 34.6], cross)
for (const x of [-28.5, 26.5]) put(hoop(3.85, 0.8), [x, 0, 34.5], along)
bore(pin(3.35, 63, 32), [-1, 0, 34.5], along)`,
    },
    {
      label: 'גשר פיקוד עם חלונות היקפיים וגג דו־שכבתי',
      code: `const roof = 42 + bridgeH
const high = (x, y, h, r, z) => cabin(x, y, h, r, 13, z)
high(24, 24, bridgeH + 0.5, 4, 42 + bridgeH / 2)
high(25, 25, 1.6, 4.3, 45.5)
high(28, 28, 1.6, 5, roof)
high(26, 26, 1.4, 4.5, roof + 1.1)
const winH = bridgeH - 7.4
const winZ = 46.5 + winH / 2
bore(box(20.4, 20.4, bridgeH - 2.8, 2.8), [13, 0, 41.3 + bridgeH / 2])
for (const x of [-1, 0, 1]) {
  const opening = box(5.2, winH, 29, 1.2)
  bore(opening, [13 + 6.7 * x, 0, winZ], cross)
  bore(opening, [13, 6.7 * x, winZ], [90, 0, 90])
}`,
    },
    {
      label: 'ארובה חלולה עם כרכובים וטבעות הידוק',
      code: `const stack = [
  [0, 0],
  [8, 0],
  [8, 2.1],
  [7.3, 2.8],
  [6.7, 2.8],
  [6.7, 4],
  [6.1, 4.7],
  [5.5, stackH - 6],
  [6, stackH - 5.4],
  [6, stackH - 4.2],
  [5.45, stackH - 4.2],
  [5.45, stackH - 2.5],
  [6.4, stackH - 1.5],
  [6.4, stackH],
  [4, stackH],
  [4, stackH - 10],
  [0, stackH - 10],
]
put(revolve(stack, 60), [-10, 0, 41.2], [0, -7, 0])`,
    },
    {
      label: 'מגיני צמיגים מחורצים וחבלי קשירה',
      code: `const tire = revolve(
  [
    [3.3, -1.1],
    [4.1, -1.85],
    [5.6, -1.85],
    [6.35, -1.1],
    [6.35, -0.45],
    [5.97, -0.35],
    [5.97, 0.35],
    [6.35, 0.45],
    [6.35, 1.1],
    [5.6, 1.85],
    [4.1, 1.85],
    [3.3, 1.1],
  ],
  36,
)
function edge(u, side, z, inset) {
  return frame(side * Math.acos(u), z, inset)
}
for (const s of sides) {
  sample(tires - 1, (t) => {
    const u = mix(-0.56, 0.48, t)
    const y = (k) => edge(k, s, 0, 0)[1]
    const yaw = atan2(y(u + 0.01) - y(u - 0.01), 1.2)
    const along = (r, z) => [
      60 * u - s * r * sin(yaw),
      y(u) + s * r * cos(yaw),
      z,
    ]
    put(tire, along(1.85, 19.4), [90, 0, (yaw * 180) / PI])
    put(sweep([along(-6.3, 10.1), along(1.6, 14.6)], 1.5, 16))
    const rope = bezier(
      along(-0.8, 28.4),
      along(4, 28.4),
      along(5.2, 25),
      along(3, 23.4),
      10,
    )
    put(sweep(rope, 0.86, 10))
  })
}`,
    },
    {
      label: 'כננת ירכתיים, סליל כבל וזוגות זקפים',
      code: `put(box(15, 20, 2, 2), [-40, 0, 25.7])
for (const s of sides) {
  put(box(9, 2, 7, 0.8), [-40, s * 8.2, 29.8])
  put(pin(4.4, 2.1, 30), [-40, s * 8.2, 33.1], cross)
  put(pin(6.1, 1.5, 36), [-40, s * 6.05, 33.1], cross)
}
put(pin(1.85, 21), [-40, 0, 33.1], cross)
put(pin(4, 11.1, 30), [-40, 0, 33.1], cross)
for (let i = -3; i <= 3; i++) {
  put(hoop(4.1, 0.7, 24), [-40, i * 1.46, 33.1], cross)
}
put(box(9, 22, 1.6, 2), [41, 0, 25.6])
const bitt = revolve(
  [
    [0, 0],
    [3.5, 0],
    [3.5, 1.3],
    [2.15, 2.1],
    [2.15, 6.8],
    [3.25, 7.4],
    [3.25, 8.7],
    [0, 8.7],
  ],
  32,
)
for (const s of sides) put(bitt, [41, s * 6.6, 26])
bore(pin(2, 52), [48, 0, 28.4], cross)`,
    },
    {
      label: 'מעקות קשת ועמודי תמיכה',
      code: `for (const s of sides) {
  for (const [a, b] of [
    [-0.89, -0.59],
    [0.49, 0.73],
  ]) {
    const top = (u) => edge(u, s, 35 + 8 * max(0, u) ** 3, 0.82)
    put(
      sweep(
        sample(12, (t) => top(mix(a, b, t))),
        0.85,
        12,
      ),
    )
    sample(2, (t) => {
      const [x, y, z] = top(mix(a, b, t))
      put(pin(0.84, 7.6, 14), [x, y, z - 3.6])
    })
  }
}`,
    },
    {
      label: 'פתחי מנוע ומפוחי אוורור מעוקלים',
      code: `put(box(8, 14, 1.8, 1.4), [-23, 0, 43.4])
for (let j = -3; j <= 3; j++)
  put(box(6, 1, 1.5), [-23, 1.72 * j, 44.65], [28, 0, 0])
for (const s of sides) {
  const vent = bezier(
    [-18.8, s * 10, 42.2],
    [-18.8, s * 10, 49],
    [-18.8, s * 10, 50],
    [-22.5, s * 10, 50],
    14,
  )
  put(sweep(vent, (t) => 1.65 + 1.1 * t ** 5, 24))
}
for (const s of sides) bore(pin(1.45, 4.6), [-22.6, s * 10, 50], along)`,
    },
    {
      label: 'סולמות סיפון משני צדי הגשר',
      code: `for (const s of sides) {
  for (const x of [19.85, 23.75])
    put(pin(0.76, 14.2, 14), [x, s * 13.7, 33.6])
  for (let i = 0; i < 5; i++)
    put(pin(0.66, 4.3, 14), [21.8, s * 14.16, 28.5 + 2.7 * i], along)
}`,
    },
    {
      label: 'תורן ניווט, פנס חיפוש וצופר',
      code: `const mast = revolve(
  [
    [0, 0],
    [3.2, 0],
    [3.2, 2.6],
    [1.7, 3.4],
    [1.05, 13.6],
    [1.8, 14.1],
    [1.8, 16.8],
    [1.1, 17.6],
    [0, 17.6],
  ],
  28,
)
put(mast, [9, 0, roof + 1.3])
put(pin(0.9, 14, 16), [9, 0, roof + 12], cross)
for (const s of sides) {
  put(pin(1.35, 2.8, 18), [9, s * 6.5, roof + 12.7], along)
  put(
    sweep(
      [
        [9, 0, roof + 5],
        [9, s * 6.4, roof + 12],
      ],
      0.73,
      12,
    ),
  )
}
put(box(4, 4, 4, 0.7), [19, -6, roof + 3.4])
put(pin(3.05, 4.8, 32), [19, -6, roof + 6.3], along)
put(hoop(2.8, 0.67, 28), [21.35, -6, roof + 6.3], along)
bore(pin(2.12, 2.4, 28), [21.4, -6, roof + 6.3], along)
put(pin(1.28, 4.2), [17, 6, roof + 3.5])
put(
  revolve(
    [
      [0, -4],
      [1.5, -4],
      [1.5, 0],
      [2.7, 3.9],
      [2.7, 4.6],
      [1.7, 4.6],
      [0.85, 1.5],
      [0, 1.5],
    ],
    28,
  ),
  [18, 6, roof + 5.8],
  along,
)`,
    },
  ],
  reply:
    'דגם תצוגה של גוררת עם אשנבים פתוחים, צמיגי מגן וארובה חלולה. הניחו את תחתית הגוף על משטח ההדפסה ובדקו תמיכות מתחת לגשר ולמגינים.',
}

const vase = {
  title: 'אגרטל שושנת הים',
  operations: [
    {
      label: 'גובה, רוחב, דופן ומספר עלי הכותרת',
      code: `const H = param('height', 155, 135, 195, 1)
const R = param('radius', 47, 40, 53, 0.5)
const wall = param('wall', 2.4, 2.2, 4, 0.1)
const petals = param('petals', 7, 5, 9, 1)
const twist = rad(param('twist', 70, -90, 90, 1))
const depth = param('relief', 5, 3, 6, 0.1)
const wave = param('wave', 7, 2, 9, 0.25)`,
    },
    {
      label: 'עקומת הבטן, המותן והכתר',
      code: `const bell = (x, c, w) => exp(-(((x - c) / w) ** 2))
function profile(t) {
  return (
    R *
    (0.54 +
      0.43 * bell(t, 0.25, 0.235) -
      0.24 * bell(t, 0.69, 0.19) +
      0.29 * t * t)
  )
}
function row(t, offset) {
  const sides = petals * 2 * floor(100 / petals)
  return ring(sides, (b) => {
    const a = b + (twist * (1 - cos(PI * t))) / 2
    const u = petals * b
    const flare = max(0, (t - 0.5) * 2) ** 3
    const fold = 0.74 * cos(u) + 0.2 * cos(2 * u) + 0.1 * cos(3 * u)
    const spine = 0.5 - 0.5 * cos(u)
    const veins = 1.1 * spine * cos(4 * u) * sin(PI * t)
    const r =
      profile(t) +
      depth * fold * (0.42 + sin(PI * t) + flare) +
      veins -
      offset
    const z = t * (H - wave) + wave * flare * cos(u)
    const sway = R * 0.12 * sin(PI * t) ** 2 * sin(1.8 * PI * t)
    return [r * cos(a) + sway, r * sin(a), z]
  })
}`,
    },
    {
      label: 'חיבור השפה לדופן פנימית ובסיס בעובי 4 מ״מ',
      code: `const outer = sample(90, (t) => row(t, 0))
const inner = sample(90, (t) => row(mix(1, 4 / (H - wave), t), wall))
add({ shape: 'rings', rows: [...outer, ...inner] })`,
    },
  ],
  reply: 'אגרטל עם פתח גלי ופיתול מבוקר. בדקו את זווית התלייה בשפה ואת האטימות לפני שימוש במים.',
}
export const showcases = [lamp, tug, vase]
