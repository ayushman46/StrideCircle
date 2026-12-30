export const DAY_MS = 24 * 60 * 60 * 1000

export const dayOf = (iso) => new Date(iso).toISOString().slice(0, 10)
export const isoMinusDays = (iso, days) => new Date(Date.parse(iso) - days * DAY_MS).toISOString()

/** The runner's calendar day for a run, from its start time and UTC offset. */
export const localDay = (startAt, utcOffsetMin) =>
  new Date(Date.parse(startAt) + (utcOffsetMin || 0) * 60_000).toISOString().slice(0, 10)

export class DeadlineError extends Error {
  constructor() {
    super('Took too long')
    this.name = 'DeadlineError'
    this.code = 'temporary'
  }
}

/** Rejects with DeadlineError after `ms`. The work itself is not cancelled, only no longer waited for. */
export const withTimeout = async (promise, ms) => {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), Math.max(0, ms))
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Runs `worker` over `items`, at most `size` at a time. */
export const eachLimit = async (items, size, worker) => {
  const queue = [...items]
  const lanes = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift())
  })
  await Promise.all(lanes)
}
