// The live transport can skip frames. The history writer runs on the host
// before broadcasting a change and never depends on a connected viewer.
export function designHistory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS build_frames(
      id TEXT, seq INTEGER, created INTEGER, label TEXT, stage TEXT, replay INTEGER,
      data BLOB NOT NULL, PRIMARY KEY(id,seq));
    CREATE TABLE IF NOT EXISTS build_events(
      id TEXT, seq INTEGER, created INTEGER, label TEXT, stage TEXT, frame INTEGER,
      PRIMARY KEY(id,seq));
    CREATE TRIGGER IF NOT EXISTS clear_build_history AFTER DELETE ON tasks BEGIN
      DELETE FROM build_frames WHERE id=old.id;
      DELETE FROM build_events WHERE id=old.id;
    END;
  `)
  const sql = (s) => db.prepare(s)
  const save = sql('INSERT INTO build_frames VALUES(?,?,?,?,?,?,?)')
  const latest = sql('SELECT coalesce(max(seq),0) AS n FROM build_frames WHERE id=?')
  const record = sql(`INSERT INTO build_events SELECT ?,coalesce(max(seq),0)+1,?,?,?,?
    FROM build_events WHERE id=?`)
  return {
    append(id, bytes, { label, stage, time = Date.now(), replay = false }) {
      const seq = latest.get(id).n + 1
      save.run(id, seq, time, label || 'Genie', stage || 'building', Number(replay), bytes)
      return seq
    },
    event(id, e) {
      record.run(id, e.time, e.label || '', e.stage, latest.get(id).n, id)
    },
    get(id, seq) {
      return sql('SELECT data FROM build_frames WHERE id=? AND seq=?').get(id, seq)?.data
    },
    list(offset = 0) {
      // Exclude personal chat even for an owner browsing the shared collection.
      return sql(`SELECT m.id,m.created,substr(m.body,1,160) AS body,r.author,t.parent,t.revision,
        t.active,json_extract(t.progress,'$.time') AS stamp,json_extract(t.progress,'$.stage') AS stage,
        json_extract(t.progress,'$.label') AS label,
        json_extract(t.progress,'$.size') AS size,
        json_extract(t.progress,'$.metrics.sculta.instances') AS sculta,
        json_extract(t.progress,'$.historyIncomplete') AS incomplete,
        EXISTS(SELECT 1 FROM results WHERE id=m.id) AS final,
        (SELECT max(pass) FROM sheets WHERE id=m.id) AS sheet,
        (SELECT count(*) FROM build_frames WHERE id=m.id) AS frames
        FROM messages m JOIN tasks t ON t.id=m.id LEFT JOIN receipts r ON r.id=m.id
        WHERE t.mode='design' AND (final OR frames>0 OR t.active)
        ORDER BY m.created DESC,m.id LIMIT 200 OFFSET ?`)
        .all(offset)
        .map((x) => ({ ...x, size: x.size && JSON.parse(x.size) }))
    },
    detail(id) {
      const row = sql("SELECT progress FROM tasks WHERE id=? AND mode='design'").get(id)
      if (!row) return null
      const frames = sql(
        'SELECT seq,created,label,stage,replay FROM build_frames WHERE id=? ORDER BY seq'
      ).all(id)
      let events = sql('SELECT created,label,stage,frame FROM build_events WHERE id=? ORDER BY seq').all(
        id
      )
      if (!events.length)
        events = (JSON.parse(row.progress).history || []).map(({ time: created, label, stage }) => ({
          created,
          label,
          stage,
          frame: frames.findLast((f) => f.created <= created)?.seq || 0,
        }))
      return { frames, events }
    },
  }
}
