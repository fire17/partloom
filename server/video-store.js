import { statfs } from 'node:fs/promises'
import { importYouTube } from './youtube.js'

// Local clips already live on messages. Repeated YouTube requests reference one
// original and keep their chosen time range and frame set per design.
export function videoStore(db, dir, ingest = importYouTube) {
  const sql = (q) => db.prepare(q)
  db.exec(`
    CREATE TABLE IF NOT EXISTS video_files(source TEXT PRIMARY KEY, data BLOB);
    CREATE TABLE IF NOT EXISTS video_refs(job TEXT PRIMARY KEY, source TEXT, start INTEGER, meta TEXT, board BLOB);
    CREATE INDEX IF NOT EXISTS video_clip ON video_refs(source,start);
    CREATE TRIGGER IF NOT EXISTS forget_video AFTER DELETE ON tasks BEGIN
      DELETE FROM video_refs WHERE job=old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS forget_source AFTER DELETE ON video_refs WHEN old.source IS NOT NULL BEGIN
      DELETE FROM video_files WHERE source=old.source AND NOT EXISTS(SELECT 1 FROM video_refs WHERE source=old.source);
    END;`)
  const metadata = (id) =>
    JSON.parse(sql('SELECT meta FROM video_refs WHERE job=?').get(id)?.meta || 'null')
  function record(id, video, board = null) {
    sql('INSERT INTO video_refs VALUES(?,?,?,?,?)').run(
      id,
      video.youtube || null,
      video.start || 0,
      JSON.stringify(video),
      board
    )
  }
  let reserved = 0
  async function acquire(ref, signal, emit) {
    const existing = sql(
      "SELECT job,meta,board FROM video_refs WHERE source=? AND start=? AND json_extract(meta,'$.focus') IS NULL LIMIT 1"
    ).get(ref.id, ref.start)
    if (existing) {
      const video = JSON.parse(existing.meta)
      // Older workshop entries stored only the start and full duration.
      video.end ??= Math.min(video.duration, video.start ? video.start + 90 : video.duration)
      const images = sql('SELECT mime,data FROM frames WHERE id=? ORDER BY idx').all(existing.job)
      if (images.length === video.times.length) {
        emit({ stage: 'video', label: 'טוען את רצף התמונות שנשמר בסדנה' })
        return { video, board: existing.board, images }
      }
    }
    const disk = await statfs(dir)
    signal.throwIfAborted()
    const cached = sql('SELECT data FROM video_files WHERE source=?').get(ref.id)?.data
    // SQLite may briefly have both the original and WAL pages. Allow a smaller
    // stream when concurrent requests have reserved space on the host.
    const available = (disk.bavail * disk.bsize) / 1024 ** 2 - reserved
    const maxMiB = Math.min(36, Math.floor((available - 86) / 2))
    if (!cached && maxMiB < 5)
      throw Object.assign(Error('אין די מקום פנוי במארח לייבוא סרטון. אפשר לצרף תמונות.'), {
        video: true,
      })
    const claim = cached ? 0 : 2 * maxMiB
    reserved += claim
    try {
      return await ingest(ref, { signal, emit, cached, maxMiB })
    } finally {
      reserved -= claim
    }
  }
  async function attach(id, ref, signal, emit) {
    const { video, images, media, board } = await acquire(ref, signal, emit)
    signal.throwIfAborted()
    db.exec('BEGIN IMMEDIATE')
    try {
      if (media) sql('INSERT OR IGNORE INTO video_files VALUES(?,?)').run(ref.id, media)
      if (!sql('SELECT 1 FROM video_files WHERE source=?').get(ref.id)) throw Error('Source removed')
      sql("UPDATE messages SET mime='video/mp4' WHERE id=?").run(id)
      const frame = sql('INSERT INTO frames VALUES(?,?,?,?)')
      for (const [i, img] of images.entries()) frame.run(id, i, img.mime, img.data)
      record(id, video, board)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    emit({
      stage: 'video',
      label:
        'מעביר ל־Genie · ' +
        video.overview.frames +
        ' רגעים ברצף ו־' +
        images.length +
        ' תמונות מפורטות',
      done: images.length,
      total: images.length,
    })
    return { video, images, board }
  }
  return { metadata, record, attach }
}
