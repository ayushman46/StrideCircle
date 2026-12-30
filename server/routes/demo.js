import { clientIp, tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { buildSample, storeSample } from '../lib/sample.js'
import { sampleCookie, sessionCookie } from '../lib/session.js'
import { isUtcOffset } from '../lib/validate.js'

const createDemo = async ({ ctx, req, user, readBody }) => {
  if (!ctx.config.demoMode) throw notFound()
  if (user && !user.isDemo) {
    throw new HttpError(409, 'signed_in', 'You are signed in to your own account. Log out to open the sample runner.')
  }
  if (!(await ctx.limiter.allow('demo', clientIp(req, ctx.env)))) throw tooMany()

  // The browser's minutes east of UTC, the same number a linked runner's profile holds. It only decides which day
  // the sample calls today, so anything else is ignored and the sample follows UTC as before.
  const { utcOffsetMin } = await readBody().catch(() => ({}))
  const tz = isUtcOffset(utcOffsetMin) ? utcOffsetMin : 0
  const nowMs = ctx.nowMs()
  const created = await storeSample(ctx.store, buildSample(ctx.buildDemoRunner, new Date(nowMs).toISOString(), tz))
  if (user) await ctx.store.deleteUser(user.id)
  const cookie = ctx.config.sampleOnly ? sampleCookie : sessionCookie
  return json({ ok: true }, { status: 201, headers: { 'Set-Cookie': cookie(created.id, { ...ctx.cookies, nowMs, tz }) } })
}

export const demoRoutes = [['POST', '/demo', createDemo, { auth: 'optional' }]]
