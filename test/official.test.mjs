import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { installRemote } from '../lib/remote.js'

function owner() {
  const controller = new AbortController()
  return { id: randomUUID(), principal: { kind: 'owner' }, signal: controller.signal, revoke: () => controller.abort() }
}

async function fixture(t) {
  let registration, remote, bridge
  const cleanup = []
  const webServer = { register(route) {
    assert.equal(route.auth, 'required')
    assert.equal(route.kind, 'exact')
    assert.equal(route.path, '/api/dsh-deck-bridge/phone')
    registration = route
    return () => { registration = undefined }
  } }
  function effect(start) { cleanup.push(start()) }
  installRemote({}, {
    get: key => key === 'dsHarnessRemote' ? remote : undefined,
    inject: (keys, use) => { if (keys.includes('webServer')) use({ webServer, effect }) },
    effect, provide: (_, service) => { bridge = service },
  })
  const user = owner(), other = owner()
  const peers = { user, other, guest: { ...owner(), principal: { kind: 'guest' } } }
  const server = createServer((req, res) => registration.handler(req, res, peers[req.headers['x-test-peer']]))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + registration.path
  const { transport, webHost } = bridge.open()
  t.after(async () => {
    cleanup.reverse().forEach(fn => fn())
    assert.equal(registration, undefined)
    await transport.close()
    server.closeAllConnections()
    server.close()
  })
  const handle = randomUUID()
  const http = async (op, payload = {}, peer = 'user', status = 200) => {
    const response = await fetch(url, { method: 'POST', headers: {
      'content-type': 'application/json', 'x-test-peer': peer,
    }, body: JSON.stringify({ op, handle, ...payload }) })
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return (await response.json()).data
  }
  const send = frame => http('write', { data: JSON.stringify(frame) + '\n', more: false })
  const read = async () => JSON.parse(await http('read'))
  const call = id => transport.rpc('tools/list', {}, {
    hostId: webHost, sessionId: id, agent: { session: { id } },
  })
  return { http, read, send, call, user, replace: () => { remote = { registerPluginStream() { return () => {} } } } }
}

test('official Web alone binds, probes, carries fragmented replies and closes on device revocation', async t => {
  const { http, send, read, call, user, replace } = await fixture(t)
  await http('open', {}, 'anonymous', 403)
  await http('open', {}, 'guest', 403)
  assert.equal(await http('probe'), 'phone.v1')
  await http('open')
  await http('open', {}, 'user', 409)
  await http('read', {}, 'other', 410)
  await send({ op: 'bind', session: 'one', v: 1, readyAck: true })
  assert.equal((await read()).op, 'bound')
  const check = await read()
  assert.equal(check.method, 'phone/capabilities')
  await assert.rejects(call('one'), { code: 'PHONE_NOT_CONNECTED' })
  await send({ op: 'reply', id: check.id, result: { schemaVersion: 1, tools: ['phone_list_apps'] } })
  assert.equal((await read()).op, 'ready')
  await assert.rejects(call('two'), { code: 'PHONE_NOT_CONNECTED' })
  replace()
  await new Promise(resolve => setTimeout(resolve, 2150))
  const result = call('one')
  const request = await read()
  const text = JSON.stringify({ op: 'reply', id: request.id, result: { tools: [] } }) + '\n'
  await http('write', { data: text.slice(0, 10), more: true })
  await http('write', { data: text.slice(10), more: false })
  assert.deepEqual(await result, { tools: [] })
  const pending = assert.rejects(call('one'), { code: 'CLOSED' })
  await read()
  user.revoke()
  await pending
  await http('read', {}, 'user', 403)
  await assert.rejects(call('one'), { code: 'PHONE_NOT_CONNECTED' })
})

test('closing a poll and rejecting a malformed frame remove only the selected official route', async t => {
  const { http, send, read, call } = await fixture(t)
  await http('open')
  await send({ op: 'bind', session: 'one', v: 1 })
  await read()
  await read()
  const pending = http('read', {}, 'user', 410)
  await http('close')
  await pending
  await http('open')
  await http('write', { data: '{}\n{}\n', more: false }, 'user', 400)
  await http('read', {}, 'user', 410)
  await assert.rejects(call('one'), { code: 'PHONE_NOT_CONNECTED' })
})
