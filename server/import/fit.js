import FitParser from 'fit-file-parser'
import {
  ImportError, MAX_FILE_BYTES, MAX_POINTS, cleanPoints, finite, lastDistance, positive, roundPosition, toBuffer,
  usableTrack,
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

/** Walks the FIT framing before decoding, so a small file cannot expand into millions of objects. */
function checkMessageCount(buffer) {
  if (buffer.length < 14 || buffer.length > MAX_FILE_BYTES) throw new ImportError('Not a usable FIT file')
  const header = buffer[0]
  const end = header + buffer.readUInt32LE(4)
  if (end > buffer.length) throw new ImportError('FIT file is cut short')
  const sizes = new Map()
  let at = header
  let count = 0
  while (at < end) {
    const head = buffer[at]
    const compressed = (head & 0x80) !== 0
    if (!compressed && (head & 0x40)) {
      const fields = buffer[at + 5]
      let size = 0
      let next = at + 6
      for (let i = 0; i < fields; i += 1, next += 3) size += buffer[next + 1] ?? 0
      if (head & 0x20) {
        const developerFields = buffer[next]
        next += 1
        for (let i = 0; i < developerFields; i += 1, next += 3) size += buffer[next + 1] ?? 0
      }
      sizes.set(head & 0x0f, size)
      at = next
    } else {
      const size = sizes.get(compressed ? (head >> 5) & 0x03 : head & 0x0f)
      if (size === undefined) throw new ImportError('FIT file is damaged')
      at += 1 + size
    }
    count += 1
    if (count > MAX_POINTS * 2) throw new ImportError('FIT file has too many messages')
  }
}

function decode(buffer) {
  let decoded = null
  let problem = null
  // force: false makes the parser check both checksums, so damaged files are refused.
  new FitParser({ force: false, mode: 'list' }).parse(buffer, (error, data) => {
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

export function parseFit(input) {
  const buffer = toBuffer(input)
  checkMessageCount(buffer)
  let data
  try {
    data = decode(buffer)
  } catch (error) {
    throw error instanceof ImportError ? error : new ImportError('FIT file is damaged')
  }

  const sessions = (data.sessions ?? []).filter(Boolean)
  const session = sessions.find((item) => fitSport(item.sport, item.sub_sport)) ?? sessions[0] ?? null
  const sportSource = session ?? data.sports?.[0] ?? {}
  const sport = fitSport(sportSource.sport, sportSource.sub_sport)

  let records = (data.records ?? []).filter((record) => ms(record.timestamp) !== null)
  const sessionStart = ms(session?.start_time)
  const sessionElapsed = positive(session?.total_elapsed_time)
  if (sessions.length > 1 && sessionStart !== null && sessionElapsed) {
    // Multisport file: keep only the running leg.
    const sessionEnd = sessionStart + sessionElapsed * 1000
    records = records.filter((record) => ms(record.timestamp) >= sessionStart && ms(record.timestamp) <= sessionEnd)
  }
  const measured = records.filter((record) => finite(record.distance) !== null)
  const firstMs = ms((measured[0] ?? records[0])?.timestamp)
  const startMs = sessionStart !== null && (firstMs === null || (firstMs >= sessionStart && firstMs - sessionStart <= 60_000))
    ? sessionStart
    : firstMs
  if (startMs === null) throw new ImportError('FIT file has no start time')

  // Later legs of a multisport file can carry on counting from the leg before.
  const firstDistance = finite(measured[0]?.distance) ?? 0
  const baseDistance = sessions.length > 1 && firstDistance > 200 ? firstDistance : 0
  const raw = records.map((record) => ({
    t: (ms(record.timestamp) - startMs) / 1000,
    d: finite(record.distance) === null ? null : record.distance - baseDistance,
    alt: finite(record.enhanced_altitude) ?? finite(record.altitude),
    hr: record.heart_rate,
  }))
  if (raw.length && raw[0].t > 0) raw.unshift({ t: 0, d: 0, alt: raw[0].alt, hr: null })

  const lastRecordMs = records.length ? ms(records.at(-1).timestamp) : startMs
  const legEndMs = sessions.length > 1 && sessionElapsed ? startMs + sessionElapsed * 1000 : Infinity
  const timer = timerPauses(data.events ?? [], startMs, legEndMs)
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
  const points = cleanPoints(raw)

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

  const position = records.find((record) => finite(record.position_lat) !== null && finite(record.position_long) !== null)
  return {
    startAt: new Date(startMs).toISOString(),
    utcOffsetMin: utcOffset(data.activity),
    sport,
    track: usableTrack(points, pauses),
    summary: {
      distanceM: total ?? lastDistance(points),
      elapsedSec: sessionElapsed ?? positive((lastRecordMs - startMs) / 1000),
      timerSec,
      elevationGainM: finite(session?.total_ascent),
      avgHr: positive(session?.avg_heart_rate),
      maxHr: positive(session?.max_heart_rate),
      ...roundPosition(position?.position_lat, position?.position_long),
    },
  }
}
