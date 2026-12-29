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

// Only fixed device status codes cross into the tool error. No raw log output.
const problems = new Map([
  ['disabled', 'Android 终端已关闭'],
  ['root_disabled', '所选终端身份已停用'],
  ['access_disabled', '所选终端身份已停用'],
  ['root_unavailable', '所选终端身份不可用或未获授权，未切换身份'],
  ['access_unavailable', '所选终端身份不可用或未获授权，未切换身份'],
  ['helper_unavailable', '手机助手暂时无法打开终端'],
  ['identity', '终端实际 UID 与所选通道不符，连接已关闭'],
  ['changed', '终端设置或助手连接已变更，请重新打开终端'],
  ['limit', '手机终端已达连接上限，请先关闭不用的终端'],
  ['timeout', '手机终端连接超时'],
])
const settings = '自动电脑操作 → Android 设备与权限'

async function spawn(ctx, { owner, signal }, routes) {
  const session = owner.session
  const route = routes.get(session.id)
  const policy = () => ctx.sandboxPolicy.resolve({ session })
  const initial = policy()
  if (initial.mode !== 'danger-full-access') throw Error('Android sh cannot enforce a restricted DSH sandbox. Android 终端需要会话为完全访问。')
  const roots = p => JSON.stringify([...(p.additionalWritableRoots ?? [])].sort())
  const checkPolicy = () => {
    const current = policy()
    if (!route?.ready || route.closed || routes.get(session.id) !== route || session.header?.origin === 'subagent') {
      throw Error('Android phone not connected to this session. 请检查 Deck 的主机连接和' + settings)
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
  }, 'automatic', undefined, undefined, session.id)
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
    const opened = await call('open').catch(() => {
      signal?.throwIfAborted()
      checkPolicy()
      throw Error('手机未能打开 Android 终端，请检查连接及' + settings)
    })
    signal?.throwIfAborted()
    checkPolicy()
    if (typeof opened?.route !== 'string' || opened.issue) {
      throw Error((problems.get(opened?.issue) || 'Android 终端不可用') + '。请检查' + settings)
    }
    // Accept the old labelled greeting, but expose only a recognized UID.
    const uid = /^(?:uid=(0|2000)|[^()\r\n]{1,80} \(uid=(0|2000)\))$/.exec(opened.route)
    if (!uid) throw Error(problems.get('identity'))
    backend = terminal(socket, 'uid=' + (uid[1] ?? uid[2]), checkPolicy)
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
