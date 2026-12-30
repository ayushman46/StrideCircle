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

/**
 * Turns raw samples ({ t, d, alt, hr }) into Track points: time always moves forward and impossible
 * values become null. Bad distances are left for buildRunFacts, which handles GPS errors itself.
 */
export function cleanPoints(raw) {
  const points = []
  let lastT = -Infinity
  for (const point of raw) {
    const t = finite(point.t)
    if (t === null || t < 0 || t < lastT) continue
    const distance = finite(point.d)
    const d = distance !== null && distance >= 0 ? distance : null
    const alt = finite(point.alt)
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
  return points
}

/** Last distance reading, or null when nothing was measured. */
export const lastDistance = (points) => points.findLast((point) => point.d !== null)?.d ?? null

/** A track is only useful with at least two distance readings and some movement. */
export const usableTrack = (points, pauses) =>
  points.filter((point) => point.d !== null).length >= 2 && lastDistance(points) > 0 ? { points, pauses } : null
