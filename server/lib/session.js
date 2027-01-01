import { hmac, safeEqual } from './crypto.js'

export const SESSION_COOKIE = 'sc_session'
export const OAUTH_COOKIE = 'sc_oauth'
export const INVITE_COOKIE = 'sc_invite'

const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * DAY_MS
/** However often it is renewed, a session ends this long after the runner signed in. */
export const MAX_SESSION_MS = 180 * DAY_MS
export const SAMPLE_SESSION_MS = DAY_MS
const RENEW_AFTER_MS = DAY_MS

export const signSession = (payload, secret) => {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${encoded}.${hmac(encoded, secret)}`
}

/** Returns the payload, or null when the token is malformed, altered or expired. Never throws. */
export const verifySession = (token, secret, nowMs) => {
  if (typeof token !== 'string') return null
  const [encoded, signature, extra] = token.split('.')
  if (!encoded || !signature || extra !== undefined) return null
  if (!safeEqual(signature, hmac(encoded, secret))) return null
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    if (typeof payload?.uid !== 'string' || !(payload.exp > nowMs)) return null
    return payload
  } catch {
    return null
  }
}

export const parseCookies = (header) => {
  const cookies = {}
  if (typeof header !== 'string') return cookies
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at < 1) continue
    const name = part.slice(0, at).trim()
    if (Object.hasOwn(cookies, name)) continue
    const raw = part.slice(at + 1).trim()
    try {
      cookies[name] = decodeURIComponent(raw)
    } catch {
      cookies[name] = raw
    }
  }
  return cookies
}

const cookie = (name, value, { path, maxAgeSec, secure }) =>
  [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${path}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ')

/** `from` is when the runner signed in. A renewed cookie carries it along unchanged. */
export const sessionCookie = (userId, { secret, secure, nowMs, from = nowMs }) => {
  const exp = Math.min(nowMs + SESSION_MS, from + MAX_SESSION_MS)
  return cookie(SESSION_COOKIE, signSession({ uid: userId, iat: nowMs, exp, from }, secret), {
    path: '/',
    maxAgeSec: Math.floor((exp - nowMs) / 1000),
    secure,
  })
}

export const signedInAt = (session) => session.from ?? session.iat

/** Logging out ends every session that began before it, on every device and in every copied cookie. */
export const isCurrent = (session, user) =>
  user.sessionsValidFrom === null || signedInAt(session) > Date.parse(user.sessionsValidFrom)

/**
 * For STORE=sample. Marked, because only these may bring a runner back that this server does not know.
 * It lasts a day and is never renewed: `iat` is the day the sample's runs are built around.
 */
export const sampleCookie = (userId, { secret, secure, nowMs, tz = 0 }) => {
  // `tz` is the visitor's minutes east of UTC, which the sample's days are built around. Left out when it is 0.
  const payload = { uid: userId, iat: nowMs, exp: nowMs + SAMPLE_SESSION_MS, sample: true, ...(tz ? { tz } : {}) }
  return cookie(SESSION_COOKIE, signSession(payload, secret), { path: '/', maxAgeSec: SAMPLE_SESSION_MS / 1000, secure })
}

/** How many chest check-ins, and how many removed ones, a sample's cookie carries. A visitor makes these by hand. */
const MAX_SAMPLE_STOPS = 6
const MAX_SAMPLE_GONE = 12
/** And how many of the others, the newest. They are told apart so that no number of them can push a chest check-in out. */
const MAX_SAMPLE_SAID = 8

/**
 * The same sample session, with the check-ins the visitor has now. A sample runner lives in one server instance and
 * the next request may reach another, which builds the runner from the cookie alone. A chest check-in stops every
 * answer about running and pain takes the distance away, so they have to be there too.
 *   stop: [[at, runId or 0, pain, effort or 0, clearedAt or 0], ...]  the chest check-ins, times in milliseconds
 *   said: [[at, runId or 0, pain, effort or 0, area or 0, side or 0], ...]  the other check-ins, without their notes
 *   gone: [[at, runId], [at], ...]                    those the visitor removed, so every instance drops its copy
 * Same times as the session it replaces: it ends when that one would have.
 */
export const sampleCookieWith = (session, { stop, said, gone }, { secret, secure, nowMs }) => {
  const rest = Object.fromEntries(Object.entries(session).filter(([name]) => !['stop', 'said', 'gone'].includes(name)))
  const payload = {
    ...rest,
    ...(stop.length ? { stop: stop.slice(-MAX_SAMPLE_STOPS) } : {}),
    ...(said.length ? { said: said.slice(-MAX_SAMPLE_SAID) } : {}),
    ...(gone.length ? { gone: gone.slice(-MAX_SAMPLE_GONE) } : {}),
  }
  return cookie(SESSION_COOKIE, signSession(payload, secret), {
    path: '/', maxAgeSec: Math.max(1, Math.floor((session.exp - nowMs) / 1000)), secure,
  })
}

export const clearSessionCookie = ({ secure }) => cookie(SESSION_COOKIE, '', { path: '/', maxAgeSec: 0, secure })

/** Sessions last 30 days from the last visit, so someone who comes back each week stays signed in. */
export const shouldRenew = (session, nowMs) => !session.sample && nowMs - session.iat > RENEW_AFTER_MS

const OAUTH_PATH = '/api/connect'
export const oauthCookie = (sealed, { secure, maxAgeSec }) =>
  cookie(OAUTH_COOKIE, sealed, { path: OAUTH_PATH, maxAgeSec, secure })
export const inviteCookie = (sealed, { secure, maxAgeSec }) => cookie(INVITE_COOKIE, sealed, { path: '/api', maxAgeSec, secure })
export const clearInviteCookie = ({ secure }) => cookie(INVITE_COOKIE, '', { path: '/api', maxAgeSec: 0, secure })
export const clearOauthCookie = ({ secure }) => cookie(OAUTH_COOKIE, '', { path: OAUTH_PATH, maxAgeSec: 0, secure })
