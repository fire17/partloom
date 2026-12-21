import { statfs } from 'node:fs/promises'
import { importYouTube } from './youtube.js'

// Local clips already live on messages. Repeated YouTube requests reference one
// original and keep their chosen time range and frame set per design.
export function videoStore(db, dir, ingest = importYouTube, helper, turns) {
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
  function summary(id) {
    const v = metadata(id)
    if (!v) return
    const { speech, sourceInfo, ...rest } = v
    return {
      ...rest,
      title: sourceInfo?.title,
      speech: speech
        ? {
            status: speech.status,
            language: speech.language,
            count: speech.segments?.length || 0,
          }
        : undefined,
    }
  }
  function source(id, video, emit) {
    if (!video?.overview) return
    const row = sql(
      'SELECT m.mime, COALESCE(m.media,f.data) AS data FROM messages m JOIN video_refs r ON r.job=m.id LEFT JOIN video_files f ON f.source=r.source WHERE m.id=?'
    ).get(id)
    return row?.data ? { video, mime: row.mime, data: row.data, emit, turns } : undefined
  }
  let reserved = 0
  async function acquire(ref, signal, emit) {
    // The earlier importer cached video-only streams. A new request for a
    // legacy ID must try for sound before treating those bytes as complete.
    const legacy =
      ingest === importYouTube &&
      !sql(
        "SELECT 1 FROM video_refs WHERE source=? AND json_extract(meta,'$.hasAudio') IS NOT NULL AND json_extract(meta,'$.legacy') IS NULL LIMIT 1"
      ).get(ref.id)
    const existing = sql(
      "SELECT job,meta,board FROM video_refs WHERE source=? AND start=? AND json_extract(meta,'$.focus') IS NULL ORDER BY rowid DESC LIMIT 1"
    ).get(ref.id, ref.start)
    if (existing && !legacy) {
      const video = JSON.parse(existing.meta)
      // Older workshop entries stored only the start and full duration.
      video.end ??= Math.min(video.duration, video.start ? video.start + 90 : video.duration)
      const images = sql('SELECT mime,data FROM frames WHERE id=? ORDER BY idx').all(existing.job)
      if (
        (ingest !== importYouTube || (typeof video.hasAudio === 'boolean' && !video.legacy)) &&
        images.length &&
        existing.board &&
        images.length === video.times.length &&
        video.speech?.status !== 'unavailable'
      ) {
        emit({ stage: 'video', label: 'טוען מהמטמון את הסרטון ואת הניתוח השמור' })
        return { video, board: existing.board, images }
      }
    }
    const disk = await statfs(dir)
    signal.throwIfAborted()
    let cached = sql('SELECT data FROM video_files WHERE source=?').get(ref.id)?.data
    const old = legacy ? cached : null
    if (legacy) cached = null
    const previous = JSON.parse(
      sql(
        "SELECT meta FROM video_refs WHERE source=? AND json_extract(meta,'$.sourceInfo') IS NOT NULL LIMIT 1"
      ).get(ref.id)?.meta || 'null'
    )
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
      try {
        return await ingest(
          { ...ref, sourceInfo: previous?.sourceInfo },
          { signal, emit, cached, maxMiB, helper }
        )
      } catch (e) {
        signal.throwIfAborted()
        if (!old) throw e
        emit({ stage: 'video', label: 'המקור לא זמין · בודק את העותק הקודם' })
        const packet = await ingest(ref, { signal, emit, cached: old, maxMiB })
        packet.video.legacy = true
        return packet
      }
    } finally {
      reserved -= claim
    }
  }
  async function attach(id, ref, signal, emit) {
    const { video, images, media, board } = await acquire(ref, signal, emit)
    signal.throwIfAborted()
    db.exec('BEGIN IMMEDIATE')
    try {
      if (media) {
        if (
          video.hasAudio === true &&
          !sql("SELECT 1 FROM video_refs WHERE source=? AND json_extract(meta,'$.hasAudio')=1").get(
            ref.id
          )
        )
          sql(
            'INSERT INTO video_files VALUES(?,?) ON CONFLICT(source) DO UPDATE SET data=excluded.data'
          ).run(ref.id, media)
        else sql('INSERT OR IGNORE INTO video_files VALUES(?,?)').run(ref.id, media)
      }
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
        (video.hasAudio ? 'הסרטון עם שמע · ' : 'הסרטון ללא שמע · ') +
        video.overview.frames +
        ' רגעים ברצף ו־' +
        images.length +
        ' תמונות מפורטות',
      done: images.length,
      total: images.length,
    })
    return { video, images, board }
  }
  return { metadata, record, attach, source, summary }
}
