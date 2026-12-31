// Invented runners with years of history, for the tests that compare an answer read from a few months of runs
// with the answer every run there is would give. Nothing here is a real person's data.

const DAY_MS = 86_400_000
const AREAS = ['knee', 'calf', 'shin', 'hip', 'foot']

/** The same numbers every time, so a failure can be found again. */
const random = (seed) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const iso = (ms) => new Date(ms).toISOString()

/** One run of `km` at `pace` seconds per kilometre, with the splits and best efforts a watch file would give. */
const run = ({ id, provider = 'coros', startMs, km, pace, next, extra = {} }) => {
  const distanceM = Math.round(km * 1000)
  const timerSec = Math.round(km * pace)
  const pausedSec = next() < 0.3 ? Math.round(next() * 240) : 0
  const efforts = [1000, 5000, 10000, 21097.5]
    .filter((m) => m <= distanceM)
    .map((m) => {
      const sec = Math.round((m / 1000) * pace * (0.94 + next() * 0.05))
      return { distanceM: m, nonstopSec: sec, watchSec: sec, watchPausedSec: 0 }
    })
  return {
    provider,
    providerRunId: id,
    startAt: iso(startMs),
    utcOffsetMin: 330,
    name: 'Run',
    sport: next() < 0.06 ? 'trail' : next() < 0.05 ? 'treadmill' : 'run',
    distanceM,
    elapsedSec: timerSec + pausedSec,
    timerSec,
    pausedSec,
    pauseCount: pausedSec ? 1 : 0,
    elevationGainM: Math.round(next() * 15 * km),
    avgHr: Math.round(135 + next() * 30),
    maxHr: Math.round(168 + next() * 20),
    startLat: 12.9,
    startLon: 77.6,
    efforts,
    splits: Array.from({ length: Math.floor(km) }, (_, i) => ({
      km: i + 1, sec: Math.round(pace * (0.93 + next() * 0.14)), pausedSec: 0, avgHr: Math.round(135 + next() * 30),
    })),
    detail: 'samples',
    weather: next() < 0.8 ? { tempC: Math.round(14 + next() * 20), apparentC: Math.round(14 + next() * 24), humidity: Math.round(40 + next() * 50), dewPointC: Math.round(8 + next() * 16) } : null,
    sleepMin: next() < 0.6 ? Math.round(300 + next() * 200) : null,
    isRace: false,
    raceDistanceM: null,
    officialTimeSec: null,
    ...extra,
  }
}

/**
 * A history ending at `nowIso`.
 *  days      how far back it goes
 *  perWeek   runs a week
 *  breaks    [[from, to]] in days ago: no runs in between
 *  copies    the share of runs that a second watch recorded too
 *  pace      seconds per kilometre `daysAgo` days back, so a runner can get faster or slower over the years
 *  planted   extra runs: [{ daysAgo, km, pace, extra }]
 *  checks    the share of runs with a check-in after them
 *  pain      [{ from, to, every, area, pain }] in days ago: a spell of reports, one every `every` days
 */
export const inventRunner = (nowIso, {
  seed = 1, days = 730, perWeek = 4, breaks = [], copies = 0, pace = () => 345, planted = [], checks = 0.3, pain = [],
} = {}) => {
  const next = random(seed)
  const nowMs = Date.parse(nowIso)
  const runs = []
  const checkIns = []
  const inBreak = (daysAgo) => breaks.some(([from, to]) => daysAgo <= from && daysAgo >= to)
  for (let daysAgo = days; daysAgo >= 0; daysAgo -= 1) {
    if (next() > perWeek / 7 || inBreak(daysAgo)) continue
    // Between four in the morning and ten at night where the runner lives, never after `now`.
    const startMs = Math.min(nowMs - 3 * 3600_000, nowMs - daysAgo * DAY_MS - Math.round(next() * 18 * 3600_000))
    const km = next() < 0.15 ? 14 + next() * 12 : 4 + next() * 8
    const first = run({ id: `c${daysAgo}`, startMs, km, pace: pace(daysAgo) * (0.92 + next() * 0.2), next })
    runs.push(first)
    if (next() < copies) {
      // The second watch starts within two minutes and measures a little differently.
      runs.push({
        ...first, provider: 'polar', providerRunId: `p${daysAgo}`, startAt: iso(startMs + Math.round(next() * 110_000)),
        distanceM: first.distanceM + Math.round(next() * 40), detail: next() < 0.5 ? 'summary' : 'samples',
      })
    }
    if (next() < checks) {
      // Sometimes on the second watch's copy, which the answers must still find.
      const on = runs.at(-1).provider === 'polar' && next() < 0.5 ? runs.at(-1) : first
      const sore = next() < 0.12
      checkIns.push({
        run: `${on.provider}:${on.providerRunId}`, at: iso(Math.min(nowMs, startMs + 2 * 3600_000)), pain: sore ? 1 : 0,
        area: sore ? AREAS[Math.floor(next() * AREAS.length)] : null, side: sore ? 'left' : null, effort: 1 + Math.floor(next() * 10), note: null,
      })
    }
  }
  for (const { daysAgo, km, pace: at, extra } of planted) {
    runs.push(run({ id: `x${daysAgo}`, startMs: nowMs - daysAgo * DAY_MS - 5 * 3600_000, km, pace: at, next, extra }))
  }
  for (const spell of pain) {
    for (let daysAgo = spell.from; daysAgo >= spell.to; daysAgo -= spell.every) {
      checkIns.push({
        run: null, at: iso(nowMs - daysAgo * DAY_MS - 3600_000), pain: spell.pain ?? 2, area: spell.area ?? 'knee', side: 'right', effort: null, note: null,
      })
    }
  }
  return { runs, checkIns }
}

/** Puts an invented history into a store for `userId`. Returns the stored id of each run by "brand:id". */
export const storeRunner = async (store, userId, { runs, checkIns }) => {
  for (let from = 0; from < runs.length; from += 500) await store.upsertRuns(userId, runs.slice(from, from + 500))
  const ids = new Map((await store.listRuns(userId)).map((item) => [`${item.provider}:${item.providerRunId}`, item.id]))
  for (const { run: on, ...checkIn } of checkIns) await store.addCheckIn({ userId, runId: on ? ids.get(on) : null, ...checkIn })
  return ids
}
