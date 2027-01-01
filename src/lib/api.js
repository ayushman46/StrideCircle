export class ApiError extends Error {
  constructor({ code, message, status }) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

export class OfflineError extends ApiError {
  constructor() {
    super({
      code: 'offline',
      status: 0,
      message: 'We could not reach Stride Circle. Check your connection, then try again.',
    })
    this.name = 'OfflineError'
  }
}

/** An answer that never comes. A phone that lost its signal can otherwise wait for minutes without a word. */
export class SlowError extends ApiError {
  constructor() {
    super({
      code: 'slow',
      status: 0,
      message: 'Stride Circle is taking too long to answer. Wait a moment, then try again.',
    })
    this.name = 'SlowError'
  }
}

/** Empty when the API shares the address of the pages. Set while building when it has its own (server/neon.js). */
const API_ORIGIN = import.meta.env?.VITE_API_ORIGIN ?? ''
export const apiUrl = (path) => `${API_ORIGIN}/api${path}`

const READ_MS = 20_000

// For reading only. A sync or a delete can rightly take minutes, and stopping to listen would not stop it.
async function read(path, signal, waitMs) {
  const stop = new AbortController()
  const pass = () => stop.abort()
  let isSlow = false
  const timer = setTimeout(() => {
    isSlow = true
    stop.abort()
  }, waitMs)
  signal?.addEventListener('abort', pass)
  if (signal?.aborted) pass()
  try {
    return await ask(path, { signal: stop.signal })
  } catch (error) {
    throw isSlow ? new SlowError() : error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', pass)
  }
}

export const request = (path, { method = 'GET', body, signal, waitMs = READ_MS } = {}) =>
  method === 'GET' ? read(path, signal, waitMs) : ask(path, { method, body, signal })

const FALLBACK = 'Something went wrong on our side. Wait a moment, then try again.'

async function ask(path, { method = 'GET', body, signal }) {
  let response
  try {
    response = await fetch(apiUrl(path), {
      method,
      signal,
      credentials: API_ORIGIN ? 'include' : 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new OfflineError()
  }

  const data = await response.json().catch((error) => {
    if (error?.name === 'AbortError') throw error
    return null
  })
  if (!response.ok || data === null) {
    throw new ApiError({
      code: data?.error?.code ?? 'unexpected',
      message: data?.error?.message ?? FALLBACK,
      status: response.status,
    })
  }
  return data
}

/** Where linking a brand starts. The time zone goes along so the very first sync puts runs on the right day. */
export const connectUrl = (providerId, utcOffsetMin) =>
  apiUrl(`/connect/${encodeURIComponent(providerId)}/start${query({ adult: 1, storage: 1, utcOffsetMin })}`)

export function query(params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}
