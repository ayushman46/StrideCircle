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

const FALLBACK = 'Something went wrong on our side. Wait a moment, then try again.'

export async function request(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal,
      credentials: 'same-origin',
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
  `/api/connect/${encodeURIComponent(providerId)}/start${query({ adult: 1, storage: 1, utcOffsetMin })}`

export function query(params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}
