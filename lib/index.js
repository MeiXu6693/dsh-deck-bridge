import { createRequire } from 'node:module'
import { createDeckTransport } from 'dsh-cua-android/transport'

const channel = createRequire(import.meta.url)('./phone-channel.cjs').read?.() ?? null

export const name = 'dsh-deck-bridge'
export const inject = []

export function apply(ctx) {
  const phone = channel?.phone
  const webHost = channel?.hostId
  if (typeof phone?.url !== 'string' || typeof phone?.authorization !== 'string' ||
      typeof webHost !== 'string' || !phone.url || !phone.authorization || !webHost) return
  const transports = new Set()
  ctx.provide('deckPhoneBridge', {
    open() {
      if (transports.size >= 4) throw new Error('deck phone bridge: too many open transports')
      const transport = createDeckTransport({
        url: phone.url,
        authorization: phone.authorization,
        webHost,
      })
      transports.add(transport)
      return { transport, webHost }
    },
  })
  ctx.effect?.(() => () => {
    for (const transport of transports) {
      try {
        transport.close()
      } catch {
        // Disposal is best effort; the provider already closed its transport.
      }
    }
    transports.clear()
  })
}
