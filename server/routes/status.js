import { safeEqual } from '../lib/crypto.js'
import { HttpError, json } from '../lib/http.js'

/**
 * How the owner finds out that something is wrong, without a monitoring service: one address that says it, and
 * answers 503 when it does, so any uptime check can watch it. It is opened with CRON_SECRET, like the nightly job.
 * It holds counts, brand names and fixed labels only: no runner, no token, no health value.
 */

export const NIGHT_KEY = 'night:finished'
export const NIGHT_LATE_MS = 36 * 3600_000 // a night and half a day: one missed night is already late
const LINE = 1000

export const isOperator = (ctx, req) => {
  const expected = ctx.env.CRON_SECRET
  return Boolean(expected) && safeEqual(req.headers.authorization, `Bearer ${expected}`)
}

/** Called when a nightly job ends. Kept in the database, so every copy of the server and every function sees it. */
export const noteNight = (ctx) =>
  ctx.store.setWait(NIGHT_KEY, new Date(ctx.nowMs() + NIGHT_LATE_MS).toISOString()).catch((error) => ctx.logError('night note', error))

const linksByBrand = (line) => {
  const brands = {}
  for (const { provider, syncFailures = 0 } of line) {
    brands[provider] ??= { links: 0, failing: 0 }
    brands[provider].links += 1
    if (syncFailures > 0) brands[provider].failing += 1
  }
  return brands
}

const status = async ({ ctx, req }) => {
  if (!isOperator(ctx, req)) throw new HttpError(401, 'unauthorized', 'Not allowed.')
  const { config, env } = ctx
  const problems = []
  const brandsReady = ctx.listProviders(env).filter((brand) => brand.status === 'ready').map((brand) => brand.id)
  const body = {
    ok: true,
    problems,
    mode: config.sampleOnly ? 'sample' : 'real',
    since: ctx.seen.since,
    now: ctx.nowIso(),
    database: config.sampleOnly ? 'none' : 'ok',
    nightly: null,
    links: null,
    brandsReady,
    replacingKey: config.replacingKey,
    errors: Object.fromEntries(ctx.seen.errors),
  }
  if (!config.sampleOnly) {
    try {
      const [freshUntil, line] = await Promise.all([ctx.store.getWait(NIGHT_KEY), ctx.store.listActiveConnections({ limit: LINE })])
      const lastFinished = freshUntil ? new Date(Date.parse(freshUntil) - NIGHT_LATE_MS).toISOString() : null
      body.nightly = { lastFinished }
      body.links = linksByBrand(line)
      if (line.length && (!freshUntil || Date.parse(freshUntil) < ctx.nowMs())) {
        problems.push('The nightly sync has not finished in the last 36 hours. Check the job that calls /api/cron/sync, or NIGHTLY_SYNC.')
      }
      for (const [brand, { links, failing }] of Object.entries(body.links)) {
        if (failing >= 3 && failing * 2 >= links) problems.push(`Most ${brand} links fail to sync. Check that brand's service and its keys.`)
      }
    } catch (error) {
      ctx.logError('status', error)
      body.database = 'down'
      body.errors = Object.fromEntries(ctx.seen.errors)
      problems.push(ctx.env.STORE === 'neon'
        ? 'The database does not answer. Check that the Neon project is running and has compute hours left, and DATABASE_URL.'
        : 'The database does not answer. Check that the Supabase project is running, and SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
    }
  }
  if (config.replacingKey) problems.push('TOKEN_ENCRYPTION_KEY still holds the old key too. Take it out a week after the change (docs/INCIDENTS.md).')
  body.ok = problems.length === 0
  return json(body, { status: body.ok ? 200 : 503 })
}

export const statusRoutes = [['GET', '/status', status, { auth: 'none', head: false }]]
