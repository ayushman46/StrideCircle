import {
  explainRun, honestRecords, painPattern, raceRange, safeDistance, scorePredictions, simplePlan, weeklyAction,
} from '../../shared/engine/index.js'
import { clientIp, tooMany } from '../lib/guards.js'
import { json, redirect } from '../lib/http.js'
import { isInWindow, loadOutline, loadRaces, loadRun, loadRunner, stoppedExplanation } from '../lib/runner.js'
import { saveRange, savedDistances } from '../lib/sync.js'
import { parsePlannedKm, parseRaceDistance } from '../lib/validate.js'
import { countVisit } from '../lib/visits.js'

const MIN_RACES_TO_PUBLISH = 20
const MIN_RUNNERS_TO_PUBLISH = 10
// The figure moves when somebody marks a race, a few times a day at most. One sum per server instance and ten
// minutes is plenty, whatever the caches in front of us do.
const ACCURACY_MS = 10 * 60_000

const today = async ({ ctx, user, query }) => {
  const plannedKm = parsePlannedKm(query)
  const nowIso = ctx.nowIso()
  const [loaded, connections] = await Promise.all([
    loadRunner(ctx.store, user, nowIso),
    ctx.store.listConnections(user.id),
    countVisit(ctx, user),
  ])
  const { runs, checkIns, profile } = loaded
  // Not a run dated after now, which an older version may have stored: the engine leaves those out of everything too.
  const begun = runs.filter((item) => item.startAt <= nowIso)
  const latest = begun.reduce((newest, item) => (!newest || item.startAt > newest.startAt ? item : newest), null)
  // A last run from weeks ago is compared with months this page has not read, so those are read for it alone.
  const last = latest && ((isInWindow(latest, nowIso) ? null : await loadRun(ctx.store, user, latest.id)) ?? { ...loaded, run: latest })
  const pain = painPattern({ checkIns, runs, nowIso, profile })
  return json({
    safe: safeDistance({ runs, profile, checkIns, nowIso, plannedKm }),
    weekly: weeklyAction({ runs, profile, checkIns, nowIso }),
    pain,
    lastRun: last && {
      run: last.run,
      explanation: pain.status === 'stop' ? stoppedExplanation(pain) : explainRun(last),
      checkedIn: last.checkIns.some((item) => item.runId === last.run.id),
    },
    sync: { lastSyncAt: connections.map((item) => item.lastSyncAt).filter(Boolean).sort().at(-1) ?? null },
  })
}

// The one page that needs every run there ever was. It reads them in outline: about half their size.
const records = async ({ ctx, user }) =>
  json(honestRecords({ runs: await loadOutline(ctx.store, user), nowIso: ctx.nowIso() }))

const race = async ({ ctx, user, query }) => {
  const nowIso = ctx.nowIso()
  const [{ runs, profile, checkIns }, races] = await Promise.all([loadRunner(ctx.store, user, nowIso), loadRaces(ctx.store, user)])
  const distanceM = parseRaceDistance(query, profile.goalDistanceM ?? 5000)
  // The check-ins are there for one thing: a chest check-in stops the estimate, as it stops every other answer.
  const range = raceRange({ runs, profile, checkIns, distanceM, nowIso })
  // A race is checked against the range the runner was shown before it, so what this page shows is saved, here as
  // after every sync. Only when it differs from the one saved last, so reloading all day adds nothing, and only for
  // the distances we keep, so trying every distance adds nothing either. The page comes whether or not it worked.
  if (savedDistances(profile).includes(distanceM)) {
    await saveRange(ctx, user, range, nowIso, { seen: true }).catch((error) => ctx.logError('predictions', error))
  }
  const wanted = races.map((run) => ({ startAt: run.startAt, distanceM: run.raceDistanceM > 0 ? run.raceDistanceM : run.distanceM }))
  const predictions = wanted.length ? await ctx.store.listRangesBefore(user.id, wanted) : []
  return json({ race: range, history: scorePredictions({ predictions, races }) })
}

const plan = async ({ ctx, user }) => {
  const nowIso = ctx.nowIso()
  const { runs, profile, checkIns } = await loadRunner(ctx.store, user, nowIso)
  return json({ plan: simplePlan({ runs, profile, checkIns, nowIso }) })
}

/** One sum for everybody who asks within ten minutes, and one at a time. A failure is not kept. */
const createAccuracy = () => {
  const held = new WeakMap() // per store, so two sites in one process (the tests) do not share a figure
  const read = (ctx) => {
    const now = ctx.nowMs()
    const known = held.get(ctx.store)
    if (known && now >= known.at && now - known.at < ACCURACY_MS) return known.sum
    const sum = ctx.store.accuracySummary()
    held.set(ctx.store, { at: now, sum })
    sum.catch(() => held.get(ctx.store)?.sum === sum && held.delete(ctx.store))
    return sum
  }
  read.forget = (ctx) => held.delete(ctx.store)
  return read
}
const readAccuracy = createAccuracy()
/** After a race was marked here, so the runner who marked it sees it counted. Other instances catch up in ten minutes. */
export const forgetAccuracy = (ctx) => readAccuracy.forget(ctx)

const accuracy = async ({ ctx, req, query }) => {
  // Anything added to the address would be a new entry in the shared cache, and a way round it. There is nothing
  // to ask for here, so such a request is sent on to the plain address before it costs anything: no count, no sum,
  // and nothing to cache. A link somebody decorated still ends at the figure, the one copy the cache holds.
  if ([...query.keys()].length) return redirect('/api/accuracy')
  if (!(await ctx.limiter.allow('accuracy', clientIp(req, ctx.env)))) throw tooMany()
  const { races, inside, runners } = await readAccuracy(ctx)
  const ready = races >= MIN_RACES_TO_PUBLISH && runners >= MIN_RUNNERS_TO_PUBLISH
  return json(
    { races: ready ? races : null, inside: ready ? inside : null, ready },
    { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600' } },
  )
}

export const answerRoutes = [
  ['GET', '/today', today],
  ['GET', '/records', records],
  ['GET', '/race', race],
  ['GET', '/plan', plan],
  ['GET', '/accuracy', accuracy, { auth: 'none' }],
]
