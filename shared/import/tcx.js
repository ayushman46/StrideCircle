import {
  ImportError, SHORTEST_RUN_M, cleanPoints, inTimeOrder, lastDistance, positive, rideStart, roundPosition, usableTrack,
} from './limits.js'
import { list, number, offsetIn, time, xmlReader, MOST_IN_TAG } from './xml.js'

const readXml = xmlReader('TCX', ['MultiSportSession', 'NextSport', 'Activity', 'Lap', 'Track', 'Trackpoint'])

const lapSum = (laps, key) => positive(laps.reduce((total, lap) => total + (number(lap?.[key]) ?? 0), 0))
const isRunning = (activity) => /^running$/i.test(activity?.['@Sport'] ?? '')
/** A TCX file can say Running, Biking or Other. "Other" names no sport, and neither does nothing at all. */
const isNamed = (activity) => !/^(other)?$/i.test((activity?.['@Sport'] ?? '').trim())

/** Every activity in the file, including the parts of a multisport session. */
function activitiesOf(root) {
  const { Activity, MultiSportSession } = root?.TrainingCenterDatabase?.Activities ?? {}
  const parts = list(MultiSportSession).flatMap((session) => [session?.FirstSport, ...list(session?.NextSport)])
  return [...list(Activity), ...parts.flatMap((part) => list(part?.Activity))]
}

/** Every activity in the file, the running ones first and of those the longest first. */
function readActivities(input, mostInTag) {
  const activities = activitiesOf(readXml(input, mostInTag))
  if (!activities.length) throw new ImportError('TCX file has no activity', 'no-activity')
  const length = (activity) => lapSum(list(activity.Lap), 'DistanceMeters') ?? 0
  return [
    ...activities.filter(isRunning).sort((a, b) => length(b) - length(a)),
    ...activities.filter((activity) => !isRunning(activity)),
  ]
}

/** TCX only knows Running, Biking and Other. The brand's own sport name decides trail and treadmill. */
export const parseTcx = (input) => readActivity(readActivities(input)[0])

/**
 * Every running activity as a run of its own, for the website, which adds up what was run: one file can hold a whole
 * week. Never empty: without a run it is those with no sport named, or else the first activity. `sportStated` tells them apart.
 * A time with an offset in it is the runner's own clock.
 */
export function parseTcxActivities(input) {
  const all = readActivities(input, MOST_IN_TAG)
  const running = all.filter(isRunning)
  const unnamed = all.filter((activity) => !isNamed(activity))
  return (running.length ? running : unnamed.length ? unnamed : all.slice(0, 1)).map((activity) => ({
    ...readActivity(activity),
    utcOffsetMin: offsetIn(activity.Id) ?? offsetIn(list(activity.Lap)[0]?.['@StartTime']),
    sportStated: isNamed(activity),
  }))
}

function readActivity(activity) {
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
  if (startMs === null) throw new ImportError('TCX file has no start time', 'no-time')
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
