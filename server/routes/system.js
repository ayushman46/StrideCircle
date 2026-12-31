import { safeEqual } from '../lib/crypto.js'
import { tooMany } from '../lib/guards.js'
import { HttpError, json, notFound } from '../lib/http.js'
import { storePushed, syncDue, syncUser } from '../lib/sync.js'
import { isoMinusDays, withTimeout } from '../lib/time.js'
import { claimNight, endNight } from '../lib/waits.js'
import { noteNight } from './status.js'

export const WEBHOOK_LIMIT_BYTES = 4 * 1024 * 1024 // Vercel itself refuses anything over 4.5 MB

const NIGHT_SPARE_MS = 20_000
const NIGHT_END_MS = 5000 // of nightSaveMs, for giving back the claim of the nightly job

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

const night = async (ctx, startedAt) => {
  const demosDeleted = await ctx.store.deleteDemoUsersBefore(isoMinusDays(ctx.nowIso(), 1)).catch((error) => {
    ctx.logError('demo clean-up', error)
    return 0
  })
  await ctx.store.deleteLimitsBefore(ctx.nowIso()).catch((error) => ctx.logError('limit clean-up', error))
  const totals = { ...(await syncDue(ctx, { startedAt, saveMs: ctx.limits.nightSaveMs - NIGHT_END_MS })), demosDeleted }
  // One line per job, with counts only, and a note in the database that /api/status reads: a night that never
  // ran is the fault nobody sees otherwise. Only a job that did the work leaves the note.
  await withTimeout(noteNight(ctx), NIGHT_END_MS).catch((error) => ctx.logError('night note', error))
  ctx.logInfo(`Nightly sync: ${totals.synced} synced, ${totals.failed} failed, ${totals.skipped} skipped, ${demosDeleted} sample runners removed.`)
  return totals
}

const cron = async ({ ctx, req }) => {
  const expected = ctx.env.CRON_SECRET
  if (!expected || !safeEqual(req.headers.authorization, `Bearer ${expected}`)) {
    throw new HttpError(401, 'unauthorized', 'Not allowed.')
  }
  const startedAt = Date.now() // the clean-up below takes its time from the same 300 seconds
  // Runs out after the job has answered for certain, so nobody can take it over while the job still works.
  if (!(await claimNight(ctx, ctx.limits.nightMs + ctx.limits.nightSaveMs + NIGHT_SPARE_MS))) {
    // It did nothing, so it is no finished night: /api/status hears of that from the job that runs.
    ctx.logInfo('Nightly sync: another one is still running, so this one did nothing.')
    return json({ synced: 0, failed: 0, skipped: 0, demosDeleted: 0, alreadyRunning: true })
  }
  try {
    return json(await night(ctx, startedAt))
  } finally {
    await endNight(ctx, NIGHT_END_MS)
  }
}

export const systemRoutes = [
  ['POST', '/sync', sync],
  ['POST', '/webhooks/garmin/:secret', garminWebhook, { auth: 'none', anyOrigin: true, bodyLimit: WEBHOOK_LIMIT_BYTES }],
  ['GET', '/cron/sync', cron, { auth: 'none', head: false }],
]
