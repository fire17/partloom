import { randomUUID } from 'node:crypto'

// Only bounded, short-lived observations. No names, addresses, credentials or logs.
function check(ok, status = 400) {
  if (!ok) throw Object.assign(Error('פעולת הגשר אינה זמינה'), { status })
}
function one(value, choices) {
  check(choices.includes(value))
  return value
}
function observation(data) {
  return {
    os: one(data.os, ['windows', 'darwin', 'linux']),
    version: one(data.version, [1]),
    scan: one(data.scan, ['searching', 'found', 'other', 'absent', 'blocked', 'offline']),
    studio: data.studio === true,
    manual: data.manual === true,
    inbox: data.inbox === true,
    confirmed: data.confirmed === true && data.studio === true,
    test: one(data.test, ['idle', 'ready', 'opened', 'printing', 'done', 'failed']),
    error: one(data.error || '', ['', 'studio', 'storage', 'open', 'file', 'queue']),
    reachable: data.reachable === true && data.scan === 'found',
    count: Number.isInteger(data.count) ? Math.max(0, Math.min(99, data.count)) : 0,
  }
}
export function printers(sql, broadcast, now = Date.now, support) {
  let assistanceUntil = 0
  function arm(on) {
    check(support && typeof on === 'boolean', 403)
    assistanceUntil = on ? now() + 8 * 60 * 60 * 1000 : 0
    return { until: assistanceUntil }
  }
  function helpState(r) {
    if (r.request) return support.status(r.request)
    return assistanceUntil > now() ? 'available' : 'closed'
  }
  const live = new Map()
  const stop = new Map()
  function sweep() {
    const time = now()
    for (const [key, until] of stop) if (until < time) stop.delete(key)
    for (const [key, r] of live)
      if (time - r.last > 35000 && !(r.leaseUntil > time)) {
        live.delete(key)
        broadcast()
      }
  }
  const list = () => {
    sweep()
    return [...live.values()].map((r) => ({ id: r.id, ...r.summary, pending: r.command?.action }))
  }
  function control({ action, id }, owner) {
    check(owner, 403)
    sweep()
    const r = [...live.values()].find((x) => x.id === id)
    check(r, 409)
    one(action, ['check', 'prepare', 'disconnect'])
    check(!r.command || action === 'disconnect', 409)
    r.command = { id: randomUUID(), action }
    broadcast()
    return { ok: true }
  }
  function perform(peer, action, data) {
    check(/^[a-f0-9]{64}$/.test(peer), 403)
    sweep()
    if (action === 'end') {
      if (live.delete(peer)) broadcast()
      return { ok: true }
    }
    let r = live.get(peer)
    if (action === 'report') {
      if (stop.has(peer) || r?.command?.action === 'disconnect') {
        if (live.delete(peer)) broadcast()
        stop.set(peer, now() + 3600000)
        return { command: { action: 'disconnect' } }
      }
      const summary = observation(data)
      if (!r) {
        check(live.size < 12, 429)
        r = { id: randomUUID() }
        live.set(peer, r)
      }
      r.last = now()
      const ack = r.command && r.command.id === data.ack
      if (ack) delete r.command
      const changed = JSON.stringify(summary) !== JSON.stringify(r.summary)
      r.summary = summary
      if (ack || changed) broadcast()
      const jobs = sql(
        "SELECT id,name,material,size FROM jobs WHERE status='queued' OR (status='sending' AND until<?) ORDER BY created LIMIT 10"
      ).all(now())
      return { ok: true, command: r.command, jobs, help: helpState(r) }
    }
    check(r && r.command?.action !== 'disconnect', 403)
    if (action === 'help') {
      if (!r.request) {
        check(helpState(r) === 'available', 403)
        // Only the host-generated station ID reaches a fixed diagnostic request.
        // No remote text, media, host paths or instructions can enter the thread.
        r.request = support.start(r.id)
        assistanceUntil = 0
      }
      return { ok: true, help: helpState(r) }
    }
    const { id, sha, lease } = data
    check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id))
    // Claim a specific job only on local selection. Share leases with the old bridge.
    if (action === 'claim') {
      check(!r.lease || r.leaseUntil <= now(), 409)
      const ticket = randomUUID()
      const job = sql(
        "UPDATE jobs SET status='sending',lease=?,until=? WHERE id=? AND (status='queued' OR (status='sending' AND until<?)) RETURNING hash"
      ).get(ticket, now() + 180000, id, now())
      check(job, 409)
      r.lease = ticket
      r.leaseUntil = now() + 180000
      broadcast()
      return { lease: ticket, sha: job.hash }
    }
    check(lease && r.lease === lease, 403)
    if (action === 'ack') {
      const result = sql(
        "UPDATE jobs SET status='delivered',lease=NULL WHERE id=? AND status='sending' AND lease=? AND hash=?"
      ).run(id, lease, sha)
      check(result.changes === 1, 409)
    } else if (action === 'release') {
      sql("UPDATE jobs SET status='queued',lease=NULL WHERE id=? AND lease=? AND status='sending'").run(
        id,
        lease
      )
    } else check(false, 404)
    delete r.lease
    delete r.leaseUntil
    broadcast()
    return { ok: true }
  }
  function file(peer, id) {
    const lease = live.get(peer)?.lease
    check(lease, 403)
    const job = sql("SELECT file FROM jobs WHERE id=? AND status='sending' AND lease=? AND until>?").get(
      id,
      lease,
      now()
    )
    check(job, 409)
    return job.file
  }
  return { list, control, perform, file, sweep, arm }
}
