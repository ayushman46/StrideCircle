import { makeFit } from '../../providers/helpers.js'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR

/** A Wednesday morning. The site and the browser both start here, so no test depends on today's date. */
export const START = Date.parse('2026-11-18T09:00:00Z')

const files = new Map()

/** Made once per worker: writing a FIT file is slow next to everything else here. */
export function fitFile(run) {
  const key = JSON.stringify(run)
  if (!files.has(key)) {
    const { startAt, km, speed, hr = 150, pauses = [], sport, offsetMin = 60 } = run
    const paused = pauses.reduce((sum, [from, to]) => sum + to - from, 0)
    files.set(key, makeFit({
      start: startAt, seconds: Math.round((km * 1000) / speed) + paused, speed, hr, pauses, offsetMin, sport,
      lat: 40.4, lon: -3.7,
    }))
  }
  return files.get(key)
}

/** `hour` is in UTC. Runner and browser are an hour ahead of it. */
export const run = (daysAgo, km, speed, extra = {}, { from = START, hour = '06:30' } = {}) => {
  const startAt = `${new Date(from - daysAgo * DAY).toISOString().slice(0, 10)}T${hour}:00Z`
  // COROS ids are longer than a JavaScript number can hold.
  return { id: `4761${startAt.replace(/\D/g, '')}`, name: 'Outdoor Run', type: 100, startAt, km, speed, ...extra }
}

/**
 * An invented runner. Longest recent run 12 km, so the limit is 13.2 km. The newest run is slow and hot.
 * The 10 km has a 90 second stop, so the watch flatters it.
 */
export const inventedRuns = () => [
  run(2, 8, 2.6, { hot: true }),
  run(4, 25, 7, { name: 'Road Bike', type: 200, sport: 2 }),
  run(5, 8.1, 3),
  run(8, 12, 2.9),
  run(12, 8, 3),
  run(15, 10.1, 3, { pauses: [[1700, 1790]] }),
  run(19, 7.5, 3),
  run(22, 5, 3.6, { hr: 168 }),
  run(26, 8, 2.95),
  run(33, 8.2, 3),
  run(40, 7.8, 2.95),
  run(55, 8, 2.9),
]
