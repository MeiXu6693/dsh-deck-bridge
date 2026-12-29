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
  const hint = !tools.has('phone_press_key') || (!tools.has('phone_screenshot') && !tools.has('phone_observe'))
    ? '优先按 clickable 或 clickable-ancestor 选目标，保留完整编号。仅当手机明确提示未派发且可用系统输入时，重新核对编号并遵循审批。不猜坐标，不重放，不尝试未列出的方法。'
    : ''
  return '手机可用操作为' + actions.join('、') + '。' + hint
}

export function terminalDiagnostic({ info, bundle, tool, backend, policy, caps, cua, handoff }) {
  const state = terminalState(info)
  const parts = []
  if (cua === false) parts.push('本步未提供手机界面操作工具')
  const name = '持久终端（Persistent terminals）'
  switch (bundle) {
    case 'enabled': break
    case 'disabled': parts.push(name + '未启用，入口在 DSH「插件 → 更多」'); break
    case 'missing': parts.push(name + '不可用，请在 DSH 插件页检查安装'); break
    case 'failed': parts.push(name + '加载失败，请在 DSH 插件页查看错误'); break
    default: parts.push(name + '状态未知')
  }
  if (state === 'off') parts.push('Android 终端已关闭')
  if (state === 'unavailable') parts.push('Android 终端不可用')
  if (state === 'unknown') parts.push('Android 终端状态未知')
  if (state === 'off') parts.push('入口在「自动电脑操作 → Android 设备与权限 → Android 终端」')
  if (state === 'unavailable') parts.push('需检查「自动电脑操作 → 手机连接」是否具备命令执行权限')
  if (tool === false && bundle === 'enabled') parts.push('本步未提供终端工具')
  if (backend === false && bundle === 'enabled') parts.push('Android 终端后端尚未注册')
  if (policy !== 'danger-full-access') {
    const mode = policy === 'workspace-write' ? '工作区可写' : policy === 'read-only' ? '只读' : ''
    parts.push((mode ? '会话为「' + mode + '」' : '会话访问级别未知') + '，Android 终端需要「完全访问」')
  }
  if (policy === 'danger-full-access' && tool && backend && bundle === 'enabled' &&
      (state === 'available' || state === 'recoverable')) {
    if (state === 'recoverable') parts.push('打开终端时可尝试恢复连接')
    parts.push('确需在手机执行命令时用 terminal_open({type:"android"})，以返回的实际 UID 判断身份')
    parts.push('断线后先检查现状，不重发结果未知的操作')
  } else {
    if (bundle === 'enabled' && (tool == null || backend == null)) parts.push('未能确认本步的手机终端能力')
    parts.push('仅在必须执行手机命令（如查询手机进程）时说明缺少的条件，请用户决定是否开启')
  }
  parts.push('优先用本步已授权工具完成可做的部分，缺能力时说明受限步骤。bash 运行在 DSH 主机，不能代替手机终端。不得换通道绕过拒绝')
  return 'Android Use · ' + phoneHint(caps, handoff) + parts.join('。') + '。'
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
          caps: cua ? caps : undefined, info: caps.androidTerminal, bundle, cua,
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
