import { buildRunFacts, raceRange } from './engine/index.js'

// An invented runner for people who want to look around before linking a watch. Same input time, same output.

const DAY_MS = 86400000

/** Small seeded random number generator (mulberry32). */
function seeded(seed) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The ordinary weeks, newest first: days ago, distance in km, pace in s per km, average heart rate.
 * Anything unusual about a run is spelled out next to it.
 */
const SCHEDULE = [
  { ago: 1, km: 6.1, pace: 383, hr: 157, name: 'Hot evening run', weather: [29, 31, 21, 64], sleepMin: 318 },
  { ago: 3, km: 5.4, pace: 346, hr: 149 },
  { ago: 6, km: 9.2, pace: 362, hr: 151, name: 'Long run' },
  { ago: 8, km: 6.0, pace: 349, hr: 150 },
  { ago: 10, km: 6.6, pace: 352, hr: 149 },
  { ago: 13, km: 8.8, pace: 364, hr: 150, name: 'Long run' },
  { ago: 15, km: 5.2, pace: 344, hr: 150 },
  { ago: 17, km: 7.1, pace: 374, hr: 156, name: 'Hilly run', hills: 14 },
  { ago: 20, km: 8.4, pace: 361, hr: 150, name: 'Long run' },
  { ago: 23, km: 5.02, pace: 305, hr: 171, name: '5 km race', race: true },
  { ago: 25, km: 4.8, pace: 356, hr: 145 },
  { ago: 27, km: 8.6, pace: 363, hr: 150, name: 'Long run' },
  { ago: 29, km: 6.2, pace: 350, hr: 150 },
  { ago: 31, km: 5.6, pace: 348, hr: 149 },
  { ago: 34, km: 8.1, pace: 366, hr: 151, name: 'Long run' },
  { ago: 36, km: 5.03, pace: 262, hr: 166, name: 'Fast 5 km with breaks', breaksSec: [150, 175, 132] },
  { ago: 38, km: 6.0, pace: 353, hr: 149 },
  { ago: 41, km: 7.8, pace: 367, hr: 151, name: 'Long run' },
  { ago: 43, km: 5.8, pace: 376, hr: 156, weather: [26, 28, 19, 66] },
  { ago: 45, km: 5.5, pace: 351, hr: 150 },
  { ago: 48, km: 7.4, pace: 368, hr: 151, name: 'Long run' },
  { ago: 50, km: 5.1, pace: 312, hr: 165, name: 'Brisk run' },
  { ago: 52, km: 6.3, pace: 379, hr: 157, weather: [27, 29, 20, 65] },
  { ago: 55, km: 7.2, pace: 370, hr: 152, name: 'Long run' },
  { ago: 57, km: 5.7, pace: 354, hr: 150 },
  { ago: 60, km: 5.3, pace: 352, hr: 150 },
  { ago: 62, km: 7.0, pace: 371, hr: 151, name: 'Long run' },
  { ago: 64, km: 5.9, pace: 381, hr: 157, weather: [28, 30, 20, 62] },
  { ago: 67, km: 5.4, pace: 356, hr: 151 },
  { ago: 69, km: 6.8, pace: 372, hr: 152, name: 'Long run' },
  { ago: 71, km: 5.0, pace: 355, hr: 150 },
  { ago: 74, km: 5.2, pace: 357, hr: 151 },
  { ago: 76, km: 6.5, pace: 373, hr: 152, name: 'Long run' },
  { ago: 78, km: 4.9, pace: 358, hr: 151 },
  { ago: 81, km: 5.1, pace: 359, hr: 151 },
  { ago: 83, km: 6.2, pace: 374, hr: 153, name: 'Long run' },
  { ago: 85, km: 4.6, pace: 360, hr: 152 },
  { ago: 88, km: 4.8, pace: 361, hr: 152 },
  { ago: 90, km: 6.0, pace: 376, hr: 153, name: 'Long run' },
  { ago: 92, km: 4.4, pace: 362, hr: 152 },
  { ago: 95, km: 4.5, pace: 363, hr: 153 },
  { ago: 97, km: 5.6, pace: 377, hr: 153, name: 'Long run' },
]

const STEP_SEC = 3

/** A recording for one run: steady pace with small changes, a gentle rise in heart rate, optional hills and breaks. */
function makeTrack({ km, pace, hr, hills = 3, breaksSec = [] }, random) {
  const totalM = km * 1000
  const speed = 1000 / pace
  const wave = random() * Math.PI * 2
  const chunkM = totalM / (breaksSec.length + 1)
  const points = []
  const pauses = []
  let t = 0
  let d = 0
  let done = 0

  const push = () => {
    const share = d / totalM
    const beat = hr - 9 * Math.exp(-t / 150) + 5 * (share - 0.45) + (random() - 0.5) * 3
    const alt = 40 + hills * 2.4 * Math.sin((d / 1000) * Math.PI + wave) + (random() - 0.5) * 0.4
    points.push({ t, d: Math.round(d * 10) / 10, alt: Math.round(alt * 10) / 10, hr: Math.round(beat) })
  }

  push()
  while (d < totalM - 1e-6) {
    const pushOn = 1 + 0.03 * Math.sin(d / 700 + wave) + (random() - 0.5) * 0.04
    d = Math.min(totalM, d + speed * pushOn * STEP_SEC)
    t += STEP_SEC
    push()
    if (done < breaksSec.length && d >= chunkM * (done + 1)) {
      pauses.push({ startSec: t, endSec: t + breaksSec[done] })
      t += breaksSec[done]
      done++
      push()
    }
  }
  return { points, pauses }
}

export function buildDemoRunner(nowIso) {
  const nowMs = Date.parse(nowIso)
  if (!Number.isFinite(nowMs)) throw new TypeError('buildDemoRunner needs an ISO time')
  const random = seeded(20260)
  const today = Math.floor(nowMs / DAY_MS) * DAY_MS
  const dayMs = (ago) => today - ago * DAY_MS
  const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10)

  const nights = new Map()
  for (let ago = 98; ago >= 0; ago--) nights.set(dateOf(dayMs(ago)), 425 + Math.round((random() - 0.5) * 70))

  const runs = []
  const oldestFirst = [...SCHEDULE].reverse()
  oldestFirst.forEach((plan, index) => {
    const isHot = Boolean(plan.weather)
    const startMs = dayMs(plan.ago) + (isHot ? 17.5 : 6.5) * 3600000 + Math.round(random() * 1500) * 1000
    const date = dateOf(startMs)
    if (plan.sleepMin) nights.set(date, plan.sleepMin)
    const tempC = 13 + Math.round(random() * 5)
    const [temp, feels, dew, humidity] = plan.weather ?? [tempC, tempC - 1, tempC - 6, 60 + Math.round(random() * 15)]
    const facts = buildRunFacts(makeTrack(plan, random))
    runs.push({
      provider: 'demo',
      providerRunId: `demo-${index + 1}`,
      startAt: new Date(startMs).toISOString(),
      utcOffsetMin: 0,
      name: plan.name ?? 'Morning run',
      sport: 'run',
      ...facts,
      startLat: null,
      startLon: null,
      weather: { tempC: temp, apparentC: feels, dewPointC: dew, humidity },
      sleepMin: nights.get(date),
      isRace: Boolean(plan.race),
      raceDistanceM: plan.race ? 5000 : null,
      officialTimeSec: plan.race ? facts.elapsedSec + 4 : null,
    })
  })

  const byAgo = new Map(oldestFirst.map((plan, index) => [plan.ago, runs[index]]))
  const checkIn = (ago, fields) => {
    const run = byAgo.get(ago)
    return {
      providerRunId: run.providerRunId,
      at: new Date(Date.parse(run.startAt) + (run.elapsedSec + 1800) * 1000).toISOString(),
      pain: 0,
      area: null,
      side: null,
      effort: null,
      note: null,
      ...fields,
    }
  }
  const checkIns = [
    checkIn(36, { effort: 8 }),
    checkIn(27, { pain: 1, area: 'calf', side: 'left', effort: 4, note: 'A bit tight afterwards' }),
    checkIn(23, { effort: 9 }),
    checkIn(17, { pain: 1, area: 'calf', side: 'left', effort: 6 }),
    checkIn(13, { effort: 5 }),
    checkIn(8, { effort: 4 }),
    checkIn(6, { effort: 5 }),
    checkIn(3, { effort: 4 }),
  ]

  const profile = {
    declaredLongestKm: null,
    declaredLongestAt: null,
    declaredRace: null,
    pastInjuries: ['calf'],
    goalDistanceM: 10000,
    planWanted: true,
  }

  // The estimate this runner would have seen two days before the race, from the runs known then.
  const race = byAgo.get(23)
  const madeAt = new Date(Date.parse(race.startAt) - 2 * DAY_MS).toISOString()
  const estimate = raceRange({ runs, profile, distanceM: 5000, nowIso: madeAt })
  const predictions = [
    {
      distanceM: 5000,
      madeAt,
      lowSec: estimate.lowSec,
      midSec: estimate.midSec,
      highSec: estimate.highSec,
      confidence: estimate.confidence,
      reconstructed: false,
    },
  ]

  const sleep = [...nights].map(([date, minutes]) => ({ date, minutes }))
  return { displayName: 'Sample runner', profile, runs, sleep, checkIns, predictions }
}
