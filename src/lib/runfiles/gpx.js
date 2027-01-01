import {
  ImportError, MAX_POINTS, MAX_SPEED, cleanPoints, inTimeOrder, lastDistance, usableTrack,
} from '../../../shared/import/limits.js'
import { list, number, time, xmlReader } from '../../../shared/import/xml.js'
import { isRunning } from './sport.js'

const readXml = xmlReader('GPX', ['trk', 'trkseg', 'trkpt'])

const MAX_TRACKS = 1000
const EARTH_M = 6_371_008.8
/** GPS wanders around someone standing at a traffic light. Movement counts once it has gone this far. */
const SMALLEST_STEP_M = 3
/** Nothing for longer than this and the watch was paused. What the runner did in between is not in the file. */
const LONGEST_GAP_MS = 5 * 60_000
/** So many points in a row that fit each other, but not the one before them: the signal found its place again. */
const NEW_PLACE = 5

const radians = (degrees) => (degrees * Math.PI) / 180

export function metresBetween(a, b) {
  const half = Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(half)))
}

/**
 * Puts the distance so far (`d`, or null where it is not known) on points in time order: { at, lat, lon, segment }.
 * A jump that nobody can run is left out, there and back, and so is the way from one segment to the next.
 */
export function addDistance(points) {
  let d = 0
  let last = null // the last point that counted
  let stray = null // points away from it that may turn out to be the right place: { from, to, metres, count }
  const canRun = (from, to, metres) => metres <= (MAX_SPEED * Math.max(to.at - from.at, 1000)) / 1000
  return points.map((point) => {
    if (!last || point.segment !== last.segment || point.at - last.at > LONGEST_GAP_MS) {
      last = point
      stray = null
      return { ...point, d }
    }
    const step = metresBetween(last, point)
    if (canRun(last, point, step)) {
      stray = null
      if (step < SMALLEST_STEP_M) return { ...point, d: null }
      d += step
      last = point
      return { ...point, d }
    }
    const inside = stray ? metresBetween(stray.to, point) : 0
    stray = stray && canRun(stray.to, point, inside)
      ? { to: point, metres: stray.metres + inside, count: stray.count + 1 }
      : { to: point, metres: 0, count: 1 }
    if (stray.count < NEW_PLACE) return { ...point, d: null }
    d += stray.metres
    last = point
    stray = null
    return { ...point, d }
  })
}

/** "2026-12-20T07:00:00+01:00" says the runner's own clock. A time in Z says nothing about it. */
function offsetIn(value) {
  const m = /T.*([+-])(\d\d):?(\d\d)$/.exec(value)
  if (!m) return null
  const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
  return minutes !== 0 && minutes >= -720 && minutes <= 840 ? minutes : null
}

/** One site writes the sport as a number of its own. 9 is a run there. */
const sportOf = (track, creator) => {
  const type = typeof track.type === 'string' ? track.type.trim() : ''
  return type === '9' && /^strava/i.test(creator) ? 'run' : type
}

function readTrack(track, creator) {
  const named = sportOf(track, creator)
  const answer = { sport: isRunning(named) ? 'run' : null, sportStated: named !== '' }
  if (!answer.sport) return answer
  let points = []
  let utcOffsetMin = null
  for (const [segment, { trkpt }] of list(track.trkseg).entries()) {
    for (const point of list(trkpt)) {
      const at = time(point?.time)
      const lat = number(point?.['@lat'])
      const lon = number(point?.['@lon'])
      // 0, 0 is in the sea off Africa. It is what a watch writes before it knows where it is.
      if (at === null || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue
      if (points.length >= MAX_POINTS) throw new ImportError('File has too many points', 'too-many')
      if (!points.length) utcOffsetMin = offsetIn(point.time)
      points.push({ at, lat, lon, segment })
    }
  }
  points = addDistance(inTimeOrder(points, (point) => point.at))
  if (points.length < 2) throw new ImportError('GPX track has no times', 'no-time')
  const startMs = points[0].at
  const clean = cleanPoints(points.map(({ at, d }) => ({ t: (at - startMs) / 1000, d })))
  return {
    ...answer,
    startAt: new Date(startMs).toISOString(),
    utcOffsetMin,
    track: usableTrack(clean, null),
    summary: { distanceM: lastDistance(clean), elapsedSec: clean.at(-1).t, timerSec: null },
  }
}

/** Every track in the file is an activity of its own. */
export function parseGpx(text) {
  const { gpx } = readXml(text)
  const tracks = list(gpx?.trk).filter((track) => typeof track === 'object').slice(0, MAX_TRACKS)
  if (!tracks.length) throw new ImportError('GPX file has no track', 'no-activity')
  const creator = String(gpx['@creator'] ?? '')
  return tracks.map((track) => readTrack(track, creator))
}
