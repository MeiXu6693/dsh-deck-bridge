import { randomUUID } from 'node:crypto'
import { registerOfficialPhone } from './official.js'
import { installTerminalSkill, terminalState } from './terminal-diagnostics.js'
import { terminalRegistration } from './remote-terminal.js'

const endpoint = 'dsh-deck-bridge/phone'
const methods = new Set(['phone/capabilities', 'tools/list', 'deck/claimTurn', 'deck/releaseTurn', 'tools/call'])
const tools = new Set(['phone_list_apps', 'phone_launch_app', 'phone_observe', 'phone_screenshot',
  'phone_list_elements', 'phone_tap', 'phone_scroll', 'phone_type_text', 'phone_clear_text', 'phone_back',
  'phone_press_key', 'hand_to_user'])
const failure = code => Object.assign(new Error('Deck Remote: ' + code), { code })
const validSession = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)

// Each carrier admits its own peer. v2 has a single phone for this Host.
// A v1 phone remains restricted to the Session it explicitly bound.
export function installRemote(owner, active) {
  let remote, unregister
  const webHost = randomUUID().replaceAll('-', '')
  const bound = new Map()
  const routes = {
    get: id => validSession(id) ? bound.get(null) ?? bound.get(id) : undefined,
    values: () => bound.values(),
  }
  const streams = new Set()
  const relayed = new Set()
  const syncTerminal = terminalRegistration(active, routes)
  const refreshSkills = installTerminalSkill(active, id => {
    const route = routes.get(id)
    return route?.ready && !route.closed ? route : undefined
  }, (route, agent, signal) => route.request(route, 'phone/capabilities', {}, 'automatic', signal, undefined, agent.session.id))
  let disposed = false
  async function accept(stream, peer) {
    if (disposed || !peer || streams.size >= 4) return
    streams.add(stream)
    const route = new PhoneStream(stream)
    const timeout = setTimeout(() => stream.close(), 15000)
    const close = () => {
      clearTimeout(timeout)
      if (bound.get(route.session) === route) {
        bound.delete(route.session)
        if (route.ready) refreshSkills()
      }
      route.end()
      streams.delete(stream)
    }
    stream.signal.addEventListener('abort', close, { once: true })
    try {
      for await (const frame of route.read()) {
        if (route.session === undefined) {
          if (frame.op !== 'bind' || stream.signal.aborted || disposed) return
          const host = frame.v === 2 && frame.scope === 'host' && frame.readyAck === true && frame.session === undefined
          if (!host && (frame.v !== 1 || !validSession(frame.session))) return
          // Never route a call to another device on conflict or silently
          // promote a legacy, session-only connection to Host access.
          if (host ? bound.size !== 0 : bound.has(null) || bound.has(frame.session)) return
          route.session = host ? null : frame.session
          bound.set(route.session, route)
          const identity = host ? { v: 2, scope: 'host' } : { v: 1, session: route.session }
          // 旧版 App 兼容：所有在用 APK 都声明 readyAck 后，删除无确认的分支，保留能力校验。
          const confirm = frame.readyAck === true
          await route.write({ op: 'bound', ...identity, ...(confirm && { readyAck: true }) })
          // Older phones accept requests only after "bound". Keep reading the
          // same stream while the phone checks its local tool service.
          void route.request(route, 'phone/capabilities', {}, 'automatic', stream.signal).then(info => {
            if (route.closed) return
            if (info?.schemaVersion !== 1 || !Array.isArray(info.tools) ||
                (!info.tools.includes('phone_list_apps') &&
                 !['available', 'recoverable'].includes(terminalState(info.androidTerminal)))) return stream.close()
            clearTimeout(timeout)
            route.ready = true
            refreshSkills()
            if (confirm) return route.write({ op: 'ready', ...identity })
          }).catch(() => { if (!route.closed) stream.close() })
        } else if (!route.receive(frame)) return
      }
    } finally {
      stream.signal.removeEventListener('abort', close)
      close()
    }
  }
  // Cordis may replace a service value without replacing its provider fiber.
  // Each Host runtime has its own stream catalog and checks its own grants.
  function detach() {
    const remove = unregister
    unregister = undefined
    remote = undefined
    for (const stream of [...relayed]) stream.close()
    remove?.()
  }
  function reconcile() {
    if (disposed) return
    syncTerminal()
    const next = active.get('dsHarnessRemote')
    if (next === remote) return
    detach()
    if (typeof next?.registerPluginStream !== 'function') return
    const release = next.registerPluginStream(owner, endpoint, (stream, peer) => {
      if (next !== remote || next !== active.get('dsHarnessRemote')) return stream.close()
      relayed.add(stream)
      return accept(stream, peer).finally(() => relayed.delete(stream))
    })
    unregister = release
    remote = next
  }
  active.inject(['webServer'], scope => {
    if (typeof scope.webServer?.register !== 'function') return
    scope.effect(() => registerOfficialPhone(scope.webServer, accept))
  })
  active.effect(() => {
    reconcile()
    const watch = setInterval(() => {
      try { reconcile() } catch { /* The replacement may still be starting. */ }
    }, 2000)
    watch.unref?.()
    return () => {
      disposed = true
      clearInterval(watch)
      detach()
      for (const stream of [...streams]) stream.close()
      bound.clear()
    }
  })
  active.provide('deckPhoneBridge', {
    workflowScope(sessionId) {
      const route = routes.get(sessionId)
      return !disposed && route?.ready && !route.closed ? route.workflowScope : undefined
    },
    open() {
      if (disposed) throw failure('CLOSED')
      return { webHost, transport: createTransport(routes, webHost) }
    },
  })
}

class PhoneStream {
  constructor(stream) {
    this.stream = stream
    this.pending = new Map()
    this.tail = Promise.resolve()
    this.turn = null
    this.closed = false
    this.workflowController = new AbortController()
    this.workflowScope = Object.freeze({ signal: this.workflowController.signal })
  }

  async *read() {
    // Each write may arrive fragmented. Reject oversized or truncated messages.
    let parts = [], size = 0
    while (!this.stream.signal.aborted) {
      const bytes = await this.stream.read()
      if (bytes === null) return
      let start = 0
      while (start < bytes.length) {
        const index = bytes.indexOf(10, start)
        const chunk = bytes.subarray(start, index < 0 ? bytes.length : index)
        size += chunk.length
        if (size > 16 * 1024 * 1024) throw failure('FRAME_TOO_LARGE')
        parts.push(chunk)
        if (index < 0) break
        const frame = JSON.parse(Buffer.concat(parts, size).toString('utf8'))
        parts = []
        size = 0
        start = index + 1
        yield frame
      }
    }
  }

  write(frame) {
    const bytes = Buffer.from(JSON.stringify(frame) + '\n')
    if (bytes.length > 1024 * 1024) return Promise.reject(failure('FRAME_TOO_LARGE'))
    const send = this.tail.then(() => {
      if (this.closed) throw failure('CLOSED')
      return this.stream.write(bytes)
    })
    this.tail = send.catch(() => this.stream.close())
    return send
  }

  receive(frame) {
    if (frame?.op !== 'reply' || typeof frame.id !== 'string') return false
    const item = this.pending.get(frame.id)
    if (!item) return true // late answer after cancellation
    if (this.session === null && frame.session !== item.session) return false
    if (frame.error || !frame.result || typeof frame.result !== 'object') {
      item.finish(failure('REMOTE_CALL_FAILED'))
    } else item.finish(null, frame.result)
    return true
  }

  request(owner, method, params, scope, signal, fixedId, session = this.session) {
    if (signal?.aborted || this.closed) throw failure('CANCELLED')
    const host = this.session === null
    // Only the initial capability probe has no Session. Tool call IDs can
    // repeat across Sessions, so use a distinct transport ID on the shared wire.
    if (host ? !validSession(session) && !(session === null && !this.ready && method === 'phone/capabilities')
      : session !== this.session) throw failure('INVALID_BINDING')
    const id = host ? randomUUID() : fixedId ?? randomUUID()
    const identity = host ? { session } : {}
    if (this.pending.size >= 8 || this.pending.has(id)) throw failure('BUSY')
    return new Promise((resolve, reject) => {
      const abort = () => {
        finish(failure('CANCELLED'))
        this.write({ op: 'cancel', id, ...identity }).catch(() => {})
      }
      const timer = setTimeout(abort, scope === 'user' ? 600000 : 120000)
      const finish = (err, value) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.pending.delete(id)
        if (err) reject(err)
        else resolve(value)
      }
      this.pending.set(id, { owner, session, finish, abort })
      signal?.addEventListener('abort', abort, { once: true })
      this.write({ op: 'request', method, params, scope, id, ...identity,
        ...(host && fixedId !== undefined && { callId: fixedId }) }).catch(() => finish(failure('CLOSED')))
    })
  }

  end() {
    this.closed = true
    this.workflowController.abort()
    this.turn = null
    for (const item of this.pending.values()) item.finish(failure('CLOSED'))
  }
}

function createTransport(routes, webHost) {
  const owner = Symbol()
  let closed = false
  function routeFor(binding) {
    const session = binding?.agent?.session
    if (closed) throw failure('CLOSED')
    if (binding?.hostId !== webHost || !validSession(session?.id) ||
        binding.sessionId !== session.id || session.header?.origin === 'subagent') throw failure('INVALID_BINDING')
    const route = routes.get(session.id)
    if (!route?.ready || route.closed) throw failure('PHONE_NOT_CONNECTED')
    return route
  }
  async function rpc(method, params, binding, signal, fixedId) {
    const route = routeFor(binding)
    const session = binding.sessionId
    if (!methods.has(method)) throw failure('UNSUPPORTED_METHOD')
    const user = binding.toolScope === 'user'
    if (method === 'tools/call') {
      if (!tools.has(params?.name) || user !== (params.name === 'hand_to_user')) throw failure('UNSUPPORTED_TOOL')
      if (route.turn?.owner !== owner || route.turn.session !== session ||
          route.turn.token !== params?._meta?.turnToken) throw failure('PERMISSION_CHANGED')
    }
    if (fixedId !== undefined && (method !== 'tools/call' || params.name !== 'hand_to_user' ||
        typeof fixedId !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/.test(fixedId))) throw failure('INVALID_REQUEST')
    if (method === 'deck/releaseTurn') {
      if (route.turn?.owner !== owner || route.turn.session !== session || route.turn.token !== params?.token) return {}
    }
    const result = await route.request(owner, method, params, user ? 'user' : 'automatic', signal, fixedId, session)
    if (method === 'deck/releaseTurn' && route.turn?.owner === owner &&
        route.turn.session === session && route.turn.token === params.token) route.turn = null
    if (method === 'deck/claimTurn' && !result.isError) {
      if (closed || route.closed || routes.get(session) !== route) throw failure('CLOSED')
      route.turn = { owner, token: params.token, session }
    }
    return result
  }
  async function call(name, args, binding, signal) {
    const meta = { callId: randomUUID(), turnToken: binding.turnToken }
    for (const key of ['cuaApplicationId', 'androidUse', 'windowOnly', 'captureOnly']) {
      if (binding[key] !== undefined) meta[key] = binding[key]
    }
    if (name === 'phone_tap' && typeof binding.refSystemInput === 'boolean' &&
        typeof args.ref === 'string' && args.clicks === 1) {
      meta.refSystemInput = binding.refSystemInput
      if (!binding.refSystemInput && ['ACTION_CLICK', 'ACTION_CONTEXT_CLICK', 'ACTION_LONG_CLICK'].includes(binding.nativeAction)) {
        meta.nativeAction = binding.nativeAction
      }
    }
    const clean = { ...args }
    delete clean._meta
    const result = await rpc('tools/call', { name, arguments: clean, _meta: meta }, binding, signal)
    const parts = Array.isArray(result.content) ? result.content : []
    const text = parts.filter(x => x.type === 'text').map(x => x.text).join('\n')
    let content
    try { content = JSON.parse(text) } catch { throw failure('INVALID_TOOL_RESULT') }
    if (result.isError) {
      const code = content?.error ?? content?.code
      const error = failure(typeof code === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(code) ? code : 'MCP_TOOL_ERROR')
      // Preserve the same bounded, device-authored guidance as the local transport.
      if (typeof content?.agentMessage === 'string' && content.agentMessage.length > 0 && content.agentMessage.length <= 2000) {
        error.message = content.agentMessage
        error.hasAgentMessage = true
      }
      throw error
    }
    const images = parts.filter(x => x.type === 'image').map(({ data, mimeType }) => ({ data, mimeType }))
    return { content, images, androidUse: result.structuredContent?.androidUse }
  }
  function isTurnActive(binding, token) {
    const route = routes.get(binding.sessionId)
    return !closed && !!route?.ready && !route.closed && route.turn?.owner === owner &&
      route.turn.session === binding.sessionId && route.turn.token === token
  }
  function cancel(binding) {
    for (const route of routes.values()) {
      for (const item of route.pending.values()) {
        if (item.owner === owner && (!binding || item.session === binding.sessionId)) item.abort()
      }
    }
  }
  async function close() {
    closed = true
    cancel()
    for (const route of routes.values()) if (route.turn?.owner === owner) route.stream.close()
  }
  return { rpc, rpcWithId: rpc, call, isTurnActive, cancel, close }
}
