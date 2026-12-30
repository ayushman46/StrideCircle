import { HttpError } from './http.js'

const parseOrigin = (value) => {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/** Writes must come from our own pages. A cookie alone is not enough. */
export const assertSameOrigin = (req, baseUrl) => {
  const origin = req.headers.origin
  if (origin) {
    const url = parseOrigin(origin)
    // On an https site a page loaded over plain http is not ours: anyone on the network could have written it.
    const secureEnough = baseUrl?.protocol !== 'https:' || url?.protocol === 'https:'
    if (url?.host && secureEnough && (url.host === baseUrl?.host || url.host === req.headers.host)) return
  } else if (req.headers['sec-fetch-site'] === 'same-origin') {
    return
  }
  throw new HttpError(403, 'bad_origin', 'This request did not come from the site. Reload the page and try again.')
}

/**
 * Counts per key in this process. Several server instances each keep their own count, so this
 * slows abuse down rather than stopping it dead. It needs no extra service.
 */
export const createRateLimiter = (nowMs) => {
  const windows = new Map()
  return {
    /** True while the caller is within `max` calls per `windowMs`. */
    allow(key, max, windowMs) {
      const now = nowMs()
      if (windows.size > 5000) {
        for (const [name, entry] of windows) if (entry.resetAt <= now) windows.delete(name)
      }
      const entry = windows.get(key)
      if (!entry || entry.resetAt <= now) {
        windows.set(key, { count: 1, resetAt: now + windowMs })
        return true
      }
      entry.count += 1
      return entry.count <= max
    },
  }
}

export const tooMany = (message = 'That is a lot of requests. Wait a few minutes and try again.') =>
  new HttpError(429, 'too_many', message, { 'Retry-After': '300' })

/** On Vercel the edge sets x-real-ip itself, so a visitor cannot fake it. Elsewhere use the socket. */
export const clientIp = (req, env) =>
  (env.VERCEL && req.headers['x-real-ip']) || req.socket?.remoteAddress || 'unknown'
