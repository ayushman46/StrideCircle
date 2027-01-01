import { checkInTime, painPattern } from '../../shared/engine/index.js'
import { badRequest, HttpError, json, notFound } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { sampleCookieWith } from '../lib/session.js'
import { CHEST, isUuid, parseCheckIn } from '../lib/validate.js'

/** What the check-ins say about pain now. That needs the last five months, and a spell of pain from its start. */
const currentPain = async (ctx, user) => {
  const nowIso = ctx.nowIso()
  const { runs, checkIns, profile, keptId } = await loadRunner(ctx.store, user, nowIso)
  return { keptId, pain: painPattern({ checkIns, runs, nowIso, profile }) }
}

/**
 * For STORE=sample. The cookie to send after a check-in was added, cleared or removed: the next request may reach a
 * server instance that has never seen it, and would give a distance to somebody who has just told us that it hurts.
 */
const checkInCookie = (ctx, session, { kept, removed }) => {
  if (!ctx.config.sampleOnly || !session?.sample) return {}
  const changed = kept ?? removed
  if (!changed) return {}
  // A check-in is known by its time and its run, as its id is: two can be saved in the same millisecond.
  const [at, runId] = [Date.parse(changed.at), changed.runId ?? 0]
  const isOther = (item) => !(Array.isArray(item) && item[0] === at && (item[1] ?? 0) === runId)
  const [stop, said, gone] = [session.stop, session.said, session.gone].map((rows) => (Array.isArray(rows) ? rows : []).filter(isOther))
  const cleared = kept?.clearedAt ? Date.parse(kept.clearedAt) : 0
  const row = kept && [at, runId, kept.pain, kept.effort ?? 0]
  const next = !kept
    ? { stop, said, gone: [...gone, runId ? [at, runId] : [at]] }
    : kept.area === CHEST
      ? { stop: [...stop, [...row, ...(cleared ? [cleared] : [])]], said, gone }
      : { stop, said: [...said, [...row, kept.area ?? 0, kept.side ?? 0]], gone }
  return { 'Set-Cookie': sampleCookieWith(session, next, { ...ctx.cookies, nowMs: ctx.nowMs() }) }
}

// One a day for more than five years.
export const MAX_CHECK_INS = 2000

const add = async ({ ctx, user, session, readBody }) => {
  const input = parseCheckIn(await readBody(), ctx.nowIso())
  const run = input.runId ? await ctx.store.getRun(user.id, input.runId) : null
  if (input.runId && !run) throw notFound('We could not find that run.')
  // "No pain" about a run that is not the newest says how that run felt, not how the body is now. It is kept under
  // the start of that run, and so cannot end the rest that a pain reported since then asks for.
  // Which run is the newest is asked once, here: a run that arrives later, or a shorter history, changes nothing.
  if (run && input.pain === 0) {
    const [newest] = await ctx.store.listRuns(user.id, { beforeIso: new Date(Date.parse(input.at) + 1).toISOString(), limit: 1, outline: true })
    input.at = checkInTime({ pain: input.pain, area: input.area, run, newest, nowIso: input.at })
  }
  let checkIn
  try {
    // The same answers sent twice within a minute, by a double tap or a retry, give one check-in.
    checkIn = await ctx.store.addCheckIn({ userId: user.id, ...input }, { max: MAX_CHECK_INS })
  } catch (error) {
    if (error.code !== 'full') throw error
    throw new HttpError(409, 'check_ins_full', 'You have 2,000 check-ins, the most we can keep. Delete an old one, then save this one again.')
  }
  const headers = checkInCookie(ctx, session, { kept: checkIn })
  return json({ checkIn, pain: (await currentPain(ctx, user)).pain }, { status: 201, headers })
}

// The list is the one place a runner can delete from, so it shows every check-in there is: 2,000 small rows at
// most. A check-in on the second copy of a run points to the copy that is shown.
const list = async ({ ctx, user }) => {
  const [{ keptId, pain }, checkIns] = await Promise.all([currentPain(ctx, user), ctx.store.listCheckIns(user.id)])
  return json({ checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })), pain })
}

const findChest = async (ctx, user, id) =>
  isUuid(id) ? ((await ctx.store.listCheckIns(user.id, { area: CHEST })).find((item) => item.id === id.toLowerCase()) ?? null) : null

/**
 * The runner says that a doctor has said they can run again. The check-in stays, marked with the time, and the
 * answers come back. It is the only way an answer of yes to chest pain stops counting.
 */
const clear = async ({ ctx, user, session, params, readBody }) => {
  if ((await readBody()).doctor !== true) throw badRequest('Say that a doctor has said you can run again.')
  const chest = await findChest(ctx, user, params.id)
  if (!chest) throw notFound('We could not find that check-in.')
  const checkIn = await ctx.store.clearCheckIn(user.id, chest.id, ctx.nowIso())
  if (!checkIn) throw notFound('We could not find that check-in.')
  return json({ checkIn, pain: (await currentPain(ctx, user)).pain }, { headers: checkInCookie(ctx, session, { kept: checkIn }) })
}

const remove = async ({ ctx, user, session, params }) => {
  const chest = await findChest(ctx, user, params.id)
  // Removing it must not be a way round the question about a doctor, from the list or from anywhere else.
  if (chest && !chest.clearedAt) {
    throw new HttpError(409, 'needs_doctor', 'This check-in stops your running answers. Tell us first that a doctor has said you can run again.')
  }
  // Only the sample needs to know which one it was, for its cookie.
  const sampled = ctx.config.sampleOnly ? (await ctx.store.listCheckIns(user.id)).find((item) => item.id === String(params.id).toLowerCase()) : null
  const removed = isUuid(params.id) && (await ctx.store.deleteCheckIn(user.id, params.id.toLowerCase()))
  // Another server instance may hold a check-in that was added to a sample runner. Here it is gone already.
  if (!removed && !ctx.config.sampleOnly) throw notFound('We could not find that check-in.')
  return json({ ok: true }, { headers: checkInCookie(ctx, session, { removed: sampled }) })
}

export const checkInRoutes = [
  ['GET', '/checkins', list],
  ['POST', '/checkins', add],
  ['POST', '/checkins/:id/clear', clear],
  ['DELETE', '/checkins/:id', remove],
]
