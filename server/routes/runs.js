import { explainRun } from '../../shared/engine/index.js'
import { json, notFound } from '../lib/http.js'
import { currentConsents } from '../lib/consents.js'
import { loadRunner } from '../lib/runner.js'
import { isUuid, parseLimit, parseRaceFields } from '../lib/validate.js'
import { wordAnswer } from '../lib/wording.js'

const HOUR_MS = 3_600_000

const listRuns = async ({ ctx, user, query }) => {
  const limit = parseLimit(query)
  const { runs } = await loadRunner(ctx.store, user)
  return json({ runs: [...runs].sort((a, b) => (a.startAt < b.startAt ? 1 : -1)).slice(0, limit) })
}

const explain = async ({ ctx, user, params }) => {
  const run = isUuid(params.id) ? await ctx.store.getRun(user.id, params.id) : null
  if (!run) throw notFound('We could not find that run.')
  const { runs, checkIns } = await loadRunner(ctx.store, user)
  return { run, checkIns, explanation: explainRun({ run, runs, checkIns }) }
}

const getRun = async (request) => {
  const { run, checkIns, explanation } = await explain(request)
  return json({ run, explanation, checkIn: checkIns.find((item) => item.runId === run.id) ?? null })
}

const updateRun = async ({ ctx, user, params, readBody }) => {
  const run = isUuid(params.id) ? await ctx.store.getRun(user.id, params.id) : null
  if (!run) throw notFound('We could not find that run.')
  return json({ run: await ctx.store.updateRun(user.id, run.id, parseRaceFields(await readBody(), run)) })
}

const wording = async (request) => {
  const { ctx, user } = request
  const { explanation } = await explain(request)
  const consents = currentConsents(await ctx.store.listConsents(user.id))
  return json(
    await wordAnswer('run', explanation, {
      isDemo: user.isDemo,
      aiConsent: consents.ai,
      allowed: () => ctx.limiter.allow(`wording:${user.id}`, 20, HOUR_MS),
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
