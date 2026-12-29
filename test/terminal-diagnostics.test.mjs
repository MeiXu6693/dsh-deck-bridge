import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import channel from '../lib/phone-channel.cjs'
import { apply } from '../lib/index.js'
import { installDiagnostics, terminalDiagnostic } from '../lib/terminal-diagnostics.js'

const name = '@deepseek-ai/dsh-experimental-terminal-bundle'
const enabled = { name, installed: false, availability: 'installation', enabled: true }
const caps = { schemaVersion: 1, androidTerminal: { mode: 'helper', helper: 'shizuku' } }
const agent = { session: { id: 'active', header: { origin: 'user' } } }
function fixture(options = {}) {
  let event, count = 0
  const manager = { async listBundles({ names }) {
    assert.deepEqual(names, [name])
    return [options.row || enabled]
  } }
  const tools = { get(tool, owner) {
    assert.equal(owner, agent)
    if (tool === 'cua_run_code') return options.cua === false ? undefined : {}
    if (tool === 'cua' || tool === 'mcp__deck_phone__hand_to_user') return undefined
    assert.equal(tool, 'terminal_open')
    return options.tool === false ? undefined : {}
  } }
  const registry = { listBackends: () => options.backends ?? ['android'] }
  const loader = { entries: () => [{ options: { id: 'optional-terminal-registry', name: '@deepseek-ai/dsh-terminal' },
    ctx: { get: key => key === 'terminals' ? registry : undefined } }] }
  const ctx = {
    inject(_, start) { start(this) },
    on(key, fn) { assert.equal(key, 'system-prompt/assemble'); event = fn },
    get(key) { return { pluginManager: manager, tools, loader }[key] },
    sandboxPolicy: { resolve: () => ({ mode: options.policy ?? 'danger-full-access' }) },
  }
  installDiagnostics(ctx, (...args) => { count++; return options.inspect ? options.inspect(...args) : caps })
  const assemble = async (owner = agent, signal) => {
    const initial = { contexts: [{ name: 'other' }], sections: [], variables: {} }
    const result = await event(initial, { agent: owner, signal, toolStep: options.toolStep }, async () => initial)
    assert.equal(result.contexts[0].name, 'other')
    return result.contexts[1]?.text
  }
  return { assemble, count: () => count }
}

test('preinstalled Persistent terminals can be disabled while Shizuku is connected', async () => {
  const text = await fixture({ row: { ...enabled, enabled: false }, tool: false,
    policy: 'workspace-write', inspect: () => ({ ...caps, androidTerminal: { mode: 'off', helper: 'shizuku' } }) }).assemble()
  assert.doesNotMatch(text, /Shizuku|ADB|Root/i)
  assert.match(text, /持久终端（Persistent terminals）未启用/)
  assert.match(text, /插件 → 更多/)
  assert.match(text, /Android 终端已关闭/)
  assert.match(text, /工作区可写.*完全访问/)
  assert.doesNotMatch(text, /请在 DSH 插件页检查安装|terminal_open/)
})

test('only required phone commands call for opt-in, without hiding independent UI operations', async () => {
  const row = { ...enabled, enabled: false }
  const inspect = () => ({ ...caps, tools: ['phone_list_apps', 'phone_launch_app', 'phone_list_elements', 'phone_tap'] })
  const probe = fixture({ row, inspect })
  const unavailable = await probe.assemble()
  assert.match(unavailable, /点击.*仅在必须执行手机命令.*请用户决定.*已授权工具.*bash 运行在 DSH 主机.*不得换通道/)
  assert.doesNotMatch(unavailable, /terminal_open|adb_shell|shizuku_shell|完全访问|手机连接/)
  row.enabled = true
  const ready = await probe.assemble()
  assert.match(ready, /点击.*terminal_open/)
  assert.doesNotMatch(ready, /未启用|请用户决定/)
})

test('the plugin, active tool registry, Android backend and selected connection are independent', async () => {
  const ready = await fixture().assemble()
  assert.match(ready, /terminal_open.*android/)
  assert.doesNotMatch(ready, /Shizuku|ADB|Root/i)
  assert.match(await fixture({ row: { ...enabled, availability: 'missing' } }).assemble(), /检查安装/)
  assert.match(await fixture({ row: { ...enabled, error: 'private-path' } }).assemble(), /加载失败/)
  assert.match(await fixture({ backends: [] }).assemble(), /尚未注册/)
  const info = { mode: 'helper', helper: 'none', shizuku: 'authorized', adb: 'paired' }
  const message = terminalDiagnostic({ info, tool: true, backend: true, bundle: 'enabled', policy: 'danger-full-access' })
  assert.match(message, /Android 终端不可用/)
  assert.doesNotMatch(message, /Shizuku|ADB|Root/i)
  assert.doesNotMatch(message, /terminal_open/)
  const unknown = await fixture({ inspect: () => ({ schemaVersion: 1 }) }).assemble()
  assert.match(unknown, /状态未知/)
  assert.doesNotMatch(unknown, /未授权|已连接|已关闭/)
})

test('current capability subsets never recommend hidden actions or echo source names', async () => {
  const tools = ['phone_list_apps', 'phone_launch_app', 'phone_list_elements', 'private-field']
  const info = { state: 'off', helper: 'shizuku' }
  const probe = fixture({ inspect: () => ({ schemaVersion: 1, androidTerminal: info, tools, focusedTextInsertion: true }) })
  const readonly = await probe.assemble()
  assert.match(readonly, /只读.*无法操作控件.*停止/)
  assert.doesNotMatch(readonly, /点击|截图|光标插入|编辑及导航键|接管|terminal_open\(|private-field|shizuku/i)
  tools.push('phone_tap', 'phone_type_text', 'phone_press_key')
  info.state = 'recoverable'
  const input = await probe.assemble()
  assert.match(input, /点击.*光标插入.*编辑及导航键.*恢复连接.*terminal_open/)
  assert.match(input, /clickable-ancestor.*遵循审批.*不猜坐标/)
  assert.doesNotMatch(input, /截图|替换字段|接管|private-field|shizuku/i)
})

test('the DSH step controls CUA and handoff separately from terminal access', async () => {
  const inspect = () => ({ ...caps, tools: ['phone_list_apps', 'phone_launch_app', 'phone_list_elements', 'phone_tap', 'hand_to_user'] })
  const hidden = await fixture({ inspect, cua: false }).assemble()
  assert.match(hidden, /本步未提供手机界面操作工具.*terminal_open/)
  assert.doesNotMatch(hidden, /截图|点击|接管/)
  const toolStep = { agent, declarations: [{ name: 'cua' }] }
  const probe = fixture({ inspect, toolStep })
  const raw = await probe.assemble()
  assert.match(raw, /点击/)
  assert.match(raw, /本步未提供终端工具/)
  assert.doesNotMatch(raw, /接管|terminal_open\(/)
  toolStep.declarations.push({ name: 'mcp__deck_phone__hand_to_user' })
  assert.match(await probe.assemble(), /请用户接管/)
})

test('no phone selection, missing agent, cancelled and child turns preserve the host prompt', async () => {
  const probe = fixture({ inspect: () => undefined })
  assert.equal(await probe.assemble(null), undefined)
  assert.equal(await probe.assemble({ session: { id: 'child', header: { origin: 'subagent' } } }), undefined)
  assert.equal(await probe.assemble(agent, AbortSignal.abort()), undefined)
  assert.equal(probe.count(), 0)
  assert.equal(await probe.assemble(), undefined)
  const failed = fixture({ inspect: async () => { throw Error('private-path') } })
  assert.equal(await failed.assemble(), undefined)
})

test('status is live, ignores untrusted fields, and a blocked probe cannot delay a cancelled turn', async () => {
  let info = { helper: 'shizuku', mode: 'helper' }
  const probe = fixture({ inspect: () => ({ schemaVersion: 1, androidTerminal: info }) })
  assert.match(await probe.assemble(), /terminal_open.*android/)
  info = { helper: 'private-path', mode: 'off' }
  const changed = await probe.assemble()
  assert.match(changed, /Android 终端已关闭/)
  assert.doesNotMatch(changed, /Shizuku 已连接|private-path/)
  const controller = new AbortController()
  const hung = fixture({ inspect: () => new Promise(() => {}) })
  const pending = hung.assemble(agent, controller.signal)
  controller.abort()
  assert.equal(await pending, undefined)
})

test('the local bridge reads capabilities from the same session without claiming a turn', async t => {
  const hostId = randomBytes(16).toString('hex')
  const authorization = 'Bearer ' + randomBytes(16).toString('hex')
  const methods = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const message = JSON.parse(body)
    methods.push(message.method)
    const valid = req.headers.authorization === authorization && req.url === '/mcp' &&
      req.headers['x-deck-session'] === hostId + '.primary' &&
      req.headers['x-deck-cwd'] === undefined && req.headers['x-deck-tool-scope'] === 'automatic'
    res.writeHead(valid ? 200 : 401, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: caps }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  channel.install({ hostId, phone: { authorization, url: 'http://127.0.0.1:' + server.address().port + '/mcp' } })
  let event, cleanup
  apply({
    inject(_, start) { start(this) },
    on(key, fn) { assert.equal(key, 'system-prompt/assemble'); event = fn },
    get(key) { if (key === 'pluginManager') return { listBundles: async () => [{ ...enabled, enabled: false }] } },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    provide(key) { assert.equal(key, 'deckPhoneBridge') },
    effect(start) { cleanup = start() },
  })
  const render = async origin => {
    const owner = { session: { id: 'primary', header: { origin, cwd: '/workspace/storage/资料' } } }
    return (await event({}, { agent: owner }, () => ({ contexts: [] }))).contexts
  }
  assert.deepEqual(await render('subagent'), [])
  const contexts = await render('user')
  assert.match(contexts[0]?.text, /Persistent terminals.*未启用.*工作区可写/)
  assert.doesNotMatch(contexts[0]?.text, /Shizuku|ADB|Root/i)
  await cleanup()
  assert.deepEqual(await render('user'), [])
  assert.deepEqual(methods, ['phone/capabilities'])
})
