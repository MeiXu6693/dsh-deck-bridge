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

function registered(ctx, agent) {
  const tools = ctx.get('tools')
  if (!tools?.get) return
  return Boolean(tools.get('terminal_open', agent))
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

function helperName(info) {
  switch (info?.helper) {
    case 'shizuku': return 'Shizuku 已连接'
    case 'adb': return '无线 ADB 已连接'
    case 'root-shell': return 'Root 启动的手机助手已连接（shell 身份）'
    case 'shell': return 'Android shell 已连接'
    case 'none': {
      const states = ['手机助手未连接']
      if (info.shizuku === 'authorized') states.push('Shizuku 已授权，尚未连接')
      if (info.shizuku === 'unauthorized') states.push('Shizuku 未授权')
      if (info.shizuku === 'disabled') states.push('Shizuku 已关闭')
      if (info.shizuku === 'stopped') states.push('Shizuku 未运行')
      if (info.adb === 'paired') states.push('无线 ADB 已配对，尚未连接')
      if (info.adb === 'disabled') states.push('无线 ADB 已关闭')
      return states.join('，')
    }
    default: return '手机助手连接状态未知'
  }
}

// Only fixed labels enter the prompt. No host strings, application lists,
// paths, device identifiers or error messages are reflected into it.
export function terminalDiagnostic({ info, bundle, tool, backend, policy }) {
  const parts = [helperName(info)]
  const name = '持久终端（Persistent terminals）'
  switch (bundle) {
    case 'enabled': parts.push(name + '已启用'); break
    case 'disabled': parts.push(name + '未启用，可在 DSH → 插件 → 更多 开启'); break
    case 'missing': parts.push(name + '不可用，请在 DSH 插件页检查安装'); break
    case 'failed': parts.push(name + '加载失败，请在 DSH 插件页查看错误'); break
    default: parts.push(name + '状态未知')
  }
  if (info?.mode === 'off') parts.push('Android 终端已关闭，入口在自动电脑操作 → Android 设备与权限')
  else if (info?.mode === 'root') parts.push(info.rootEnabled === false ?
    'Android 终端选择了 Root，但 Root 通道已关闭' : 'Android 终端优先使用 Root')
  else if (info?.mode === 'helper') parts.push('Android 终端跟随手机助手')
  else parts.push('Android 终端开关状态未知')

  if (tool === false) parts.push('此会话未提供 terminal_open')
  if (backend === false && bundle === 'enabled') parts.push('Android 终端后端尚未注册')
  if (policy !== 'danger-full-access') {
    const mode = policy === 'workspace-write' ? '工作区可写' : policy === 'read-only' ? '只读' : ''
    parts.push((mode ? '会话为「' + mode + '」' : '会话访问级别未知') +
      '，Android 终端需要「完全访问」，单次 bash 提权无法开启')
  } else if (tool && backend && bundle === 'enabled' && (
      (info?.mode === 'helper' && ['shizuku','adb','shell','root-shell'].includes(info.helper)) ||
      (info?.mode === 'root' && info.rootEnabled === true))) {
    parts.push('如需手机命令且工具可用，用 terminal_open({type:"android"})，按返回的实际 UID 判断权限')
  }
  parts.push('bash 运行在 DSH 主机，安装 adb 不会获得手机助手权限')
  return 'Android Use · ' + parts.join('。') + '。'
}

function optional(read) {
  try { return read() } catch { return undefined }
}

export function installDiagnostics(ctx, inspect) {
  ctx.inject(['systemPrompt', 'sandboxPolicy'], scope => {
    scope.on('system-prompt/assemble', async (_, { agent, signal }, next) => {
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
        return terminalDiagnostic({
          info: caps.androidTerminal, bundle,
          tool: optional(() => registered(scope, agent)),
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
