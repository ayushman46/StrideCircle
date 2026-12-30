import { painPattern } from '../../shared/engine/index.js'
import { json, notFound } from '../lib/http.js'
import { loadRunner } from '../lib/runner.js'
import { isUuid, parseCheckIn } from '../lib/validate.js'

const currentPain = async (ctx, user) => {
  const { runs, checkIns } = await loadRunner(ctx.store, user)
  return { checkIns, pain: painPattern({ checkIns, runs, nowIso: ctx.nowIso() }) }
}

const add = async ({ ctx, user, readBody }) => {
  const input = parseCheckIn(await readBody(), ctx.nowIso())
  if (input.runId && !(await ctx.store.getRun(user.id, input.runId))) throw notFound('We could not find that run.')
  const checkIn = await ctx.store.addCheckIn({ userId: user.id, ...input })
  return json({ checkIn, pain: (await currentPain(ctx, user)).pain }, { status: 201 })
}

const list = async ({ ctx, user }) => json(await currentPain(ctx, user))

const remove = async ({ ctx, user, params }) => {
  const removed = isUuid(params.id) && (await ctx.store.deleteCheckIn(user.id, params.id))
  if (!removed) throw notFound('We could not find that check-in.')
  return json({ ok: true })
}

export const checkInRoutes = [
  ['GET', '/checkins', list],
  ['POST', '/checkins', add],
  ['DELETE', '/checkins/:id', remove],
]
