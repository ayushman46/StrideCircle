import { hmac } from './crypto.js'
import { withTimeout } from './time.js'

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

/** The moment kept under a key, while it is still ahead. */
const aheadUntil = async (ctx, key) => {
  const until = key && (await ctx.store.getWait(key))
  return until && Date.parse(until) > ctx.nowMs() ? until : null
}

const pollKey = (ctx, { provider, providerUserId }) => hmac(`poll:${provider}:${providerUserId}`, ctx.config.sessionSecret)

/**
 * For a brand that allows one poll of an account in so long, whatever became of it (`strictInterval`). The pause on
 * the link itself is not enough: linking again, or deleting everything and starting over, begins with a new one.
 * This is kept per watch account, under a keyed hash like the limits. Returns whether the poll may go ahead.
 */
export const claimPoll = async (ctx, link, intervalSec) => (await ctx.store.countHit(pollKey(ctx, link), intervalSec)) === 1

export const isPolled = async (ctx, link) => Boolean(await aheadUntil(ctx, pollKey(ctx, link)))

/** For a poll that never got to the brand's data. Set long ago and not to now: the database has a clock of its own. */
export const givePollBack = (ctx, link) =>
  ctx.store.setWait(pollKey(ctx, link), new Date(0).toISOString()).catch((error) => ctx.logError('poll', error))

/** Whether a brand asked us not to call it yet. `link` needs a `providerUserId` for brands that count per account. */
export const isWaiting = async (ctx, link) => Boolean(await aheadUntil(ctx, keyOf(ctx, link)))

const filesKey = (ctx, { provider, providerUserId }) => hmac(`files-until:${provider}:${providerUserId}`, ctx.config.sessionSecret)

/** Remembers when a brand that hands out so many files a day has more for this watch account. Never throws. */
export const noteFilesUsed = (ctx, link, untilIso) =>
  ctx.store.setWait(filesKey(ctx, link), untilIso).catch((error) => ctx.logError('files', error))

/**
 * Whether runs of this link may be missing, so that a wait is worth a word on every page: it was made or made again
 * since the last sync, its last sync did not work, or that one stopped before the end.
 */
export const mayMissRuns = ({ status, lastSyncAt, syncClaimedAt, syncedTo }) =>
  status === 'active' && (!lastSyncAt || syncClaimedAt !== lastSyncAt || syncedTo !== lastSyncAt)

/** What we hold of a link's runs: `none` before its first sync, `some` when the last one stopped early, or `all`. */
const heldRuns = ({ lastSyncAt, syncedTo }) => {
  if (!lastSyncAt) return 'none'
  return syncedTo === lastSyncAt ? 'all' : 'some'
}

/**
 * What at the brand holds back the next sync of this link, in the runner's terms: `{ reason, until, runs }`, or null
 * when nothing does. `hourly` is a brand's one poll in so long, `files` its daily number of files, `asked` a pause it
 * asked for itself. `unfinished` is a wait whose check began and never got to the end: the time stands, but it may
 * well have been us, so the brand's rule is not given as the reason. `until` is when we may ask again and `runs` what
 * we hold so far. Never throws.
 */
export const waitFor = async (ctx, link) => {
  try {
    const [asked, hourly, files] = await Promise.all([
      aheadUntil(ctx, keyOf(ctx, link)),
      aheadUntil(ctx, pollKey(ctx, link)),
      aheadUntil(ctx, filesKey(ctx, link)),
    ])
    const runs = heldRuns(link)
    // The daily number holds back only runs that are still to come.
    const waits = Object.entries({ asked, hourly, files: runs === 'all' ? null : files }).filter(([, until]) => until)
    if (!waits.length) return null
    const [longest, until] = waits.reduce((a, b) => (Date.parse(b[1]) > Date.parse(a[1]) ? b : a))
    const unfinished = Boolean(link.syncClaimedAt) && link.syncClaimedAt !== link.lastSyncAt
    const reason = unfinished && longest !== 'asked' ? 'unfinished' : longest
    // Our own pause on the link is no reason to name, but nothing happens before it is over.
    const free = link.syncFreeAt && Date.parse(link.syncFreeAt) > Date.parse(until) ? link.syncFreeAt : until
    return { reason, until: free, runs }
  } catch (error) {
    ctx.logError('wait', error)
    return null
  }
}

const nightKey = (ctx) => hmac('night', ctx.config.sessionSecret)

/**
 * One nightly job at a time, on every server instance: Vercel may start it twice. It is given back at the end. A job
 * that was ended from outside gives nothing back, so the claim also runs out by itself. Returns whether it is ours.
 */
export const claimNight = async (ctx, forMs) => (await ctx.store.countHit(nightKey(ctx), Math.ceil(forMs / 1000))) === 1

/**
 * Leaves no row behind. Only what ran out long ago is removed, so a claim made in between stays. Never throws, and
 * never takes longer than `ms`: the job still has to answer.
 */
export const endNight = async (ctx, ms) => {
  const giveBack = async () => {
    await ctx.store.setWait(nightKey(ctx), new Date(0).toISOString())
    await ctx.store.deleteLimitsBefore(new Date(1).toISOString())
  }
  try {
    await withTimeout(giveBack(), ms)
  } catch (error) {
    ctx.logError('night', error)
  }
}
