import FitParser from 'fit-file-parser'
import {
  ImportError, MAX_FILE_BYTES, MAX_POINTS, SHORTEST_RUN_M, cleanPoints, finite, inTimeOrder, lastDistance, positive, rideStart,
  roundPosition, toBytes, usableTrack,
} from './limits.js'

// Names as decoded by fit-file-parser from the FIT profile. 'backcountry' is how Polar
// marks cross-country and off-road runs (AccessLink docs, appendix "FIT sport mappings").
const TREADMILL = new Set(['treadmill', 'indoor_running', 'virtual_activity'])
const TRAIL = new Set(['trail', 'backcountry', 'mountain'])
const NOT_A_RUN = new Set(['indoor_wheelchair_run', 'run_to_bike_transition', 'bike_to_run_transition', 'swim_run'])

export function fitSport(sport, subSport) {
  if (sport !== 'running' || NOT_A_RUN.has(subSport)) return null
  if (TREADMILL.has(subSport)) return 'treadmill'
  return TRAIL.has(subSport) ? 'trail' : 'run'
}

const FIELD_DESCRIPTION = 206
const UNKNOWN_MESSAGE = 0xff00 // free for manufacturers, so the parser skips it
const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01,
  0x8801, 0x4400,
]

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function crc16(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc = (crc >> 4) ^ CRC_TABLE[crc & 0xf] ^ CRC_TABLE[byte & 0xf]
    crc = (crc >> 4) ^ CRC_TABLE[crc & 0xf] ^ CRC_TABLE[byte >> 4]
  }
  return crc
}

/**
 * Hides the names of developer fields from the parser. Any watch app may add fields under any name, and the
 * parser would let one called "distance" replace the watch's own distance. Without a name it is skipped.
 */
function hideDeveloperFields(bytes, definitions, end) {
  // A file that was damaged on the way must stay damaged, or its new checksum would hide that.
  if (!definitions.length || end + 2 > bytes.length || crc16(bytes.subarray(0, end)) !== viewOf(bytes).getUint16(end, true)) return bytes
  const copy = new Uint8Array(bytes)
  const view = viewOf(copy)
  for (const at of definitions) {
    view.setUint16(at + 3, UNKNOWN_MESSAGE, copy[at + 2] !== 1)
  }
  view.setUint16(end, crc16(copy.subarray(0, end)), true)
  return copy
}

/**
 * Walks the FIT framing before decoding, so a small file cannot expand into millions of objects.
 * Returns the bytes to decode.
 */
function checkMessages(bytes) {
  if (bytes.length > MAX_FILE_BYTES) throw new ImportError('Not a usable FIT file', 'too-large')
  if (bytes.length < 14) throw new ImportError('Not a usable FIT file')
  const view = viewOf(bytes)
  const header = bytes[0]
  const end = header + view.getUint32(4, true)
  if (end > bytes.length) throw new ImportError('FIT file is cut short')
  const sizes = new Map()
  const descriptions = []
  let at = header
  let count = 0
  while (at < end) {
    const head = bytes[at]
    const compressed = (head & 0x80) !== 0
    if (!compressed && (head & 0x40)) {
      const fields = bytes[at + 5]
      let size = 0
      let next = at + 6
      for (let i = 0; i < fields; i += 1, next += 3) size += bytes[next + 1] ?? 0
      if (head & 0x20) {
        const developerFields = bytes[next]
        next += 1
        for (let i = 0; i < developerFields; i += 1, next += 3) size += bytes[next + 1] ?? 0
      }
      sizes.set(head & 0x0f, size)
      const number = view.getUint16(at + 3, bytes[at + 2] !== 1)
      if (number === FIELD_DESCRIPTION) descriptions.push(at)
      at = next
    } else {
      const size = sizes.get(compressed ? (head >> 5) & 0x03 : head & 0x0f)
      if (size === undefined) throw new ImportError('FIT file is damaged')
      at += 1 + size
    }
    count += 1
    if (count > MAX_POINTS * 2) throw new ImportError('FIT file has too many messages', 'too-many')
  }
  return hideDeveloperFields(bytes, descriptions, end)
}

function decode(bytes) {
  let decoded = null
  let problem = null
  // force: false makes the parser check both checksums, so damaged files are refused.
  new FitParser({ force: false, mode: 'list' }).parse(bytes, (error, data) => {
    problem = error
    decoded = data
  })
  if (problem || !decoded) throw new ImportError('FIT file is damaged')
  return decoded
}

const ms = (value) => {
  const time = value instanceof Date ? value.getTime() : NaN
  return Number.isFinite(time) ? time : null
}

function utcOffset(activity) {
  const utc = ms(activity?.timestamp)
  const local = ms(activity?.local_timestamp)
  if (utc === null || local === null) return null
  const minutes = Math.round((local - utc) / 60_000 / 15) * 15
  return Math.abs(minutes) <= 14 * 60 ? minutes : null
}

const MIN_CLOCK_ERROR_MS = 30_000
const CLOCK_TOLERANCE_MS = 10_000
const MIN_SIDE = 4
const MAX_LEGS = 20
const MAX_STILL_M = 20 // GPS wanders this far around someone standing

/**
 * Undoes a clock that was set while the watch was recording. The session total comes from the watch's
 * stopwatch, which such a change does not touch. So when one step in the timestamps explains the whole
 * difference from that total, the clock moved and the runner did not. The time after the step is the right one.
 */
function repairClock({ records, events, sessionStart, sessionElapsed }) {
  const same = { records, events, sessionStart }
  if (sessionElapsed === null || records.length < MIN_SIDE * 2) return same
  const times = records.map((record) => ms(record.timestamp))
  const error = times.at(-1) - times[0] - sessionElapsed * 1000
  if (Math.abs(error) < MIN_CLOCK_ERROR_MS) return same
  const at = times.findIndex((time, i) => i > 0 && Math.abs(time - times[i - 1] - error) <= CLOCK_TOLERANCE_MS)
  if (at < MIN_SIDE || at > times.length - MIN_SIDE) return same
  const [last, next] = [times[at - 1], times[at]]
  const timer = events.filter((event) => event.event === 'timer' && ms(event.timestamp) !== null)
  const stopped = timer.some((event) => String(event.event_type).startsWith('stop') &&
    ms(event.timestamp) >= last - 1000 && ms(event.timestamp) <= next)
  // A step forward can also be an ordinary pause, in a file whose total leaves pauses out. Without timer
  // events there is no telling, so it is left alone.
  if (error > 0 && (stopped || !timer.length)) return same
  const moved = (item) => ({ ...item, timestamp: new Date(ms(item.timestamp) + error) })
  const old = Math.min(last, next)
  return {
    records: records.map((record, i) => (i < at ? moved(record) : record)),
    events: events.map((event) => (ms(event.timestamp) !== null && ms(event.timestamp) <= old ? moved(event) : event)),
    sessionStart: sessionStart !== null && sessionStart <= old ? sessionStart + error : sessionStart,
  }
}

/** Pauses from the watch's own timer events. A stop with no later start is the end of the run. */
function timerPauses(events, startMs, endMs) {
  const timer = events
    .filter((event) => event.event === 'timer' && ms(event.timestamp) !== null)
    .map((event) => ({ at: ms(event.timestamp), type: String(event.event_type) }))
    .sort((a, b) => a.at - b.at)
  if (!timer.length) return { pauses: null, stoppedAt: null }
  const pauses = []
  let stoppedAt = null
  for (const { at, type } of timer) {
    if (type.startsWith('stop')) {
      stoppedAt ??= at
    } else if (type === 'start' && stoppedAt !== null) {
      const from = Math.max(stoppedAt, startMs)
      const to = Math.min(at, endMs)
      if (to > from) pauses.push({ startSec: (from - startMs) / 1000, endSec: (to - startMs) / 1000 })
      stoppedAt = null
    }
  }
  return { pauses, stoppedAt }
}

function readFit(input) {
  const bytes = toBytes(input)
  try {
    // A file can end in the middle of a message. Reading past its end is one more way of being damaged.
    return decode(checkMessages(bytes))
  } catch (error) {
    throw error instanceof ImportError ? error : new ImportError('FIT file is damaged')
  }
}

const sessionsOf = (data) => (data.sessions ?? []).filter(Boolean)
/** The running parts of the file, the longest first. */
const runningLegs = (data) => sessionsOf(data).filter((item) => fitSport(item.sport, item.sub_sport))
  .sort((a, b) => (finite(b.total_distance) ?? 0) - (finite(a.total_distance) ?? 0))

/** One activity becomes one run. Of several running legs, as in a duathlon, that is the longest. */
export function parseFit(input) {
  const data = readFit(input)
  return readLeg(data, runningLegs(data)[0])
}

/** Every running leg as a run of its own, for the website, which adds up what was run. Never empty. */
export function parseFitLegs(input) {
  const data = readFit(input)
  // A course or a workout is a plan, not something that was done.
  const type = data.file_ids?.[0]?.type
  if (type && type !== 'activity') throw new ImportError('FIT file is not an activity', 'no-activity')
  const legs = runningLegs(data).slice(0, MAX_LEGS)
  return legs.length > 1 ? legs.map((leg) => readLeg(data, leg)) : [readLeg(data, legs[0])]
}

/**
 * After a treadmill run the runner can correct the distance on the watch. The new total stands in the session only, and the
 * points keep the guess of the watch. So they are stretched to end at the total. Outdoors the points are measured, and stay.
 */
function correctedIndoors(points, total) {
  const guessed = lastDistance(points)
  const ratio = total && guessed > 0 ? total / guessed : 1
  // Beyond twice or half it is no correction, but two numbers that do not belong together.
  if (ratio === 1 || ratio < 0.5 || ratio > 2) return points
  return points.map((point) => (point.d === null ? point : { ...point, d: point.d * ratio }))
}

function readLeg(data, leg) {
  const sessions = sessionsOf(data)
  let session = leg ?? sessions[0] ?? null
  const sportSource = [session, data.sports?.[0], ...(data.laps ?? [])].find((item) => item?.sport && item.sport !== 'generic') ?? {}
  const sport = fitSport(sportSource.sport, sportSource.sub_sport)

  let records = (data.records ?? []).filter((record) => ms(record.timestamp) !== null)
  let events = data.events ?? []
  let sessionStart = ms(session?.start_time)
  let sessionElapsed = positive(session?.total_elapsed_time)
  if (sessions.length > 1 && sessionStart !== null && sessionElapsed) {
    // Multisport file: keep only the running leg.
    const sessionEnd = sessionStart + sessionElapsed * 1000
    records = records.filter((record) => ms(record.timestamp) >= sessionStart && ms(record.timestamp) <= sessionEnd)
  } else {
    ;({ records, events, sessionStart } = repairClock({ records, events, sessionStart, sessionElapsed }))
  }
  records = inTimeOrder(records, (record) => ms(record.timestamp))
  // The run ends where a ride begins. The totals of the session then describe something else, so none of them is used.
  const ride = rideStart(records.map((record) => ({ at: ms(record.timestamp), d: finite(record.distance), cad: finite(record.cadence) })))
  const rode = ride !== -1
  if (rode) {
    records = records.slice(0, ride)
    session = null
    sessionElapsed = null
  }
  const measured = records.filter((record) => finite(record.distance) !== null)
  const firstMs = ms((measured[0] ?? records[0])?.timestamp)
  const startMs = sessionStart !== null && (firstMs === null || (firstMs >= sessionStart && firstMs - sessionStart <= 60_000))
    ? sessionStart
    : firstMs
  if (startMs === null) throw new ImportError('FIT file has no start time', 'no-time')

  // Later legs of a multisport file can carry on counting from the leg before. The lowest reading counts and
  // not the first, because the last record of that leg can share a second with the start of this one.
  const lowest = measured.reduce((low, record) => Math.min(low, record.distance), Infinity)
  const baseDistance = sessions.length > 1 && lowest > 200 && lowest < Infinity ? lowest : 0
  let raw = records.map((record) => ({
    t: (ms(record.timestamp) - startMs) / 1000,
    d: finite(record.distance) === null ? null : record.distance - baseDistance,
    alt: finite(record.enhanced_altitude) ?? finite(record.altitude),
    hr: record.heart_rate,
  }))
  if (raw.length && raw[0].t > 0) raw.unshift({ t: 0, d: 0, alt: raw[0].alt, hr: null })

  const lastRecordMs = records.length ? ms(records.at(-1).timestamp) : startMs
  const legEndMs = rode ? lastRecordMs : sessions.length > 1 && sessionElapsed ? startMs + sessionElapsed * 1000 : Infinity
  const timer = timerPauses(events, startMs, legEndMs)
  // Records after the last stop are the runner looking at the watch before saving it, unless the distance still grows.
  const stopSec = sessions.length > 1 || timer.stoppedAt === null ? Infinity : (timer.stoppedAt - startMs) / 1000
  const atStop = raw.findLast((point) => point.t <= stopSec && point.d !== null)?.d ?? 0
  if (raw.every((point) => point.t <= stopSec || point.d === null || point.d - atStop <= MAX_STILL_M)) {
    raw = raw.filter((point) => point.t <= stopSec)
  }
  // Some watches record a last few metres in the session total only.
  const total = positive(session?.total_distance)
  if (sessions.length <= 1 && raw.length && total && timer.stoppedAt !== null) {
    const last = raw.findLast((point) => point.d !== null) ?? raw.at(-1)
    const t = (timer.stoppedAt - startMs) / 1000
    const gapSec = t - last.t
    const gapM = total - last.d
    if (t > raw.at(-1).t && gapSec <= 30 && gapM > 0 && gapM <= gapSec * 10) {
      raw.push({ t, d: total, alt: last.alt, hr: null })
    }
  }
  const points = correctedIndoors(cleanPoints(raw), sessions.length <= 1 && sport === 'treadmill' ? total : null)

  const timerSec = positive(session?.total_timer_time)
  let pauses = timer.pauses
  if (pauses && sessionElapsed && timerSec) {
    // If the totals show paused time that the events do not, the events are incomplete.
    // Saying "null" makes the engine look for the gaps itself instead of reporting no pauses.
    const explicit = pauses.reduce((sum, pause) => sum + pause.endSec - pause.startSec, 0)
    const trackEnd = points.length ? points.at(-1).t : sessionElapsed
    const hidden = Math.min(sessionElapsed, trackEnd) - timerSec - explicit
    if (hidden >= 10) pauses = null
  } else if (!pauses && sessionElapsed && timerSec && Math.abs(sessionElapsed - timerSec) < 1 &&
    points.every((point, i) => i === 0 || point.t - points[i - 1].t < 10)) {
    // No timer events, but both clocks agree and the watch never stopped recording. Standing at a
    // traffic light is then part of the time on the watch, not a pause.
    pauses = []
  }

  // A few metres on foot before a ride are not a run either.
  const onFoot = !rode || lastDistance(points) >= SHORTEST_RUN_M
  const position = records.find((record) => finite(record.position_lat) !== null && finite(record.position_long) !== null)
  return {
    startAt: new Date(startMs).toISOString(),
    utcOffsetMin: utcOffset(data.activity),
    sport,
    // False when the file names no sport at all, which is not the same as naming another sport.
    sportStated: Boolean(sportSource.sport),
    track: onFoot ? usableTrack(points, pauses) : null,
    summary: {
      distanceM: onFoot ? total ?? lastDistance(points) : null,
      elapsedSec: sessionElapsed ?? positive(raw.at(-1)?.t),
      timerSec,
      elevationGainM: finite(session?.total_ascent),
      avgHr: positive(session?.avg_heart_rate),
      maxHr: positive(session?.max_heart_rate),
      ...roundPosition(position?.position_lat, position?.position_long),
    },
  }
}
