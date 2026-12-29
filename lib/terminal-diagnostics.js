// DSH owns the catalog, skill loader, approval flow and terminal tools.
const terminalBundle = '@deepseek-ai/dsh-experimental-terminal-bundle'
const skill = {
  name: 'android-terminal',
  description: '仅在需要执行 Android 系统命令、查手机进程或磁盘占用时加载。',
  invocation: { modelInvocable: true, userInvocable: false },
  source: 'runtime',
  provider: 'dsh-deck-bridge',
}

async function bundleState(ctx) {
  const manager = ctx.get('pluginManager')
  if (!manager?.listBundles) return 'unknown'
  const rows = await manager.listBundles({ names: [terminalBundle] })
  const row = rows.find(item => item.name === terminalBundle)
  // A shipped bundle can be enabled with installed=false.
  if (!row || row.availability === 'missing') return 'missing'
  if (row.error) return 'failed'
  return row.enabled ? 'enabled' : 'disabled'
}

function terminalTool(ctx, agent) {
  const tools = ctx.get('tools')
  if (!tools?.get) return
  if (tools.get('terminal_open', agent)) return 'native'
  // PTC exposes the registered tools inside run_code only.
  if (tools.get('skill', agent) || !tools.get('run_code', agent)) return false
  // 旧版 DSH 兼容：停止支持 0.3 系列后去掉 registered。
  const registration = tools.getRegistration ?? tools.registered
  return registration?.call(tools, 'terminal_open', agent) ? 'program' : false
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

function terminalDiagnostic({ info, bundle, tool, backend, policy }) {
  const state = terminalState(info)
  const parts = []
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
  if (bundle === 'enabled') {
    if (tool === false) parts.push('此会话未提供终端工具')
    if (backend === false) parts.push('Android 终端后端尚未注册')
    if (tool == null || backend == null) parts.push('未能确认此会话的手机终端能力')
  }
  if (policy !== 'danger-full-access') {
    const mode = policy === 'workspace-write' ? '工作区可写' : policy === 'read-only' ? '只读' : ''
    parts.push((mode ? '会话为「' + mode + '」' : '会话访问级别未知') + '，Android 终端需要「完全访问」')
  }
  if (bundle === 'enabled' && backend === true && (tool === 'native' || tool === 'program') &&
      policy === 'danger-full-access' && (state === 'available' || state === 'recoverable')) {
    if (state === 'recoverable') parts.push('打开终端时可尝试恢复连接')
    const call = tool === 'program' ? '在 run_code 中使用 await tools.terminal_open' : '使用 terminal_open'
    parts.push(call + '({type:"android"})，以返回的实际 UID 判断身份')
    parts.push('手机终端从 / 启动，只接受行式输入。结果未知时先核实，不重发命令')
  } else {
    parts.push('只说明受限步骤和缺少的条件，请用户决定是否开启。不要自行修改授权')
  }
  parts.push('bash 运行在 DSH 主机，不能代替手机终端。不得换通道绕过拒绝')
  return parts.join('。') + '。'
}

function optional(read) {
  try { return read() } catch { return undefined }
}

// Listing a skill must not probe a phone, open a terminal, or claim a turn.
// Only DSH's skill loader requests the body. Never cache it across loads.
export function installTerminalSkill(ctx, select, inspect) {
  let invalidate
  ctx.inject?.(['skills', 'sandboxPolicy'], scope => {
    scope.skills.registerProvider(control => {
      invalidate = control.invalidate
      function connection(agent) {
        if (control.signal.aborted || !agent?.session?.id || agent.session.header?.origin === 'subagent') return
        return select(agent.session.id)
      }
      return {
        name: skill.provider,
        async list({ scope: agent, signal } = {}) {
          if (signal?.aborted || !connection(agent)) return []
          return [{ ...skill, rank: 250, locator: skill.name }]
        },
        async get(entry, { scope: agent, signal } = {}) {
          const phone = connection(agent)
          if (!phone || signal?.aborted || entry.locator !== skill.name) return
          const stop = AbortSignal.any([control.signal, AbortSignal.timeout(3000), ...(signal ? [signal] : [])])
          const read = async () => inspect(phone, agent, stop)
          const [caps, bundle] = await Promise.race([
            Promise.all([read().catch(() => undefined), bundleState(scope).catch(() => 'unknown')]),
            new Promise(done => stop.addEventListener('abort', () => done([undefined, 'unknown']), { once: true })),
          ])
          if (signal?.aborted || connection(agent) !== phone) return
          const content = terminalDiagnostic({
            info: caps?.schemaVersion === 1 && !stop.aborted ? caps.androidTerminal : undefined,
            bundle,
            tool: optional(() => terminalTool(scope, agent)),
            backend: optional(() => androidBackend(scope)),
            policy: optional(() => scope.sandboxPolicy.resolve({ session: agent.session }).mode),
          })
          return { ...skill, content }
        },
      }
    })
  })
  return () => invalidate?.()
}
