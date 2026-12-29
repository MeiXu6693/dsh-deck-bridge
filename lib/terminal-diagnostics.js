// Use DSH's per-turn context waterfall. Optional terminals are isolated in
// their own group and their inventory is independent of the phone connection.
const terminalBundle = '@deepseek-ai/dsh-experimental-terminal-bundle'

async function bundleState(ctx) {
  const manager = ctx.get('pluginManager')
  if (!manager?.listBundles) return 'unknown'
  const rows = await manager.listBundles({ names: [terminalBundle] })
  const row = rows.find(item => item.name === terminalBundle)
  // "installed" means profile-owned. A bundled copy is available even
  // when installed=false (availability=installation).
  if (!row || row.availability === 'missing') return 'missing'
  if (row.error) return 'failed'
  return row.enabled ? 'enabled' : 'disabled'
}

function registered(ctx, agent, step, name) {
  if (step?.agent === agent && Array.isArray(step.declarations)) {
    return step.declarations.some(tool => tool.name === name)
  }
  const tools = ctx.get('tools')
  if (!tools?.get) return
  return Boolean(tools.get(name, agent))
}

function androidBackend(ctx) {
  const entries = ctx.get('loader')?.entries?.() ?? []
  for (const entry of entries) {
    if (entry.options?.id !== 'optional-terminal-registry' ||
        entry.options.name !== '@deepseek-ai/dsh-terminal') continue
    return entry.ctx.get('terminals')?.listBackends?.().includes('android')
  }
  return ctx.get('terminals')?.listBackends?.().includes('android')
}

// 旧版 App 兼容：所有在用 APK 都发送 state 后，删掉下方 mode/helper 解析。
// Compatibility with devices that still send a detailed status. Only the
// coarse result may cross into a prompt, even when a route carries a label.
export function terminalState(info) {
  if (info?.state !== undefined) {
    return ['available', 'recoverable', 'unavailable', 'off'].includes(info.state) ? info.state : 'unknown'
  }
  if (info?.mode === 'off') return 'off'
  if (info?.mode === 'root') return info.rootEnabled === true ? 'available' : 'unavailable'
  if (info?.mode !== 'helper') return 'unknown'
  if (['shizuku', 'adb', 'shell', 'root-shell'].includes(info.helper)) return 'available'
  return info.helper === 'none' && info.helperRecovery === true ? 'recoverable' : 'unavailable'
}

function phoneHint(caps, handoff) {
  if (!Array.isArray(caps?.tools)) return ''
  const tools = new Set(caps.tools)
  if (!tools.has('phone_list_apps')) return ''
  if (!tools.has('phone_launch_app')) return '手机仅支持查找应用。'
  if (!tools.has('phone_list_elements')) return '手机支持查找和启动应用，无法核实启动后的窗口。'
  if (!tools.has('phone_tap')) return '手机可查找和启动应用。窗口只读，仅能尝试读取系统允许的文字，无法操作控件。读取受限时停止并告知用户。'
  const actions = ['查看窗口', '点击']
  if (tools.has('phone_screenshot') || tools.has('phone_observe')) actions.push('截图')
  if (tools.has('phone_scroll')) actions.push('滚动')
  if (tools.has('phone_type_text') && tools.has('phone_clear_text')) actions.push('替换字段')
  if (tools.has('phone_type_text') && caps.focusedTextInsertion === true) actions.push('光标插入')
  if (tools.has('phone_back')) actions.push('返回')
  if (tools.has('phone_press_key')) actions.push('编辑及导航键')
  if (handoff && tools.has('hand_to_user')) actions.push('请用户接管')
  const hint = !tools.has('phone_screenshot') && !tools.has('phone_observe')
    ? '按当前控件树的 clickable 或 clickable-ancestor 选择目标，保留完整编号。没有可点击目标时停止，不猜坐标，不尝试未列出的方法。'
    : ''
  return '手机可用操作为' + actions.join('、') + '。' + hint
}

export function terminalDiagnostic({ info, bundle, tool, backend, policy, caps, handoff }) {
  const state = terminalState(info)
  const parts = []
  const name = '持久终端（Persistent terminals）'
  switch (bundle) {
    case 'enabled': break
    case 'disabled': parts.push(name + '未启用，可在 DSH 插件页开启'); break
    case 'missing': parts.push(name + '不可用，请在 DSH 插件页检查安装'); break
    case 'failed': parts.push(name + '加载失败，请在 DSH 插件页查看错误'); break
    default: parts.push(name + '状态未知')
  }
  if (state === 'off') parts.push('Android 终端已关闭')
  if (state === 'unavailable') parts.push('Android 终端不可用')
  if (state === 'unknown') parts.push('Android 终端状态未知')
  if (state === 'off' || state === 'unavailable') parts.push('请在自动电脑操作 → Android 设备与权限检查')
  if (tool === false) parts.push('此会话未提供 terminal_open')
  if (backend === false && bundle === 'enabled') parts.push('Android 终端后端尚未注册')
  if (policy !== 'danger-full-access') {
    const mode = policy === 'workspace-write' ? '工作区可写' : policy === 'read-only' ? '只读' : ''
    parts.push((mode ? '会话为「' + mode + '」' : '会话访问级别未知') + '，Android 终端需要「完全访问」')
  } else if (tool && backend && bundle === 'enabled' && (state === 'available' || state === 'recoverable')) {
    if (state === 'recoverable') parts.push('打开终端时可尝试恢复连接')
    parts.push('查询手机存储、应用版本、进程或资源占用用 terminal_open({type:"android"})，以返回的实际 UID 判断身份')
    parts.push('断线后先检查现状，不重发结果未知的操作')
  }
  return 'Android Use · ' + phoneHint(caps, handoff) + [...parts, 'bash 运行在 DSH 主机'].join('。') + '。'
}

function optional(read) {
  try { return read() } catch { return undefined }
}

export function installDiagnostics(ctx, inspect) {
  ctx.inject(['systemPrompt', 'sandboxPolicy'], scope => {
    scope.on('system-prompt/assemble', async (_, { agent, signal, toolStep }, next) => {
      const session = agent?.session
      if (!session?.id || session.header?.origin === 'subagent' || signal?.aborted) return next()
      // The phone may be asleep. Never stall prompt assembly on a lost poll.
      const controller = new AbortController()
      const abort = () => controller.abort()
      const timeout = setTimeout(abort, 900)
      signal?.addEventListener('abort', abort, { once: true })
      const status = async () => {
        const read = inspect(agent, controller.signal)
        if (!read) return
        const [caps, bundle] = await Promise.all([read, bundleState(scope).catch(() => 'unknown')])
        if (!caps || caps.schemaVersion !== 1 || controller.signal.aborted) return
        const offered = name => optional(() => registered(scope, agent, toolStep, name))
        const cua = offered('cua_run_code') || offered('cua')
        return terminalDiagnostic({
          caps: cua ? caps : undefined, info: caps.androidTerminal, bundle,
          handoff: cua && offered('mcp__deck_phone__hand_to_user'),
          tool: offered('terminal_open'),
          backend: optional(() => androidBackend(scope)),
          policy: optional(() => scope.sandboxPolicy.resolve({ session }).mode),
        })
      }
      try {
        const pending = Promise.race([
          status().catch(() => undefined),
          new Promise(done => controller.signal.addEventListener('abort', () => done(undefined), { once: true })),
        ])
        const assembly = await next()
        const text = await pending
        if (!text || signal?.aborted) return assembly
        return { ...assembly, contexts: [...assembly.contexts,
          { name: 'deck-android-status', text, interpolate: false }] }
      } finally {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
        abort()
      }
    })
  })
}
