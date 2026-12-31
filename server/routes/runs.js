import { explainRun } from '../../shared/engine/index.js'
import { json, notFound } from '../lib/http.js'
import { forgetAccuracy } from './answers.js'
import { loadLatestRuns, loadRun, loadStop, stoppedExplanation } from '../lib/runner.js'
import { savePredictions } from '../lib/sync.js'
import { isUuid, parseCursor, parseLimit, parseRaceFields } from '../lib/validate.js'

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

export const runRoutes = [
  ['GET', '/runs', listRuns],
  ['GET', '/runs/:id', getRun],
  ['PUT', '/runs/:id', updateRun],
]
