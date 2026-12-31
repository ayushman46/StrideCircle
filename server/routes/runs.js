import { explainRun } from '../../shared/engine/index.js'
import { json, notFound } from '../lib/http.js'
import { forgetAccuracy } from './answers.js'
import { isOn } from '../lib/config.js'
import { currentConsents } from '../lib/consents.js'
import { loadLatestRuns, loadRun, loadStop, stoppedExplanation } from '../lib/runner.js'
import { savePredictions } from '../lib/sync.js'
import { DAY_MS } from '../lib/time.js'
import { isUuid, parseCursor, parseLimit, parseRaceFields } from '../lib/validate.js'
import { codeText, wordAnswer } from '../lib/wording.js'

const COMPARED_DAYS = 121 // the engine looks back 120 days
const SAME_RUN_MS = 180_000 // a second copy of this run can start a little later

const listRuns = async ({ ctx, user, query }) => json(await loadLatestRuns(ctx.store, user, parseLimit(query), parseCursor(query)))

/**
 * The runner's run with this id, and the four months before it that it is compared with. The id of a merged
 * duplicate gives the run that was kept.
 */
const findRun = async ({ ctx, user, params }) => {
  const found = isUuid(params.id) ? await loadRun(ctx.store, user, params.id.toLowerCase()) : null
  if (!found) throw notFound('We could not find that run.')
  return found
}

const explain = async (request) => {
  const [runner, stop] = await Promise.all([findRun(request), loadStop(request.ctx.store, request.user)])
  return { ...runner, stop, explanation: stop ? stoppedExplanation(stop) : explainRun(runner) }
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
  forgetAccuracy(ctx)
  // A race time changes the ranges the runner is shown from now on. The save itself must not depend on this.
  await savePredictions(ctx, user, ctx.nowIso()).catch((error) => ctx.logError('predictions', error))
  return json({ run: { ...run, ...fields } })
}

/**
 * Brands whose data may not go to the AI provider until the owner has that brand's yes in writing. Each has a setting
 * of its own, GARMIN_AI_ALLOWED and FITBIT_AI_ALLOWED, and only a clear yes there lifts it.
 */
const AI_NEEDS_YES = ['garmin', 'fitbit']
const brandsNotAllowed = (env) => AI_NEEDS_YES.filter((brand) => !isOn(env[`${brand.toUpperCase()}_AI_ALLOWED`]))

/**
 * Whether anything the explanation rests on may have come from one of `brands`. The engine does not name the runs it
 * compared, so every run of such a brand from its period counts, and every night it sent, linked or not: the text can
 * also say that sleep was not the reason. Where sleep is a reason, a link of any age counts too. `stored` holds every
 * copy of a run two watches recorded, so one copy from such a brand forbids the run that was kept.
 */
const usesBrand = async ({ ctx, user }, { run, stored, explanation }, brands) => {
  if (!brands.length) return false
  const [from, to] = [-COMPARED_DAYS * DAY_MS, SAME_RUN_MS].map((ms) => Date.parse(run.startAt) + ms)
  const inPeriod = ({ startAt }) => Date.parse(startAt) >= from && Date.parse(startAt) <= to
  const isTheirs = (item) => brands.includes(item.provider)
  if (stored.some((item) => isTheirs(item) && inPeriod(item))) return true
  if ((await ctx.store.listSleep(user.id, { sinceIso: new Date(from - DAY_MS).toISOString() })).some(isTheirs)) return true
  if (!explanation.reasons?.some((reason) => reason.kind === 'sleep')) return false
  return (await ctx.store.listConnections(user.id, { includeUnlinked: true })).some(isTheirs)
}

const wording = async (request) => {
  const { ctx, user } = request
  const explained = await explain(request)
  // Never handed over to be reworded, and nothing of the run is sent anywhere.
  if (explained.stop) return json({ text: codeText(explained.explanation), source: 'code', reason: 'health' })
  const consents = currentConsents(await ctx.store.listConsents(user.id))
  return json(
    await wordAnswer('run', explained.explanation, {
      isDemo: user.isDemo,
      aiConsent: consents.ai,
      brandAllows: !(await usesBrand(request, explained, brandsNotAllowed(ctx.env))),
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
