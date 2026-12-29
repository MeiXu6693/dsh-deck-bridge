import assert from 'node:assert/strict'
import test from 'node:test'
import { installRemote } from '../lib/remote.js'

async function fixture(readyAck = false) {
  let accept, bridge, cleanup, skill, changes = 0
  const life = new AbortController()
  const scope = {
    registerPluginStream(owner, name, handler) {
      assert.equal(name, 'dsh-deck-bridge/phone')
      accept = handler
      return () => {}
    },
  }
  installRemote({}, {
    get: key => key === 'dsHarnessRemote' ? scope : undefined,
    inject(keys, start) {
      if (keys.includes('skills')) start({
        skills: { registerProvider(create) { skill = create({ signal: life.signal, invalidate: () => changes++ }) } },
        get: () => undefined, sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
      })
      return {}
    },
    effect: callback => { cleanup = callback() },
    provide: (key, value) => { if (key === 'deckPhoneBridge') bridge = value },
  })
  const controller = new AbortController()
  let receive
  const sent = []
  const stream = {
    signal: controller.signal,
    read() { return new Promise(resolve => { receive = resolve }) },
    async write(data) { sent.push(JSON.parse(Buffer.from(data).toString())) },
    close() { controller.abort(); receive(null) },
  }
  const done = accept(stream, {})
  const tick = () => new Promise(resolve => setImmediate(resolve))
  async function send(frame) {
    receive(Buffer.from(JSON.stringify(frame) + '\n'))
    await tick()
  }
  await tick()
  await send({ op: 'bind', session: 'test', v: 1, readyAck })
  assert.equal(sent[0].op, 'bound')
  assert.equal(sent[1].method, 'phone/capabilities')
  const { transport, webHost } = bridge.open()
  const scopeFor = id => ({ hostId: webHost, sessionId: id, agent: { session: { id } } })
  const call = id => transport.rpc('tools/list', {}, scopeFor(id))
  const end = async () => { stream.close(); await done; cleanup(); await transport.close() }
  return { call, send, tick, sent, end, controller, transport, scopeFor, skill, changes: () => changes }
}

test('only a bound session can load the terminal skill and listing never probes again', async () => {
  const { send, tick, sent, end, skill, changes, scopeFor } = await fixture()
  const view = { scope: scopeFor('test').agent }
  try {
    assert.deepEqual(await skill.list(view), [])
    await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: ['phone_list_apps'] } })
    assert.equal(changes(), 1)
    assert.deepEqual(await skill.list({ scope: scopeFor('other').agent }), [])
    const [entry] = await skill.list(view)
    assert.equal(entry.name, 'android-terminal')
    assert.equal(sent.length, 2)
    const pending = skill.get(entry, view)
    await tick()
    assert.equal(sent[2].method, 'phone/capabilities')
    await send({ op: 'reply', id: sent[2].id,
      result: { schemaVersion: 1, androidTerminal: { state: 'off', label: 'untrusted' } } })
    const result = await pending
    assert.match(result.content, /终端已关闭/)
    assert.doesNotMatch(result.content, /untrusted|terminal_open/)
  } finally { await end() }
  assert.equal(changes(), 2)
  assert.deepEqual(await skill.list(view), [])
})

test('phone stream verifies capability reply and limits tools to the bound session', async () => {
  const { call, send, tick, sent, end } = await fixture()
  try {
    await assert.rejects(call('test'), { code: 'PHONE_NOT_CONNECTED' })
    await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: ['phone_list_apps'] } })
    await assert.rejects(call('other'), { code: 'PHONE_NOT_CONNECTED' })
    const result = call('test')
    await tick()
    assert.equal(sent[2].method, 'tools/list')
    await send({ op: 'reply', id: sent[2].id, result: { tools: [] } })
    assert.deepEqual(await result, { tools: [] })
  } finally { await end() }
  await assert.rejects(call('test'), { code: 'CLOSED' })
})

test('new clients wait for a session-specific ready acknowledgement', async () => {
  const { call, send, sent, end } = await fixture(true)
  try {
    assert.equal(sent[0].readyAck, true)
    await assert.rejects(call('test'), { code: 'PHONE_NOT_CONNECTED' })
    assert.equal(sent.length, 2)
    await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: ['phone_list_apps'] } })
    assert.deepEqual(sent[2], { op: 'ready', v: 1, session: 'test' })
    await assert.rejects(call('other'), { code: 'PHONE_NOT_CONNECTED' })
  } finally { await end() }
})

test('a terminal-only route is available to its own session', async () => {
  for (const state of ['available', 'recoverable']) {
    const { call, send, sent, end } = await fixture(true)
    try {
      await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: [], androidTerminal: { state } } })
      assert.deepEqual(sent[2], { op: 'ready', v: 1, session: 'test' })
      await assert.rejects(call('other'), { code: 'PHONE_NOT_CONNECTED' })
    } finally { await end() }
  }
})

test('incompatible phone is disconnected before it can offer tools', async () => {
  const { call, send, sent, controller, end } = await fixture()
  try {
    await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: [] } })
    assert.equal(controller.signal.aborted, true)
    await assert.rejects(call('test'), { code: 'PHONE_NOT_CONNECTED' })
  } finally { await end() }
})

test('re-register when Remote swaps a live service without disposing the Cordis provider', async () => {
  const registrations = [], removed = []
  let cleanup
  const host = id => ({
    registerPluginStream(owner, endpoint, handler) {
      registrations.push({ id, handler })
      return () => removed.push(id)
    },
  })
  let current = host('a')
  installRemote({}, {
    get: key => key === 'dsHarnessRemote' ? current : undefined,
    inject: () => ({}),
    effect: fn => { cleanup = fn() },
    provide() {},
  })
  try {
    current = host('b')
    await new Promise(resolve => setTimeout(resolve, 2200))
    assert.deepEqual(registrations.map(item => item.id), ['a', 'b'])
    assert.deepEqual(removed, ['a'])
    let closed = false
    await registrations[0].handler({ close() { closed = true } }, {})
    assert.ok(closed)
  } finally { cleanup() }
  assert.deepEqual(removed, ['a', 'b'])
})

test('Android terminal belongs to the connected owner and exits on stream loss', async () => {
  const { installAndroidTerminal } = await import('../lib/remote-terminal.js')
  let backend, mode = 'workspace-write'
  const writes = []
  const reader = Promise.withResolvers()
  const routes = new Map()
  const session = { id: 'test' }
  const spec = { owner: { session } }
  installAndroidTerminal({
    terminals: { registerBackend(value) { backend = value } },
    sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: '/workspace' }) },
  }, routes)
  assert.equal(backend.type, 'android')
  await assert.rejects(backend.spawn(spec), /restricted/)
  mode = 'danger-full-access'
  await assert.rejects(backend.spawn(spec), /not connected/)
  const route = { ready: true, async request(id, method, args) {
    assert.equal(args.session, session.id)
    assert.equal(args.terminal, id)
    if (method === 'terminal/open') return { route: 'Shizuku (uid=2000)' }
    if (method === 'terminal/read') return reader.promise
    if (method === 'terminal/write') writes.push(args.text)
    return {}
  } }
  routes.set('test', route)
  await assert.rejects(backend.spawn({ owner: { session: { id: 'other' } } }), /not connected/)
  const tty = await backend.spawn(spec)
  assert.match(tty.motd, /uid=2000/)
  assert.doesNotMatch(tty.motd, /Shizuku/)
  mode = 'workspace-write'
  assert.throws(() => tty.startSend({ text: 'x' }), /sandbox/)
  mode = 'danger-full-access'
  const pending = tty.startSend({ text: 'sample', submit: true })
  assert.deepEqual(writes, ['sample\n'])
  route.closed = true
  routes.clear()
  reader.resolve({ closed: true })
  assert.equal((await pending.done).sessionStatus.kind, 'exited')
  assert.throws(() => tty.startSend({ text: 'x' }), /not connected/)
  assert.equal(writes.length, 1)
})


test('Android backend follows the DSH terminal group across late activation and replacement', async () => {
  const { terminalRegistration } = await import('../lib/remote-terminal.js')
  const entries = []
  const registered = new Set()
  const scope = label => ({
    inject(deps, apply) {
      assert.deepEqual(deps, ['terminals', 'sandboxPolicy'])
      apply({ terminals: { registerBackend(backend) {
        assert.equal(backend.type, 'android')
        assert.ok(!registered.has(label))
        registered.add(label)
      } } })
      return { dispose: () => registered.delete(label) }
    },
  })
  const active = {
    ...scope('shared'),
    get: name => name === 'loader' ? { entries: () => entries.values() } : undefined,
    isolate(name, label) {
      assert.equal(name, 'terminals')
      return scope(label)
    },
  }
  const sync = terminalRegistration(active, new Map())
  sync()
  assert.deepEqual([...registered], ['shared'])
  const labels = { terminals: Symbol('first') }
  entries.push({ options: { id: 'optional-terminal-registry', name: '@deepseek-ai/dsh-terminal' },
    ctx: { [Symbol.for('cordis.isolate')]: labels } })
  sync()
  sync()
  assert.deepEqual([...registered], [labels.terminals])
  labels.terminals = Symbol('replacement')
  sync()
  assert.deepEqual([...registered], [labels.terminals])
  entries.pop()
  sync()
  assert.deepEqual([...registered], ['shared'])
})

test('remote click keeps DSH input policy separate from args and preserves controlled guidance', async () => {
  const { send, tick, sent, end, transport, scopeFor } = await fixture()
  try {
    await send({ op: 'reply', id: sent[1].id, result: { schemaVersion: 1, tools: ['phone_list_apps', 'phone_tap'] } })
    const binding = { ...scopeFor('test'), turnToken: 'turn', refSystemInput: false, nativeAction: 'ACTION_LONG_CLICK' }
    const claim = transport.rpc('deck/claimTurn', { token: 'turn' }, binding)
    await tick()
    await send({ op: 'reply', id: sent.at(-1).id, result: {} })
    await claim
    const tap = transport.call('phone_tap', { ref: '@e3', clicks: 1, _meta: { refSystemInput: true } }, binding)
    const rejected = assert.rejects(tap, { code: 'unsupported', message: 'Read again' })
    await tick()
    const request = sent.at(-1)
    assert.equal(request.params._meta.refSystemInput, false)
    assert.equal(request.params._meta.nativeAction, 'ACTION_LONG_CLICK')
    assert.equal('_meta' in request.params.arguments, false)
    const text = JSON.stringify({ error: 'unsupported', agentMessage: 'Read again', message: 'private' })
    await send({ op: 'reply', id: request.id, result: { isError: true, content: [{ type: 'text', text }] } })
    await rejected
  } finally { await end() }
})
