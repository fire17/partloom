import { createHash, randomUUID } from 'node:crypto'

const clip = (v, n = 100) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, n)
const hosts = new Set([
  'github.com',
  'www.thingiverse.com',
  'thingiverse.com',
  'commons.wikimedia.org',
  'openverse.org',
  'www.nti-group.com',
  'www.nasa.gov',
  'creativecommons.org',
  'huggingface.co',
  '3d.si.edu',
  '3d-api.si.edu',
  'www.si.edu',
  'www.3dbenchy.com',
  'science.nasa.gov',
  'nasa3d.arc.nasa.gov',
  'en.wikipedia.org',
  'he.wikipedia.org',
  'opensource.org',
])
function sourceUrl(raw) {
  try {
    const url = new URL(raw)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      hosts.has(url.hostname) &&
      url.href.length <= 1500
    )
      return url.href
  } catch {}
  return ''
}
export function assetInfo(item) {
  const {
    title,
    source,
    url,
    author,
    license,
    licenseUrl,
    score,
    verified,
    exact,
    reason,
    kind,
    size,
    triangles,
    editable,
  } = item
  return {
    id: item.id || randomUUID(),
    kind,
    format: ['STEP', 'IGES'].includes(item.format) ? item.format : undefined,
    components: Number.isInteger(item.components) ? item.components : undefined,
    referenceOnly: item.referenceOnly === true || undefined,
    partial: item.partial === true || undefined,
    drawing: item.drawing === true || undefined,
    view:
      kind === 'image' && ['front', 'side', 'back', 'angle', 'detail', 'other'].includes(item.view)
        ? item.view
        : undefined,
    discoveryId: item.discoveryId,
    shells: item.shells,
    title: clip(title, 140),
    source: clip(source, 60),
    url: sourceUrl(url),
    author: clip(author, 80),
    license: clip(license, 90),
    licenseUrl: sourceUrl(licenseUrl),
    score: Math.max(0, Math.min(100, Math.round(+score || 0))),
    verified: !!verified,
    exact: !!exact,
    reason: clip(reason, 160),
    size,
    triangles,
    editable,
  }
}
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
export function createAssets(db, broadcast) {
  db.exec(`CREATE TABLE IF NOT EXISTS discovery(id TEXT PRIMARY KEY, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS library_files(digest TEXT PRIMARY KEY, content BLOB NOT NULL, thumb BLOB NOT NULL, mime TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS library_items(id TEXT PRIMARY KEY,job TEXT NOT NULL, digest TEXT NOT NULL, item TEXT NOT NULL, UNIQUE(job,digest));
 CREATE TABLE IF NOT EXISTS library_votes(item TEXT NOT NULL, voter TEXT NOT NULL, vote INTEGER NOT NULL, PRIMARY KEY(item,voter));
 CREATE TABLE IF NOT EXISTS design_inputs(job TEXT,kind TEXT,digest TEXT,info TEXT, PRIMARY KEY(job,kind));
 CREATE INDEX IF NOT EXISTS design_by_file ON design_inputs(digest);
 CREATE INDEX IF NOT EXISTS item_by_file ON library_items(digest);`)
  const q = (stmt) => db.prepare(stmt)
  const current = (id) => JSON.parse(q('SELECT data FROM discovery WHERE id=?').get(id)?.data || 'null')
  function set(id, record) {
    if (!q('SELECT 1 FROM tasks WHERE id=?').get(id)) return
    const data = { ...current(id), ...record }
    q('INSERT OR REPLACE INTO discovery VALUES(?,?)').run(id, JSON.stringify(data))
    broadcast()
  }
  function items(id, voter = '') {
    return q(`SELECT i.item,COALESCE(SUM(v.vote),0) AS support,COALESCE(MAX(CASE WHEN v.voter=? THEN v.vote END),0) AS vote
   FROM library_items i LEFT JOIN library_votes v ON v.item=i.id WHERE i.job=? GROUP BY i.id ORDER BY i.rowid`)
      .all(voter, id)
      .map((r) => ({ ...JSON.parse(r.item), vote: r.vote, support: r.support }))
      .sort(
        (a, b) =>
          Math.sign(b.support) - Math.sign(a.support) ||
          b.support - a.support ||
          (a.kind !== b.kind ? Number(b.kind === 'stl') - Number(a.kind === 'stl') : 0) ||
          b.score - a.score ||
          +b.exact - +a.exact
      )
  }
  function state(id, voter) {
    const data = current(id)
    if (data) return { ...data, items: items(id, voter) }
  }
  function contains(job, key) {
    return !!q('SELECT 1 FROM library_items WHERE job=? AND digest=?').get(job, key)
  }
  function store(bytes, thumb, mime) {
    const key = digest(bytes)
    if (!q('SELECT 1 FROM library_files WHERE digest=?').get(key))
      q('INSERT INTO library_files VALUES(?,?,?,?)').run(
        key,
        bytes,
        bytes === thumb ? Buffer.alloc(0) : thumb,
        mime
      )
    return key
  }
  function add(job, raw, bytes, thumb, mime, original) {
    if (!current(job)) return
    const item = assetInfo(raw)
    if (!item.url || !item.title || contains(job, digest(bytes))) return
    const key = store(bytes, thumb, mime)
    q('INSERT INTO library_items VALUES(?,?,?,?)').run(item.id, job, key, JSON.stringify(item))
    if (item.format && original)
      remember(job, 'cad:' + item.id, store(original, original, 'application/octet-stream'), {
        format: item.format,
      })
    broadcast()
    return item
  }
  function rate(job, id, score, reason, view) {
    const row = q('SELECT item FROM library_items WHERE job=? AND id=?').get(job, id)
    if (!row) return
    const next = assetInfo({ ...JSON.parse(row.item), score, reason, view })
    q('UPDATE library_items SET item=? WHERE job=? AND id=?').run(JSON.stringify(next), job, id)
  }
  function vote(job, id, voter, value) {
    if (
      ![-1, 0, 1].includes(value) ||
      !q('SELECT 1 FROM library_items WHERE job=? AND id=?').get(job, id)
    )
      return false
    if (!value) q('DELETE FROM library_votes WHERE item=? AND voter=?').run(id, voter)
    else q('INSERT OR REPLACE INTO library_votes VALUES(?,?,?)').run(id, voter, value)
    broadcast()
    return true
  }
  function resource(job, id, full = false) {
    const row = q(
      'SELECT i.digest,i.item,f.mime,' +
        (full ? 'f.content' : 'CASE WHEN length(f.thumb)=0 THEN f.content ELSE f.thumb END') +
        ' AS data FROM library_items i JOIN library_files f ON f.digest=i.digest WHERE i.job=? AND i.id=?'
    ).get(job, id)
    if (!row) return
    return { ...row, item: JSON.parse(row.item) }
  }
  // Persist the exact original independently of the searchable candidates.
  // A surviving revision still opens after the search request is removed.
  function remember(job, kind, key, info) {
    q('INSERT OR REPLACE INTO design_inputs VALUES(?,?,?,?)').run(job, kind, key, JSON.stringify(info))
  }
  function inherit(parent, job) {
    q(
      "INSERT OR REPLACE INTO design_inputs SELECT ?,kind,digest,info FROM design_inputs WHERE job=? AND (kind NOT LIKE 'cad:%' OR kind='cad:'||(SELECT json_extract(info,'$.id') FROM design_inputs WHERE job=? AND kind='stl'))"
    ).run(job, parent, parent)
  }
  function input(job, kind = 'stl') {
    const row = q(
      'SELECT d.info,f.content AS bytes,f.mime FROM design_inputs d JOIN library_files f ON f.digest=d.digest WHERE d.job=? AND d.kind=?'
    ).get(job, kind)
    if (row) return { info: JSON.parse(row.info), bytes: row.bytes, mime: row.mime }
  }
  function forget(job) {
    q('DELETE FROM library_votes WHERE item IN (SELECT id FROM library_items WHERE job=?)').run(job)
    q('DELETE FROM library_items WHERE job=?').run(job)
    q('DELETE FROM discovery WHERE id=?').run(job)
    q('DELETE FROM design_inputs WHERE job=?').run(job)
    q(
      'DELETE FROM library_files WHERE NOT EXISTS(SELECT 1 FROM library_items WHERE digest=library_files.digest) AND NOT EXISTS(SELECT 1 FROM design_inputs WHERE digest=library_files.digest)'
    ).run()
  }
  return {
    current,
    set,
    state,
    items,
    contains,
    store,
    add,
    rate,
    vote,
    resource,
    remember,
    inherit,
    input,
    forget,
  }
}
