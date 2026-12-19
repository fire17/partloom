import { indexed } from './indexed.js'
import { normal } from './geometry.js'
const finite = (n) => {
  if (!Number.isFinite(n)) throw Error('Invalid coordinate')
  return Number(n.toPrecision(9))
}
const real = (n) => {
  const s = String(finite(n)).toUpperCase()
  if (s.includes('.')) return s
  return s.includes('E') ? s.replace('E', '.E') : s + '.'
}
function* indices(list, offset) {
  let buf = ''
  for (let i = 0; i < list.length; i++) {
    buf += (i ? ',' : '') + '#' + (offset + list[i])
    if (buf.length > 15000) {
      yield buf
      buf = ''
    }
  }
  yield buf
}
function islands({ pos, faces }) {
  // A STEP solid must have a closed, consistently wound shell. Every edge
  // needs exactly one counter-edge. Keep OpenSCAD available for open meshes.
  const count = pos.length / 3
  const edges = new Set()
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i],
      b = faces[i % 3 === 2 ? i - 2 : i + 1]
    const key = a * count + b
    if (a === b || a >= count || b >= count || edges.has(key))
      throw Error('רשת פגומה או כיוון פאות לא אחיד. נסו OpenSCAD.')
    edges.add(key)
  }
  for (const key of edges)
    if (!edges.has((key % count) * count + Math.floor(key / count)))
      throw Error('יש קצוות פתוחים ברשת. נסו OpenSCAD.')
  const parents = Int32Array.from({ length: pos.length / 3 }, (_, i) => i)
  function root(a) {
    while (parents[a] !== a) {
      parents[a] = parents[parents[a]]
      a = parents[a]
    }
    return a
  }
  for (let i = 0; i < faces.length; i += 3) {
    const r = root(faces[i])
    parents[root(faces[i + 1])] = r
    parents[root(faces[i + 2])] = r
  }
  const groups = new Map()
  for (let i = 0; i < faces.length; i += 3) {
    const r = root(faces[i])
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r).push(i)
  }
  return [...groups.values()]
}
function* scad(meshes) {
  yield '// Partloom | millimetres | editable assembly scale and part modules\nscale_xyz = [1,1,1];\n'
  for (let j = 0; j < meshes.length; j++) {
    const { pos, faces } = meshes[j]
    yield 'module part_' + (j + 1) + '() {\npolyhedron(points=[\n'
    let buf = ''
    for (let i = 0; i < pos.length; i += 3) {
      buf +=
        (i ? ',' : '') +
        '[' +
        finite(pos[i]) +
        ',' +
        finite(pos[i + 1]) +
        ',' +
        finite(pos[i + 2]) +
        ']\n'
      if (buf.length > 32000) {
        yield buf
        buf = ''
      }
    }
    yield buf + '],faces=[\n'
    buf = ''
    // OpenSCAD expects clockwise winding as seen from outside.
    for (let i = 0; i < faces.length; i += 3) {
      buf += (i ? ',' : '') + '[' + faces[i] + ',' + faces[i + 2] + ',' + faces[i + 1] + ']\n'
      if (buf.length > 32000) {
        yield buf
        buf = ''
      }
    }
    yield buf + '],convexity=20);\n}\n'
  }
  yield 'scale(scale_xyz) {\n' + meshes.map((_, i) => '  part_' + (i + 1) + '();').join('\n') + '\n}\n'
}
function* step(meshes) {
  yield `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Partloom faceted solids, millimetres'),'2;1');
FILE_NAME('Partloom.step','${new Date().toISOString().slice(0, 19)}',('Partloom'),('Partloom'),'Partloom','Partloom','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#1=APPLICATION_CONTEXT('automotive design');
#2=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1);
#3=PRODUCT_CONTEXT('',#1,'mechanical');
#4=PRODUCT('Partloom','Partloom','',(#3));
#5=PRODUCT_DEFINITION_FORMATION('','',#4);
#6=PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design');
#7=PRODUCT_DEFINITION('design','',#5,#6);
#8=PRODUCT_DEFINITION_SHAPE('','',#7);
#9=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
#10=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));
#11=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());
#12=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-7),#9,'distance_accuracy_value','');
#13=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#12)) GLOBAL_UNIT_ASSIGNED_CONTEXT((#9,#10,#11)) REPRESENTATION_CONTEXT('','3D'));
#14=SHAPE_DEFINITION_REPRESENTATION(#8,#15);
`
  let id = 16
  const solids = []
  for (const mesh of meshes) {
    const { pos, faces } = mesh
    const base = id
    let buf = ''
    for (let i = 0; i < pos.length; i += 3) {
      buf +=
        '#' +
        id++ +
        "=CARTESIAN_POINT('',(" +
        real(pos[i]) +
        ',' +
        real(pos[i + 1]) +
        ',' +
        real(pos[i + 2]) +
        '));\n'
      if (buf.length > 32000) {
        yield buf
        buf = ''
      }
    }
    yield buf
    buf = ''
    for (const group of islands(mesh)) {
      const faceIds = []
      for (const i of group) {
        const a = faces[i],
          b = faces[i + 1],
          c = faces[i + 2]
        if (a === b || b === c || c === a) throw Error('Degenerate STEP face')
        buf +=
          '#' + id + "=POLY_LOOP('',(#" + (base + a) + ',#' + (base + b) + ',#' + (base + c) + '));\n'
        buf += '#' + (id + 1) + "=FACE_OUTER_BOUND('',#" + id + ',.T.);\n'
        const n = normal(pos, a * 3, b * 3, c * 3)
        const v = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k])
        const len = Math.hypot(...v)
        if (!len || Math.hypot(...n) < 0.5) throw Error('Degenerate STEP surface')
        buf += '#' + (id + 2) + "=DIRECTION('',(" + n.map(real).join(',') + '));\n'
        buf += '#' + (id + 3) + "=DIRECTION('',(" + v.map((k) => real(k / len)).join(',') + '));\n'
        buf +=
          '#' +
          (id + 4) +
          "=AXIS2_PLACEMENT_3D('',#" +
          (base + a) +
          ',#' +
          (id + 2) +
          ',#' +
          (id + 3) +
          ');\n'
        buf += '#' + (id + 5) + "=PLANE('',#" + (id + 4) + ');\n'
        buf += '#' + (id + 6) + "=FACE_SURFACE('',(#" + (id + 1) + '),#' + (id + 5) + ',.T.);\n'
        faceIds.push(id + 6)
        id += 7
        if (buf.length > 32000) {
          yield buf
          buf = ''
        }
      }
      yield buf + '#' + id + "=CLOSED_SHELL('',("
      buf = ''
      yield* indices(faceIds, 0)
      yield '));\n#' + (id + 1) + "=FACETED_BREP('Part " + (solids.length + 1) + "',#" + id + ');\n'
      solids.push(id + 1)
      id += 2
    }
  }
  yield "#15=FACETED_BREP_SHAPE_REPRESENTATION('',("
  yield* indices(solids, 0)
  yield '),#13);\nENDSEC;\nEND-ISO-10303-21;\n'
}
export function cadBlob(meshes, format) {
  const list = meshes.map(indexed)
  if (!list.length || list.some((m) => !m.faces.length)) throw Error('Missing geometry')
  return new Blob([...(format === 'step' ? step(list) : scad(list))], {
    type: format === 'step' ? 'application/step' : 'text/plain',
  })
}
