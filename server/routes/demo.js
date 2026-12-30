import { clientIp, tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { sessionCookie } from '../lib/session.js'

const createDemo = async ({ ctx, req, user }) => {
  if (!ctx.config.demoMode) throw notFound()
  if (user && !user.isDemo) {
    throw new HttpError(409, 'signed_in', 'You are signed in to your own account. Log out to open the sample runner.')
  }
  if (!ctx.limiter.allow(`demo:${clientIp(req, ctx.env)}`, 10, 60 * 60 * 1000)) throw tooMany()

  const { store } = ctx
  const demo = ctx.buildDemoRunner(ctx.nowIso())
  const created = await store.createUser({ displayName: demo.displayName, isDemo: true })
  try {
    await store.updateUser(created.id, { profile: demo.profile })
    await store.upsertRuns(created.id, demo.runs.map((run) => ({ ...run, provider: 'demo' })))
    await store.upsertSleep(created.id, demo.sleep)

    const byBrandId = new Map((await store.listRuns(created.id)).map((run) => [run.providerRunId, run.id]))
    // Imports never set race fields, so the sample's races are marked the way a runner would.
    for (const { providerRunId, isRace, raceDistanceM = null, officialTimeSec = null } of demo.runs) {
      if (isRace) await store.updateRun(created.id, byBrandId.get(providerRunId), { isRace, raceDistanceM, officialTimeSec })
    }
    for (const { providerRunId, ...checkIn } of demo.checkIns) {
      await store.addCheckIn({ ...checkIn, userId: created.id, runId: byBrandId.get(providerRunId) ?? null })
    }
    for (const prediction of demo.predictions) {
      await store.savePrediction({ ...prediction, madeAt: prediction.madeAt ?? prediction.at, userId: created.id })
    }
  } catch (error) {
    await store.deleteUser(created.id)
    throw error
  }
  if (user) await store.deleteUser(user.id)
  return json(
    { ok: true },
    { status: 201, headers: { 'Set-Cookie': sessionCookie(created.id, { ...ctx.cookies, nowMs: ctx.nowMs() }) } },
  )
}

export const demoRoutes = [['POST', '/demo', createDemo, { auth: 'optional' }]]
