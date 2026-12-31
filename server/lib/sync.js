import { raceRange } from '../../shared/engine/index.js'
import { hmac, sealTokens, tokensNeedNewKey, unsealTokens, providerClientStore } from './crypto.js'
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
// A sync that failed may be tried again this soon, whatever the brand's own pause between syncs is.
const RETRY_SEC = 300
const SLEEP_MS = 8000
// Longer than one call to a brand can take, so a token refresh that has begun is always waited for.
export const REFRESH_MS = 13_000
// The nightly job. docs/ARCHITECTURE.md works out how many runners this reaches.
export const NIGHT = {
  lanes: 40, // syncs side by side
  links: 3000, // how many it reads from the line at a time
  // It reads on while there is time and the links it read could not be moved: a brand that is down or wants a
  // pause may fill the front of the line for days, and the runners of every other brand stand behind it.
  reads: 10,
  syncMs: 30_000, // the longest one sync may take
  // After a failure the nightly job leaves a link alone for 5 hours, then 10, 20, 40 and from then on 70. The
  // first three are over by the next night. After that a link that never works is tried every second, then every
  // third night.
  firstWaitSec: 5 * 3600,
  longestWaitSec: 70 * 3600, // a little under three days, so that the third night after finds it due
  // Links whose last sync failed get every fifth turn, so they are neither first every night nor forgotten.
  failedEvery: 5,
  // This many failures in a row with no sync that worked between them, and a brand is left alone for the night.
  brandFailures: 8,
}
const MAX_COARSE_IDS = 1000
const HOUR_MS = 3_600_000
const PREDICTED_DISTANCES = [5000, 10000, 21097.5, 42195]
export const UNSEEN_SLACK = 0.005 // half a percent: 8 seconds on a 25 minute 5 km

const MESSAGES = {
  ok: 'Up to date.',
  partial: 'Some runs are still to come. Sync again later to bring them in.',
  file_limit: 'Some runs are still to come. This brand lets us fetch only so many a day, so the rest arrive over the next few nights.',
  too_soon: 'Synced a short while ago. Try again later.',
  needs_consent: 'Our storage text has changed. Agree to it, and your runs come in again.',
  push_only: 'New runs arrive on their own once your watch has sent them to its own app.',
  reconnect: 'This link has expired. Connect the watch again.',
  rate_limited: 'The watch brand asked us to wait. Try again later.',
  error: 'We could not reach the watch brand. Try again later.',
}

const needsReconnect = (error) => error?.code === 'reconnect' || error?.code === 'denied'

/** The distances a range is kept for: the four everybody races, and the one this runner is training for. */
export const savedDistances = (profile) => [...new Set([...PREDICTED_DISTANCES, ...(profile.goalDistanceM ? [profile.goalDistanceM] : [])])]

/**
 * Saves one race range, if it differs from the one saved last. `seen` is for the range a runner is looking at:
 * then any difference counts, so a race is later checked against exactly what the page said. A range nobody is
 * looking at grows a second wider most nights only because its run gets older. That alone is not saved until it
 * adds up to `UNSEEN_SLACK` of the middle time, or the table would gain a row per distance every night.
 */
export const saveRange = async (ctx, user, race, nowIso, { seen = false } = {}) =>
  race.status === 'ok' &&
  ctx.store.savePrediction(
    {
      userId: user.id,
      distanceM: race.distanceM,
      madeAt: nowIso,
      lowSec: Math.round(race.lowSec),
      midSec: Math.round(race.midSec),
      highSec: Math.round(race.highSec),
      confidence: race.confidence,
      basis: race.basis,
    },
    { slack: seen ? 0 : UNSEEN_SLACK },
  )

/**
 * Saves the race ranges that changed, so a race can later be checked against the range from before it. Called after
 * everything that can change a range: new runs, a race time, and the answers a runner types in.
 */
export const savePredictions = async (ctx, user, nowIso) => {
  const { runs, profile } = await loadRunner(ctx.store, user, nowIso)
  for (const distanceM of savedDistances(profile)) {
    await saveRange(ctx, user, raceRange({ runs, profile, distanceM, nowIso }), nowIso)
  }
}

// How many files a brand handed out for one watch account, counted by the hour and under a keyed hash, like the
// limits. This hour and the 24 before it together are at least the brand's "24 hours", wherever those begin.
const filesKey = (ctx, { provider, providerUserId }, hour) => hmac(`files:${provider}:${providerUserId}:${hour}`, ctx.config.sessionSecret)
const thisHour = (ctx) => Math.floor(ctx.nowMs() / HOUR_MS)
const filesLeft = async (ctx, provider, connection) => {
  if (!provider.filesPerDay) return undefined
  const hour = thisHour(ctx)
  const keys = Array.from({ length: 25 }, (_, back) => filesKey(ctx, connection, hour - back))
  return Math.max(0, provider.filesPerDay - (await ctx.store.getHits(keys, ctx.nowIso())))
}
const countFiles = (ctx, connection, used) =>
  used > 0
    ? ctx.store.countHit(filesKey(ctx, connection, thisHour(ctx)), 26 * 3600, used).catch((error) => ctx.logError('files', error))
    : null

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
  if (!renewed) {
    // After TOKEN_ENCRYPTION_KEY changed: what only the older key opens is sealed again with the new one.
    if (tokensNeedNewKey(connection, ctx.config.encryptionKey)) await saveTokens(ctx, connection, tokens)
    return tokens
  }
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

const fetchAndStore = async (ctx, provider, connection, { nowIso, deadlineAt, progress }) => {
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
  const maxFiles = await filesLeft(ctx, provider, connection)
  const fetching = provider.fetchRuns({ tokens, meta, sinceIso, nowIso, knownIds, deadlineAt: fetchBy, utcOffsetMin, maxFiles })
  // Files count against the brand's day whether the sync worked or not, and before anything else is saved.
  const counted = fetching.then(({ filesUsed }) => filesUsed, (error) => error?.filesUsed).then((used) => countFiles(ctx, connection, used))
  const { runs, partial = false, retryAfterSec = null, fileLimit = false } = await withTimeout(fetching, timeLeft()).catch(
    async (error) => {
      if (error?.filesUsed !== undefined) await counted
      throw error
    },
  )
  await counted
  // From here on the brand has done its part. Whatever fails now is ours.
  progress.answered = true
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

  const fresh = (runs ?? []).map((run) => cleanRun(run, connection.provider, ctx.nowMs())).filter(Boolean)
  const coarse = fresh.filter((run) => run.detail !== 'samples').map((run) => run.providerRunId)
  const saved = await storeFetched(ctx, connection, {
    runs: fresh,
    nights: cleanNights(nights),
    patch: {
      status: 'active',
      lastSyncAt: nowIso,
      coarseIds: [...new Set([...connection.coarseIds, ...coarse])].slice(-MAX_COARSE_IDS),
      syncFailures: 0,
      syncRetryAt: null,
      // A sync that was cut short keeps its place at the front of the nightly line.
      ...(partial ? {} : { syncedTo: nowIso, caughtUpAt: nowIso }),
    },
  })
  if (!saved) return { added: 0, partial: false }
  return {
    added: saved.added,
    partial: Boolean(partial),
    fileLimit: Boolean(partial && fileLimit),
    enrichFrom: [sinceIso, ...fresh.map((run) => run.startAt)].sort()[0],
  }
}

/**
 * After a sync that failed: the runner may try again in five minutes, and not after the brand's full pause. The
 * nightly job waits longer each time, so a link that never works cannot hold up the line. Not when the brand asked
 * us to slow down: then its own pause stands. And not when the brand had `answered` and the failure came after, in
 * our own saving: the brand has served this poll, and its rule of one an hour counts the polls it served.
 */
const noteFailure = async (ctx, { id, linkId, syncFailures = 0 }, error, { answered = false } = {}) => {
  if (error?.code === 'rate_limited') return
  const nowMs = ctx.nowMs()
  const failures = syncFailures + 1
  const waitSec = Math.min(NIGHT.longestWaitSec, NIGHT.firstWaitSec * 2 ** Math.min(failures - 1, 20))
  const patch = {
    syncFailures: failures,
    syncRetryAt: new Date(nowMs + waitSec * 1000).toISOString(),
    ...(answered ? {} : { syncFreeAt: new Date(nowMs + RETRY_SEC * 1000).toISOString() }),
  }
  await ctx.store.updateConnection(id, patch, { linkId }).catch((problem) => ctx.logError('sync failure', problem))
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
  let claimed = null
  const progress = { answered: false }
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
    claimed = connection

    // Read again after the claim: an earlier sync may have replaced the tokens.
    const current = await ctx.store.getConnection(connection.userId, connection.id)
    if (!current) return result('error')
    linkId = current.linkId
    claimed = current
    const { added, partial, fileLimit, enrichFrom } = await fetchAndStore(ctx, provider, current, { nowIso, deadlineAt, progress })
    if (enrichFrom) {
      await enrichRuns(ctx, connection.userId, { sinceIso: enrichFrom, deadlineAt }).catch((error) => ctx.logError('enrich', error))
    }
    const message = fileLimit ? MESSAGES.file_limit : partial ? MESSAGES.partial : MESSAGES.ok
    return result('ok', { added, message, moreToCome: partial })
  } catch (error) {
    await noteWait(ctx, connection, error)
    if (needsReconnect(error)) {
      await markBroken(ctx, connection.id, linkId)
      return result('reconnect')
    }
    if (claimed) await noteFailure(ctx, claimed, error, progress)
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

/** Tonight's order. Both kinds stay in the order of the line, and every fifth turn goes to a link that failed last time. */
export const nightOrder = (due) => {
  const working = due.filter((link) => !link.syncFailures)
  const failed = due.filter((link) => link.syncFailures)
  const order = []
  while (working.length || failed.length) {
    order.push(...working.splice(0, NIGHT.failedEvery - 1), ...failed.splice(0, working.length ? 1 : NIGHT.failedEvery))
  }
  return order
}

/**
 * The nightly job: whoever was brought up to date longest ago comes first, until the time or the list runs out.
 * Only a sync that finished moves a link to the back of the line. One that failed or was cut short keeps its
 * place, so a bad night does not cost a runner a whole round. Four things keep links that cannot be synced from
 * holding up the rest: the wait after each failure (`noteFailure`), their share of the turns (`nightOrder`),
 * leaving a brand alone for the night once nothing has worked there several times in a row, and reading on past
 * the links that stayed where they were.
 */
export const syncDue = async (ctx, { budgetMs = ctx.limits.nightMs } = {}) => {
  const deadlineAt = Date.now() + budgetMs
  const totals = { synced: 0, failed: 0, skipped: 0 }
  const failedInARow = new Map()
  const outOfTime = () => deadlineAt - Date.now() < Math.min(NIGHT.syncMs, budgetMs / 3)
  const seen = new Set()
  // How many of the links read so far are still at the front of the line: the next read starts behind them.
  let stayed = 0
  const sync = async (connection) => {
    // Nothing is started that might not get its full time: being cut off by us would count as the brand's failure.
    // And a brand that is down is not asked a thousand times: its runners keep their place for tomorrow.
    const brandIsDown = (failedInARow.get(connection.provider) ?? 0) >= NIGHT.brandFailures
    if (brandIsDown || outOfTime()) {
      totals.skipped += 1
      stayed += 1
      return
    }
    const nowIso = ctx.nowIso()
    // A brand that hangs must not take the whole night's time from the runners behind it.
    const syncBy = Math.min(deadlineAt, Date.now() + Math.min(NIGHT.syncMs, budgetMs / 3))
    const { status: first, moreToCome = false } = await syncConnection(ctx, connection, { deadlineAt: syncBy })
    let status = first
    // Waiting, or cut short: still in its place. Finished goes to the back, and failed or broken leaves the line.
    let keptPlace = first === 'too_soon' || moreToCome
    if (status === 'push_only' || status === 'needs_consent') {
      // Not more than once in 12 hours, so two copies of this job never renew one token twice.
      const claimed = await ctx.store.claimSync(connection.id, nowIso, DAY_MS / 2000).catch(() => false)
      const isBroken = claimed && !(await keepTokens(ctx, connection))
      // Looked after, so to the back of the line: there is nothing to fetch here.
      if (claimed && !isBroken) {
        await ctx.store.updateConnection(connection.id, { caughtUpAt: nowIso }, { linkId: connection.linkId }).catch(() => {})
      }
      // Predictions for a brand that sends runs by itself are still due once a day.
      status = isBroken ? 'reconnect' : claimed && status === 'push_only' ? 'ok' : 'too_soon'
      keptPlace = !claimed
    }
    if (status === 'error') failedInARow.set(connection.provider, (failedInARow.get(connection.provider) ?? 0) + 1)
    else if (status === 'ok') failedInARow.set(connection.provider, 0)
    if (keptPlace) stayed += 1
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
  }
  for (let read = 0; read < NIGHT.reads; read += 1) {
    const line = await ctx.store.listActiveConnections({ limit: NIGHT.links, dueAt: ctx.nowIso(), offset: stayed })
    // `stayed` is a close guess, not a count, so a link can come round twice. Once a night is enough.
    const due = line.filter((link) => !seen.has(link.id))
    for (const link of due) seen.add(link.id)
    await eachLimit(nightOrder(due), NIGHT.lanes, sync)
    // A short read was the end of the line. A full one with time left means there may be runners behind it.
    if (line.length < NIGHT.links || !due.length || outOfTime()) break
  }
  return totals
}

/** Stores what a brand pushed to us. Unknown runners are ignored. */
/**
 * Whether a runner a push calls gone really is. Where the brand can be asked (`confirmGone`), it is asked with the
 * runner's own access, because a push proves nothing: an old one sent again after the runner linked again, or one made
 * up by somebody who knows the address, would otherwise end a working link. A link whose access already stopped
 * working cannot ask, and ends. Throws when the brand gives no answer, and the link stays.
 */
const hasLeft = async (ctx, providerId, connection) => {
  const provider = ctx.getProvider(providerId)
  if (!provider?.confirmGone || connection.status === 'reconnect') return true
  let tokens
  try {
    tokens = await withTimeout(freshTokens(ctx, provider, connection), REFRESH_MS)
  } catch (error) {
    if (needsReconnect(error)) return true
    throw error
  }
  return withTimeout(provider.confirmGone({ tokens }), ctx.limits.revokeMs)
}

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
      const fresh = pushed.runs.map((run) => cleanRun(run, providerId, ctx.nowMs())).filter(Boolean)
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
  const askBy = Date.now() + ctx.limits.pushMs
  for (const providerUserId of disconnected) {
    try {
      const connection = await linkOf(providerUserId)
      if (!connection) continue
      // Out of time: answered as a failure, so the brand sends the push again.
      if (Date.now() >= askBy) throw Object.assign(new Error('No time left to ask the brand'), { code: 'push_incomplete' })
      if (await hasLeft(ctx, providerId, connection)) await endLink(ctx.store, connection, { keepIdentity: true })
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
