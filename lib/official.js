// The official Web login owns authentication, TLS, device revocation and the
// Peer. Each HTTP request must belong to that same live Peer. The handle only
// correlates requests. A long poll works behind buffering reverse proxies.
const maxFrame = 16 * 1024 * 1024
const path = '/api/dsh-deck-bridge/phone'

export function registerOfficialPhone(server, accept) {
  const channels = new Map()
  let stopped = false
  const unregister = server.register({ kind: 'exact', path, auth: 'required', handler })
  return () => {
    stopped = true
    for (const stream of [...channels.values()]) stream.close()
    unregister()
  }

  async function handler(req, res, peer) {
    const answer = (status, data = '') => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ data }))
    }
    if (stopped || peer?.principal?.kind !== 'owner' || !peer.signal || peer.signal.aborted) return answer(403)
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json') return answer(400)
    let message
    try {
      const parts = []
      let size = 0
      for await (const bytes of req) {
        size += bytes.length
        if (size > 2 * 1024 * 1024) return answer(413)
        parts.push(bytes)
      }
      message = JSON.parse(Buffer.concat(parts).toString('utf8'))
    } catch { return answer(400) }
    const { handle, op } = message || {}
    if (typeof handle !== 'string' || !/^[a-f0-9-]{36}$/.test(handle)) return answer(400)
    if (stopped || peer.signal.aborted) return answer(403)
    if (op === 'probe') return answer(200, 'phone.v1')
    const channel = channels.get(handle)
    if (op === 'open') {
      if (channel || channels.size >= 4) return answer(409)
      const stream = createChannel(peer, () => channels.delete(handle))
      channels.set(handle, stream)
      void accept(stream, peer).then(stream.close, stream.close)
      return answer(200)
    }
    if (!channel || channel.peer !== peer) return answer(410)
    const { close, poll, receive } = channel
    if (op === 'close') {
      close()
      return answer(200)
    }
    if (op === 'write' && typeof message.data === 'string' && typeof message.more === 'boolean') {
      if (receive(message.data, message.more)) return answer(200)
      close()
      return answer(400)
    }
    if (op !== 'read') return answer(400)
    const waiting = poll()
    if (!waiting) return answer(409)
    const lost = () => { if (!res.writableEnded) close() }
    res.once('close', lost)
    const packet = await waiting
    res.off('close', lost)
    if (packet === null) return answer(410)
    answer(200, packet)
  }
}

function createChannel(peer, remove) {
  const controller = new AbortController()
  const { signal } = controller
  const incoming = [], outgoing = []
  let parts = [], size = 0, wake, respond, idle, timer
  function refresh() {
    clearTimeout(idle)
    idle = setTimeout(close, 45000)
    idle.unref?.()
  }
  function close() {
    if (signal.aborted) return
    clearTimeout(timer)
    clearTimeout(idle)
    peer.signal.removeEventListener('abort', close)
    remove()
    controller.abort()
    wake?.(null)
    respond?.(null)
    incoming.length = outgoing.length = parts.length = 0
  }
  refresh()
  peer.signal.addEventListener('abort', close, { once: true })
  return {
    peer, signal, close,
    read() {
      if (signal.aborted) return Promise.resolve(null)
      if (incoming.length) return Promise.resolve(incoming.shift())
      return new Promise(resolve => { wake = resolve })
    },
    async write(bytes) {
      if (signal.aborted || outgoing.length >= 16) throw Error('Phone disconnected')
      const line = Buffer.from(bytes).toString('utf8')
      if (respond) respond(line)
      else outgoing.push(line)
    },
    receive(data, more) {
      const bytes = Buffer.from(data)
      size += bytes.length
      if (signal.aborted || !bytes.length || size > maxFrame + 1 || parts.length >= 128 || incoming.length >= 8) return false
      parts.push(bytes)
      if (more) return true
      const frame = Buffer.concat(parts, size)
      parts = []
      size = 0
      if (frame.at(-1) !== 10 || frame.indexOf(10) !== frame.length - 1) return false
      if (wake) { const done = wake; wake = undefined; done(frame) }
      else incoming.push(frame)
      return true
    },
    poll() {
      if (respond || signal.aborted) return
      refresh()
      if (outgoing.length) return Promise.resolve(outgoing.shift())
      return new Promise(resolve => {
        respond = packet => {
          clearTimeout(timer)
          respond = undefined
          resolve(packet)
        }
        timer = setTimeout(() => respond(''), 15000)
        timer.unref?.()
      })
    },
  }
}
