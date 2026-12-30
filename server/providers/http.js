import { ProviderError } from './errors.js'
import { createPublicFetch } from './public-fetch.js'

const MAX_RETRY_WAIT_MS = 5_000

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function readLimited(response, maxBytes) {
  const tooBig = () => new ProviderError('temporary', 'The reply was too large')
  if (Number(response.headers.get('content-length')) > maxBytes) {
    response.body?.cancel().catch(() => {})
    throw tooBig()
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks)
    size += value.byteLength
    if (size > maxBytes) {
      reader.cancel().catch(() => {})
      throw tooBig()
    }
    chunks.push(Buffer.from(value))
  }
}

const numbers = (text) => String(text ?? '').split(',').map((part) => (part.trim() === '' ? NaN : Number(part)))

/**
 * Seconds to wait, from Retry-After or from Polar's RateLimit-* headers. Those hold two values each,
 * for the 15 minute and the 24 hour limit, and only the limit that is used up matters.
 */
function retryAfter(headers) {
  const asked = headers.get('retry-after')
  const seconds = Number(asked)
  if (Number.isFinite(seconds) && seconds > 0) return seconds
  const date = asked ? Date.parse(asked) : NaN
  if (date > Date.now()) return Math.ceil((date - Date.now()) / 1000)
  const [reset, usage, limit] = ['reset', 'usage', 'limit'].map((name) => numbers(headers.get(`ratelimit-${name}`)))
  const usedUp = reset.filter((value, i) => value > 0 && usage[i] >= limit[i])
  if (usedUp.length) return Math.max(...usedUp)
  return reset[0] > 0 ? reset[0] : null
}

/**
 * Tests pass `fetchImpl`, which then answers every request. In production, requests marked `publicOnly` go
 * through `publicFetch`, which refuses to connect to a private address.
 *
 * One request at a time, always with a timeout and a size limit. Redirects are never followed
 * automatically, so an Authorization header cannot leak to another host.
 * Returns { status, headers, body, url }. Status codes are the caller's job, see failFor().
 */
export function createHttp({
  fetchImpl, publicFetch = fetchImpl ?? createPublicFetch(), sleep = defaultSleep, timeoutMs = 12_000,
} = {}) {
  async function once(url, { method, headers, body, maxBytes, readBody, publicOnly }) {
    const doFetch = publicOnly ? publicFetch : fetchImpl ?? globalThis.fetch
    const controller = new AbortController()
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new ProviderError('temporary', 'The brand took too long to answer'))
        controller.abort()
      }, timeoutMs)
    })
    const work = (async () => {
      const response = await doFetch(url, { method, headers, body, redirect: 'manual', signal: controller.signal })
      const read = readBody ?? readLimited
      return { status: response.status, headers: response.headers, url, body: await read(response, maxBytes) }
    })()
    try {
      return await Promise.race([work, timeout])
    } catch (error) {
      if (error instanceof ProviderError) throw error
      throw new ProviderError('temporary', 'Could not reach the brand')
    } finally {
      clearTimeout(timer)
      work.catch(() => {})
    }
  }

  /** `retry` is for reads only. Token calls and anything that changes state must leave it off. */
  async function request(url, options = {}) {
    const { method = 'GET', headers = {}, body, maxBytes = 5 * 1024 * 1024, retry = false, readBody, publicOnly = false } = options
    const init = { method, headers, body, maxBytes, readBody, publicOnly }
    let result = null
    let failure = null
    try {
      result = await once(url, init)
    } catch (error) {
      failure = error
    }
    const busy = result && (result.status === 429 || result.status >= 500)
    if (!retry || (!failure && !busy)) {
      if (failure) throw failure
      return result
    }
    const asked = (result ? retryAfter(result.headers) ?? 0 : 0) * 1000
    // A long wait belongs to the next sync, not to this request.
    if (asked > MAX_RETRY_WAIT_MS) return result
    await sleep(Math.max(asked, 500 + Math.random() * 500))
    return once(url, init)
  }

  return { request, sleep }
}

/** Turns a failed status into a ProviderError. `brand` is a display name such as 'Polar'. */
export function failFor(result, brand) {
  const { status } = result
  if (status === 401) return new ProviderError('reconnect', `${brand} needs you to connect again`)
  if (status === 403) return new ProviderError('denied', `${brand} did not allow this`)
  if (status === 429) {
    return new ProviderError('rate_limited', `${brand} asked us to slow down`, { retryAfterSec: retryAfter(result.headers) })
  }
  return new ProviderError('temporary', `${brand} is not answering properly right now`)
}

export const isOk = (result) => result.status >= 200 && result.status < 300

export function parseJson(result, brand) {
  try {
    return JSON.parse(result.body.toString('utf8'))
  } catch {
    throw new ProviderError('temporary', `${brand} sent a reply we could not read`)
  }
}

export const formBody = (fields) => new URLSearchParams(
  Object.entries(fields).filter(([, value]) => value !== undefined && value !== null),
).toString()

export const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }
