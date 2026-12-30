import { clientIp, tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { storeSample } from '../lib/sample.js'
import { sampleCookie, sessionCookie } from '../lib/session.js'

const createDemo = async ({ ctx, req, user }) => {
  if (!ctx.config.demoMode) throw notFound()
  if (user && !user.isDemo) {
    throw new HttpError(409, 'signed_in', 'You are signed in to your own account. Log out to open the sample runner.')
  }
  if (!(await ctx.limiter.allow('demo', clientIp(req, ctx.env)))) throw tooMany()

  const nowMs = ctx.nowMs()
  const created = await storeSample(ctx.store, ctx.buildDemoRunner(new Date(nowMs).toISOString()))
  if (user) await ctx.store.deleteUser(user.id)
  const cookie = ctx.config.sampleOnly ? sampleCookie : sessionCookie
  return json({ ok: true }, { status: 201, headers: { 'Set-Cookie': cookie(created.id, { ...ctx.cookies, nowMs }) } })
}

export const demoRoutes = [['POST', '/demo', createDemo, { auth: 'optional' }]]
