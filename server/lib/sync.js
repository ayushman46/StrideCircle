import { raceRange } from '../../shared/engine/index.js'
import { sealTokens, unsealTokens, providerClientStore } from './crypto.js'
import { mayStore } from './consents.js'
import { endLink, longestNights } from './links.js'
import { cleanNights, cleanRun } from './run-shape.js'
import { loadRunner } from './runner.js'
import { DAY_MS, eachLimit, isoMinusDays, localDay, withTimeout } from './time.js'
import { isWaiting, noteWait } from './waits.js'
import { addWeather } from './weather.js'

const FIRST_DAYS = 90
// A watch that was offline for days uploads old runs late, so every sync looks back this far.
const OVERLAP_DAYS = 14
// Runs without full detail are asked for again only while they are this recent.
const RETRY_DAYS = 3
// No two syncs of one connection may overlap, and one call can run for most of a minute.
const MIN_INTERVAL_SEC = 60
const SLEEP_MS = 8000
// Longer than one call to a brand can take, so a token refresh that has begun is always waited for.
export const REFRESH_MS = 13_000
// The nightly job. docs/ARCHITECTURE.md works out how many runners this reaches.
const NIGHT_LANES = 15
const NIGHT_SYNC_MS = 15_000
const MAX_COARSE_IDS = 1000
const PREDICTED_DISTANCES = [5000, 10000, 21097.5, 42195]

const MESSAGES = {
  ok: 'Up to date.',
  partial: 'Some runs are still to come. Sync again later to bring them in.',
  too_soon: 'Synced a short while ago. Try again later.',
  needs_consent: 'Our storage text has changed. Agree to it, and your runs come in again.',
  push_only: 'New runs arrive on their own after each sync of your watch.',
  reconnect: 'This link has expired. Connect the watch again.',
  rate_limited: 'The watch brand asked us to wait. Try again later.',
  error: 'We could not reach the watch brand. Try again later.',
}

const needsReconnect = (error) => error?.code === 'reconnect' || error?.code === 'denied'

/** Saves today's race predictions, so they can later be scored against real results. */
export const savePredictions = async (ctx, user, nowIso) => {
  const { runs, profile } = await loadRunner(ctx.store, user)
  for (const distanceM of PREDICTED_DISTANCES) {
    const race = raceRange({ runs, profile, distanceM, nowIso })
    if (race.status !== 'ok') continue
    await ctx.store.savePrediction({
      userId: user.id,
      distanceM,
      madeAt: nowIso,
      lowSec: Math.round(race.lowSec),
      midSec: Math.round(race.midSec),
      highSec: Math.round(race.highSec),
      confidence: race.confidence,
      basis: race.basis,
    })
  }
}

/** Fills in sleep and weather on stored runs that still lack them, including ones from earlier syncs. */
export const enrichRuns = async (ctx, userId, { sinceIso, deadlineAt }) => {
  const [runs, nights] = await Promise.all([
    ctx.store.listRuns(userId, { sinceIso }),
    ctx.store.listSleep(userId, { sinceIso: isoMinusDays(sinceIso, 1) }),
  ])
  const minutes = longestNights(nights)
  const withSleep = runs.map((run) => ({
    ...run,
    sleepMin: run.sleepMin ?? minutes.get(localDay(run.startAt, run.utcOffsetMin)) ?? null,
  }))
  const complete = await addWeather(withSleep, {
    fetchImpl: ctx.fetchImpl,
    env: ctx.env,
    nowMs: Date.parse(ctx.nowIso()),
    deadlineAt,
  })
  const changed = complete.flatMap(({ id, sleepMin, weather }, i) => {
    // Only what was found just now: another sync may have filled in the other field meanwhile.
    const found = {
      ...(sleepMin !== runs[i].sleepMin && { sleepMin }),
      ...(weather !== runs[i].weather && { weather }),
    }
    return Object.keys(found).length ? [{ id, found }] : []
  })
  // Only on runs that still exist: the runner may have deleted some while we waited.
  await eachLimit(changed, 8, ({ id, found }) => ctx.store.updateRun(userId, id, found))
}

/** Losing a renewed token means the runner has to link again, so a short database hiccup is ridden out. */
const saveTokens = async (ctx, { id, linkId, provider, providerUserId }, renewed) => {
  const tokens = sealTokens(renewed, ctx.config.encryptionKey, provider, providerUserId)
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await ctx.store.updateConnection(id, { tokens }, { linkId })
    } catch (error) {
      if (attempt === 3) throw error
    }
  }
}

/**
 * Opens the tokens, refreshing them when the brand asks for it. New tokens are saved before
 * anything else happens: some brands cancel the old refresh token as soon as it is used.
 */
const freshTokens = async (ctx, provider, connection) => {
  const tokens = unsealTokens(connection, ctx.config.encryptionKey)
  if (!tokens) throw Object.assign(new Error('Tokens cannot be opened'), { code: 'reconnect' })
  const client = providerClientStore(ctx.store, ctx.config.encryptionKey)
  const renewed = await provider.refresh({ tokens, meta: connection.meta, store: client })
  if (!renewed) return tokens
  await saveTokens(ctx, connection, renewed)
  return renewed
}

/**
 * Stores what a brand sent, then `patch` on the link. Returns null when the runner unlinked in the
 * meantime. Runs and nights this call added are then taken out again, because "delete its runs" may already have run.
 */
const storeFetched = async (ctx, connection, { runs, nights, patch }) => {
  const { store } = ctx
  const { id, userId, linkId, provider } = connection
  const sinceIso = runs.map((run) => run.startAt).sort()[0]
  const nightsFrom = nights.map((night) => night.date).sort()[0]
  const before = new Set(
    [
      ...(runs.length ? await store.listRuns(userId, { sinceIso }) : []),
      ...(nights.length ? await store.listSleep(userId, { sinceIso: nightsFrom }) : []),
    ].map((row) => row.id),
  )
  if (!(await store.getConnection(userId, id))) return null
  const result = await store.upsertRuns(userId, runs)
  const nightIds = await store.upsertSleep(userId, provider, nights)
  if ((await store.updateConnection(id, patch, { linkId })) || (await store.getConnection(userId, id))) return result
  const sent = new Set(runs.map((run) => run.providerRunId))
  const late = runs.length ? await store.listRuns(userId, { sinceIso }) : []
  const added = late.filter((run) => run.provider === provider && sent.has(run.providerRunId) && !before.has(run.id))
  await store.deleteRuns(userId, added.map((run) => run.id))
  await store.deleteSleep(userId, nightIds.filter((nightId) => !before.has(nightId)))
  return null
}

const fetchAndStore = async (ctx, provider, connection, { nowIso, deadlineAt }) => {
  const timeLeft = () => deadlineAt - Date.now()
  const { userId, meta } = connection
  // Giving up on a refresh halfway would lose the new token while the old one is already used up.
  const tokens = await withTimeout(freshTokens(ctx, provider, connection), Math.max(REFRESH_MS, timeLeft()))
  const sinceIso = isoMinusDays(connection.syncedTo ?? nowIso, connection.syncedTo ? OVERLAP_DAYS : FIRST_DAYS)

  // Only full detail is finished. Anything less is asked for again while it is recent, in case its file
  // is ready by now, and once after each new link, in case the runner now allows more. `coarseIds` holds
  // what this link already tried, so later syncs do not download the same files over and over.
  const retryFrom = isoMinusDays(nowIso, RETRY_DAYS)
  const tried = new Set(connection.coarseIds)
  // Some brands list a run by when it was uploaded, so it can be older than the period we ask for.
  const storedFrom = [isoMinusDays(sinceIso, 1), isoMinusDays(nowIso, FIRST_DAYS + 1)].sort()[0]
  const [stored, user] = await Promise.all([ctx.store.listRuns(userId, { sinceIso: storedFrom }), ctx.store.getUser(userId)])
  const knownIds = stored
    .filter((run) => run.provider === connection.provider)
    .filter((run) => run.detail === 'samples' || (tried.has(run.providerRunId) && run.startAt < retryFrom))
    .map((run) => run.providerRunId)
  const utcOffsetMin = user?.profile?.utcOffsetMin ?? null

  // The brand module stops a little early and returns what it has, which leaves time to save it.
  const fetchBy = Date.now() + timeLeft() * 0.9
  const { runs, partial = false, retryAfterSec = null } = await withTimeout(
    provider.fetchRuns({ tokens, meta, sinceIso, nowIso, knownIds, deadlineAt: fetchBy, utcOffsetMin }),
    timeLeft(),
  )
  let nights = []
  try {
    // A brand that cut the runs short because it wants a pause is not asked for more.
    if (retryAfterSec) await noteWait(ctx, connection, { retryAfterSec })
    else {
      nights = await withTimeout(
        provider.fetchSleep({ tokens, meta, sinceIso, nowIso, deadlineAt }),
        Math.min(SLEEP_MS, timeLeft()),
      )
    }
  } catch (error) {
    // Sleep is a bonus. Runs still count without it.
    await noteWait(ctx, connection, error)
  }

  const fresh = (runs ?? []).map((run) => cleanRun(run, connection.provider)).filter(Boolean)
  const coarse = fresh.filter((run) => run.detail !== 'samples').map((run) => run.providerRunId)
  const saved = await storeFetched(ctx, connection, {
    runs: fresh,
    nights: cleanNights(nights),
    patch: {
      status: 'active',
      lastSyncAt: nowIso,
      coarseIds: [...new Set([...connection.coarseIds, ...coarse])].slice(-MAX_COARSE_IDS),
      ...(partial ? {} : { syncedTo: nowIso }),
    },
  })
  if (!saved) return { added: 0, partial: false }
  return { added: saved.added, partial: Boolean(partial), enrichFrom: [sinceIso, ...fresh.map((run) => run.startAt)].sort()[0] }
}

/** Marks only the link that failed. If the runner linked again meanwhile, the new link is fine. */
const markBroken = (ctx, id, linkId) => ctx.store.updateConnection(id, { status: 'reconnect' }, { linkId }).catch(() => {})

/**
 * Renews tokens that are about to run out on a link that is not synced: a brand that sends runs by itself, or a
 * runner who has yet to agree again. Without it they run out for good after some months, and then we could
 * no longer ask the brand to end our access. Returns false when the link is broken.
 */
const keepTokens = async (ctx, { userId, id }) => {
  let connection
  try {
    connection = await ctx.store.getConnection(userId, id)
    if (!connection || (await isWaiting(ctx, connection))) return true
    await withTimeout(freshTokens(ctx, ctx.getProvider(connection.provider), connection), REFRESH_MS)
    return true
  } catch (error) {
    ctx.logError('refresh', error)
    if (connection) await noteWait(ctx, connection, error)
    if (!connection || !needsReconnect(error)) return true
    await markBroken(ctx, id, connection.linkId)
    return false
  }
}

/** Syncs one brand. Never throws: a failure becomes a result, so other brands carry on. */
export const syncConnection = async (ctx, connection, { deadlineAt }) => {
  const result = (status, extra = {}) => ({
    provider: connection.provider, status, added: 0, message: MESSAGES[status], ...extra,
  })
  let { linkId } = connection
  try {
    const provider = ctx.getProvider(connection.provider)
    if (!provider) return result('error')
    if (!(await mayStore(ctx.store, connection.userId))) return result('needs_consent')
    if (provider.pushOnly) return result('push_only')
    if (connection.status === 'reconnect') return result('reconnect')
    if (await isWaiting(ctx, connection)) return result('too_soon', { message: MESSAGES.rate_limited })
    const nowIso = ctx.nowIso()
    const interval = Math.max(provider.minSyncIntervalSec ?? 0, MIN_INTERVAL_SEC)
    if (!(await ctx.store.claimSync(connection.id, nowIso, interval))) return result('too_soon')

    // Read again after the claim: an earlier sync may have replaced the tokens.
    const current = await ctx.store.getConnection(connection.userId, connection.id)
    if (!current) return result('error')
    linkId = current.linkId
    const { added, partial, enrichFrom } = await fetchAndStore(ctx, provider, current, { nowIso, deadlineAt })
    if (enrichFrom) {
      await enrichRuns(ctx, connection.userId, { sinceIso: enrichFrom, deadlineAt }).catch((error) => ctx.logError('enrich', error))
    }
    return result('ok', { added, message: partial ? MESSAGES.partial : MESSAGES.ok })
  } catch (error) {
    await noteWait(ctx, connection, error)
    if (needsReconnect(error)) {
      await markBroken(ctx, connection.id, linkId)
      return result('reconnect')
    }
    ctx.logError(`sync ${connection.provider}`, error)
    return result('error', error?.code === 'rate_limited' ? { message: MESSAGES.rate_limited } : {})
  }
}

/** Syncs every brand a runner has linked, then saves today's predictions. */
export const syncUser = async (ctx, user, { budgetMs = ctx.limits.syncMs, only = null } = {}) => {
  const deadlineAt = Date.now() + budgetMs
  const connections = (await ctx.store.listConnections(user.id)).filter((item) => !only || item.id === only)
  const results = await Promise.all(connections.map((item) => syncConnection(ctx, item, { deadlineAt })))
  if (results.some((item) => item.status === 'ok')) {
    await savePredictions(ctx, user, ctx.nowIso()).catch((error) => ctx.logError('predictions', error))
  }
  return results
}

/**
 * The nightly job: longest-waiting connections first, until the time or the list runs out. Starting a sync puts
 * a connection at the back of the line whatever comes of it, so whoever is not reached tonight is first tomorrow.
 */
export const syncDue = async (ctx, { budgetMs = ctx.limits.syncMs } = {}) => {
  const deadlineAt = Date.now() + budgetMs
  const totals = { synced: 0, failed: 0, skipped: 0 }
  await eachLimit(await ctx.store.listActiveConnections({ limit: 300 }), NIGHT_LANES, async (connection) => {
    // Leave room to finish: a sync started in the last seconds would only be cut off.
    if (deadlineAt - Date.now() < Math.min(REFRESH_MS, budgetMs / 3)) {
      totals.skipped += 1
      return
    }
    const nowIso = ctx.nowIso()
    // A brand that hangs must not take the whole night's time from the runners behind it.
    const syncBy = Math.min(deadlineAt, Date.now() + Math.min(NIGHT_SYNC_MS, budgetMs / 3))
    let { status } = await syncConnection(ctx, connection, { deadlineAt: syncBy })
    if (status === 'push_only' || status === 'needs_consent') {
      // Claiming moves it to the back of the queue, so it does not hold up the others every night.
      const claimed = await ctx.store.claimSync(connection.id, nowIso, DAY_MS / 2000).catch(() => false)
      const isBroken = claimed && !(await keepTokens(ctx, connection))
      // Predictions for a brand that sends runs by itself are still due once a day.
      status = isBroken ? 'reconnect' : claimed && status === 'push_only' ? 'ok' : 'too_soon'
    }
    if (status === 'ok') {
      totals.synced += 1
      try {
        const user = await ctx.store.getUser(connection.userId)
        if (user) await savePredictions(ctx, user, nowIso)
      } catch (error) {
        ctx.logError('predictions', error)
      }
    } else if (status === 'too_soon') totals.skipped += 1
    else totals.failed += 1
  })
  return totals
}

/** Stores what a brand pushed to us. Unknown runners are ignored. */
export const storePushed = async (ctx, providerId, { runs = [], sleep = [], disconnected = [] }) => {
  const byRunner = new Map()
  const entry = (id) => {
    if (!byRunner.has(id)) byRunner.set(id, { runs: [], nights: [] })
    return byRunner.get(id)
  }
  for (const { providerUserId, run } of runs) entry(providerUserId).runs.push(run)
  for (const { providerUserId, date, minutes } of sleep) entry(providerUserId).nights.push({ date, minutes })

  const linkOf = async (providerUserId) => {
    const connection = await ctx.store.findConnection(providerId, providerUserId)
    return connection && connection.status !== 'unlinked' ? connection : null
  }

  // Everything is stored first, one runner at a time: a problem with one must not lose the others' runs.
  const done = []
  let failed = false
  for (const [providerUserId, pushed] of byRunner) {
    try {
      const connection = await linkOf(providerUserId)
      if (!connection || !(await mayStore(ctx.store, connection.userId))) continue
      const nowIso = ctx.nowIso()
      const fresh = pushed.runs.map((run) => cleanRun(run, providerId)).filter(Boolean)
      const nights = cleanNights(pushed.nights)
      // The status stays: runs can keep coming while our tokens no longer work.
      const patch = { lastSyncAt: nowIso, syncedTo: nowIso }
      if (!(await storeFetched(ctx, connection, { runs: fresh, nights, patch }))) continue
      const oldest = [...fresh.map((run) => run.startAt), ...nights.map((night) => `${night.date}T00:00:00.000Z`)].sort()[0]
      done.push({ userId: connection.userId, oldest, nowIso })
    } catch (error) {
      failed = true
      ctx.logError(`push ${providerId}`, error)
    }
  }
  for (const providerUserId of disconnected) {
    try {
      const connection = await linkOf(providerUserId)
      if (connection) await endLink(ctx.store, connection, { keepIdentity: true })
    } catch (error) {
      failed = true
      ctx.logError(`push ${providerId}`, error)
    }
  }

  const deadlineAt = Date.now() + ctx.limits.pushMs
  for (const { userId, oldest, nowIso } of done) {
    if (Date.now() >= deadlineAt) break // The nightly job saves predictions, and the next push fills in the rest.
    try {
      if (oldest) await enrichRuns(ctx, userId, { sinceIso: isoMinusDays(oldest, 1), deadlineAt })
      const user = await ctx.store.getUser(userId)
      if (user) await savePredictions(ctx, user, nowIso)
    } catch (error) {
      ctx.logError(`push ${providerId}`, error)
    }
  }
  // An error answer makes the brand send the push again. Storing it twice changes nothing.
  if (failed) throw Object.assign(new Error('Part of a push was not stored'), { code: 'push_incomplete' })
}

// COROS names the address for this when a runner links. Without one there is nobody to ask.
const canRevoke = (provider, meta) => provider.id !== 'coros' || Boolean(meta?.revocationEndpoint)

/** Asks a brand to end access that was just given and is not going to be stored. */
export const revokeGrant = async (ctx, providerId, { tokens, meta = {} }, ms = ctx.limits.revokeMs) => {
  try {
    const provider = ctx.getProvider(providerId)
    if (canRevoke(provider, meta)) await withTimeout(provider.revoke({ tokens, meta }), ms)
  } catch (error) {
    ctx.logError(`revoke ${providerId}`, error)
  }
}

/**
 * Ends our access at the brand. Best effort: a brand that is down must not block the runner.
 * Returns whether the brand confirmed. If not, the runner has to remove us in the brand's own app.
 */
export const revokeAtBrand = async (ctx, connection, ms = ctx.limits.revokeMs) => {
  const { meta } = connection
  try {
    const provider = ctx.getProvider(connection.provider)
    const stored = provider && unsealTokens(connection, ctx.config.encryptionKey)
    if (!stored || !canRevoke(provider, meta) || (await isWaiting(ctx, connection))) return false
    await withTimeout(
      (async () => provider.revoke({ tokens: await freshTokens(ctx, provider, connection).catch(() => stored), meta }))(),
      ms,
    )
    return true
  } catch (error) {
    ctx.logError(`revoke ${connection.provider}`, error)
    return false
  }
}
