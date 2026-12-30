import { raceRange } from '../../shared/engine/index.js'
import { sealTokens, unsealTokens, providerClientStore } from './crypto.js'
import { cleanNights, cleanRun } from './run-shape.js'
import { loadRunner } from './runner.js'
import { DAY_MS, eachLimit, isoMinusDays, localDay, withTimeout } from './time.js'
import { addWeather } from './weather.js'

const FIRST_DAYS = 90
const OVERLAP_DAYS = 3
// No two syncs of one connection may overlap, and one call can run for most of a minute.
const MIN_INTERVAL_SEC = 60
const SLEEP_MS = 8000
const PREDICTED_DISTANCES = [5000, 10000, 21097.5, 42195]

const MESSAGES = {
  ok: 'Up to date.',
  partial: 'Some runs are still to come. Sync again later to bring them in.',
  too_soon: 'Synced a short while ago. Try again later.',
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
  const minutes = new Map(nights.map((night) => [night.date, night.minutes]))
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
  const changed = complete.filter((run, i) => run.sleepMin !== runs[i].sleepMin || run.weather !== runs[i].weather)
  if (changed.length) await ctx.store.upsertRuns(userId, changed)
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
  await ctx.store.updateConnection(connection.id, {
    tokens: sealTokens(renewed, ctx.config.encryptionKey, connection.provider, connection.providerUserId),
  })
  return renewed
}

const fetchAndStore = async (ctx, provider, connection, { nowIso, deadlineAt }) => {
  const timeLeft = () => deadlineAt - Date.now()
  const { userId, meta } = connection
  const tokens = await withTimeout(freshTokens(ctx, provider, connection), timeLeft())
  const sinceIso = isoMinusDays(connection.syncedTo ?? nowIso, connection.syncedTo ? OVERLAP_DAYS : FIRST_DAYS)

  // A run stored without splits is offered again for a few days, in case its file is ready by now.
  const retryFrom = isoMinusDays(nowIso, OVERLAP_DAYS)
  const knownIds = (await ctx.store.listRuns(userId, { sinceIso: isoMinusDays(sinceIso, 1) }))
    .filter((run) => run.provider === connection.provider && (run.detail !== 'summary' || run.startAt < retryFrom))
    .map((run) => run.providerRunId)

  // The brand module stops a little early and returns what it has, which leaves time to save it.
  const fetchBy = Date.now() + timeLeft() * 0.9
  const { runs, partial = false } = await withTimeout(
    provider.fetchRuns({ tokens, meta, sinceIso, nowIso, knownIds, deadlineAt: fetchBy }),
    timeLeft(),
  )
  let nights = []
  try {
    nights = await withTimeout(
      provider.fetchSleep({ tokens, meta, sinceIso, nowIso, deadlineAt }),
      Math.min(SLEEP_MS, timeLeft()),
    )
  } catch {
    // Sleep is a bonus. Runs still count without it.
  }

  // The runner may have disconnected while we were waiting on the brand.
  if (!(await ctx.store.getConnection(userId, connection.id))) return { added: 0, partial: false }
  const { added } = await ctx.store.upsertRuns(
    userId,
    (runs ?? []).map((run) => cleanRun(run, connection.provider)).filter(Boolean),
  )
  await ctx.store.upsertSleep(userId, cleanNights(nights))
  await ctx.store.updateConnection(connection.id, {
    status: 'active',
    lastSyncAt: nowIso,
    ...(partial ? {} : { syncedTo: nowIso }),
  })
  return { added, partial: Boolean(partial), sinceIso }
}

/** Syncs one brand. Never throws: a failure becomes a result, so other brands carry on. */
export const syncConnection = async (ctx, connection, { deadlineAt }) => {
  const result = (status, extra = {}) => ({
    provider: connection.provider, status, added: 0, message: MESSAGES[status], ...extra,
  })
  try {
    const provider = ctx.getProvider(connection.provider)
    if (!provider) return result('error')
    if (provider.pushOnly) return result('push_only')
    if (connection.status === 'reconnect') return result('reconnect')
    const nowIso = ctx.nowIso()
    const interval = Math.max(provider.minSyncIntervalSec ?? 0, MIN_INTERVAL_SEC)
    if (!(await ctx.store.claimSync(connection.id, nowIso, interval))) return result('too_soon')

    // Read again after the claim: an earlier sync may have replaced the tokens.
    const current = await ctx.store.getConnection(connection.userId, connection.id)
    if (!current) return result('error')
    const { added, partial, sinceIso } = await fetchAndStore(ctx, provider, current, { nowIso, deadlineAt })
    if (sinceIso) {
      await enrichRuns(ctx, connection.userId, { sinceIso, deadlineAt }).catch((error) => ctx.logError('enrich', error))
    }
    return result('ok', { added, message: partial ? MESSAGES.partial : MESSAGES.ok })
  } catch (error) {
    if (needsReconnect(error)) {
      await ctx.store.updateConnection(connection.id, { status: 'reconnect' }).catch(() => {})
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

/** The nightly job: longest-waiting connections first, until the time or the list runs out. */
export const syncDue = async (ctx, { budgetMs = ctx.limits.syncMs } = {}) => {
  const deadlineAt = Date.now() + budgetMs
  const totals = { synced: 0, failed: 0, skipped: 0 }
  await eachLimit(await ctx.store.listActiveConnections({ limit: 300 }), 5, async (connection) => {
    // Leave room to finish: a sync started in the last seconds would only be cut off.
    if (deadlineAt - Date.now() < Math.min(8000, budgetMs / 4)) {
      totals.skipped += 1
      return
    }
    const nowIso = ctx.nowIso()
    let { status } = await syncConnection(ctx, connection, { deadlineAt })
    if (status === 'push_only') {
      // Claiming moves it to the back of the queue, and its predictions are still due once a day.
      const claimed = await ctx.store.claimSync(connection.id, nowIso, DAY_MS / 2000).catch(() => false)
      status = claimed ? 'ok' : 'too_soon'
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

  const deadlineAt = Date.now() + ctx.limits.syncMs
  for (const [providerUserId, pushed] of byRunner) {
    const connection = await ctx.store.findConnection(providerId, providerUserId)
    if (!connection) continue
    const nowIso = ctx.nowIso()
    const fresh = pushed.runs.map((run) => cleanRun(run, providerId)).filter(Boolean)
    const nights = cleanNights(pushed.nights)
    await ctx.store.upsertRuns(connection.userId, fresh)
    await ctx.store.upsertSleep(connection.userId, nights)
    await ctx.store.updateConnection(connection.id, { status: 'active', lastSyncAt: nowIso, syncedTo: nowIso })
    try {
      const oldest = [...fresh.map((run) => run.startAt), ...nights.map((night) => `${night.date}T00:00:00.000Z`)].sort()[0]
      if (oldest) await enrichRuns(ctx, connection.userId, { sinceIso: isoMinusDays(oldest, 1), deadlineAt })
      const user = await ctx.store.getUser(connection.userId)
      if (user) await savePredictions(ctx, user, nowIso)
    } catch (error) {
      ctx.logError(`push ${providerId}`, error)
    }
  }
  for (const providerUserId of disconnected) {
    const connection = await ctx.store.findConnection(providerId, providerUserId)
    if (connection) await ctx.store.deleteConnection(connection.userId, connection.id)
  }
}

/** Ends our access at the brand. Best effort: a brand that is down must not block the runner. */
export const revokeAtBrand = async (ctx, connection, ms = ctx.limits.revokeMs) => {
  try {
    const provider = ctx.getProvider(connection.provider)
    if (!provider) return
    await withTimeout(
      (async () => {
        const stored = unsealTokens(connection, ctx.config.encryptionKey)
        if (!stored) return
        const tokens = await freshTokens(ctx, provider, connection).catch(() => stored)
        await provider.revoke({ tokens, meta: connection.meta })
      })(),
      ms,
    )
  } catch (error) {
    ctx.logError(`revoke ${connection.provider}`, error)
  }
}
