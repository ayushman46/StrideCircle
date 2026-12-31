import { XMLParser } from 'fast-xml-parser'
import {
  ImportError, MAX_FILE_BYTES, SHORTEST_RUN_M, cleanPoints, inTimeOrder, lastDistance, positive, rideStart, roundPosition,
  usableTrack,
} from './limits.js'

const LISTS = new Set(['MultiSportSession', 'NextSport', 'Activity', 'Lap', 'Track', 'Trackpoint'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  htmlEntities: false,
  maxNestedTags: 40,
  isArray: (name) => LISTS.has(name),
})

const list = (value) => (Array.isArray(value) ? value : [])
const number = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
const time = (value) => {
  if (typeof value !== 'string') return null
  // The schema allows a time without a zone. TCX means UTC then, and not the zone this server happens to be in.
  const parsed = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value}Z`)
  return Number.isFinite(parsed) ? parsed : null
}
const lapSum = (laps, key) => positive(laps.reduce((total, lap) => total + (number(lap?.[key]) ?? 0), 0))
const isRunning = (activity) => /^running$/i.test(activity?.['@Sport'] ?? '')

/** Every activity in the file, including the parts of a multisport session. */
function activitiesOf(root) {
  const { Activity, MultiSportSession } = root?.TrainingCenterDatabase?.Activities ?? {}
  const parts = list(MultiSportSession).flatMap((session) => [session?.FirstSport, ...list(session?.NextSport)])
  return [...list(Activity), ...parts.flatMap((part) => list(part?.Activity))]
}

/** TCX only knows Running, Biking and Other. The brand's own sport name decides trail and treadmill. */
export function parseTcx(input) {
  if (typeof input !== 'string') throw new ImportError('Not a TCX file')
  if (Buffer.byteLength(input) > MAX_FILE_BYTES) throw new ImportError('File is too large')
  // TCX never needs a DOCTYPE. Refusing it removes entity expansion as an attack.
  if (/<!(DOCTYPE|ENTITY)/i.test(input)) throw new ImportError('TCX file has a DOCTYPE, which is not allowed')
  let root
  try {
    root = parser.parse(input, true)
  } catch {
    throw new ImportError('TCX file is damaged')
  }
  const activities = activitiesOf(root)
  const running = activities.filter(isRunning)
    .sort((a, b) => (lapSum(list(b.Lap), 'DistanceMeters') ?? 0) - (lapSum(list(a.Lap), 'DistanceMeters') ?? 0))
  const activity = running[0] ?? activities[0]
  if (!activity) throw new ImportError('TCX file has no activity')

  const laps = list(activity.Lap).sort((a, b) => (time(a?.['@StartTime']) ?? 0) - (time(b?.['@StartTime']) ?? 0))
  let rows = []
  let offset = 0
  let lastD = 0
  let position = null
  for (const lap of laps) {
    let firstOfLap = true
    for (const track of list(lap?.Track)) {
      for (const point of list(track?.Trackpoint)) {
        const at = time(point?.Time)
        if (at === null) continue
        const lat = number(point.Position?.LatitudeDegrees)
        const lon = number(point.Position?.LongitudeDegrees)
        if (!position && lat !== null && lon !== null) position = { lat, lon }
        const distance = number(point.DistanceMeters)
        if (distance !== null) {
          // A few exporters restart the distance at every lap.
          if (firstOfLap && lastD > 50 && distance + offset < lastD - 50) offset = lastD
          firstOfLap = false
          lastD = Math.max(lastD, distance + offset)
        }
        rows.push({
          at,
          d: distance === null ? null : distance + offset,
          alt: number(point.AltitudeMeters),
          hr: number(point.HeartRateBpm?.Value ?? point.HeartRateBpm),
          // Polar writes the steps in the point itself, Garmin in an extension.
          cad: number(point.Cadence) ?? number(point.Extensions?.TPX?.RunCadence),
        })
      }
    }
  }
  rows = inTimeOrder(rows, (row) => row.at)
  // The run ends where a ride begins. The totals of the laps then describe something else, so none of them is used.
  const ride = rideStart(rows)
  const rode = ride !== -1
  if (rode) rows = rows.slice(0, ride)

  const startMs = time(laps[0]?.['@StartTime']) ?? time(activity.Id) ?? rows[0]?.at ?? null
  if (startMs === null) throw new ImportError('TCX file has no start time')
  const measured = rows.filter((row) => row.d !== null)
  const originMs = measured.length && (measured[0].at < startMs || measured[0].at - startMs > 60_000)
    ? measured[0].at
    : startMs
  const raw = rows.map((row) => ({ t: (row.at - originMs) / 1000, d: row.d, alt: row.alt, hr: row.hr }))
  if (raw.length && raw[0].t > 0) raw.unshift({ t: 0, d: 0, alt: raw[0].alt, hr: null })
  const points = cleanPoints(raw)

  const sum = (key) => (rode ? null : lapSum(laps, key))
  const onFoot = !rode || lastDistance(points) >= SHORTEST_RUN_M
  const heartRates = rows.map((row) => positive(row.hr)).filter((hr) => hr !== null)
  const maxHr = heartRates.reduce((max, hr) => Math.max(max, hr), 0)
  const lastMs = rows.at(-1)?.at
  return {
    startAt: new Date(originMs).toISOString(),
    utcOffsetMin: null,
    sport: isRunning(activity) ? 'run' : null,
    track: onFoot ? usableTrack(points, null) : null,
    summary: {
      distanceM: onFoot ? sum('DistanceMeters') ?? lastDistance(points) : null,
      elapsedSec: lastMs === undefined ? sum('TotalTimeSeconds') : positive((lastMs - originMs) / 1000),
      timerSec: sum('TotalTimeSeconds'),
      elevationGainM: null,
      avgHr: heartRates.length ? heartRates.reduce((total, hr) => total + hr, 0) / heartRates.length : null,
      maxHr: maxHr || null,
      ...roundPosition(position?.lat, position?.lon),
    },
  }
}
