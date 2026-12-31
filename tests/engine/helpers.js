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

const AREAS = ['knee', 'calf', 'foot', null]

/** An invented runner: how often, how far, how long since the last run, breaks, one-off long runs, walks, pain. */
export function randomRunner(random) {
  const chance = (p) => random() < p
  const between = (a, b) => a + random() * (b - a)
  const everyDays = between(0.6, 9)
  const usualM = between(900, 16000)
  const pace = between(260, 480)
  const runs = []
  let days = chance(0.2) ? between(8, 45) : between(0.05, 4)
  while (days < 120) {
    const isLong = chance(0.12)
    const distanceM = usualM * between(0.6, 1.4) * (isLong ? between(1.3, 3) : 1)
    const isWalk = chance(0.03)
    const secs = pace * between(0.93, 1.07) * (isWalk ? 2 : 1)
    const efforts = chance(0.2) && distanceM >= 5000 ? [effort(5000, Math.round(secs * 5 * between(0.8, 1)))] : []
    runs.push(makeRun({ startAt: ago(days), distanceM, pace: secs, efforts, isRace: chance(0.04) }))
    days += chance(0.03) ? between(14, 50) : everyDays * between(0.5, 1.5)
  }
  const checkIns = chance(0.5)
    ? Array.from({ length: 1 + Math.floor(random() * 5) }, () => ({
        at: ago(between(0, 24)), pain: Math.floor(random() ** 2 * 4), area: AREAS[Math.floor(random() * 4)], side: 'left',
      }))
    : []
  const profile = {
    goalDistanceM: chance(0.6) ? [5000, 10000, 21097.5, 42195][Math.floor(random() * 4)] : null,
    pastInjuries: chance(0.3) ? ['knee'] : [],
    ...(chance(0.25) ? { declaredLongestKm: Math.round(between(2, 25)), declaredLongestAt: ago(between(0, 40)) } : {}),
  }
  return { runs: chance(0.05) ? [] : runs, checkIns, profile, nowIso: NOW }
}

/**
 * The same kind of runner, with what a watch and the weather add: heart rate, climbing, sleep, how warm it felt, treadmill runs,
 * race results and a race they told us about. Hot and hilly runs are slower, so every kind of reason comes up.
 */
export function inventedRunner(random) {
  const runner = randomRunner(random)
  const chance = (p) => random() < p
  const between = (a, b) => a + random() * (b - a)
  const has = { hr: chance(0.7), weather: chance(0.75), hills: chance(0.6), sleep: chance(0.5) }
  const usualHr = between(128, 165)
  const usualFeel = between(-4, 30)
  const usualSleep = between(380, 500)
  const runs = runner.runs.map((run) => {
    const feel = usualFeel + (chance(0.25) ? between(4, 12) : between(-3, 3)) * (chance(0.2) ? -1 : 1)
    const climb = chance(0.2) ? between(8, 30) : between(0, 6)
    const easy = chance(0.15)
    const slowed = 1 + (has.weather ? Math.max(0, feel - 16) * 0.006 : 0) + (has.hills ? climb * 0.004 : 0) + (easy ? 0.08 : 0)
    const timerSec = Math.round(run.timerSec * slowed)
    const pausedSec = chance(0.15) ? Math.round(between(60, 900)) : 0
    return {
      ...run,
      sport: chance(0.05) ? 'treadmill' : 'run',
      timerSec,
      pausedSec,
      elapsedSec: timerSec + pausedSec,
      avgHr: has.hr ? Math.round(usualHr + between(-5, 5) - (easy ? 12 : 0)) : null,
      maxHr: has.hr ? Math.round(usualHr + between(12, 25)) : null,
      weather: has.weather ? weather(Math.round(feel * 10) / 10) : null,
      elevationGainM: has.hills ? Math.round((run.distanceM / 1000) * climb) : null,
      sleepMin: has.sleep ? Math.round(chance(0.15) ? between(240, 350) : usualSleep + between(-30, 30)) : null,
      officialTimeSec: run.isRace && chance(0.7) ? timerSec : null,
    }
  })
  const declaredRace = chance(0.15)
    ? { distanceM: chance(0.5) ? 5000 : 10000, timeSec: Math.round(between(1100, 3900)), date: ago(between(1, 100)) }
    : null
  return { ...runner, runs, profile: { ...runner.profile, declaredRace } }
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
