import { safeEqual } from '../lib/crypto.js'
import { tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { storePushed, syncDue, syncUser } from '../lib/sync.js'
import { isoMinusDays } from '../lib/time.js'

export const WEBHOOK_LIMIT_BYTES = 5 * 1024 * 1024

const sync = async ({ ctx, user }) => {
  if (!ctx.limiter.allow(`sync:${user.id}`, 10, 10 * 60 * 1000)) throw tooMany()
  return json({ results: await syncUser(ctx, user) })
}

const garminWebhook = async ({ ctx, params, readBody }) => {
  const expected = ctx.env.GARMIN_WEBHOOK_SECRET
  if (!expected || !safeEqual(params.secret, expected)) throw notFound()
  const provider = ctx.getProvider('garmin')
  if (!provider) throw notFound()
  await storePushed(ctx, 'garmin', provider.parseWebhook(await readBody()))
  return json({ ok: true })
}

const cron = async ({ ctx, req }) => {
  const expected = ctx.env.CRON_SECRET
  if (!expected || !safeEqual(req.headers.authorization, `Bearer ${expected}`)) {
    throw new HttpError(401, 'unauthorized', 'Not allowed.')
  }
  const demosDeleted = await ctx.store.deleteDemoUsersBefore(isoMinusDays(ctx.nowIso(), 1)).catch((error) => {
    ctx.logError('demo clean-up', error)
    return 0
  })
  return json({ ...(await syncDue(ctx)), demosDeleted })
}

export const systemRoutes = [
  ['POST', '/sync', sync],
  ['POST', '/webhooks/garmin/:secret', garminWebhook, { auth: 'none', anyOrigin: true, bodyLimit: WEBHOOK_LIMIT_BYTES }],
  ['GET', '/cron/sync', cron, { auth: 'none', head: false }],
]
