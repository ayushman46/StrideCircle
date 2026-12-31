import { painPattern } from '../../shared/engine/index.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { sampleCookieWith } from '../lib/session.js'
import { CHEST, isUuid, parseCheckIn } from '../lib/validate.js'

/** What the check-ins say about pain now. That needs the last five months, and a spell of pain from its start. */
const currentPain = async (ctx, user) => {
  const nowIso = ctx.nowIso()
  const { runs, checkIns, keptId } = await loadRunner(ctx.store, user, nowIso)
  return { keptId, pain: painPattern({ checkIns, runs, nowIso }) }
}

/**
 * For STORE=sample. The cookie to send after a chest check-in was added or removed: the next request may reach a
 * server instance that has never seen it, and it stops every answer about running. Nothing for any other check-in.
 */
const chestCookie = (ctx, session, { added, removed }) => {
  if (!ctx.config.sampleOnly || !session?.sample) return {}
  const changed = added ?? removed
  if (changed?.area !== CHEST) return {}
  // A check-in is known by its time and its run, as its id is: two can be saved in the same millisecond.
  const [at, runId] = [Date.parse(changed.at), changed.runId ?? 0]
  const isOther = (item) => !(Array.isArray(item) && item[0] === at && (item[1] ?? 0) === runId)
  const others = (Array.isArray(session.stop) ? session.stop : []).filter(isOther)
  const gone = (Array.isArray(session.gone) ? session.gone : []).filter(isOther)
  const next = added
    ? { stop: [...others, [at, runId, added.pain, added.effort ?? 0]], gone }
    : { stop: others, gone: [...gone, runId ? [at, runId] : [at]] }
  return { 'Set-Cookie': sampleCookieWith(session, next, { ...ctx.cookies, nowMs: ctx.nowMs() }) }
}

// One a day for more than five years.
export const MAX_CHECK_INS = 2000

const add = async ({ ctx, user, session, readBody }) => {
  const input = parseCheckIn(await readBody(), ctx.nowIso())
  if (input.runId && !(await ctx.store.getRun(user.id, input.runId))) throw notFound('We could not find that run.')
  let checkIn
  try {
    // The same answers sent twice within a minute, by a double tap or a retry, give one check-in.
    checkIn = await ctx.store.addCheckIn({ userId: user.id, ...input }, { max: MAX_CHECK_INS })
  } catch (error) {
    if (error.code !== 'full') throw error
    throw new HttpError(409, 'check_ins_full', 'You have 2,000 check-ins, the most we can keep. Delete an old one, then save this one again.')
  }
  const headers = chestCookie(ctx, session, { added: checkIn })
  return json({ checkIn, pain: (await currentPain(ctx, user)).pain }, { status: 201, headers })
}

// The list is the one place a runner can delete from, so it shows every check-in there is: 2,000 small rows at
// most. A check-in on the second copy of a run points to the copy that is shown.
const list = async ({ ctx, user }) => {
  const [{ keptId, pain }, checkIns] = await Promise.all([currentPain(ctx, user), ctx.store.listCheckIns(user.id)])
  return json({ checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })), pain })
}

const remove = async ({ ctx, user, session, params }) => {
  const id = isUuid(params.id) ? params.id.toLowerCase() : null
  // Read first only for a sample runner: a chest check-in that goes must go on every server instance.
  const chest = id && ctx.config.sampleOnly ? (await ctx.store.listCheckIns(user.id, { area: CHEST })).find((item) => item.id === id) : null
  const removed = id !== null && (await ctx.store.deleteCheckIn(user.id, params.id))
  // Another server instance may hold a check-in that was added to a sample runner. Here it is gone already.
  if (!removed && !ctx.config.sampleOnly) throw notFound('We could not find that check-in.')
  return json({ ok: true }, { headers: chestCookie(ctx, session, { removed: chest }) })
}

export const checkInRoutes = [
  ['GET', '/checkins', list],
  ['POST', '/checkins', add],
  ['DELETE', '/checkins/:id', remove],
]
