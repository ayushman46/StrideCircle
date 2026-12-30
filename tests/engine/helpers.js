// Invented runs only.
export const NOW = '2026-06-30T12:00:00.000Z'
export const DAY = 86400000

export const ago = (days, extraMs = 0) => new Date(Date.parse(NOW) - days * DAY + extraMs).toISOString()

let counter = 0
/** A plain 5 km run in 27:30 unless told otherwise. */
export function makeRun(fields = {}) {
  counter += 1
  const distanceM = fields.distanceM ?? 5000
  const pace = fields.pace ?? 330
  const timerSec = fields.timerSec ?? Math.round((distanceM / 1000) * pace)
  const run = {
    id: `run-${counter}`,
    userId: 'user-1',
    provider: 'coros',
    providerRunId: `p-${counter}`,
    startAt: ago(5),
    utcOffsetMin: 0,
    name: 'Run',
    sport: 'run',
    distanceM,
    elapsedSec: timerSec + (fields.pausedSec ?? 0),
    timerSec,
    pausedSec: 0,
    pauseCount: 0,
    elevationGainM: null,
    avgHr: null,
    maxHr: null,
    startLat: null,
    startLon: null,
    efforts: [],
    splits: [],
    detail: 'summary',
    weather: null,
    sleepMin: null,
    isRace: false,
    raceDistanceM: null,
    officialTimeSec: null,
    ...fields,
  }
  delete run.pace
  return run
}

export const effort = (distanceM, nonstopSec, watchSec = nonstopSec, watchPausedSec = 0) => ({
  distanceM,
  nonstopSec,
  watchSec,
  watchPausedSec,
})

export const weather = (apparentC) => ({ tempC: apparentC, apparentC, dewPointC: apparentC - 8, humidity: 60 })

/** One point every `step` seconds. `legs` are { sec, speed } in order. */
export function makePoints(legs, { step = 1, extra = () => ({}) } = {}) {
  const points = [{ t: 0, d: 0, ...extra(0, 0) }]
  let t = 0
  let d = 0
  for (const leg of legs) {
    for (let s = step; s <= leg.sec + 1e-9; s += step) {
      t += step
      d += leg.speed * step
      points.push({ t, d, ...extra(t, d) })
    }
  }
  return points
}

export function seeded(seed) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

/** Every string inside an answer. */
export function strings(value) {
  if (typeof value === 'string') return [value]
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(strings)
}

/**
 * How much more `big` costs than `small`, in processor time, so a busy machine does not change the answer. They take turns
 * and only the cheapest try of each counts, so a slow moment, warming up or a clean-up of memory does not either.
 */
export function compareCost({ small, big, tries = 12 }) {
  const cost = (work) => {
    const before = process.cpuUsage()
    work()
    const { user, system } = process.cpuUsage(before)
    return (user + system) / 1000
  }
  let smallMs = Infinity
  let bigMs = Infinity
  for (let i = 0; i < tries; i++) {
    smallMs = Math.min(smallMs, cost(small))
    bigMs = Math.min(bigMs, cost(big))
  }
  return { ratio: bigMs / smallMs, smallMs, bigMs }
}
