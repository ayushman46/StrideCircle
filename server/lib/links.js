import { eachLimit, localDay } from './time.js'

/**
 * Ends a link. The brand's account id stays on an 'unlinked' record when `keepIdentity` is set, or when it is
 * the only way back into the account: there are no passwords, so without it the runner would be locked out.
 */
export const endLink = async (store, connection, { keepIdentity }) => {
  const { id, userId, provider, providerUserId } = connection
  await store.unlinkConnection(userId, id)
  if (keepIdentity) return
  const ways = () => store.listConnections(userId, { includeUnlinked: true })
  if ((await ways()).every((item) => item.id === id)) return
  await store.deleteConnection(userId, id)
  if ((await ways()).length || !(await store.getUser(userId))) return
  // The other way back was removed at the same moment, so this one has to stay after all.
  const restored = await store.upsertConnection({ userId, provider, providerUserId, tokens: '', meta: {} })
  await store.unlinkConnection(userId, restored.id)
}

/** One figure per morning. A watch taken off halfway reports too little, so the longest night counts. */
export const longestNights = (nights) => {
  const minutes = new Map()
  for (const night of nights) minutes.set(night.date, Math.max(night.minutes, minutes.get(night.date) ?? 0))
  return minutes
}

/**
 * Deletes what one brand sent: its runs, its nights, and the race ranges worked out from its runs, which the
 * database removes with the run. Runs from other brands stay, without the sleep they took from this one.
 */
export const forgetBrand = async (store, userId, provider) => {
  const [runs, nights] = await Promise.all([store.listRuns(userId), store.listSleep(userId)])
  const going = new Set(nights.filter((night) => night.provider === provider).map((night) => night.date))
  const left = longestNights(nights.filter((night) => night.provider !== provider))
  const nightBefore = (run) => localDay(run.startAt, run.utcOffsetMin)
  const borrowed = runs.filter((run) => run.provider !== provider && run.sleepMin !== null && going.has(nightBefore(run)))
  await eachLimit(borrowed, 8, (run) => store.updateRun(userId, run.id, { sleepMin: left.get(nightBefore(run)) ?? null }))
  await store.deleteRunsByProvider(userId, provider)
  await store.deleteSleepByProvider(userId, provider)
}
