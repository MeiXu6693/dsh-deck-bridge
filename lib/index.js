import { createDeckTransport } from 'dsh-cua-android/transport'
import { installTerminalSkill } from './terminal-diagnostics.js'
import { installRemote } from './remote.js'
import channel from './phone-channel.cjs'

export const name = 'dsh-deck-bridge'
export const inject = []

export function apply(ctx) {
  const { phone, hostId: webHost } = channel.read() ?? {}
  if (!phone && !webHost) {
    // Both host transports feed the same session router, including on hosts
    // where DS Harness Remote has never been installed.
    installRemote(ctx, ctx)
    return
  }
  if (typeof phone?.url !== 'string' || typeof phone?.authorization !== 'string' ||
      typeof webHost !== 'string' || !phone.url || !phone.authorization || !webHost) return
  let closed = false
  let reader
  installTerminalSkill(ctx, () => closed ? undefined : phone, (device, agent, signal) => {
    reader ??= createDeckTransport({ url: device.url, authorization: device.authorization, webHost })
    return reader.rpc('phone/capabilities', {}, { agent, hostId: webHost, sessionId: agent.session.id }, signal)
  })
  const transports = new Set()
  ctx.provide('deckPhoneBridge', {
    workflowScope: () => closed ? undefined : 'local',
    open() {
      if (closed) throw new Error('deck phone bridge: closed')
      if (transports.size >= 4) throw new Error('deck phone bridge: too many open transports')
      const connection = createDeckTransport({ url: phone.url, authorization: phone.authorization, webHost })
      // The host may outlive multiple provider enable/disable cycles.
      const transport = {
        ...connection,
        async close() {
          try { await connection.close() } finally { transports.delete(transport) }
        },
      }
      transports.add(transport)
      return { transport, webHost }
    },
  })
  ctx.effect(() => async () => {
    closed = true
    await Promise.allSettled([reader?.close(), ...[...transports].map(transport => transport.close())])
  })
}
