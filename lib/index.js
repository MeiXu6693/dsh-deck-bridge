import { createDeckTransport } from 'dsh-cua-android/transport'
import { installRemote } from './remote.js'
import channel from './phone-channel.cjs'

export const name = 'dsh-deck-bridge'
export const inject = []

export function apply(ctx) {
  const { phone, hostId: webHost } = channel.read() ?? {}
  if (!phone && !webHost) {
    ctx.inject(['dsHarnessRemote'], active => installRemote(ctx, active))
    return
  }
  if (typeof phone?.url !== 'string' || typeof phone?.authorization !== 'string' ||
      typeof webHost !== 'string' || !phone.url || !phone.authorization || !webHost) return
  const transports = new Set()
  let closed = false
  ctx.provide('deckPhoneBridge', {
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
    await Promise.allSettled([...transports].map(transport => transport.close()))
  })
}
