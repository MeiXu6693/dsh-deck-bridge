import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import channel from '../lib/phone-channel.cjs'

test('reloading the provider releases its bridge slot and host shutdown closes outstanding transports', async () => {
  channel.install({
    hostId: 'a'.repeat(32),
    phone: { url: 'http://127.0.0.1:12345/mcp', authorization: randomUUID() },
  })
  const { apply } = await import('../lib/index.js')
  let service
  let dispose
  apply({
    provide(name, value) {
      assert.equal(name, 'deckPhoneBridge')
      service = value
    },
    effect(register) { dispose = register() },
  })

  for (let i = 0; i < 10; i++) {
    const { transport } = service.open()
    await transport.close()
    await transport.close()
  }
  const held = Array.from({ length: 4 }, () => service.open().transport)
  assert.throws(() => service.open(), /too many/)
  await held[0].close()
  const replacement = service.open().transport
  await dispose()
  assert.throws(() => service.open(), /closed/)
  for (const transport of [...held, replacement]) {
    await assert.rejects(transport.rpc('phone/capabilities', {}, {}), { code: 'CLOSED' })
  }
})
