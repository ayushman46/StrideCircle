import { hmac, safeEqual } from './crypto.js'

export const SESSION_COOKIE = 'sc_session'
export const OAUTH_COOKIE = 'sc_oauth'

const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * DAY_MS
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

export const sessionCookie = (userId, { secret, secure, nowMs }) =>
  cookie(SESSION_COOKIE, signSession({ uid: userId, iat: nowMs, exp: nowMs + SESSION_MS }, secret), {
    path: '/',
    maxAgeSec: SESSION_MS / 1000,
    secure,
  })

export const clearSessionCookie = ({ secure }) => cookie(SESSION_COOKIE, '', { path: '/', maxAgeSec: 0, secure })

/** Sessions last 30 days from the last visit, so someone who comes back each week stays signed in. */
export const shouldRenew = (session, nowMs) => nowMs - session.iat > RENEW_AFTER_MS

const OAUTH_PATH = '/api/connect'
export const oauthCookie = (sealed, { secure, maxAgeSec }) =>
  cookie(OAUTH_COOKIE, sealed, { path: OAUTH_PATH, maxAgeSec, secure })
export const clearOauthCookie = ({ secure }) => cookie(OAUTH_COOKIE, '', { path: OAUTH_PATH, maxAgeSec: 0, secure })
