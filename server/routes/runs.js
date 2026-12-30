import { explainRun } from '../../shared/engine/index.js'
import { json, notFound } from '../lib/http.js'
import { currentConsents } from '../lib/consents.js'
import { loadRunner } from '../lib/runner.js'
import { DAY_MS } from '../lib/time.js'
import { isUuid, parseLimit, parseRaceFields } from '../lib/validate.js'
import { wordAnswer } from '../lib/wording.js'

const COMPARED_DAYS = 121 // the engine looks back 120 days
const SAME_RUN_MS = 180_000 // a second copy of this run can start a little later

const listRuns = async ({ ctx, user, query }) => {
  const limit = parseLimit(query)
  const { runs } = await loadRunner(ctx.store, user)
  return json({ runs: [...runs].sort((a, b) => (a.startAt < b.startAt ? 1 : -1)).slice(0, limit) })
}

/** The runner's run with this id. The id of a merged duplicate gives the run that was kept. */
const findRun = async ({ ctx, user, params }) => {
  const runner = isUuid(params.id) ? await loadRunner(ctx.store, user) : null
  const run = runner?.runs.find((item) => item.id === runner.keptId(params.id.toLowerCase()))
  if (!run) throw notFound('We could not find that run.')
  return { ...runner, run }
}

const explain = async (request) => {
  const runner = await findRun(request)
  return { ...runner, explanation: explainRun(runner) }
}

const getRun = async (request) => {
  const { run, checkIns, explanation } = await explain(request)
  return json({ run, explanation, checkIn: checkIns.find((item) => item.runId === run.id) ?? null })
}

const NOT_A_RACE = { isRace: false, raceDistanceM: null, officialTimeSec: null }

const updateRun = async (request) => {
  const { ctx, user, readBody } = request
  const { run, stored, keptId } = await findRun(request)
  const fields = parseRaceFields(await readBody(), run)
  if (!(await ctx.store.updateRun(user.id, run.id, fields))) throw notFound('We could not find that run.')
  // A mark left on the other brand's copy would win over "not a race", and would count one race twice.
  const copies = stored.filter((item) => item.id !== run.id && item.isRace && keptId(item.id) === run.id)
  for (const { id } of copies) await ctx.store.updateRun(user.id, id, NOT_A_RACE)
  return json({ run: { ...run, ...fields } })
}

/**
 * Whether anything the explanation rests on may have come from Garmin. The engine does not name the runs it
 * compared, so every Garmin run from its period counts, and every Garmin night, linked or not: the text can also say
 * that sleep was not the reason. Where sleep is a reason, a Garmin link of any age counts too.
 */
const usesGarmin = async ({ ctx, user }, { run, stored, explanation }) => {
  const [from, to] = [-COMPARED_DAYS * DAY_MS, SAME_RUN_MS].map((ms) => Date.parse(run.startAt) + ms)
  const inPeriod = ({ startAt }) => Date.parse(startAt) >= from && Date.parse(startAt) <= to
  if (stored.some((item) => item.provider === 'garmin' && inPeriod(item))) return true
  const isGarmin = (item) => item.provider === 'garmin'
  if ((await ctx.store.listSleep(user.id, { sinceIso: new Date(from - DAY_MS).toISOString() })).some(isGarmin)) return true
  if (!explanation.reasons?.some((reason) => reason.kind === 'sleep')) return false
  return (await ctx.store.listConnections(user.id, { includeUnlinked: true })).some(isGarmin)
}

const wording = async (request) => {
  const { ctx, user } = request
  const explained = await explain(request)
  const consents = currentConsents(await ctx.store.listConsents(user.id))
  return json(
    await wordAnswer('run', explained.explanation, {
      isDemo: user.isDemo,
      aiConsent: consents.ai,
      brandAllows: ctx.env.GARMIN_AI_ALLOWED === 'true' || !(await usesGarmin(request, explained)),
      allowed: () => ctx.limiter.allow('wording', user.id),
      logError: ctx.logError,
      env: ctx.env,
      fetchImpl: ctx.fetchImpl,
    }),
  )
}

export const runRoutes = [
  ['GET', '/runs', listRuns],
  ['GET', '/runs/:id', getRun],
  ['PUT', '/runs/:id', updateRun],
  ['POST', '/runs/:id/wording', wording],
]
