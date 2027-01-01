import { json, redirect } from '../lib/http.js'
import { CONSENT_VERSION } from '../lib/consents.js'
import { providerClientStore, randomToken, safeEqual, seal, sealTokens, unseal } from '../lib/crypto.js'
import { cameFrom, clientIp } from '../lib/guards.js'
import { clearInviteCookie, clearOauthCookie, oauthCookie, oauthCookieName, sessionCookie } from '../lib/session.js'
import { revokeGrant, syncUser } from '../lib/sync.js'
import { isoMinusDays, withTimeout } from '../lib/time.js'
import { isWaiting, noteWait } from '../lib/waits.js'
import { cleanJson, cleanText, isOnboarded, readUtcOffset } from '../lib/validate.js'

const STATE_MS = 10 * 60 * 1000
const STATE_PURPOSE = 'oauth-state'

const providers = async ({ ctx }) =>
  json({
    providers: ctx.listProviders(ctx.env).map(({ id, name, status, note, sendsHistory }) => ({
      id, name, status, note, sendsHistory,
    })),
  })

const redirectUri = (ctx, req, provider) => {
  const origin = ctx.config.apiUrl?.origin ?? `http://${req.headers.host}`
  return `${origin}/api/connect/${provider}/callback`
}

/** Demo runners cannot link a watch. For linking they count as signed out and get a real account. */
const linkingUser = (user) => (user && !user.isDemo ? user : null)

/** Opened as a page, not by a script, so every refusal goes back to the connect page with a reason. */
const start = async ({ ctx, req, params, query, cookies, user }) => {
  const provider = ctx.getProvider(params.provider)
  if (!provider) return redirect('/connect?error=not_ready')
  // Another site must not be able to send someone here with the consent boxes already ticked.
  const from = cameFrom(req, ctx.config.baseUrl)
  if (from === 'other') return redirect('/connect?error=state')
  // The same link opened from an email or a chat app comes from nowhere: show the boxes instead.
  if (from !== 'ours') return redirect('/connect')
  if (query.get('adult') !== '1' || query.get('storage') !== '1') return redirect('/connect?error=consent')
  try {
    if (!(await ctx.limiter.allow('connect', clientIp(req, ctx.env)))) return redirect('/connect?error=too_many')
    if (await isWaiting(ctx, { provider: params.provider })) return redirect('/connect?error=temporary')
  } catch (error) {
    ctx.logError('limit connect', error)
    return redirect('/connect?error=ours')
  }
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
    utcOffsetMin: readUtcOffset(query),
    invite: ctx.invites.markIn(cookies),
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
const takePending = async ({ ctx, params, query, cookies, user }) => {
  const pending = unseal(cookies[oauthCookieName(ctx.cookies.secure)], ctx.config.encryptionKey, STATE_PURPOSE)
  const state = query.get('state')
  const valid =
    pending &&
    pending.provider === params.provider &&
    pending.exp > ctx.nowMs() &&
    safeEqual(state, pending.state) &&
    pending.userId === (linkingUser(user)?.id ?? null)
  // The cookie is cleared after use. This also refuses a copy of it, on any server instance.
  return valid && (await ctx.limiter.allow('state', state)) ? pending : null
}

/**
 * Decides whose account this is, then records the link. Returns { user, connection, isNew }, or { refused }:
 * 'already_linked' when the brand account belongs to somebody else, 'invite' when a new account needs a code.
 */
const linkAccount = async (ctx, providerId, currentUser, linked, pending) => {
  const { store } = ctx
  const existing = await store.findConnection(providerId, linked.providerUserId)
  if (existing && currentUser && existing.userId !== currentUser.id) return { refused: 'already_linked' }

  let user = currentUser ?? (existing ? await store.getUser(existing.userId) : null)
  const isNew = !user
  if (isNew && !ctx.invites.admits(pending.invite)) return { refused: 'invite' }
  user ??= await store.createUser({ isDemo: false })
  try {
    // Before the connection exists nothing can be stored, so consent always comes first.
    for (const kind of ['adult', 'storage']) {
      await store.addConsent({ userId: user.id, kind, granted: true, version: CONSENT_VERSION, at: pending.consentAt })
    }
    const displayName = isNew && cleanText(linked.displayName)?.slice(0, 120).toWellFormed()
    if (displayName) await store.nameUser(user.id, displayName)
    const connection = await store.upsertConnection({
      userId: user.id,
      provider: providerId,
      providerUserId: linked.providerUserId,
      tokens: sealTokens(linked.tokens, ctx.config.encryptionKey, providerId, linked.providerUserId),
      meta: cleanJson(linked.meta ?? {}),
    })
    return { user, connection, isNew }
  } catch (error) {
    if (isNew) await store.deleteUser(user.id)
    if (error?.code !== 'already_linked') throw error
    if (currentUser) return { refused: 'already_linked' }
    // Two sign-ins with the same new watch account raced. Join the one that won.
    return linkAccount(ctx, providerId, null, linked, pending)
  }
}

/**
 * Gives back access that led to no link. Not while another account here has a working link to the same watch
 * account: Polar, Google and Garmin end access for the whole watch account, which would break that link too.
 */
const giveBack = async (ctx, providerId, linked) => {
  const owner = await ctx.store.findConnection(providerId, linked.providerUserId)
  if (owner?.status === 'active' && providerId !== 'coros') return
  await revokeGrant(ctx, providerId, linked)
}

/** Prepares the first sync: the runner's time zone, and a fresh look at runs that came without full detail. */
const prepareSync = async (ctx, providerId, { user, connection }, utcOffsetMin) => {
  if (utcOffsetMin !== null && user.profile?.utcOffsetMin !== utcOffsetMin) {
    await ctx.store.mergeProfile(user.id, { utcOffsetMin })
  }
  if (!connection.syncedTo) return
  // The runner may allow more this time than before, such as location, which gives real splits.
  const recent = await ctx.store.listRuns(user.id, { sinceIso: isoMinusDays(ctx.nowIso(), 90) })
  if (recent.some((run) => run.provider === providerId && run.detail !== 'samples')) {
    await ctx.store.updateConnection(connection.id, { syncedTo: null }, { linkId: connection.linkId })
  }
}

const callback = async (request) => {
  const { ctx, req, params, query, user } = request
  const provider = ctx.getProvider(params.provider)
  const clear = clearOauthCookie(ctx.cookies)
  const fail = (code) => redirect(`/connect?error=${code}`, { 'Set-Cookie': clear })
  if (!provider) return fail('not_ready')

  let pending
  try {
    pending = await takePending(request)
  } catch (error) {
    ctx.logError('limit state', error)
    return fail('ours')
  }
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
    // Longer than any brand's account id, and too long for the database to index.
    if (linked.providerUserId.length > 200) throw new Error('The account id from the brand is too long')
  } catch (error) {
    ctx.logError(`connect finish ${params.provider}`, error)
    await noteWait(ctx, { provider: params.provider }, error)
    return fail(error?.code === 'denied' ? 'denied' : 'temporary')
  }

  let result
  try {
    result = await linkAccount(ctx, params.provider, linkingUser(user), linked, pending)
  } catch (error) {
    ctx.logError(`connect save ${params.provider}`, error)
    // The brand did its part. Saving is ours, and the page must not blame the brand for it.
    return fail('ours')
  }
  if (result.refused) {
    await giveBack(ctx, params.provider, linked).catch((error) => ctx.logError(`revoke ${params.provider}`, error))
    return fail(result.refused)
  }

  // The sample runner this browser was looking at is left behind for good, with anything typed into it.
  if (user?.isDemo) await ctx.store.deleteUser(user.id).catch((error) => ctx.logError('demo clean-up', error))

  // The link is saved, so a slow or failed first sync must not undo it.
  await prepareSync(ctx, params.provider, result, pending.utcOffsetMin).catch((error) => ctx.logError('first sync', error))
  await syncUser(ctx, result.user, { budgetMs: ctx.limits.firstSyncMs, only: result.connection.id }).catch((error) =>
    ctx.logError('first sync', error),
  )
  return redirect(isOnboarded(result.user.profile) ? '/today' : '/welcome', {
    'Set-Cookie': [clear, clearInviteCookie(ctx.cookies), sessionCookie(result.user.id, { ...ctx.cookies, nowMs: ctx.nowMs() })],
  })
}

export const connectRoutes = [
  ['GET', '/providers', providers, { auth: 'none' }],
  ['GET', '/connect/:provider/start', start, { auth: 'optional', head: false }],
  ['GET', '/connect/:provider/callback', callback, { auth: 'optional', head: false }],
]
