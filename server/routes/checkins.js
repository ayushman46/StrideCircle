import { painPattern } from '../../shared/engine/index.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { isUuid, parseCheckIn } from '../lib/validate.js'

const currentPain = async (ctx, user) => {
  const { runs, checkIns } = await loadRunner(ctx.store, user)
  return { checkIns, pain: painPattern({ checkIns, runs, nowIso: ctx.nowIso() }) }
}

// One a day for more than five years. Every answer reads them all, so there has to be an end.
export const MAX_CHECK_INS = 2000

const add = async ({ ctx, user, readBody }) => {
  const input = parseCheckIn(await readBody(), ctx.nowIso())
  const { stored, runs, keptId, checkIns } = await loadRunner(ctx.store, user)
  if (input.runId && !stored.some((run) => run.id === input.runId.toLowerCase())) throw notFound('We could not find that run.')
  if (checkIns.length >= MAX_CHECK_INS) {
    throw new HttpError(409, 'check_ins_full', 'You have 2,000 check-ins, the most we can keep. Delete an old one, then save this one again.')
  }
  const checkIn = await ctx.store.addCheckIn({ userId: user.id, ...input })
  const all = [{ ...checkIn, runId: keptId(checkIn.runId) }, ...checkIns].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return json({ checkIn, pain: painPattern({ checkIns: all, runs, nowIso: ctx.nowIso() }) }, { status: 201 })
}

const list = async ({ ctx, user }) => json(await currentPain(ctx, user))

const remove = async ({ ctx, user, params }) => {
  const removed = isUuid(params.id) && (await ctx.store.deleteCheckIn(user.id, params.id))
  // Another server instance may hold a check-in that was added to a sample runner. Here it is gone already.
  if (!removed && !ctx.config.sampleOnly) throw notFound('We could not find that check-in.')
  return json({ ok: true })
}

export const checkInRoutes = [
  ['GET', '/checkins', list],
  ['POST', '/checkins', add],
  ['DELETE', '/checkins/:id', remove],
]
