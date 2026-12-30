import { hmac } from './crypto.js'

const MAX_WAIT_SEC = 24 * 60 * 60 // Polar's longest limit. A longer request is more likely a fault.
// Polar counts the requests of all our runners together, also those it refuses. The others count per account, or do not say.
const COUNTS_TOGETHER = new Set(['polar'])

const keyOf = (ctx, { provider, providerUserId }) => {
  const who = COUNTS_TOGETHER.has(provider) ? 'all' : providerUserId
  return who ? hmac(`wait:${provider}:${who}`, ctx.config.sessionSecret) : null
}

/** Remembers, for every server instance, that a brand asked us to wait. Anything else is ignored. Never throws. */
export const noteWait = async (ctx, link, { retryAfterSec } = {}) => {
  const key = keyOf(ctx, link)
  if (!key || !(retryAfterSec > 0)) return
  const until = ctx.nowMs() + Math.min(retryAfterSec, MAX_WAIT_SEC) * 1000
  await ctx.store.setWait(key, new Date(until).toISOString()).catch((error) => ctx.logError('wait', error))
}

/** Whether a brand asked us not to call it yet. `link` needs a `providerUserId` for brands that count per account. */
export const isWaiting = async (ctx, link) => {
  const key = keyOf(ctx, link)
  const until = key && (await ctx.store.getWait(key))
  return Boolean(until) && Date.parse(until) > ctx.nowMs()
}
