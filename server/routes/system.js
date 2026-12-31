import { safeEqual } from '../lib/crypto.js'
import { tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { storePushed, syncDue, syncUser } from '../lib/sync.js'
import { isoMinusDays } from '../lib/time.js'
import { noteNight } from './status.js'

export const WEBHOOK_LIMIT_BYTES = 4 * 1024 * 1024 // Vercel itself refuses anything over 4.5 MB

const sync = async ({ ctx, user }) => {
  if (!(await ctx.limiter.allow('sync', user.id))) throw tooMany()
  return json({ results: await syncUser(ctx, user) })
}

/**
 * Garmin's pushes carry no signature we know of, so the secret is part of the address. It must never reach a log:
 * errors are logged under the route's pattern, not its address. Two secrets, split by a comma, both work while
 * one replaces the other (docs/INCIDENTS.md).
 */
const garminWebhook = async ({ ctx, params, readBody }) => {
  const secrets = (ctx.env.GARMIN_WEBHOOK_SECRET ?? '').split(',').map((item) => item.trim()).filter(Boolean)
  if (!secrets.some((secret) => safeEqual(params.secret, secret))) throw notFound()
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
  await ctx.store.deleteLimitsBefore(ctx.nowIso()).catch((error) => ctx.logError('limit clean-up', error))
  const totals = { ...(await syncDue(ctx)), demosDeleted }
  // One line per job, with counts only, and a note in the database that /api/status reads: a night that never
  // ran is the fault nobody sees otherwise.
  await noteNight(ctx)
  ctx.logInfo(`Nightly sync: ${totals.synced} synced, ${totals.failed} failed, ${totals.skipped} skipped, ${demosDeleted} sample runners removed.`)
  return json(totals)
}

export const systemRoutes = [
  ['POST', '/sync', sync],
  ['POST', '/webhooks/garmin/:secret', garminWebhook, { auth: 'none', anyOrigin: true, bodyLimit: WEBHOOK_LIMIT_BYTES }],
  ['GET', '/cron/sync', cron, { auth: 'none', head: false }],
]
