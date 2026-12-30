import { badRequest, json, notFound } from '../lib/http.js'
import { CONSENT_VERSION, currentConsents } from '../lib/consents.js'
import { clearOauthCookie, clearSessionCookie } from '../lib/session.js'
import { endLink } from '../lib/links.js'
import { revokeAtBrand } from '../lib/sync.js'
import { emptyProfile, isOnboarded, isUuid, parseProfilePatch } from '../lib/validate.js'
import { countVisit } from '../lib/visits.js'

const publicUser = (user) => ({
  id: user.id,
  displayName: user.displayName,
  isDemo: user.isDemo,
  profile: { ...emptyProfile(), ...user.profile },
})

const me = async ({ ctx, user }) => {
  const demoAvailable = ctx.config.demoMode
  if (!user) {
    return json({ user: null, connections: [], consents: currentConsents([]), onboarded: false, demoAvailable })
  }
  const [connections, consents] = await Promise.all([
    ctx.store.listConnections(user.id),
    ctx.store.listConsents(user.id),
    countVisit(ctx, user),
  ])
  return json({
    user: publicUser(user),
    connections: connections.map(({ id, provider, status, lastSyncAt }) => ({
      id, provider, status, lastSyncAt, needsReconnect: status === 'reconnect',
    })),
    consents: currentConsents(consents),
    onboarded: isOnboarded(user.profile),
    demoAvailable,
  })
}

const updateProfile = async ({ ctx, user, readBody }) => {
  const patch = parseProfilePatch(await readBody(), ctx.nowIso())
  // The site sends the time zone by itself. That alone must not count as having answered the questions.
  const onlyOffset = Object.keys(patch).length === 1 && patch.utcOffsetMin !== undefined
  const base = onlyOffset && !isOnboarded(user.profile) ? {} : emptyProfile()
  const updated = await ctx.store.updateUser(user.id, { profile: { ...base, ...user.profile, ...patch } })
  if (!updated) throw notFound('We could not find your account.')
  return json({ profile: { ...emptyProfile(), ...updated.profile } })
}

const updateConsents = async ({ ctx, user, readBody }) => {
  const body = await readBody()
  if (typeof body.ai !== 'boolean' || Object.keys(body).length !== 1) {
    throw badRequest('Say yes or no to AI wording.')
  }
  await ctx.store.addConsent({
    userId: user.id, kind: 'ai', granted: body.ai, version: CONSENT_VERSION, at: ctx.nowIso(),
  })
  return json({ consents: currentConsents(await ctx.store.listConsents(user.id)) })
}

const logout = async ({ ctx }) =>
  json({ ok: true }, { headers: { 'Set-Cookie': [clearSessionCookie(ctx.cookies), clearOauthCookie(ctx.cookies)] } })

const removeConnection = async ({ ctx, user, params, query }) => {
  const runs = query.get('runs') ?? 'keep'
  if (runs !== 'keep' && runs !== 'delete') throw badRequest('Choose whether to keep or delete the runs.')
  const connection = isUuid(params.id) ? await ctx.store.getConnection(user.id, params.id) : null
  if (!connection) throw notFound('We could not find that watch link.')
  await revokeAtBrand(ctx, connection)
  await endLink(ctx.store, connection, { keepIdentity: runs === 'keep' })
  if (runs === 'delete') {
    await ctx.store.deleteRunsByProvider(user.id, connection.provider)
    // Runs do not say which of two accounts at one brand they came from. The other account fetches its own again.
    const others = (await ctx.store.listConnections(user.id)).filter((item) => item.provider === connection.provider)
    for (const { id } of others) await ctx.store.updateConnection(id, { syncedTo: null })
  }
  return json({ ok: true })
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
  const [connections, consents, runs, checkIns, sleep, predictions, visits] = await Promise.all([
    store.listConnections(user.id, { includeUnlinked: true }),
    store.listConsents(user.id),
    store.listRuns(user.id),
    store.listCheckIns(user.id),
    store.listSleep(user.id),
    store.listPredictions(user.id),
    store.listVisits(user.id),
  ])
  const nowIso = ctx.nowIso()
  return json(
    {
      exportedAt: nowIso,
      user: { ...publicUser(user), createdAt: user.createdAt },
      connections: connections.map(({ provider, providerUserId, status, meta, lastSyncAt, createdAt }) => ({
        provider, providerUserId, status, meta: withoutSecrets(meta), lastSyncAt, createdAt,
      })),
      consents: consents.map(({ kind, granted, version, at }) => ({ kind, granted, version, at })),
      runs,
      checkIns,
      sleep,
      predictions,
      visits,
    },
    { headers: { 'Content-Disposition': `attachment; filename="stride-circle-${nowIso.slice(0, 10)}.json"` } },
  )
}

const removeAccount = async ({ ctx, user, readBody }) => {
  if ((await readBody()).confirm !== 'DELETE') throw badRequest('Type DELETE to confirm.')
  const connections = await ctx.store.listConnections(user.id)
  await Promise.all(connections.map((connection) => revokeAtBrand(ctx, connection)))
  await ctx.store.deleteUser(user.id)
  return logout({ ctx })
}

export const accountRoutes = [
  ['GET', '/me', me, { auth: 'optional' }],
  ['DELETE', '/me', removeAccount],
  ['PUT', '/profile', updateProfile],
  ['PUT', '/consents', updateConsents],
  ['POST', '/logout', logout, { auth: 'optional' }],
  ['GET', '/export', exportAll],
  ['DELETE', '/connections/:id', removeConnection],
]
