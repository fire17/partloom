import { createHash, randomBytes } from 'node:crypto'
const hash = (key) => createHash('sha256').update(key).digest('hex')
const valid = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const clean = (value) =>
  typeof value === 'string'
    ? value
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N} ._-]/gu, '')
        .trim()
        .slice(0, 32)
    : ''
function check(value, message = 'גישה לא מורשית', status = 403) {
  if (!value) throw Object.assign(Error(message), { status })
}

// The public endpoint identifies the room. Only the host decides membership.
// The relay supplies its authenticated Iroh peer, never an identity from the page.
export function createRoom(link, endpoint, broadcast) {
  link.exec(`CREATE TABLE IF NOT EXISTS visitors(id TEXT PRIMARY KEY,name TEXT,seen INTEGER,blocked INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS team(hash TEXT PRIMARY KEY,expires INTEGER,remaining INTEGER);
 CREATE TABLE IF NOT EXISTS admission(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS automatic(id TEXT PRIMARY KEY);
 CREATE TRIGGER IF NOT EXISTS forget_automatic AFTER DELETE ON devices
 BEGIN DELETE FROM automatic WHERE id=old.id; END;`)
  const sql = (s) => link.prepare(s)
  const member = (id) => sql('SELECT role FROM devices WHERE id=?').get(id)?.role
  const name = (id) => sql('SELECT name FROM visitors WHERE id=?').get(id)?.name
  // Presence expires within seconds. Only membership, names and revocations
  // are durable. A returning client must not require a writable disk.
  const presence = new Map()
  link.function('room_seen', (id) => presence.get(id) || 0)
  const front = (id) => sql('SELECT name,blocked,room_seen(id) AS seen FROM visitors WHERE id=?').get(id)
  const duration = 28000
  const autoAccept = () => sql('SELECT enabled FROM admission WHERE id=1').get()?.enabled === 1
  // Only remove access granted by this switch when the owner closes the room.
  // Previously approved devices and explicit owners are unaffected.
  function automaticAccess(enabled, peer) {
    link.exec('BEGIN IMMEDIATE')
    try {
      if (!peer) sql('INSERT OR REPLACE INTO admission VALUES(1,?)').run(Number(enabled))
      if (enabled) {
        const now = Date.now()
        const candidates = peer
          ? [{ id: peer }]
          : sql('SELECT id FROM visitors WHERE blocked=0 AND room_seen(id)>?').all(now - duration)
        for (const { id } of candidates) {
          if (
            sql("INSERT OR IGNORE INTO devices VALUES(?,'studio',?)").run(id, Math.floor(now / 1000))
              .changes
          )
            sql('INSERT OR IGNORE INTO automatic VALUES(?)').run(id)
        }
      } else {
        link.exec(
          "DELETE FROM devices WHERE role='studio' AND id IN (SELECT id FROM automatic); DELETE FROM automatic;"
        )
      }
      link.exec('COMMIT')
    } catch (err) {
      link.exec('ROLLBACK')
      throw err
    }
  }
  function visit(id, label, pass) {
    check(valid(id))
    const now = Date.now()
    const previous = front(id)
    let role = member(id)
    if (!role && previous?.blocked) return { blocked: true }
    if (!role && typeof pass === 'string' && /^[a-f0-9]{48}$/.test(pass)) {
      link.exec('BEGIN IMMEDIATE')
      try {
        if (
          !member(id) &&
          sql('UPDATE team SET remaining=remaining-1 WHERE hash=? AND expires>? AND remaining>0').run(
            hash(pass),
            now
          ).changes
        ) {
          sql("INSERT INTO devices VALUES(?,'studio',?)").run(id, Math.floor(now / 1000))
        }
        link.exec('COMMIT')
      } catch (e) {
        link.exec('ROLLBACK')
        throw e
      }
      role = member(id)
    }
    const entering = !role && autoAccept()
    if (entering) {
      automaticAccess(true, id)
      role = member(id)
    }
    if (!role && !previous) {
      for (const [key, t] of presence) if (t < now - 60000) presence.delete(key)
      sql(
        'DELETE FROM visitors WHERE blocked=0 AND room_seen(id)<? AND id NOT IN (SELECT id FROM devices)'
      ).run(now - 60000)
      check(
        sql(
          'SELECT COUNT(*) AS n FROM visitors WHERE blocked=0 AND id NOT IN (SELECT id FROM devices)'
        ).get().n < 32,
        'הסדנה עמוסה',
        429
      )
    }
    const first = previous?.name || clean(label) || 'דפדפן'
    if (!previous || previous.blocked)
      sql('INSERT OR REPLACE INTO visitors VALUES(?,?,?,0)').run(id, first, now)
    presence.set(id, now)
    if (entering || !previous || previous.seen < now - duration || previous.blocked || (pass && role))
      broadcast()
    return { role: role || 'waiting', name: first }
  }
  function status(id, owner) {
    const now = Date.now()
    const visitors =
      sql(`SELECT visitors.id, name, room_seen(visitors.id) AS seen, devices.role, EXISTS(SELECT 1 FROM automatic WHERE automatic.id=visitors.id) AS auto FROM visitors LEFT JOIN devices ON visitors.id=devices.id
     WHERE blocked=0 AND (room_seen(visitors.id)>? OR devices.id IS NOT NULL) ORDER BY CASE WHEN role='owner' THEN 0 WHEN role='studio' THEN 1 ELSE 2 END, name,visitors.id`).all(
        now - duration
      )
    const list = visitors
      .filter((x) => owner || (x.role && x.seen >= now - duration))
      .map((x) => ({
        ...(owner ? { id: x.id, automatic: !!x.auto && x.role === 'studio' } : {}),
        name: x.name,
        me: x.id === id,
        online: x.seen >= now - duration,
        role: x.role || 'waiting',
      }))
    const share = owner
      ? sql('SELECT expires,remaining FROM team WHERE expires>? AND remaining>0').get(now)
      : undefined
    return { list, share, ...(owner ? { autoAccept: autoAccept() } : {}) }
  }
  function act(owner, id, { action, target, label, enabled }) {
    if (action === 'rename') {
      const value = clean(label)
      check(valid(id) && member(id) && value, 'בחרו שם למכשיר', 400)
      sql('UPDATE visitors SET name=? WHERE id=?').run(value, id)
    } else {
      check(owner)
      if (action === 'share') {
        const peer = endpoint()
        check(peer, 'Genie Link מנותק', 409)
        const pass = randomBytes(24).toString('hex')
        sql('DELETE FROM team').run()
        sql('INSERT INTO team VALUES(?,?,2)').run(hash(pass), Date.now() + 7 * 86400000)
        broadcast()
        return { url: 'https://3d.akeyo.io/#room=' + peer + '.' + pass }
      }
      if (action === 'autoAccept') {
        check(typeof enabled === 'boolean', 'בחרו מצב כניסה', 400)
        automaticAccess(enabled)
      } else if (action === 'close') sql('DELETE FROM team').run()
      else {
        check(valid(target) && target !== id)
        const targetRole = member(target)
        if (action === 'personal') {
          check(
            id === undefined && targetRole === 'studio' && front(target)?.seen > Date.now() - duration
          )
          sql("UPDATE devices SET role='owner' WHERE id=?").run(target)
          sql('DELETE FROM automatic WHERE id=?').run(target)
        } else if (action === 'allow') {
          const guest = front(target)
          check(
            !targetRole && guest && !guest.blocked && guest.seen > Date.now() - duration,
            'המכשיר התנתק',
            409
          )
          sql("INSERT INTO devices VALUES(?,'studio',?)").run(target, Math.floor(Date.now() / 1000))
        } else if (action === 'remove') {
          check(targetRole !== 'owner' && front(target))
          sql('UPDATE visitors SET blocked=1 WHERE id=?').run(target)
          sql('DELETE FROM devices WHERE id=?').run(target)
          presence.delete(target)
        } else check(false)
      }
    }
    broadcast()
    return { ok: true }
  }
  function clear() {
    presence.clear()
    link.exec(
      'DELETE FROM invites; DELETE FROM devices; DELETE FROM team; DELETE FROM visitors; DELETE FROM admission; DELETE FROM automatic;'
    )
    broadcast()
  }
  return { visit, status, act, clear, name }
}
