import { isIPv6 } from 'node:net'
import { hmac } from './crypto.js'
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

/** Counts per key in this process only. Used in front of the shared count below. */
export const createRateLimiter = (nowMs) => {
  const windows = new Map()
  return {
    /** Counts one call. Returns the caller's window: `count` so far, and `unsent`, which the caller may use. */
    hit(key, windowMs) {
      const now = nowMs()
      if (windows.size > 5000) {
        for (const [name, entry] of windows) if (entry.resetAt <= now) windows.delete(name)
      }
      let entry = windows.get(key)
      if (!entry || entry.resetAt <= now) windows.set(key, (entry = { count: 0, unsent: 0, resetAt: now + windowMs }))
      entry.count += 1
      return entry
    },
    /** True while the caller is within `max` calls per `windowMs`. */
    allow(key, max, windowMs) {
      return this.hit(key, windowMs).count <= max
    },
  }
}

const MINUTE = 60

/**
 * Every limit in one place. When the database cannot count, a limit refuses unless `openWhenDown` is set.
 * docs/ARCHITECTURE.md gives the reason for each.
 */
const LIMITS = {
  connect: { max: 30, windowSec: 10 * MINUTE }, // per address
  // One use of a sign-in. Counted for longer than the sign-in is valid, whichever clock runs ahead.
  state: { max: 1, windowSec: 20 * MINUTE },
  invite: { max: 10, windowSec: 60 * MINUTE }, // per address, right and wrong codes alike
  demo: { max: 10, windowSec: 60 * MINUTE }, // per address
  accuracy: { max: 60, windowSec: 10 * MINUTE }, // per address
  write: { max: 60, windowSec: 10 * MINUTE, openWhenDown: true }, // per runner, everything that saves
  consent: { max: 20, windowSec: 24 * 60 * MINUTE }, // per runner, agreeing to storage again
  sync: { max: 10, windowSec: 10 * MINUTE, openWhenDown: true }, // per runner
  // Per runner, every page and answer read while signed in. One a second for ten minutes: the site's own refreshing
  // and three tries of every page stay far below. Told to the database only every `batch` reads, so a read does
  // not cost a write: each server instance may let up to one batch more through.
  read: { max: 600, windowSec: 10 * MINUTE, openWhenDown: true, batch: 20 },
  export: { max: 10, windowSec: 60 * MINUTE, openWhenDown: true }, // per runner, the download of everything
}

/**
 * Limits that hold across all server instances. `allow(name, who)` resolves to true or false, and rejects
 * when the database cannot count and the limit has to refuse. `who` is stored only as a keyed hash.
 */
export const createLimiter = ({ store, secret, nowMs, logError }) => {
  const here = createRateLimiter(nowMs)
  return {
    async allow(name, who) {
      const { max, windowSec, openWhenDown = false, batch = 1 } = LIMITS[name]
      const key = hmac(`limit:${name}:${who}`, secret)
      const mine = here.hit(key, windowSec * 1000)
      // Someone this process has already refused is not worth another database write.
      if (mine.count > max) return false
      mine.unsent += 1
      if (mine.unsent < batch) return true
      const by = mine.unsent
      mine.unsent = 0
      try {
        const total = await store.countHit(key, windowSec, by)
        // What other instances counted is remembered here, so the calls up to the next batch are refused too.
        mine.count = Math.max(mine.count, total)
        return total <= max
      } catch (error) {
        if (!openWhenDown) throw error
        logError(`limit ${name}`, error)
        return true
      }
    },
  }
}

/**
 * Whether a page of ours led here. Browsers say so in Sec-Fetch-Site. Older ones do not send it, and then the
 * page they came from has to be ours. Returns 'ours', 'other' or 'nowhere' (typed in, or opened from a message).
 */
export const cameFrom = (req, baseUrl) => {
  const site = req.headers['sec-fetch-site']
  // Pages and API on two addresses of one domain. Another subdomain is not ours, so the page must be exactly ours.
  if (site === 'same-site' && baseUrl && parseOrigin(req.headers.referer)?.origin === baseUrl.origin) return 'ours'
  if (site) return site === 'same-origin' ? 'ours' : site === 'none' ? 'nowhere' : 'other'
  const referer = parseOrigin(req.headers.referer)
  return referer?.host && (referer.host === baseUrl?.host || referer.host === req.headers.host) ? 'ours' : 'nowhere'
}

export const tooMany = (message = 'That was a lot of tries in a short time. Wait a few minutes, then try again.') =>
  new HttpError(429, 'too_many', message, { 'Retry-After': '300' })

/**
 * Who an address counts as. One home or server has a whole IPv6 /64, 18 quintillion addresses, so those count as one.
 * An IPv4 address written as IPv6 counts as itself.
 */
export const addressGroup = (address) => {
  const plain = address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
  if (!isIPv6(plain)) return plain
  const [left, right] = plain.split('%')[0].split('::').map((side) => side.split(':').filter(Boolean))
  const missing = right ? 8 - left.length - right.length : 0
  const groups = [...left, ...Array(Math.max(0, missing)).fill('0'), ...(right ?? [])]
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`
}

/** On Vercel the edge sets x-real-ip itself, so a visitor cannot fake it. Elsewhere use the socket. */
export const clientIp = (req, env) =>
  addressGroup((env.VERCEL && req.headers['x-real-ip']) || req.socket?.remoteAddress || 'unknown')
