// One relay per browser profile. Binding two Iroh endpoints to the same
// device id disconnects the earlier tab. The Web Lock belongs to the tab
// holding the socket, never to a design or to its selected view.
export function sharedLink(peer, { invoke, changed, close, identify, reload }) {
  const name = 'partloom.genie.v1.' + peer
  const channel = new BroadcastChannel(name)
  const responses = new Map()
  let release,
    election,
    disposed = false
  function send(packet) {
    if (!disposed) channel.postMessage(packet)
  }
  function interrupt() {
    for (const { reject } of responses.values()) reject(Error('Genie Link מתחדש'))
    responses.clear()
  }
  function leave() {
    if (release) {
      close()
      release()
      release = null
      send({ type: 'released' })
    }
    interrupt()
  }
  function elect() {
    if (disposed) return Promise.reject(Error('Disconnected'))
    if (release) return true
    // Never leave the callback until the endpoint is closed. The browser
    // automatically releases this exclusive lock when a renderer exits.
    if (!election)
      election = new Promise((resolve, reject) => {
        navigator.locks
          .request(name, { ifAvailable: true }, (lock) => {
            if (disposed || !lock) return resolve(false)
            const hold = new Promise((done) => {
              release = done
            })
            reload()
            resolve(true)
            return hold
          })
          .catch(reject)
      }).finally(() => {
        election = null
      })
    return election
  }
  async function serve(request) {
    const { id, client, path, form, file } = request
    if (client && identify() && client !== identify()) return send({ type: 'changed' })
    const lease = release
    try {
      let data = request.body
      if (form) {
        data = new FormData()
        for (const [key, value] of form) data.append(key, value)
      }
      const result = await invoke(path, data, file)
      if (release === lease) send({ type: 'reply', id, result })
    } catch (e) {
      if (release === lease)
        send({ type: 'reply', id, error: e.message || 'Genie Link', status: e.status })
    }
  }
  channel.onmessage = ({ data }) => {
    if (data.type === 'changed') changed()
    if (data.type === 'released') {
      interrupt()
      if (!document.hidden) changed()
    }
    if (data.type === 'yield' && release) leave()
    if (data.type === 'request' && release) void serve(data)
    if (data.type === 'reply') {
      const pending = responses.get(data.id)
      if (!pending) return
      reload()
      if (data.error) pending.reject(Object.assign(Error(data.error), { status: data.status }))
      else pending.resolve(data.result)
    }
  }
  return {
    changed() {
      if (release) send({ type: 'changed' })
    },
    dispose() {
      leave()
      disposed = true
      channel.close()
    },
    async call(path, body, file, pairing) {
      if (await elect()) return invoke(path, body, file)
      if (disposed) throw Error('Disconnected')
      // Explicit invite tokens are redeemed in the requesting tab only.
      if (pairing) {
        send({ type: 'yield' })
        throw Error('Genie Link מתחדש')
      }
      const id = crypto.randomUUID()
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(
            () => reject(Error('Genie Link לא הגיב')),
            file || body ? 155000 : path === 'state' ? 12000 : 40000
          )
          responses.set(id, { resolve, reject })
          const multipart = body instanceof FormData
          send({
            type: 'request',
            id,
            path,
            file,
            client: identify(),
            form: multipart ? [...body] : null,
            body: multipart ? null : body,
          })
        })
      } finally {
        clearTimeout(timer)
        responses.delete(id)
      }
    },
  }
}
