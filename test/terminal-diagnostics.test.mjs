import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import channel from '../lib/phone-channel.cjs'
import { apply } from '../lib/index.js'
import { installTerminalSkill } from '../lib/terminal-diagnostics.js'

const name = '@deepseek-ai/dsh-experimental-terminal-bundle'
const enabled = { name, installed: false, availability: 'installation', enabled: true }
const caps = { schemaVersion: 1, androidTerminal: { mode: 'helper', helper: 'shizuku' } }
const agent = { session: { id: 'active', header: { origin: 'user' } } }
const view = { scope: agent }
function fixture(options = {}) {
  let provider, changes = 0, probes = 0, reads = 0
  const lifetime = new AbortController()
  const state = { phone: {}, info: caps, ...options }
  const tools = {
    get(key, owner) {
      assert.equal(owner, agent)
      return state.program ? key === 'run_code' : key === 'skill' || key === 'terminal_open' && !state.noTool
    },
    [options.legacy ? 'registered' : 'getRegistration'](key, owner) {
      assert.equal(owner, agent)
      return !state.noTool && key === 'terminal_open'
    },
  }
  const ctx = {
    inject(names, start) {
      assert.deepEqual(names, ['skills', 'sandboxPolicy'])
      start(this)
    },
    skills: { registerProvider(create) {
      provider = create({ signal: lifetime.signal, invalidate: () => { changes++ } })
    } },
    get(key) {
      if (key === 'pluginManager') return {
        async listBundles(query) {
          reads++
          assert.deepEqual(query.names, [name])
          if (state.broken) throw new Error('private uri')
          return state.rows ?? [enabled]
        },
      }
      if (key === 'loader') return { entries: () => [{ options: { id: 'optional-terminal-registry',
        name: '@deepseek-ai/dsh-terminal' }, ctx: { get: () => ({ listBackends: () => state.noBackend ? [] : ['android'] }) } }] }
      if (key === 'tools') return tools
    },
    sandboxPolicy: { resolve({ session }) {
      assert.equal(session, agent.session)
      return { mode: state.mode ?? 'danger-full-access' }
    } },
  }
  const refresh = installTerminalSkill(ctx, id => id === agent.session.id && state.phone, (phone, owner, signal) => {
    probes++
    assert.equal(owner, agent)
    assert.equal(phone, state.phone)
    return state.inspect ? state.inspect(signal) : state.info
  })
  const list = () => provider.list(view)
  const load = async (signal) => {
    const entry = (await list())[0]
    return entry && (await provider.get(entry, { ...view, signal }))?.content
  }
  return { state, provider, list, load, refresh, lifetime, stats: () => [changes, probes, reads] }
}

test('listing never inspects a phone, a plugin or a tool; only loading reads fresh diagnostics', async () => {
  const f = fixture()
  const [entry] = await f.list()
  assert.equal(entry.name, 'android-terminal')
  assert.equal(entry.invocation.modelInvocable, true)
  assert.doesNotMatch(JSON.stringify(entry), /terminal_open|shizuku|adb|root/i)
  assert.deepEqual(await f.list(), [entry])
  assert.deepEqual(f.stats(), [0, 0, 0])
  const text = await f.load()
  assert.match(text, /terminal_open.*android.*UID.*不重发命令/)
  assert.doesNotMatch(text, /Shizuku|ADB|Root|run_code|hand_to_user/i)
  f.state.info = { schemaVersion: 1, androidTerminal: { state: 'off' } }
  assert.match(await f.load(), /已关闭/)
  f.refresh()
  assert.deepEqual(f.stats(), [1, 2, 2])
})

test('terminal instructions honor registrations, plugin activation, backend and sandbox', async () => {
  for (const legacy of [true, false]) {
    const ready = await fixture({ legacy, program: true }).load()
    assert.match(ready, /run_code.*await tools\.terminal_open/)
  }
  const devices = state => ({ schemaVersion: 1, androidTerminal: { state } })
  assert.match(await fixture({ info: devices('recoverable') }).load(), /尝试恢复/)
  for (const [options, message] of [
    [{ program: true, noTool: true }, /未提供终端工具/],
    [{ noTool: true }, /未提供终端工具/],
    [{ noBackend: true }, /后端尚未注册/],
    [{ rows: [] }, /检查安装/],
    [{ rows: [{ ...enabled, error: 'private uri' }] }, /加载失败/],
    [{ rows: [{ ...enabled, enabled: false }] }, /未启用/],
    [{ mode: 'workspace-write' }, /工作区可写/],
    [{ mode: 'read-only' }, /只读/],
    [{ info: devices('unavailable') }, /命令执行权限/],
    [{ info: devices('private uri') }, /状态未知/],
    [{ info: { ...caps, schemaVersion: 2 } }, /状态未知/],
    [{ inspect: () => { throw Error('private uri') }, broken: true }, /状态未知/],
  ]) {
    const text = await fixture(options).load()
    assert.match(text, message)
    assert.doesNotMatch(text, /terminal_open|private uri|Shizuku|ADB|Root/i)
  }
})

test('cancelled, stale, disconnected and delegated scopes never get phone diagnostics', async () => {
  const f = fixture()
  const [entry] = await f.list()
  for (const scope of [{}, { session: { id: 'other' } }, { session: { id: 'active', header: { origin: 'subagent' } } }]) {
    assert.deepEqual(await f.provider.list({ scope }), [])
    assert.equal(await f.provider.get(entry, { scope }), undefined)
  }
  assert.equal(await f.provider.get({ locator: 'other' }, view), undefined)
  assert.deepEqual(f.stats(), [0, 0, 0])
  let resume
  f.state.inspect = () => new Promise(resolve => { resume = resolve })
  const first = f.provider.get(entry, view)
  f.state.phone = {}
  resume(caps)
  assert.equal(await first, undefined)
  const controller = new AbortController()
  const hung = f.provider.get(entry, { ...view, signal: controller.signal })
  controller.abort()
  assert.equal(await hung, undefined)
  f.state.phone = undefined
  assert.deepEqual(await f.list(), [])
  f.lifetime.abort()
  assert.equal(await f.provider.get(entry, view), undefined)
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
  let provider, cleanup
  const lifetime = new AbortController()
  apply({
    inject(_, start) { start(this) },
    skills: { registerProvider(create) { provider = create({ signal: lifetime.signal, invalidate() {} }) } },
    get(key) { if (key === 'pluginManager') return { listBundles: async () => [{ ...enabled, enabled: false }] } },
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
    provide(key) { assert.equal(key, 'deckPhoneBridge') },
    effect(start) { cleanup = start() },
  })
  const owner = { session: { id: 'primary', header: { origin: 'user', cwd: '/workspace/storage/资料' } } }
  const [entry] = await provider.list({ scope: owner })
  assert.deepEqual(methods, [])
  const result = await provider.get(entry, { scope: owner })
  assert.match(result.content, /Persistent terminals.*未启用.*工作区可写/)
  assert.doesNotMatch(result.content, /Shizuku|ADB|Root/i)
  await cleanup()
  assert.equal(await provider.get(entry, { scope: owner }), undefined)
  assert.deepEqual(methods, ['phone/capabilities'])
})
