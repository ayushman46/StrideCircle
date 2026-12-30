import { painPattern } from '../../shared/engine/index.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { isUuid, parseCheckIn } from '../lib/validate.js'

/** What the check-ins say about pain now. That needs the last five months, and a spell of pain from its start. */
const currentPain = async (ctx, user) => {
  const nowIso = ctx.nowIso()
  const { runs, checkIns, keptId } = await loadRunner(ctx.store, user, nowIso)
  return { keptId, pain: painPattern({ checkIns, runs, nowIso }) }
}

// One a day for more than five years.
export const MAX_CHECK_INS = 2000

const add = async ({ ctx, user, readBody }) => {
  const input = parseCheckIn(await readBody(), ctx.nowIso())
  if (input.runId && !(await ctx.store.getRun(user.id, input.runId.toLowerCase()))) throw notFound('We could not find that run.')
  let checkIn
  try {
    // The same answers sent twice within a minute, by a double tap or a retry, give one check-in.
    checkIn = await ctx.store.addCheckIn({ userId: user.id, ...input }, { max: MAX_CHECK_INS })
  } catch (error) {
    if (error.code !== 'full') throw error
    throw new HttpError(409, 'check_ins_full', 'You have 2,000 check-ins, the most we can keep. Delete an old one, then save this one again.')
  }
  return json({ checkIn, pain: (await currentPain(ctx, user)).pain }, { status: 201 })
}

// The list is the one place a runner can delete from, so it shows every check-in there is: 2,000 small rows at
// most. A check-in on the second copy of a run points to the copy that is shown.
const list = async ({ ctx, user }) => {
  const [{ keptId, pain }, checkIns] = await Promise.all([currentPain(ctx, user), ctx.store.listCheckIns(user.id)])
  return json({ checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })), pain })
}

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
