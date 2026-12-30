import { badRequest, HttpError, json, notFound, redirect } from '../lib/http.js'
import { CONSENT_VERSION } from '../lib/consents.js'
import { providerClientStore, randomToken, safeEqual, seal, sealTokens, unseal } from '../lib/crypto.js'
import { clientIp, tooMany } from '../lib/guards.js'
import { clearOauthCookie, oauthCookie, OAUTH_COOKIE, sessionCookie } from '../lib/session.js'
import { syncUser } from '../lib/sync.js'
import { withTimeout } from '../lib/time.js'

const STATE_MS = 10 * 60 * 1000
const STATE_PURPOSE = 'oauth-state'

const providers = async ({ ctx }) =>
  json({
    providers: ctx.listProviders(ctx.env).map(({ id, name, status, note, sendsHistory }) => ({
      id, name, status, note, sendsHistory,
    })),
  })

const redirectUri = (ctx, req, provider) => {
  const origin = ctx.config.baseUrl?.origin ?? `http://${req.headers.host}`
  return `${origin}/api/connect/${provider}/callback`
}

/** Demo runners cannot link a watch. For linking they count as signed out and get a real account. */
const linkingUser = (user) => (user && !user.isDemo ? user : null)

const start = async ({ ctx, req, params, query, user }) => {
  // Another site must not be able to send someone here with the consent boxes already ticked.
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'bad_origin', 'Start from the connect page on the site.')
  }
  const provider = ctx.getProvider(params.provider)
  if (!provider) throw notFound('We do not know that watch brand.')
  if (query.get('adult') !== '1' || query.get('storage') !== '1') {
    throw badRequest('Tick both boxes first: that you are 18 or over, and that we may store your runs.', 'consent_needed')
  }
  if (!ctx.limiter.allow(`connect:${clientIp(req, ctx.env)}`, 30, 10 * 60 * 1000)) throw tooMany()
  if (ctx.listProviders(ctx.env).find((item) => item.id === params.provider)?.status !== 'ready') {
    return redirect('/connect?error=not_ready')
  }

  const state = randomToken()
  let begun
  try {
    begun = await withTimeout(
      provider.startAuth({
        redirectUri: redirectUri(ctx, req, params.provider),
        state,
        store: providerClientStore(ctx.store, ctx.config.encryptionKey),
      }),
      ctx.limits.authMs,
    )
  } catch (error) {
    ctx.logError(`connect start ${params.provider}`, error)
    return redirect('/connect?error=temporary')
  }
  const pending = {
    state,
    provider: params.provider,
    secret: begun.secret ?? null,
    userId: linkingUser(user)?.id ?? null,
    consentAt: ctx.nowIso(),
    exp: ctx.nowMs() + STATE_MS,
  }
  return redirect(begun.url, {
    'Set-Cookie': oauthCookie(seal(pending, ctx.config.encryptionKey, STATE_PURPOSE), {
      ...ctx.cookies,
      maxAgeSec: STATE_MS / 1000,
    }),
  })
}

/** Opens the pending link and checks it belongs to this callback. Each one works once. */
const takePending = ({ ctx, params, query, cookies, user }) => {
  const pending = unseal(cookies[OAUTH_COOKIE], ctx.config.encryptionKey, STATE_PURPOSE)
  const state = query.get('state')
  const valid =
    pending &&
    pending.provider === params.provider &&
    pending.exp > ctx.nowMs() &&
    safeEqual(state, pending.state) &&
    pending.userId === (linkingUser(user)?.id ?? null)
  // The cookie is cleared after use. This also refuses a copy of it, within this server process.
  return valid && ctx.limiter.allow(`state:${state}`, 1, STATE_MS) ? pending : null
}

/**
 * Decides whose account this is, then records the link.
 * Returns { user, isNew }, or null when the brand account belongs to somebody else.
 */
const linkAccount = async (ctx, providerId, currentUser, linked, consentAt) => {
  const { store } = ctx
  const existing = await store.findConnection(providerId, linked.providerUserId)
  if (existing && currentUser && existing.userId !== currentUser.id) return null

  let user = currentUser ?? (existing ? await store.getUser(existing.userId) : null)
  const isNew = !user
  user ??= await store.createUser({ displayName: linked.displayName ?? null, isDemo: false })
  try {
    // Before the connection exists nothing can be stored, so consent always comes first.
    for (const kind of ['adult', 'storage']) {
      await store.addConsent({ userId: user.id, kind, granted: true, version: CONSENT_VERSION, at: consentAt })
    }
    const connection = await store.upsertConnection({
      userId: user.id,
      provider: providerId,
      providerUserId: linked.providerUserId,
      tokens: sealTokens(linked.tokens, ctx.config.encryptionKey, providerId, linked.providerUserId),
      meta: linked.meta ?? {},
    })
    return { user, connection, isNew }
  } catch (error) {
    if (isNew) await store.deleteUser(user.id)
    if (error?.code !== 'already_linked') throw error
    if (currentUser) return null
    // Two sign-ins with the same new watch account raced. Join the one that won.
    return linkAccount(ctx, providerId, null, linked, consentAt)
  }
}

const callback = async (request) => {
  const { ctx, req, params, query, user } = request
  const provider = ctx.getProvider(params.provider)
  const clear = clearOauthCookie(ctx.cookies)
  const fail = (code) => redirect(`/connect?error=${code}`, { 'Set-Cookie': clear })
  if (!provider) return fail('not_ready')

  const pending = takePending(request)
  if (!pending) return fail('state')
  if (query.get('error')) return fail('denied')
  const code = query.get('code')
  if (!code) return fail('temporary')

  let linked
  try {
    linked = await withTimeout(
      provider.finishAuth({
        code,
        redirectUri: redirectUri(ctx, req, params.provider),
        secret: pending.secret,
        store: providerClientStore(ctx.store, ctx.config.encryptionKey),
      }),
      ctx.limits.authMs,
    )
    if (!linked?.providerUserId) throw new Error('No account id from the brand')
    linked.providerUserId = String(linked.providerUserId)
  } catch (error) {
    ctx.logError(`connect finish ${params.provider}`, error)
    return fail(error?.code === 'denied' ? 'denied' : 'temporary')
  }

  let result
  try {
    result = await linkAccount(ctx, params.provider, linkingUser(user), linked, pending.consentAt)
  } catch (error) {
    ctx.logError(`connect save ${params.provider}`, error)
    return fail('temporary')
  }
  if (!result) return fail('already_linked')

  // The link is saved, so a slow or failed first sync must not undo it.
  await syncUser(ctx, result.user, { budgetMs: ctx.limits.firstSyncMs, only: result.connection.id }).catch((error) =>
    ctx.logError('first sync', error),
  )
  return redirect(result.user.profile === null ? '/welcome' : '/today', {
    'Set-Cookie': [clear, sessionCookie(result.user.id, { ...ctx.cookies, nowMs: ctx.nowMs() })],
  })
}

export const connectRoutes = [
  ['GET', '/providers', providers, { auth: 'none' }],
  ['GET', '/connect/:provider/start', start, { auth: 'optional', head: false }],
  ['GET', '/connect/:provider/callback', callback, { auth: 'optional', head: false }],
]
