// A made-up runner for the example on the front page. Fixed data, so the example never changes.
export const SAMPLE_NOW = '2026-06-18T06:00:00.000Z'

const DAY = 86_400_000

function makeRun({ ago, km, pace, hr, feels = 15, climb = 6, stopped = 0, race5k = null }) {
  const timerSec = Math.round(km * pace)
  const splits = Array.from({ length: Math.floor(km) }, (_, index) => ({
    km: index + 1,
    sec: Math.round(pace + [4, -3, 0, 2, -5, 3, -1, 5, -4, 1][index % 10] + (index / km) * 8 - 4),
    pausedSec: stopped && index === 3 ? stopped : 0,
    avgHr: hr + Math.min(6, index),
  }))
  return {
    id: `sample-${ago}`,
    provider: 'demo',
    startAt: new Date(Date.parse(SAMPLE_NOW) - ago * DAY).toISOString(),
    utcOffsetMin: 60,
    name: null,
    sport: 'run',
    distanceM: Math.round(km * 1000),
    elapsedSec: timerSec + stopped,
    timerSec,
    pausedSec: stopped,
    pauseCount: stopped ? 1 : 0,
    elevationGainM: Math.round(km * climb),
    avgHr: hr,
    maxHr: hr + 17,
    startLat: null,
    startLon: null,
    efforts: race5k ? [{ distanceM: 5000, nonstopSec: race5k, watchSec: race5k, watchPausedSec: 0 }] : [],
    splits,
    detail: 'samples',
    weather: { tempC: feels - 1, apparentC: feels, dewPointC: 10, humidity: 60 },
    sleepMin: null,
    isRace: Boolean(race5k),
    raceDistanceM: race5k ? 5000 : null,
    officialTimeSec: race5k,
  }
}

export const sampleRuns = [
  makeRun({ ago: 1, km: 8.1, pace: 378, hr: 152, feels: 29, stopped: 96 }),
  makeRun({ ago: 4, km: 10.4, pace: 362, hr: 149, feels: 17 }),
  makeRun({ ago: 7, km: 5, pace: 330, hr: 170, feels: 14, race5k: 1652 }),
  makeRun({ ago: 9, km: 8, pace: 356, hr: 150, feels: 16 }),
  makeRun({ ago: 13, km: 7.6, pace: 353, hr: 151, feels: 15 }),
  makeRun({ ago: 17, km: 9.2, pace: 360, hr: 149, feels: 14 }),
  makeRun({ ago: 22, km: 8.3, pace: 355, hr: 150, feels: 13 }),
  makeRun({ ago: 27, km: 7.4, pace: 351, hr: 152, feels: 15 }),
  // As long as the newest long run, so that the example shows the plain 10%: a limit is held for a week after a new longest.
  makeRun({ ago: 33, km: 10.6, pace: 358, hr: 150, feels: 12 }),
  // Three earlier hot days, so "heat" in the example rests on this runner's own hot runs and not on a rule of thumb.
  makeRun({ ago: 38, km: 8, pace: 374, hr: 153, feels: 28 }),
  makeRun({ ago: 44, km: 7.8, pace: 371, hr: 152, feels: 27 }),
  makeRun({ ago: 51, km: 8.2, pace: 377, hr: 154, feels: 29 }),
]

/**
 * The same runner, moved so that the made-up "now" is the visitor's own calendar day. Every run moves by the same
 * whole number of days, so distances, paces, times of day and every figure worked out from them stay exactly as they
 * are: only the dates in the sentences change. The newest run is always yesterday, the oldest date shown is a week
 * old, and nothing is ever in the future.
 */
export function sampleFor(today = new Date()) {
  const nowMs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 6)
  const shift = nowMs - Date.parse(SAMPLE_NOW)
  return {
    runs: sampleRuns.map((run) => ({ ...run, startAt: new Date(Date.parse(run.startAt) + shift).toISOString() })),
    profile: {},
    checkIns: [],
    nowIso: new Date(nowMs).toISOString(),
  }
}

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)'
const ON_A_DAY = new RegExp(` on \\d{1,2} ${MONTH}\\b`, 'g')
const A_DAY = new RegExp(`^\\d{1,2} ${MONTH}$`)

/**
 * The same answers without their calendar days: "10.4 km on 27 Dec" becomes "10.4 km", and a figure that is only a
 * day is left out. For the front page as it is drawn when the site is built, which cannot know the visitor's day.
 * Everything else in the example is the same on every day (tests/web/sample.test.js), so this text never changes.
 */
export function undated(answer) {
  if (typeof answer === 'string') return answer.replace(ON_A_DAY, '')
  if (Array.isArray(answer)) return answer.filter((item) => !A_DAY.test(item?.value)).map(undated)
  if (answer === null || typeof answer !== 'object') return answer
  return Object.fromEntries(Object.entries(answer).map(([name, value]) => [name, undated(value)]))
}
