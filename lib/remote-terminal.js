import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'

// The optional DSH bundle isolates "terminals" in a Cordis group. Join
// only that service's scope under our own plugin lifetime. The loader can
// replace the group (and therefore its scope label) while Remote stays up.
export function terminalRegistration(active, routes) {
  let label, fiber
  return () => {
    const entries = active.get('loader')?.entries?.() ?? []
    let next
    for (const entry of entries) {
      if (entry.options.id !== 'optional-terminal-registry' || entry.options.name !== '@deepseek-ai/dsh-terminal') continue
      next = entry.ctx[Symbol.for('cordis.isolate')]?.terminals
      break
    }
    if (fiber && label === next) return
    fiber?.dispose()
    const scope = next == null ? active : active.isolate('terminals', next)
    fiber = scope.inject(['terminals', 'sandboxPolicy'], ctx => installAndroidTerminal(ctx, routes))
    label = next
  }
}

// The persistent-terminal plugin owns the session. Use its Android backend
// contract and the same owner policy as the local Deck terminal.
export function installAndroidTerminal(ctx, routes) {
  ctx.terminals.registerBackend({ type: 'android', spawn: spec => spawn(ctx, spec, routes) })
}

async function spawn(ctx, { owner, signal }, routes) {
  const session = owner.session
  const route = routes.get(session.id)
  const policy = () => ctx.sandboxPolicy.resolve({ session })
  const initial = policy()
  if (initial.mode !== 'danger-full-access') throw Error('Android sh cannot enforce a restricted DSH sandbox')
  const roots = p => JSON.stringify([...(p.additionalWritableRoots ?? [])].sort())
  const checkPolicy = () => {
    const current = policy()
    if (!route?.ready || route.closed || routes.get(session.id) !== route || session.header?.origin === 'subagent') {
      throw Error('Android phone not connected to this session')
    }
    if (current.mode !== initial.mode || current.workspaceRoot !== initial.workspaceRoot || roots(current) !== roots(initial)) {
      throw Error('Session sandbox settings changed. Open a new terminal.')
    }
  }
  checkPolicy()
  signal?.throwIfAborted()
  const id = randomUUID()
  const call = async (op, fields) => route.request(id, 'terminal/' + op, {
    session: session.id, terminal: id, ...fields,
  }, 'automatic')
  let backend
  const socket = {
    destroyed: false,
    writableNeedDrain: false,
    destroy() {
      if (socket.destroyed) return
      socket.destroyed = true
      backend?.exited()
      if (!route.closed) void call('close').catch(() => {})
    },
    write(text) {
      socket.writableNeedDrain = true
      void call('write', { text }).catch(socket.destroy).finally(() => { socket.writableNeedDrain = false })
    },
  }
  try {
    const opened = await call('open')
    signal?.throwIfAborted()
    checkPolicy()
    if (typeof opened?.route !== 'string') throw Error('Android terminal unavailable')
    backend = terminal(socket, opened.route, checkPolicy)
    const decoder = new StringDecoder('utf8')
    const read = async () => {
      while (!socket.destroyed) {
        const result = await call('read')
        if (socket.destroyed || result.closed) return
        checkPolicy()
        if (result.data) backend.append(decoder.write(Buffer.from(result.data, 'base64')))
      }
    }
    void read().then(socket.destroy, socket.destroy)
    return backend
  } catch (error) {
    socket.destroy()
    throw error
  }
}

const limit = 65536

function terminal(socket, route, checkPolicy) {
  let history = ''
  let truncated = false
  let active
  const status = () => socket.destroyed
    ? { kind: 'exited', exitCode: null, signal: null } : { kind: 'running' }
  return {
    motd: 'Android sh · ' + route + ' · cwd / · line mode, no PTY.',
    status,
    append(text) {
      history += text
      truncated ||= history.length > limit
      history = history.slice(-limit)
      active?.append(text)
    },
    exited() { active?.finish('session_exit') },
    startSend({ text, submit, signal }) {
      signal?.throwIfAborted()
      checkPolicy()
      if (active || socket.destroyed || socket.writableNeedDrain) throw Error('Android terminal not ready')
      if (Buffer.byteLength(text) > 16384 || text.includes('\0')) throw Error('Invalid Android input')
      let delta = ''
      let dropped = false
      let idle
      let resolve
      const done = new Promise(complete => { resolve = complete })
      const timeout = setTimeout(() => finish('timeout'), 10000)
      function finish(waitReason) {
        clearTimeout(idle)
        clearTimeout(timeout)
        signal?.removeEventListener('abort', cancel)
        active = undefined
        resolve({ viewport: delta, waitReason, sessionStatus: status(), truncated: dropped })
      }
      function cancel() {
        if (active?.finish !== finish) return false
        socket.destroy()
        finish('session_exit')
        return true
      }
      active = {
        finish,
        append(chunk) {
          delta += chunk
          dropped ||= delta.length > limit
          delta = delta.slice(-limit)
          clearTimeout(idle)
          idle = setTimeout(() => finish('inferred_idle'), 600)
        },
      }
      signal?.addEventListener('abort', cancel, { once: true })
      active.append('')
      socket.write(text + (submit ? '\n' : ''))
      return {
        done, cancel,
        readOutput() {
          const result = { delta, truncated: dropped }
          delta = ''
          dropped = false
          return result
        },
      }
    },
    read({ offset = 0, count = 100 } = {}) {
      const lines = history ? history.split('\n') : []
      const totalLines = lines.length
      const lineBegin = Math.min(totalLines, offset)
      const lineEnd = Math.min(totalLines, lineBegin + Math.min(count, 500))
      const text = lines.slice(totalLines - lineEnd, totalLines - lineBegin).join('\n')
      return { text, totalLines, lineBegin, lineEnd, truncated: truncated || lineEnd < totalLines }
    },
    async signal() { throw Error('Android line mode has no foreground process group. Use terminal_close.') },
    async close() { socket.destroy() },
  }
}
