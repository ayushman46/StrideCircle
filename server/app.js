import { buildDemoRunner } from '../shared/demo.js'
import { readConfig } from './lib/config.js'
import { assertSameOrigin, createLimiter, tooMany } from './lib/guards.js'
import { HttpError, notFound, readJsonBody } from './lib/http.js'
import { createInvites } from './lib/invites.js'
import { createSampleOpener } from './lib/sample.js'
import {
  isCurrent, parseCookies, sessionCookie, sessionCookieName, shouldRenew, signedInAt, verifySession,
} from './lib/session.js'
import { getProvider as defaultGetProvider, listProviders as defaultListProviders } from './providers/index.js'
import { routes } from './routes/index.js'
import { getStore } from './store/index.js'

const BODY_LIMIT_BYTES = 100 * 1024

// A function call has 300 seconds (maxDuration in vercel.json), which only the nightly job comes near: its syncs end by
// nightMs, their last saves have nightSaveMs more, and then it answers, saved or not. Everything a runner waits for stays under a minute. Linking uses authMs
// and then firstSyncMs. These leave room for the database work around them.
export const LIMITS = {
  syncMs: 45_000, firstSyncMs: 25_000, authMs: 20_000, revokeMs: 8_000, pushMs: 20_000, nightMs: 240_000, nightSaveMs: 40_000,
}

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

const compiled = routes.map(([method, path, handler, options = {}]) => ({
  method, handler, options, path, parts: path.split('/').filter(Boolean),
}))

const matchParts = (parts, segments) => {
  if (parts.length !== segments.length) return null
  const params = {}
  for (const [i, part] of parts.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = segments[i]
    else if (part !== segments[i]) return null
  }
  return params
}

/**
 * Vercel hands us /api/index?__path=runs/1&limit=5, Express hands us /api/runs/1?limit=5.
 * Both become { segments: ['runs', '1'], query }.
 */
const readUrl = (req) => {
  try {
    const url = new URL(req.originalUrl || req.url, 'http://local')
    const rewritten = /^\/api(\/index(\.js)?)?\/?$/.test(url.pathname) ? url.searchParams.get('__path') : null
    url.searchParams.delete('__path')
    const segments =
      rewritten === null
        ? url.pathname.replace(/^\/api(?=\/|$)/, '').split('/').map(decodeURIComponent)
        : rewritten.split('/')
    return { segments: segments.filter(Boolean), query: url.searchParams }
  } catch {
    throw notFound()
  }
}

const findRoute = (method, segments) => {
  const matches = compiled.flatMap((route) => {
    const params = matchParts(route.parts, segments)
    return params ? [{ ...route, params }] : []
  })
  if (!matches.length) throw notFound('There is nothing at this address.')
  const wanted = method === 'HEAD' ? 'GET' : method
  const route = matches.find((item) => item.method === wanted && (method !== 'HEAD' || item.options.head !== false))
  if (route) return route
  const allowed = matches.flatMap((item) =>
    item.method === 'GET' && item.options.head !== false ? ['GET', 'HEAD'] : [item.method],
  )
  throw new HttpError(405, 'method_not_allowed', 'That is not possible here.', { Allow: allowed.join(', ') })
}

const notYet = (brand) =>
  brand.status === 'ready' ? { ...brand, status: 'needs_setup', note: 'Linking is not open yet.' } : brand

const defaultLogger = { info: (text) => console.log(text), error: (entry) => console.error(JSON.stringify(entry)) }

/**
 * Builds the request handler. Everything it reaches is passed in, so tests need no network
 * and no database. Throws when a required setting is missing.
 */
export const createApp = ({
  env = process.env,
  store: ownStore,
  getProvider = defaultGetProvider,
  listProviders = defaultListProviders,
  now = () => new Date(),
  fetchImpl = globalThis.fetch,
  logger = defaultLogger,
  demoRunner = buildDemoRunner,
  limits = {},
} = {}) => {
  const config = readConfig(env, { ownStore: Boolean(ownStore) })
  const store = ownStore ?? getStore(env)
  const nowMs = () => new Date(now()).getTime()
  const { sampleOnly } = config
  const seen = { since: new Date(nowMs()).toISOString(), errors: new Map() }
  const ctx = {
    env,
    config,
    store,
    // Without a database nothing real can be kept, so no brand can be reached at all.
    getProvider: sampleOnly ? () => null : getProvider,
    listProviders: sampleOnly ? (current) => listProviders(current).map(notYet) : listProviders,
    fetchImpl,
    buildDemoRunner: demoRunner,
    limits: { ...LIMITS, ...limits },
    cookies: { secret: config.sessionSecret, secure: config.production },
    nowMs,
    nowIso: () => new Date(nowMs()).toISOString(),
    // Only a fixed label and an error code. Messages can quote addresses, tokens or health values.
    logError: (where, error) => {
      // Counted for /api/status, so the owner sees what is failing without reading the log. Labels only.
      if (seen.errors.size < 200 || seen.errors.has(where)) seen.errors.set(where, (seen.errors.get(where) ?? 0) + 1)
      logger.error({ where, name: error?.name ?? 'Error', code: error?.code ?? null })
    },
    // For one line when a job ends: counts, never names or values.
    logInfo: (text) => logger.info?.(text),
    seen,
  }
  ctx.invites = createInvites(config, nowMs)
  ctx.limiter = createLimiter({ store, secret: config.sessionSecret, nowMs, logError: ctx.logError })

  if (config.production && !sampleOnly && !env.CRON_SECRET) {
    logger.error({ where: 'settings', name: 'CRON_SECRET is not set, so the nightly sync is refused', code: null })
  }

  const openSample = sampleOnly ? createSampleOpener(ctx) : null

  const loadUser = async (req, options, startedMs) => {
    const cookies = parseCookies(req.headers.cookie)
    if (options.auth === 'none') return { cookies, user: null, session: null }
    const session = verifySession(cookies[sessionCookieName(ctx.cookies.secure)], config.sessionSecret, startedMs)
    const found = session ? await (openSample ? openSample(session) : store.getUser(session.uid)) : null
    const user = found && isCurrent(session, found) ? found : null
    if (!user && options.auth !== 'optional') {
      throw new HttpError(401, 'signed_out', 'Connect your watch to sign in.')
    }
    return { cookies, user, session }
  }

  const handle = async (req, method, setRoute) => {
    const { segments, query } = readUrl(req)
    const route = findRoute(method, segments)
    const { options, params } = route
    setRoute(`${route.method} ${route.path}`)
    if (route.method !== 'GET' && !options.anyOrigin) assertSameOrigin(req, config.baseUrl)
    const startedMs = nowMs()
    const { cookies, user, session } = await loadUser(req, options, startedMs)
    // Leaving and deleting are never held up by a limit.
    if (user && !options.unlimited && !(await ctx.limiter.allow(route.method === 'GET' ? 'read' : 'write', user.id))) throw tooMany()
    const readBody = () => readJsonBody(req, options.bodyLimit ?? BODY_LIMIT_BYTES)
    const result = await route.handler({ ctx, req, params, query, cookies, user, session, readBody })
    if (result.parts) {
      // The first part is fetched here, where a failure still becomes a proper error answer.
      result.parts = result.parts[Symbol.asyncIterator]()
      result.first = await result.parts.next()
    }
    if (user && !result.headers['Set-Cookie'] && shouldRenew(session, startedMs)) {
      result.headers['Set-Cookie'] = sessionCookie(user.id, { ...ctx.cookies, nowMs: startedMs, from: signedInAt(session) })
    }
    return result
  }

  const toFailure = (error, route) => {
    if (error instanceof HttpError) {
      return { status: error.status, headers: error.headers, body: { error: { code: error.code, message: error.message } } }
    }
    ctx.logError(route, error)
    const message = 'Something went wrong on our side. Wait a moment, then try again.'
    return { status: 500, headers: {}, body: { error: { code: 'server_error', message } } }
  }

  /**
   * Sends an answer bit by bit, so its size is not held in memory and is not bound by the 4.5 MB a host allows for
   * an answer sent in one piece. Waits whenever the visitor reads slower than we write.
   */
  const sendParts = async (res, { parts, first }, method, route) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    if (method === 'HEAD') {
      await parts.return?.()
      return res.end()
    }
    try {
      for (let part = first; !part.done; part = await parts.next()) {
        if (res.destroyed) return void (await parts.return?.())
        if (res.write(part.value) === false) {
          await new Promise((resolve) => ['drain', 'close'].forEach((event) => res.once(event, resolve)))
        }
      }
      res.end()
    } catch (error) {
      ctx.logError(route, error)
      // Half a file must not look like a whole one: the browser reports a download that failed.
      if (typeof res.destroy === 'function') res.destroy()
      else res.end()
    }
  }

  return async function handler(req, res) {
    const method = (req.method || 'GET').toUpperCase()
    let route = 'unmatched'
    let result
    try {
      result = await handle(req, method, (name) => {
        route = name
      })
    } catch (error) {
      result = toFailure(error, route)
    }
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value)
    if (config.production) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value)
    res.statusCode = result.status
    if (result.parts) return sendParts(res, result, method, route)
    if (result.body === undefined) return res.end()
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(method === 'HEAD' ? undefined : JSON.stringify(result.body))
  }
}
