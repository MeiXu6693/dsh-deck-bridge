import { createDeckTransport } from 'dsh-cua-android/transport'
import channel from './phone-channel.cjs'

export const name = 'dsh-deck-bridge'
export const inject = []

export function apply(ctx) {
  // Android owns the preview window natively. Registering a consumer makes the
  // official ui-cua preference visible; the client mirrors blockPreview to it.
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['cuaPreviewPreference'], (scope) => {
        const preference = scope.cuaPreviewPreference
        if (!preference || typeof preference.register !== 'function') return
        scope.effect(() => preference.register(), 'dsh-deck-bridge.preview-preference')
      })
    } catch (error) {
      ctx.logger?.warn?.('deck preview preference registration unavailable')
    }
  }
  const { phone, hostId: webHost } = channel.read() ?? {}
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
