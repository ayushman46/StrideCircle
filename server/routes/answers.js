import {
  explainRun, honestRecords, painPattern, raceRange, safeDistance, scorePredictions, simplePlan, weeklyAction,
} from '../../shared/engine/index.js'
import { clientIp, tooMany } from '../lib/guards.js'
import { json } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { parsePlannedKm, parseRaceDistance } from '../lib/validate.js'
import { countVisit } from '../lib/visits.js'

const MIN_RACES_TO_PUBLISH = 20
const MIN_RUNNERS_TO_PUBLISH = 10

const today = async ({ ctx, user, query }) => {
  const plannedKm = parsePlannedKm(query)
  const nowIso = ctx.nowIso()
  const [{ runs, checkIns, profile }, connections] = await Promise.all([
    loadRunner(ctx.store, user),
    ctx.store.listConnections(user.id),
    countVisit(ctx, user),
  ])
  const run = runs.reduce((latest, item) => (!latest || item.startAt > latest.startAt ? item : latest), null)
  return json({
    safe: safeDistance({ runs, profile, checkIns, nowIso, plannedKm }),
    weekly: weeklyAction({ runs, profile, checkIns, nowIso }),
    pain: painPattern({ checkIns, runs, nowIso }),
    lastRun: run && {
      run,
      explanation: explainRun({ run, runs, checkIns }),
      checkedIn: checkIns.some((item) => item.runId === run.id),
    },
    sync: { lastSyncAt: connections.map((item) => item.lastSyncAt).filter(Boolean).sort().at(-1) ?? null },
  })
}

const records = async ({ ctx, user }) => {
  const { runs } = await loadRunner(ctx.store, user)
  return json({ records: honestRecords({ runs }).records })
}

const race = async ({ ctx, user, query }) => {
  const { runs, profile } = await loadRunner(ctx.store, user)
  const distanceM = parseRaceDistance(query, profile.goalDistanceM ?? 5000)
  const predictions = await ctx.store.listPredictions(user.id)
  return json({
    race: raceRange({ runs, profile, distanceM, nowIso: ctx.nowIso() }),
    history: scorePredictions({ predictions, races: runs.filter((run) => run.isRace) }),
  })
}

const plan = async ({ ctx, user }) => {
  const { runs, profile, checkIns } = await loadRunner(ctx.store, user)
  return json({ plan: simplePlan({ runs, profile, checkIns, nowIso: ctx.nowIso() }) })
}

const accuracy = async ({ ctx, req }) => {
  // It reads every race, and adding anything to the address gets past the shared cache.
  if (!(await ctx.limiter.allow('accuracy', clientIp(req, ctx.env)))) throw tooMany()
  const { races, inside, runners } = await ctx.store.accuracySummary()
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
