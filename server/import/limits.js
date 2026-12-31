import { gunzipSync } from 'node:zlib'

export const MAX_FILE_BYTES = 15 * 1024 * 1024
export const MAX_POINTS = 400_000

export class ImportError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ImportError'
  }
}

export function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input
  if (input instanceof ArrayBuffer) return Buffer.from(input)
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (typeof input === 'string') return Buffer.from(input, 'utf8')
  throw new ImportError('Not a file')
}

/** Unpacks gzip when the bytes are gzip. The output limit is what stops a zip bomb. */
export function gunzipIfNeeded(input) {
  const buffer = toBuffer(input)
  if (buffer.length > MAX_FILE_BYTES) throw new ImportError('File is too large')
  if (buffer[0] !== 0x1f || buffer[1] !== 0x8b) return buffer
  try {
    return gunzipSync(buffer, { maxOutputLength: MAX_FILE_BYTES })
  } catch {
    throw new ImportError('File could not be unpacked')
  }
}

export const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
export const positive = (value) => (finite(value) !== null && value > 0 ? value : null)

/** About 11 km. Exact coordinates never leave the file parsers. */
export function roundPosition(lat, lon) {
  const valid = finite(lat) !== null && finite(lon) !== null &&
    Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)
  if (!valid) return { startLat: null, startLon: null }
  const round = (value) => Math.round(value * 10) / 10 + 0
  return { startLat: round(lat), startLon: round(lon) }
}

const STRAY_GAP_MS = 6 * 3_600_000
const MAX_STRAYS = 3

/**
 * Drops the items whose time (in ms) does not fit the others. A watch that sets its clock while recording can
 * write a time far in the future or the past. The longest run of times that never goes back is kept, so one
 * wrong time costs one item. Up to 3 items hours away from the rest are dropped at either end.
 */
export function inTimeOrder(items, timeOf) {
  const times = items.map(timeOf)
  let kept = items.map((_, i) => i)
  if (times.some((time, i) => i > 0 && time < times[i - 1])) {
    const ends = [] // ends[k]: the item with the earliest time that ends an ordered run of k + 1 items
    const before = [] // the item before each one in its best run
    times.forEach((time, i) => {
      let lo = 0
      let hi = ends.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (times[ends[mid]] <= time) lo = mid + 1
        else hi = mid
      }
      before.push(lo > 0 ? ends[lo - 1] : -1)
      ends[lo] = i
    })
    kept = []
    for (let i = ends.at(-1) ?? -1; i !== -1; i = before[i]) kept.push(i)
    kept.reverse()
  }
  let from = 0
  let to = kept.length
  if (kept.length > MAX_STRAYS * 2) {
    for (let i = 1; i <= MAX_STRAYS; i += 1) {
      if (times[kept[i]] - times[kept[i - 1]] > STRAY_GAP_MS) from = i
      if (times[kept.at(-i)] - times[kept.at(-i - 1)] > STRAY_GAP_MS) to = kept.length - i
    }
  }
  return kept.slice(from, to).map((i) => items[i])
}

const NO_STEPS = 20 // strides a minute. A slow walk is 45 or more, whether the watch counts one foot or both.
const RIDE_SPEED = 5 // m/s, 3:20 per km
const RIDE_MS = 60_000
const MAX_STEP_MS = 10_000
export const SHORTEST_RUN_M = 200

/**
 * Where a ride begins: the index of the first item of a stretch without steps that holds a minute or more at a speed
 * nobody reaches without steps. A car ride home left on the watch would otherwise be a record. -1 when there is no such
 * stretch, or when the file never counted a step, which says nothing either way.
 * `rows` are in time order: { at, d, cad }, `at` in ms and `cad` in strides a minute or null.
 */
export function rideStart(rows) {
  if (!rows.some((row) => row.cad > NO_STEPS)) return -1
  let from = -1
  let fastMs = 0
  let last = null
  for (const [i, row] of rows.entries()) {
    if (row.cad > NO_STEPS) from = -1
    else if (from === -1 && row.cad !== null) [from, fastMs, last] = [i, 0, null]
    if (from === -1 || row.d === null) continue
    const stepMs = last ? row.at - last.at : 0
    if (stepMs > 0 && stepMs <= MAX_STEP_MS && (row.d - last.d) / stepMs >= RIDE_SPEED / 1000) fastMs += stepMs
    if (fastMs >= RIDE_MS) return from
    last = row
  }
  return -1
}

// More than any recording of a run on foot can hold. One absurd reading must not become a million kilometre splits.
export const MAX_DISTANCE_M = 1_000_000
export const MAX_SEC = 30 * 86_400
export const MAX_SPEED = 12.5 // m/s. Nobody has run faster, over any distance.
const MAX_START_M = 200
const MIN_ALT_M = -500 // the shore of the Dead Sea is at -430 m
const MAX_ALT_M = 9000
const START_SPEED = 8 // m/s. Up to here a late first reading is taken as running since the start.

/**
 * Turns raw samples ({ t, d, alt, hr }) into Track points: time always moves forward and impossible
 * values become null. Bad distances are left for buildRunFacts, which handles GPS errors itself.
 */
export function cleanPoints(raw) {
  const points = []
  let lastT = -Infinity
  for (const point of raw) {
    const t = finite(point.t)
    if (t === null || t < 0 || t < lastT || t > MAX_SEC) continue
    const distance = finite(point.d)
    const d = distance !== null && distance >= 0 && distance <= MAX_DISTANCE_M ? distance : null
    const height = finite(point.alt)
    const alt = height !== null && height >= MIN_ALT_M && height <= MAX_ALT_M ? height : null
    const heart = positive(point.hr)
    const hr = heart !== null && heart < 260 ? heart : null
    if (t === lastT) {
      // Some files spread one second over two records, such as heart rate in one and distance in the other.
      const last = points.at(-1)
      last.d ??= d
      last.alt ??= alt
      last.hr ??= hr
      continue
    }
    lastT = t
    points.push({ t, d, alt, hr })
    if (points.length > MAX_POINTS) throw new ImportError('File has too many points')
  }
  // A recording can begin in the middle of a count, as the second half of a longer one does. What came before is
  // not in it, and nobody covers that much ground before the first reading.
  const first = points.find((point) => point.d > 0)
  if (first && first.d > Math.max(MAX_START_M, first.t * START_SPEED)) {
    const before = first.d
    for (const point of points) if (point.d > 0) point.d = point.d >= before ? point.d - before : null
  }
  return points
}

/** Last distance reading, or null when nothing was measured. */
export const lastDistance = (points) => points.findLast((point) => point.d !== null)?.d ?? null

/** A track is only useful with at least two distance readings and some movement. */
export const usableTrack = (points, pauses) =>
  points.filter((point) => point.d !== null).length >= 2 && lastDistance(points) > 0 ? { points, pauses } : null
