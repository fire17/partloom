import { randomUUID, createHash } from 'node:crypto'
import { models, colors } from '../shared/models.js'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { unbundle } from '../shared/bundle.js'
const inflate = promisify(gunzip)
const uuid = (x) => typeof x === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
function check(valid, status = 400) {
  if (!valid) throw Object.assign(Error('נתוני פרויקט לא תקינים'), { status })
}
function clean(row, mesh, parts) {
  const { uid, created, title, kind, color, size, label, p, program, pose, parent, from } = row || {}
  check(uuid(uid) && Number.isSafeInteger(created) && created > 0 && created < Date.now() + 86400000)
  check(
    typeof title === 'string' &&
      title.length <= 512 &&
      (!label || (typeof label === 'string' && label.length <= 300))
  )
  check(Number.isInteger(color) && !!colors[color])
  if (size || kind !== 'code')
    check(
      Array.isArray(size) &&
        size.length === 3 &&
        size.every((v) => Number.isFinite(v) && v >= 0 && v < 1e7)
    )
  const entry = {
    uid,
    created,
    title,
    kind,
    color,
    size,
    label,
    meshKey: mesh,
    parent: uuid(parent) ? parent : undefined,
    from: uuid(from) ? from : undefined,
  }
  if (kind === 'code') {
    check(program && typeof program === 'object' && Array.isArray(program.operations) && !parts)
    entry.program = program
  } else if (kind === 'assembly') {
    const state = pose?.state
    check(
      parts && Array.isArray(state?.parts) && state.parts.length === parts && Number.isFinite(pose.angle)
    )
    check(
      Number.isInteger(state.driver) &&
        state.driver >= 0 &&
        state.driver < parts &&
        [0, 1, 2].includes(state.axis)
    )
    entry.pose = pose
  } else {
    const params =
      kind === 'import' ? { scale: ['', 1, 300] } : models.find((m) => m.id === kind)?.params
    check(params && p && !!mesh === (kind === 'import') && !parts)
    entry.p = {}
    for (const [k, [, min, max]] of Object.entries(params)) {
      check(Number.isFinite(p[k]) && p[k] >= min && p[k] <= max)
      entry.p[k] = p[k]
    }
  }
  return entry
}
export function projectStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS gallery_identity(id INTEGER PRIMARY KEY,workspace TEXT);' +
      'CREATE TABLE IF NOT EXISTS gallery_files(hash TEXT PRIMARY KEY,mime TEXT,data BLOB);' +
      'CREATE TABLE IF NOT EXISTS gallery_cards(id TEXT PRIMARY KEY,owner TEXT,card TEXT);' +
      'CREATE TABLE IF NOT EXISTS gallery_sources(project TEXT,source TEXT,hash TEXT,parts INTEGER,PRIMARY KEY(project,source));' +
      'CREATE TABLE IF NOT EXISTS gallery_steps(seq INTEGER PRIMARY KEY,project TEXT,uid TEXT,entry TEXT,UNIQUE(project,uid));' +
      'CREATE INDEX IF NOT EXISTS gallery_history ON gallery_steps(project,seq)'
  )
  const sql = (s) => db.prepare(s)
  sql('INSERT OR IGNORE INTO gallery_identity VALUES(1,?)').run(randomUUID())
  const { workspace } = sql('SELECT workspace FROM gallery_identity').get()
  async function append(form, owner, author) {
    const id = form.get('project'),
      source = form.get('source') || '',
      raw = form.get('rows')
    check(
      form.get('workspace') === workspace && uuid(id) && typeof raw === 'string' && raw.length <= 2 ** 20
    )
    check(typeof source === 'string' && /^[a-zA-Z0-9-]{0,96}$/.test(source))
    let rows
    try {
      rows = JSON.parse(raw)
    } catch {
      check(false)
    }
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= 100)
    const image = form.get('cover'),
      file = form.get('mesh')
    let cover,
      bytes,
      hash,
      parts = 0
    if (image) {
      check(image instanceof File && image.size <= 128 * 1024)
      cover = Buffer.from(await image.arrayBuffer())
      check(cover.toString('ascii', 0, 4) === 'RIFF' && cover.toString('ascii', 8, 12) === 'WEBP')
    }
    if (file) {
      check(source && file instanceof File && file.size <= 40 * 1024 ** 2)
      bytes = Buffer.from(await file.arrayBuffer())
      try {
        const data = await inflate(bytes, { maxOutputLength: 80 * 1024 ** 2 })
        const mesh = unbundle(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
        parts = Array.isArray(mesh) ? mesh.length : mesh.parts?.length || 0
        hash = digest(data)
      } catch {
        check(false)
      }
    }
    // Ownership and idempotency are checked inside the same transaction, after decompression.
    db.exec('BEGIN IMMEDIATE')
    try {
      const old = sql('SELECT owner,card FROM gallery_cards WHERE id=?').get(id)
      check(!old || old.owner === owner, 403)
      let card = old ? JSON.parse(old.card) : { id, count: 0 }
      const oldCover = card.cover
      const save = sql('INSERT OR IGNORE INTO gallery_files VALUES(?,?,?)')
      if (source) {
        const known = sql('SELECT hash,parts FROM gallery_sources WHERE project=? AND source=?').get(
          id,
          source
        )
        if (known) {
          check(!hash || known.hash === hash, 409)
          ;({ hash, parts } = known)
        } else {
          check(bytes, 409)
          save.run(hash, 'application/gzip', bytes)
          sql('INSERT INTO gallery_sources VALUES(?,?,?,?)').run(id, source, hash, parts)
        }
      } else check(!file)
      let added = 0
      const insert = sql('INSERT OR IGNORE INTO gallery_steps(project,uid,entry) VALUES(?,?,?)')
      for (const row of rows) {
        const entry = clean(row, hash, parts)
        check(!card.kind || card.kind === entry.kind, 409)
        if (!insert.run(id, entry.uid, JSON.stringify(entry)).changes) continue
        const { uid, title, kind, created, size, color, from, parent } = entry
        card = {
          ...card,
          uid,
          title,
          kind,
          created,
          size,
          color,
          from,
          parent,
          author,
          count: card.count + 1,
        }
        added++
      }
      if (added) {
        if (cover) {
          card.cover = digest(cover)
          save.run(card.cover, 'image/webp', cover)
        }
        sql('INSERT OR REPLACE INTO gallery_cards VALUES(?,?,?)').run(id, owner, JSON.stringify(card))
        if (oldCover && oldCover !== card.cover) {
          sql(
            "DELETE FROM gallery_files WHERE hash=? AND mime='image/webp' AND NOT EXISTS (SELECT 1 FROM gallery_cards WHERE json_extract(card,'$.cover')=?)"
          ).run(oldCover, oldCover)
        }
      }
      // Don't retain an unrelated upload if all its revision IDs were replays.
      db.exec(added ? 'COMMIT' : 'ROLLBACK')
      return { added, card }
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return {
    workspace,
    append,
    list: () =>
      sql('SELECT card FROM gallery_cards')
        .all()
        .map((x) => JSON.parse(x.card)),
    file: (key) => sql('SELECT mime,data FROM gallery_files WHERE hash=?').get(key),
    // Load the most recent edits first. Older pages have immutable cursors.
    steps: (id, before) =>
      sql('SELECT seq,entry FROM gallery_steps WHERE project=? AND seq<? ORDER BY seq DESC LIMIT 20')
        .all(id, before || Number.MAX_SAFE_INTEGER)
        .map(({ seq, entry }) => ({ ...JSON.parse(entry), seq })),
  }
}
