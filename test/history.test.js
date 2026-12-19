import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { designHistory } from '../server/history.js'
import { sheetCover, views } from '../server/views.js'
import { render, home } from '../web/render.js'
import { fit, parseSTL, stl } from '../shared/geometry.js'
import { cutPlane, contours, scan, snap } from '../shared/sections.js'

const sample = readFileSync('samples/test-20x3-hole5.stl')
const washer = parseSTL(sample)
const near = (a, b) => assert(Math.abs(a - b) < 0.001, a + ' != ' + b)
test('horizontal and vertical slices see material, a hole, true scale and snapped edges', () => {
  for (const [axis, z, vertical] of [
    [2, 1.5, false],
    [2, 1.5, true],
    [0, 0, false],
    [1, 0, false],
  ]) {
    const segments = cutPlane(washer, axis, z)
    assert.equal(contours(segments).length, 2)
    const intervals = scan(segments, vertical, axis === 2 ? 0 : 1.5)
    assert.deepEqual(
      intervals.map((s) => s.material),
      [true, false, true]
    )
    near(intervals[0].width, 7.5)
    near(intervals[1].width, 5)
    near(intervals[2].width, 7.5)
  }
  near(scan(cutPlane(fit(washer, [10, 10, 3]), 2, 1), false, 0)[1].width, 2.5)
  near(snap(cutPlane(washer, 2, 1.5), [2.6, 0], 1)[0], 2.5)
  assert.equal(contours([[0, 0, 1, 0]]), null)
  assert.equal(scan([[0, 0, 0, 1]], false, 0.5), null)
  assert.equal(cutPlane(washer, 2, 3.1).length, 0)
})
test('x-ray density reveals hidden surfaces without changing STL output', () => {
  const before = stl(washer)
  const paint = (v) => render({ width: 180, height: 140 }, washer, '#ff8731', { ...home(), ...v }).data
  const dim = paint({ xray: true, opacity: 0.18 })
  const bright = paint({ xray: true, opacity: 0.8 })
  let sum = 0
  for (let i = 3; i < dim.length; i += 4) sum += bright[i] - dim[i]
  assert(sum > 0)
  assert.notDeepEqual(paint({}), bright)
  assert.deepEqual(stl(washer), before)
  const thumb = sheetCover(views(sample))
  assert.equal(thumb.readUInt32BE(16), 192)
  assert.equal(thumb.readUInt32BE(20), 192)
})
test('permanent history is independent of request pagination, private conversations and live listeners', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
 CREATE TABLE tasks(id TEXT PRIMARY KEY,mode TEXT,active INTEGER,revision INTEGER,parent TEXT,progress TEXT);
 CREATE TABLE messages(id TEXT PRIMARY KEY,body TEXT,created INTEGER);
 CREATE TABLE results(id TEXT PRIMARY KEY,file BLOB);
 CREATE TABLE sheets(id TEXT,pass INTEGER);
 CREATE TABLE receipts(id TEXT,author TEXT);
 INSERT INTO tasks VALUES('a','design',1,1,null,'{}'),('b','thread',0,1,null,'{}');
 INSERT INTO messages VALUES('a','public',1),('b','private',2);
 INSERT INTO results VALUES('b',NULL);
 `)
  const history = designHistory(db)
  assert.deepEqual(
    history.list().map((x) => x.id),
    ['a']
  )
  const e = { label: 'base', time: 123, stage: 'building' }
  history.event('a', e)
  history.append('a', gzipSync(sample), e)
  for (let i = 0; i < 120; i++) history.event('a', { ...e, time: 124 + i })
  db.exec("UPDATE tasks SET active=0 WHERE id='a'")
  const after = designHistory(db)
  assert.equal(after.list()[0].frames, 1)
  assert.equal(after.detail('a').events.length, 121)
  assert.equal(after.detail('a').events[0].frame, 0)
  assert.equal(after.detail('a').events.at(-1).frame, 1)
  assert.deepEqual(gunzipSync(after.get('a', 1)), sample)
  assert.equal(after.detail('b'), null)
  assert.equal(after.get('a', 2), undefined)
  db.exec("DELETE FROM tasks WHERE id='a'")
  assert.equal(after.get('a', 1), undefined)
  assert.equal(db.prepare('select count(*) n from build_events').get().n, 0)
})
