import {
  ImportError, MAX_POINTS, MAX_SPEED, cleanPoints, inTimeOrder, lastDistance, usableTrack,
} from '../../../shared/import/limits.js'
import { MOST_IN_TAG, list, number, time, xmlReader } from '../../../shared/import/xml.js'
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

/** A stated distance far under what the points say is in another unit, or of a part. */
const STATED_LEAST = 0.7

const radians = (degrees) => (degrees * Math.PI) / 180

export function metresBetween(a, b) {
  const half = Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(half)))
}

/**
 * Puts the distance so far (`d`, or null where it is not known) on points in time order: { at, lat, lon, segment }.
 * A jump that nobody can run is left out, there and back, and so is the way from one segment to the next. `piece` counts the
 * stretches with no break in them, and is null for a point that is left out.
 */
export function addDistance(points) {
  let d = 0
  let piece = 0
  let last = null // the last point that counted
  let stray = null // points away from it that may turn out to be the right place: { from, to, metres, count }
  const canRun = (from, to, metres) => metres <= (MAX_SPEED * Math.max(to.at - from.at, 1000)) / 1000
  return points.map((point) => {
    if (!last || point.segment !== last.segment || point.at - last.at > LONGEST_GAP_MS) {
      last = point
      stray = null
      piece += 1
      return { ...point, d, piece }
    }
    const step = metresBetween(last, point)
    if (canRun(last, point, step)) {
      stray = null
      if (step < SMALLEST_STEP_M) return { ...point, d: null, piece }
      d += step
      last = point
      return { ...point, d, piece }
    }
    const inside = stray ? metresBetween(stray.to, point) : 0
    stray = stray && canRun(stray.to, point, inside)
      ? { to: point, metres: stray.metres + inside, count: stray.count + 1 }
      : { to: point, metres: 0, count: 1 }
    if (stray.count < NEW_PLACE) return { ...point, d: null, piece: null }
    d += stray.metres
    last = point
    stray = null
    piece += 1
    return { ...point, d, piece }
  })
}

const SMOOTH_MS = 15_000
/** Nobody who runs covers less in 15 seconds. */
const STANDING_M = 20

/**
 * The distance between the middles of each 15 seconds. Each point of a watch is some metres off, to the left and then to
 * the right, and adding up every step makes a run too long. In the middle of 15 points that is nearly gone. It cuts
 * corners, so it is rather too short than too long.
 */
export function smoothDistance(points) {
  const pieces = new Map()
  for (const point of points) {
    if (point.piece === null) continue
    if (pieces.has(point.piece)) pieces.get(point.piece).push(point)
    else pieces.set(point.piece, [point])
  }
  let metres = 0
  for (const piece of pieces.values()) {
    const middles = []
    let group = []
    const close = () => {
      const mean = (key) => group.reduce((sum, point) => sum + point[key] - group[0][key], 0) / group.length + group[0][key]
      middles.push({ at: mean('at'), lat: mean('lat'), lon: mean('lon') })
      group = []
    }
    for (const point of piece) {
      if (group.length && point.at - group[0].at >= SMOOTH_MS) close()
      group.push(point)
    }
    close()
    let length = 0
    // Somebody who stands still drifts a few metres this way and that. A middle counts once it is well away from the last that did.
    let from = middles[0]
    for (const middle of middles) {
      const step = metresBetween(from, middle)
      if (step < STANDING_M) continue
      length += step
      from = middle
    }
    // The first and the last middle lie a few seconds inside the piece.
    const inside = middles.at(-1).at - middles[0].at
    if (inside > 0) metres += length * Math.min(1.5, (piece.at(-1).at - piece[0].at) / inside)
  }
  return metres
}

/** What the file says itself: a total of the track, or a distance so far on its points, both in metres. Null for neither. */
function statedDistance(track, last) {
  const total = number(track.extensions?.TrackStatsExtension?.Distance)
  const extensions = last?.extensions
  return [total, number(extensions?.distance), number(extensions?.TrackPointExtension?.distance)].find((metres) => metres > 0) ?? null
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
  // Every step added up is the most it can be. What the file states comes first, and then the smoothed figure, never above it.
  const most = points.findLast((point) => point.d !== null).d
  const stated = statedDistance(track, list(list(track.trkseg).findLast(({ trkpt }) => list(trkpt).length)?.trkpt).at(-1))
  const smooth = smoothDistance(points)
  const isStated = stated !== null && stated >= smooth * STATED_LEAST
  const share = most > 0 ? Math.min(1, (isStated ? stated : smooth) / most) : 1
  points = points.map((point) => ({ ...point, d: point.d === null ? null : point.d * share }))
  const startMs = points[0].at
  const clean = cleanPoints(points.map(({ at, d }) => ({ t: (at - startMs) / 1000, d })))
  return {
    ...answer,
    startAt: new Date(startMs).toISOString(),
    utcOffsetMin,
    fromPoints: !isStated,
    track: usableTrack(clean, null),
    summary: { distanceM: lastDistance(clean), elapsedSec: clean.at(-1).t, timerSec: null },
  }
}

/** Every track in the file is an activity of its own. */
export function parseGpx(text) {
  const { gpx } = readXml(text, MOST_IN_TAG)
  const tracks = list(gpx?.trk).filter((track) => typeof track === 'object').slice(0, MAX_TRACKS)
  if (!tracks.length) throw new ImportError('GPX file has no track', 'no-activity')
  const creator = String(gpx['@creator'] ?? '')
  return tracks.map((track) => readTrack(track, creator))
}
