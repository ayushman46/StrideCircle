import { createHash, randomBytes } from 'node:crypto'
import { ProviderError } from './errors.js'

export const DAY_MS = 86_400_000

export function createPkce() {
  const verifier = randomBytes(48).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

export function buildUrl(base, params) {
  const url = new URL(base)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url.toString()
}

export const toNumber = (value) => {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/**
 * Tokens in one shape for every brand: { accessToken, refreshToken, expiresAt, scope }.
 * `previous` keeps the old refresh token when the brand does not send a new one.
 */
export function readTokens(json, nowMs, brand, previous = {}) {
  if (typeof json?.access_token !== 'string' || !json.access_token) {
    throw new ProviderError('temporary', `${brand} did not return a sign-in`)
  }
  const lifetime = toNumber(json.expires_in)
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || previous.refreshToken || null,
    expiresAt: lifetime ? new Date(nowMs + lifetime * 1000).toISOString() : null,
    scope: typeof json.scope === 'string' ? json.scope : previous.scope ?? null,
  }
}

export const expiresWithin = (tokens, nowMs, marginMs) =>
  Boolean(tokens.expiresAt) && Date.parse(tokens.expiresAt) - nowMs <= marginMs

/** OAuth error codes that blame this app's own keys. */
const OUR_FAULT = new Set(['invalid_client', 'unauthorized_client'])

function oauthError(result) {
  try {
    return JSON.parse(result.body.toString('utf8')).error
  } catch {
    return null
  }
}

/**
 * Fails on 400/401 as "connect again": that is how OAuth servers report a dead refresh token.
 * With `ownSecret`, a rejected client secret is our mistake. Runners must not lose their link over it.
 */
export function refreshFailure(result, brand, failFor, { ownSecret = false } = {}) {
  if (ownSecret && OUR_FAULT.has(oauthError(result))) {
    return new ProviderError('temporary', `${brand} did not accept this app's own keys`)
  }
  return result.status === 400 || result.status === 401
    ? new ProviderError('reconnect', `${brand} needs you to connect again`)
    : failFor(result, brand)
}

/** A redirect target as a full address, or null when it is not one. */
export function resolveUrl(location, base) {
  try {
    return new URL(location, base).toString()
  } catch {
    return null
  }
}

/**
 * False for links that must never be fetched because someone else supplied them. This looks at the name only.
 * Where the name leads is checked while connecting, see public-fetch.js.
 */
export function isPublicHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) return false
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  // URL() already turns forms like 2130706433 or 0x7f.1 into dotted numbers.
  const host = url.hostname.toLowerCase().replace(/\.{1,253}$/, '')
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    host.includes('.') && !host.startsWith('[') && !/^[\d.]+$/.test(host) &&
    !/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|test|example|invalid)$/.test(host)
}

export const emptyWebhook = () => ({ runs: [], sleep: [], disconnected: [] })

const DEFAULT_BUDGET_MS = 45_000

/**
 * Keeps a sync inside the time the server gives it, so the runs already read are returned and saved.
 * `spent()` says stop starting new work. `guard()` stops waiting for work that has begun.
 */
export function timeBudget(now, deadlineAt) {
  const startedAt = now()
  const total = Math.max(0, (deadlineAt ?? startedAt + DEFAULT_BUDGET_MS) - startedAt)
  const softEnd = startedAt + total - Math.min(12_000, total * 0.4)
  const hardEnd = startedAt + total - Math.min(5_000, total * 0.2)
  return {
    spent: () => now() >= softEnd,
    async guard(promise) {
      let timer
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(Object.assign(new ProviderError('temporary', 'Ran out of time'), { outOfTime: true }))
        }, Math.max(0, hardEnd - now()))
      })
      try {
        return await Promise.race([promise, timeout])
      } finally {
        clearTimeout(timer)
        Promise.resolve(promise).catch(() => {})
      }
    },
  }
}
