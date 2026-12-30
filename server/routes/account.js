import { clientIp, tooMany } from '../lib/guards.js'
import { badRequest, HttpError, json, notFound } from '../lib/http.js'
import { CONSENT_VERSION, currentConsents, isNewAnswer, needsConsent } from '../lib/consents.js'
import { INVITE_MS } from '../lib/invites.js'
import { clearOauthCookie, clearSessionCookie, inviteCookie } from '../lib/session.js'
import { listReceivers } from '../lib/receivers.js'
import { endLink, forgetBrand } from '../lib/links.js'
import { revokeAtBrand } from '../lib/sync.js'
import { emptyProfile, isOnboarded, isUuid, parseProfilePatch } from '../lib/validate.js'
import { countVisit } from '../lib/visits.js'

const publicUser = (user) => ({
  id: user.id,
  displayName: user.displayName,
  isDemo: user.isDemo,
  profile: { ...emptyProfile(), ...user.profile },
})

/** Notices for one runner: their own, and those for everybody who had an account when it was written. */
const noticesFor = async (ctx, user) =>
  user.isDemo ? [] : (await ctx.store.listNotices(user.id)).filter((notice) => notice.isPersonal || notice.at > user.createdAt)

const me = async ({ ctx, user, cookies }) => {
  const site = {
    inviteOnly: ctx.invites.inviteOnly,
    invited: ctx.invites.markIn(cookies) !== null,
    demoAvailable: ctx.config.demoMode,
    sampleOnly: ctx.config.sampleOnly,
  }
  if (!user) {
    return json({
      user: null, connections: [], consents: currentConsents([]), needsConsent: [], notices: [], onboarded: false, ...site,
    })
  }
  const [connections, consents, notices] = await Promise.all([
    ctx.store.listConnections(user.id),
    ctx.store.listConsents(user.id),
    noticesFor(ctx, user),
    countVisit(ctx, user),
  ])
  return json({
    user: publicUser(user),
    connections: connections.map(({ id, provider, status, lastSyncAt }) => ({
      id, provider, status, lastSyncAt, needsReconnect: status === 'reconnect',
    })),
    consents: currentConsents(consents),
    needsConsent: needsConsent(consents),
    notices: notices.filter((notice) => !notice.readAt).map(({ id, title, body, at }) => ({ id, title, body, at })),
    onboarded: isOnboarded(user.profile),
    ...site,
  })
}

const readNotice = async ({ ctx, user, params }) => {
  const id = params.id.toLowerCase()
  if (!(await noticesFor(ctx, user)).some((notice) => notice.id === id)) throw notFound('We could not find that notice.')
  await ctx.store.markNoticeRead(user.id, id, ctx.nowIso())
  return json({ ok: true })
}

const acceptInvite = async ({ ctx, req, readBody }) => {
  if (!ctx.invites.inviteOnly) throw notFound('You do not need an invite code.')
  if (!(await ctx.limiter.allow('invite', clientIp(req, ctx.env)))) throw tooMany('That is a lot of codes. Try again in an hour.')
  const { code } = await readBody()
  const sealed = typeof code === 'string' && code.length <= 200 ? ctx.invites.accept(code.trim()) : null
  if (!sealed) throw new HttpError(400, 'bad_invite', 'That code does not work. Check it and try again.')
  return json({ ok: true }, { headers: { 'Set-Cookie': inviteCookie(sealed, { ...ctx.cookies, maxAgeSec: INVITE_MS / 1000 }) } })
}

const updateProfile = async ({ ctx, user, readBody }) => {
  const patch = parseProfilePatch(await readBody(), ctx.nowIso())
  // The site sends the time zone by itself. That alone must not count as having answered the questions.
  const onlyOffset = Object.keys(patch).length === 1 && patch.utcOffsetMin !== undefined
  const updated = await ctx.store.mergeProfile(user.id, patch, onlyOffset ? {} : emptyProfile())
  if (!updated) throw notFound('We could not find your account.')
  return json({ profile: { ...emptyProfile(), ...updated.profile } })
}

const updateConsents = async ({ ctx, user, readBody }) => {
  const body = await readBody()
  const answers = Object.entries(body)
  const isValid = ([kind, granted]) => (kind === 'ai' && typeof granted === 'boolean') || (kind === 'storage' && granted === true)
  if (!answers.length || !answers.every(isValid)) {
    throw badRequest('Say yes or no to AI wording. To stop storage, unlink your watch or delete your account.')
  }
  const records = await ctx.store.listConsents(user.id)
  const changed = answers.filter(([kind, granted]) => isNewAnswer(records, kind, granted))
  // Saying yes is limited. Saying no never is, so it is saved first.
  for (const [kind, granted] of changed.sort(([, a], [, b]) => a - b)) {
    if (granted && !(await ctx.limiter.allow('consent', user.id))) throw tooMany('You have changed this many times today. Try again tomorrow.')
    records.push(await ctx.store.addConsent({ userId: user.id, kind, granted, version: CONSENT_VERSION, at: ctx.nowIso() }))
  }
  return json({ consents: currentConsents(records), needsConsent: needsConsent(records) })
}

const signedOut = (ctx, body = {}) =>
  json({ ok: true, ...body }, { headers: { 'Set-Cookie': [clearSessionCookie(ctx.cookies), clearOauthCookie(ctx.cookies)] } })

/** Ends the session here and on every other device. `everywhere` is false when only this browser could be signed out. */
const logout = async ({ ctx, user }) => {
  let everywhere = !ctx.config.sampleOnly // without a database, other server instances cannot be told
  if (user) {
    await ctx.store.endSessions(user.id, ctx.nowIso()).catch((error) => {
      everywhere = false
      ctx.logError('logout', error)
    })
  }
  return signedOut(ctx, { everywhere })
}

const removeConnection = async ({ ctx, user, params, query }) => {
  const runs = query.get('runs') ?? 'keep'
  if (runs !== 'keep' && runs !== 'delete') throw badRequest('Choose whether to keep or delete the runs.')
  const connection = isUuid(params.id) ? await ctx.store.getConnection(user.id, params.id) : null
  if (!connection) throw notFound('We could not find that watch link.')
  const unconfirmed = (await revokeAtBrand(ctx, connection)) ? [] : [connection.provider]
  // Before the link ends, so that after a failure the runner still has a link to try again with.
  if (runs === 'delete') await forgetBrand(ctx.store, user.id, connection.provider)
  await endLink(ctx.store, connection, { keepIdentity: runs === 'keep' })
  if (runs === 'delete') {
    // And again, for a sync that was still saving when the link ended.
    await forgetBrand(ctx.store, user.id, connection.provider)
    // Runs do not say which of two accounts at one brand they came from. The other account fetches its own again.
    const others = (await ctx.store.listConnections(user.id)).filter((item) => item.provider === connection.provider)
    for (const { id } of others) await ctx.store.updateConnection(id, { syncedTo: null })
  }
  return json({ ok: true, unconfirmed })
}

const looksSecret = (key) => /token|secret|verifier|password|credential|key/i.test(key)
const withoutSecrets = (value) => {
  if (Array.isArray(value)) return value.map(withoutSecrets)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !looksSecret(key)).map(([key, item]) => [key, withoutSecrets(item)]),
  )
}

const exportAll = async ({ ctx, user }) => {
  const { store } = ctx
  const [connections, consents, runs, checkIns, sleep, predictions, visits, notices] = await Promise.all([
    store.listConnections(user.id, { includeUnlinked: true }),
    store.listConsents(user.id),
    store.listRuns(user.id),
    store.listCheckIns(user.id),
    store.listSleep(user.id),
    store.listPredictions(user.id),
    store.listVisits(user.id),
    noticesFor(ctx, user),
  ])
  const nowIso = ctx.nowIso()
  return json(
    {
      exportedAt: nowIso,
      user: { ...publicUser(user), createdAt: user.createdAt, loggedOutAt: user.sessionsValidFrom },
      connections: connections.map((item) => ({
        provider: item.provider,
        providerUserId: item.providerUserId,
        status: item.status,
        meta: withoutSecrets(item.meta),
        createdAt: item.createdAt,
        lastSyncAt: item.lastSyncAt,
        lastSyncStartedAt: item.syncClaimedAt,
        fetchedUpTo: item.syncedTo,
        runIdsWithoutFullDetail: item.coarseIds,
      })),
      consents: consents.map(({ kind, granted, version, at }) => ({ kind, granted, version, at })),
      runs,
      checkIns,
      sleep: sleep.map(({ provider, date, minutes }) => ({ provider, date, minutes })),
      predictions,
      visits,
      notices: notices.map(({ title, body, at, readAt }) => ({ title, body, at, readAt })),
      receivers: listReceivers({ env: ctx.env, connections, consents }),
    },
    { headers: { 'Content-Disposition': `attachment; filename="stride-circle-${nowIso.slice(0, 10)}.json"` } },
  )
}

const removeAccount = async ({ ctx, user, readBody }) => {
  if ((await readBody()).confirm !== 'DELETE') throw badRequest('Type DELETE to confirm.')
  const connections = await ctx.store.listConnections(user.id)
  const confirmed = await Promise.all(connections.map((connection) => revokeAtBrand(ctx, connection)))
  await ctx.store.deleteUser(user.id)
  const unconfirmed = connections.filter((_, i) => !confirmed[i]).map((connection) => connection.provider)
  return signedOut(ctx, { unconfirmed: [...new Set(unconfirmed)] })
}

export const accountRoutes = [
  ['GET', '/me', me, { auth: 'optional' }],
  ['DELETE', '/me', removeAccount, { unlimited: true }],
  ['PUT', '/profile', updateProfile],
  ['PUT', '/consents', updateConsents],
  ['POST', '/invite', acceptInvite, { auth: 'optional' }],
  ['POST', '/notices/:id/read', readNotice],
  ['POST', '/logout', logout, { auth: 'optional', unlimited: true }],
  ['GET', '/export', exportAll],
  ['DELETE', '/connections/:id', removeConnection],
]
