// Random and damaged input for every reader of watch data, and the check that nothing impossible comes out.
// Used by fuzz.test.js with fixed seeds. Every run in here is invented.
import { parseFit, parseTcx, toRun } from '../../server/import/index.js'
import { cleanRun } from '../../server/lib/run-shape.js'
import { readActivities, readInlineFile, readLinks, readSleep } from '../../server/providers/coros-parse.js'
import { parseGarminWebhook } from '../../server/providers/garmin.js'
import { createProviders } from '../../server/providers/index.js'
import { DISTANCES } from '../../shared/engine/util.js'
import { fakeFetch, instantSleep, json } from './helpers.js'
import { INVALID, activity, fileId, fitFile, fitTime, fixChecksums, lap, record, session, tcxActivity, tcxFile, tcxLap, timerEvent, trackpoint } from './watch-files.js'

/** A small seeded generator: the same seed gives the same inputs on every machine. */
export function random(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (from, to) => from + Math.floor(next() * (to - from + 1))
  const pick = (list) => list[int(0, list.length - 1)]
  return { next, int, pick, chance: (share) => next() < share }
}

const MAX_SPEED = 12.5 // m/s. Nobody has run faster, over any distance.
const number = (value) => typeof value === 'number' && Number.isFinite(value)
const optional = (value, ok) => value === null || (number(value) && ok(value))

/** Why this run cannot have happened, or null. */
export function whyImpossible(run) {
  const start = Date.parse(run.startAt)
  if (!number(start) || start < Date.parse('1990-01-01') || start > Date.parse('2100-01-01')) return `start ${run.startAt}`
  if (!number(run.distanceM) || run.distanceM <= 0 || run.distanceM > 1_000_000) return `distance ${run.distanceM}`
  if (!Number.isInteger(run.elapsedSec) || run.elapsedSec <= 0 || run.elapsedSec > 30 * 86_400) return `ends before it starts, or lasts too long: ${run.elapsedSec}`
  if (!Number.isInteger(run.timerSec) || run.timerSec <= 0 || run.timerSec > run.elapsedSec) return `timer ${run.timerSec} of ${run.elapsedSec}`
  if (!optional(run.pausedSec, (sec) => sec >= 0 && sec < run.elapsedSec)) return `pause ${run.pausedSec} of ${run.elapsedSec}`
  if (!optional(run.pauseCount, (count) => count >= 0 && Number.isInteger(count))) return `pause count ${run.pauseCount}`
  if (run.distanceM / run.timerSec > MAX_SPEED) return `faster than any human: ${run.distanceM} m in ${run.timerSec} s`
  if (!Number.isInteger(run.utcOffsetMin) || Math.abs(run.utcOffsetMin) > 14 * 60) return `offset ${run.utcOffsetMin}`
  if (!optional(run.avgHr, (hr) => hr >= 30 && hr <= 240) || !optional(run.maxHr, (hr) => hr >= 30 && hr <= 260)) return `heart rate ${run.avgHr} ${run.maxHr}`
  if (!optional(run.elevationGainM, (gain) => gain >= 0 && gain <= 30_000)) return `climb ${run.elevationGainM}`
  if (!optional(run.startLat, (lat) => Math.abs(lat) <= 90) || !optional(run.startLon, (lon) => Math.abs(lon) <= 180)) return 'position'
  let before = null
  for (const effort of run.efforts) {
    const { distanceM, nonstopSec, watchSec, watchPausedSec } = effort
    const text = JSON.stringify(effort)
    if (!DISTANCES.some((known) => known.distanceM === distanceM) || distanceM > run.distanceM + 1) return `effort over an unknown or too long distance ${text}`
    if (!optional(nonstopSec, (sec) => sec > 0 && sec <= run.elapsedSec + 1) || !optional(watchSec, (sec) => sec > 0 && sec <= run.timerSec + 1)) return `effort time ${text}`
    if (nonstopSec === null && watchSec === null) return `effort without a time ${text}`
    if (!optional(watchPausedSec, (sec) => sec >= 0 && sec <= run.elapsedSec)) return `effort pause ${text}`
    if (distanceM / (watchSec ?? nonstopSec) > MAX_SPEED || distanceM / (nonstopSec ?? watchSec) > MAX_SPEED) return `effort faster than any human ${text}`
    // One second of rounding is allowed: the two times are searched for apart. Seen once in 100,000 inputs.
    if (nonstopSec !== null && watchSec !== null && nonstopSec < watchSec - 1) return `stopping made it slower ${text}`
    if (before && (distanceM <= before.distanceM || (watchSec ?? Infinity) < (before.watchSec ?? 0))) return `efforts out of order ${text}`
    before = effort
  }
  let km = 0
  let sum = 0
  for (const split of run.splits) {
    km += 1
    if (split.km !== km || !number(split.sec) || split.sec < 0 || !optional(split.pausedSec, (sec) => sec >= 0)) return `split ${JSON.stringify(split)}`
    if (!optional(split.avgHr, (hr) => hr >= 30 && hr <= 240)) return `split heart rate ${JSON.stringify(split)}`
    sum += split.sec
  }
  // A brand's own kilometre may be 20 m short.
  if (km * 980 > run.distanceM + 0.001 || sum > run.timerSec + km) return `splits add up to more than the run: ${km} km, ${sum} s`
  return null
}

// ---- strange values ----

const START = '2026-12-20T06:00:00Z'
const T0 = fitTime(START)
const ODD_U32 = [0, 1, 0xffffffff, 0xfffffffe, 0x7fffffff, 0x80000000, 0x10000000, 0x0fffffff, 100, 86_400, 1_000_000]
const ODD_TEXT = ['', ' ', 'NaN', 'Infinity', '-Infinity', '-1', '0', '-0', '1e999', '1e-999', '0x10', '1,5', '12abc', 'null', '9'.repeat(400), '-9'.repeat(30), '1.7976931348623157e308', '4294967296', '\u0000', '<', '&amp;', '&#x41;']
const ODD_NUMBER = [0, -0, -1, 1, 0.5, NaN, Infinity, -Infinity, 1e308, -1e308, 2 ** 31, 2 ** 53, 1e-9, null, undefined, '', '5', 'x', true, [], {}]

/**
 * A recording plan: seconds, metres and what went wrong on the way. Mostly a believable run, with every kind of trouble
 * mixed in now and then, so the readers get past their first checks.
 */
function plan(rng) {
  const wild = rng.chance(0.15)
  const rows = []
  const pauses = []
  let sec = 0
  let metres = rng.chance(0.1) ? rng.int(0, 5000) : 0
  let alt = rng.int(-100, 3000)
  const parts = rng.int(1, 6)
  for (let part = 0; part < parts; part += 1) {
    const speed = rng.pick([0, 0.3, 1.5, 2.5, 3, 4, 4, 5.5, 6, 7.9, 9, 15, 40, wild ? 5000 : 3])
    const step = rng.pick([1, 1, 1, 2, 5, 7, 30, wild ? 4000 : 1])
    const cad = rng.pick([undefined, undefined, 0, 85, 90, 170, 255])
    const length = rng.int(1, rng.pick([5, 40, 120]))
    for (let i = 0; i < length; i += 1) {
      sec += rng.chance(0.02) ? rng.pick([-5, 0, 33, 90, 3600, 90_000]) : step
      metres += speed * step * (rng.chance(0.03) ? rng.pick([-50, 0, 20, 500]) : 1)
      alt += rng.pick([0, 0, 0.2, -0.2, 3, -3, rng.chance(0.02) ? 500 : 0])
      rows.push({
        sec, d: rng.chance(0.04) ? undefined : metres, hr: rng.chance(0.1) ? undefined : rng.pick([150, 150, 0, 29, 241, 255, 90]),
        alt: rng.chance(0.2) ? undefined : alt, cad, lat: rng.chance(0.3) ? rng.pick([12.97, 0, 91, -90, 180]) : undefined, lon: rng.pick([77.59, 0, 181, -180]),
      })
    }
    if (rng.chance(0.4)) {
      const from = sec
      sec += rng.pick([3, 9, 10, 11, 90, 4000, -20])
      pauses.push({ from, to: sec, written: rng.pick(['both', 'both', 'stop', 'start', 'none']) })
    }
  }
  return { rows, pauses, endSec: sec, metres }
}

export function randomFit(rng) {
  const { rows, pauses, endSec, metres } = plan(rng)
  const odd = (value) => (rng.chance(0.05) ? rng.pick(ODD_U32) : value)
  const at = (sec) => odd(Math.max(0, T0 + sec))
  const body = rows.map((row) => {
    if (rng.chance(0.02)) return { mesg: 20, fields: [[253, 'uint32', at(row.sec)], [5, 'uint32', rng.pick(ODD_U32)], [3, 'uint8', INVALID.uint8], [2, 'uint16', rng.pick([0, 0xffff, 1])]] }
    return record(at(row.sec), { ...row, d: row.d === undefined ? undefined : Math.min(42_000_000, Math.max(0, row.d)) })
  })
  const events = pauses.flatMap(({ from, to, written }) => [
    ...(written === 'both' || written === 'stop' ? [timerEvent(at(from), rng.pick(['stop', 'stopAll']), rng.chance(0.5))] : []),
    ...(written === 'both' || written === 'start' ? [timerEvent(at(to), 'start', rng.chance(0.5))] : []),
  ])
  const paused = pauses.reduce((sum, pause) => sum + Math.max(0, pause.to - pause.from), 0)
  const totals = () => ({
    start: at(rng.chance(0.1) ? rng.int(-400, 400) : 0), end: at(endSec), elapsed: Math.max(0, rng.chance(0.8) ? endSec : rng.pick([0, 1, endSec - paused, endSec * 3, 4_000_000])),
    timer: Math.max(0, rng.chance(0.8) ? endSec - paused : rng.pick([0, 1, endSec, endSec * 2, 4_000_000])),
    d: rng.chance(0.8) ? Math.max(0, Math.min(42_000_000, metres)) : rng.pick([0, 1, 42_000_000, metres * 3, metres / 10]),
    sport: rng.pick([1, 1, 1, 1, 2, 0, 3, 254]), sub: rng.pick([0, 0, 1, 3, 254]), hr: rng.pick([150, 0, 255, 30]),
  })
  let messages = [...body, ...events]
  if (rng.chance(0.7)) messages.sort((a, b) => a.fields[0][2] - b.fields[0][2])
  messages = [
    ...(rng.chance(0.9) ? [fileId(T0)] : []), ...(rng.chance(0.8) ? [timerEvent(T0, 'start')] : []), ...messages,
    ...(rng.chance(0.8) ? [timerEvent(at(endSec + rng.pick([0, 0, 5, -30])), 'stopAll')] : []),
    ...(rng.chance(0.5) ? [lap(totals())] : []), ...Array.from({ length: rng.pick([1, 1, 1, 0, 2, 3]) }, () => session(totals())),
    ...(rng.chance(0.7) ? [activity(at(endSec), rng.pick([330, 0, -480, 840, 900, 100_000, -37]), rng.int(0, 3))] : []),
  ]
  if (rng.chance(0.1)) messages.push(messages.splice(rng.int(0, messages.length - 1), 1)[0])
  return fitFile(messages, { bigEndian: rng.chance(0.15), header: rng.pick([14, 14, 12]), headerCrc: rng.chance(0.8) })
}

/** Changes a few bytes. Half the time the checksums are put right again, so the damage reaches the decoder. */
export function damaged(rng, file) {
  let bytes = Buffer.from(file)
  for (let i = rng.int(1, 6); i > 0 && bytes.length > 4; i -= 1) {
    const at = rng.int(0, bytes.length - 1)
    const kind = rng.int(0, 5)
    if (kind === 0) bytes[at] = rng.int(0, 255)
    else if (kind === 1) bytes[at] ^= 1 << rng.int(0, 7)
    else if (kind === 2) bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(at + rng.int(1, 12))])
    else if (kind === 3) bytes = Buffer.concat([bytes.subarray(0, at), Buffer.from(Array.from({ length: rng.int(1, 12) }, () => rng.int(0, 255))), bytes.subarray(at)])
    else if (kind === 4) bytes.fill(rng.pick([0, 0xff]), at, Math.min(bytes.length, at + rng.int(1, 16)))
    else bytes = bytes.subarray(0, Math.max(4, at))
  }
  return rng.chance(0.5) ? fixChecksums(bytes) : bytes
}

export function randomTcx(rng) {
  const { rows, endSec, metres } = plan(rng)
  const iso = (sec) => {
    if (rng.chance(0.02)) return rng.pick(['', 'yesterday', '2026-13-45T99:99:99Z', '0000-00-00T00:00:00Z', '275760-09-13T00:00:00Z', '1970-01-01T00:00:00', '2026-12-20T06:00:00+14:00', '-271821-04-20T00:00:00Z'])
    const text = new Date(Date.parse(START) + sec * 1000).toISOString()
    return rng.chance(0.1) ? text.replace('.000Z', rng.pick(['', 'Z', '+05:30', '-0800'])) : text
  }
  const odd = (value) => (value !== undefined && rng.chance(0.03) ? rng.pick(ODD_TEXT) : value)
  const key = rng.pick(['cad', 'runCad'])
  const points = rows.map((row) => trackpoint(iso(row.sec), { d: odd(row.d), hr: odd(row.hr), alt: odd(row.alt), lat: odd(row.lat), lon: odd(row.lon), [key]: odd(row.cad) }))
  const laps = []
  const count = rng.pick([1, 1, 2, 5])
  for (let i = 0; i < count; i += 1) {
    const mine = points.slice(Math.floor((points.length * i) / count), Math.floor((points.length * (i + 1)) / count))
    const tracks = rng.chance(0.2) ? [mine.slice(0, mine.length >> 1), mine.slice(mine.length >> 1)] : [mine]
    laps.push(tcxLap(iso((endSec * i) / count), { sec: odd(endSec / count), d: odd(metres / count) }, tracks))
  }
  if (rng.chance(0.1)) laps.reverse()
  const sport = rng.pick(['Running', 'Running', 'Running', 'Biking', 'Other', 'running', ''])
  let inside = tcxActivity(iso(0), laps, sport)
  if (rng.chance(0.1)) inside = `<MultiSportSession><Id>${iso(0)}</Id><FirstSport>${inside}</FirstSport><NextSport>${tcxActivity(iso(endSec), laps.slice(0, 1), 'Biking')}</NextSport></MultiSportSession>`
  return tcxFile(inside)
}

export function damagedText(rng, text) {
  let out = text
  for (let i = rng.int(1, 4); i > 0 && out.length > 2; i -= 1) {
    const at = rng.int(0, out.length - 1)
    const kind = rng.int(0, 4)
    if (kind === 0) out = out.slice(0, at) + out.slice(at + rng.int(1, 30))
    else if (kind === 1) out = out.slice(0, at) + rng.pick(['<', '>', '&', '"', '</Lap>', '<Track>', '<Trackpoint>', '<!--', ']]>', '<![CDATA[', '\u0000', 'Z', '-', '9999999999']) + out.slice(at)
    else if (kind === 2) out = out.slice(0, at)
    else if (kind === 3) out = out.slice(0, at) + out.slice(at, at + rng.int(1, 200)) + out.slice(at)
    else out = out.slice(0, at) + rng.pick(ODD_TEXT) + out.slice(at + 1)
  }
  return out
}

// ---- brand replies ----

const WORDS = [
  'labelId', 'label id', 'activityId', 'sportType', 'sport type', 'sportName', 'Running', 'Trail Running(102)', 'Ride', 'startTimestamp', 'start time', ':', '=', '|', '\n', '\n\n', '\r\n', ' ',
  '#', '*', '`', '```', '```json', '1.', '2)', '(100)', '100', '47200001', '472000019999999999999', '1766210400', '1766210400000', '2026-12-20', '2026-12-20T06:00:00Z',
  '20261220', 'https://', 'https://files.example.org/a.fit', '.fit', ')', '{', '}', '[', ']', '"', ',', 'Main sleep', 'Daily sleep', 'sleep', '7h 5m', '7:05', '425 min',
  '3 records', 'activities', 'Sleep Overview', 'null', 'true', '-1', '1e999', 'data:application/octet-stream;base64,', 'DhAAAAAAAAAuRklU', 'H4sIAAAA', 'AAAA', '=', '\u0000', '\t',
]
const jsonValue = (rng, depth = 0) => {
  const kind = rng.int(0, depth > 3 ? 4 : 7)
  if (kind <= 1) return rng.pick(ODD_NUMBER.filter((value) => value !== undefined))
  if (kind <= 4) return rng.pick(WORDS)
  if (kind === 5) return Array.from({ length: rng.int(0, 4) }, () => jsonValue(rng, depth + 1))
  return Object.fromEntries(Array.from({ length: rng.int(0, 6) }, () => [
    rng.pick(['labelId', 'sportType', 'sportName', 'sport', 'startTimestamp', 'date', 'sleepDate', 'sleepMinutes', 'totalSleep', 'mainSleepSeconds', 'url', 'fitUrl', 'data', 'list', 'x', '__proto__', 'constructor']),
    jsonValue(rng, depth + 1),
  ]))
}

export function randomReply(rng) {
  const words = () => Array.from({ length: rng.int(0, 60) }, () => rng.pick(WORDS)).join(rng.pick(['', ' ', ' ', '\n']))
  const part = () => {
    const kind = rng.int(0, 5)
    if (kind === 0) return { type: 'text', text: JSON.stringify(jsonValue(rng)) ?? '' }
    if (kind === 1) return { type: 'resource', resource: { text: words(), blob: rng.chance(0.5) ? rng.pick(WORDS).repeat(rng.int(0, 9)) : undefined } }
    if (kind === 2) return { type: 'resource_link', uri: rng.pick(WORDS) }
    if (kind === 3) return rng.pick([null, 5, 'text', {}, { text: 7 }, { type: 'text' }])
    return { type: 'text', text: words() }
  }
  return {
    content: rng.chance(0.03) ? rng.pick([null, 'x', 5, {}]) : Array.from({ length: rng.int(0, 3) }, part),
    structuredContent: rng.chance(0.3) ? jsonValue(rng) : undefined,
  }
}

const samples = (rng) => {
  const { rows } = plan(rng)
  const odd = (value) => (rng.chance(0.03) ? rng.pick(ODD_NUMBER) : value)
  let timer = 0
  return rows.map((row, i) => {
    timer += rng.chance(0.9) ? row.sec - (rows[i - 1]?.sec ?? 0) : rng.pick([0, -3, 50])
    return {
      startTimeInSeconds: odd(1_797_746_400 + row.sec), clockDurationInSeconds: rng.chance(0.8) ? odd(row.sec) : undefined, timerDurationInSeconds: rng.chance(0.8) ? odd(timer) : undefined,
      totalDistanceInMeters: odd(row.d), elevationInMeters: odd(row.alt), heartRate: odd(row.hr), latitudeInDegree: odd(row.lat), longitudeInDegree: odd(row.lon),
    }
  })
}

export function randomGarminPush(rng) {
  const odd = (value) => (rng.chance(0.06) ? rng.pick(ODD_NUMBER) : value)
  const item = () => {
    const list = samples(rng)
    const last = list.at(-1) ?? {}
    const summary = {
      userId: rng.pick(['u1', 'u1', 7, null]), activityId: rng.pick([1, 2, '3', null]), summaryId: rng.pick(['1-detail', 'x', undefined]),
      activityType: rng.pick(['RUNNING', 'RUNNING', 'TRAIL_RUNNING', 'TREADMILL_RUNNING', 'CYCLING', undefined, 'constructor']),
      startTimeInSeconds: odd(1_797_746_400), startTimeOffsetInSeconds: odd(rng.pick([19_800, 0, -28_800, 999_999])),
      distanceInMeters: odd(rng.chance(0.7) ? last.totalDistanceInMeters : rng.pick([0, 5000, 1e9])), durationInSeconds: odd(rng.chance(0.7) ? last.clockDurationInSeconds : rng.pick([0, 1, 1e9])),
      totalElevationGainInMeters: odd(20), averageHeartRateInBeatsPerMinute: odd(150), maxHeartRateInBeatsPerMinute: odd(170), startingLatitudeInDegree: odd(12.97), startingLongitudeInDegree: odd(77.59),
    }
    const withSamples = rng.chance(0.7) ? { samples: rng.chance(0.05) ? rng.pick([null, 'x', [null, 5, 'x']]) : list } : {}
    return rng.chance(0.5) ? { ...summary, ...withSamples } : { userId: summary.userId, activityId: summary.activityId, summary, ...withSamples }
  }
  const items = () => (rng.chance(0.05) ? rng.pick([null, 'x', {}, [null, 3]]) : Array.from({ length: rng.int(0, 2) }, item))
  return { activities: items(), activityDetails: items(), manuallyUpdatedActivities: rng.chance(0.2) ? items() : undefined }
}

const NOW = Date.parse('2026-12-30T10:00:00Z')
const sync = (provider, tokens) => provider.fetchRuns({ tokens, meta: {}, sinceIso: new Date(NOW - 20 * 86_400_000).toISOString(), nowIso: new Date(NOW).toISOString(), knownIds: new Set() })
const provider = (name, env, handler) => createProviders({ fetchImpl: fakeFetch(handler).fetchImpl, env, now: () => NOW, sleep: instantSleep }).getProvider(name)

/** One Polar exercise with samples and no file, read through the real sync. */
export async function polarRuns(rng) {
  const { rows } = plan(rng)
  const odd = (value) => (rng.chance(0.06) ? rng.pick(ODD_NUMBER) : value)
  const data = (of) => rows.map((row) => (rng.chance(0.03) ? rng.pick(['null', '', 'NaN', '-5', '1e999', 'x']) : of(row) ?? 'null')).join(',')
  const sample = (type, of) => ({ 'recording-rate': odd(rng.pick([1, 1, 5, 0, -1])), 'sample-type': rng.chance(0.9) ? type : String(type), data: rng.chance(0.03) ? rng.pick([null, 5, '']) : data(of) })
  const exercise = {
    id: rng.pick(['2AC312F', 77]), start_time: rng.chance(0.95) ? '2026-12-20T11:30:00' : rng.pick(['', 'x', '2026-12-20T11:30:00Z', null]), start_time_utc_offset: odd(rng.pick([330, 0, -480, 100_000])),
    duration: rng.pick(['PT25M', 'PT25M', 'PT1S', 'P1DT1H', 'PT0S', 'x', null, 'PT1500.5S']), distance: odd(rng.pick([4500, 4500, 0, 1e9])),
    heart_rate: { average: odd(148), maximum: odd(171) }, sport: 'RUNNING', detailed_sport_info: rng.pick(['RUNNING', 'RUNNING', 'TRAIL_RUNNING', 'TREADMILL_RUNNING', 'CYCLING', undefined]),
    samples: rng.chance(0.05) ? rng.pick([null, 'x', [null]]) : [
      ...(rng.chance(0.8) ? [sample(0, (row) => row.hr)] : []), ...(rng.chance(0.5) ? [sample(1, () => rng.pick([14.4, 0, 400]))] : []),
      ...(rng.chance(0.6) ? [sample(3, (row) => row.alt)] : []), ...(rng.chance(0.8) ? [sample(10, (row) => row.d)] : []),
    ],
  }
  const polar = provider('polar', { POLAR_CLIENT_ID: 'i', POLAR_CLIENT_SECRET: 's' }, (call) => (call.path === '/v3/exercises' ? json([exercise]) : new Response('', { status: 404 })))
  return (await sync(polar, { accessToken: 't', refreshToken: null, expiresAt: null, scope: null })).runs
}

/** One Fitbit exercise with splits and pause events and no file, read through the real sync. */
export async function fitbitRuns(rng) {
  const { rows, pauses, endSec, metres } = plan(rng)
  const from = Date.parse(START)
  const odd = (value) => (rng.chance(0.05) ? rng.pick(ODD_NUMBER) : value)
  const at = (sec) => (rng.chance(0.03) ? rng.pick(['', 'x', null, '2026-13-45T00:00:00Z', 5]) : new Date(from + sec * 1000).toISOString())
  const marks = rows.filter((_, i) => i % 7 === 6)
  const exercise = {
    interval: { startTime: at(0), startUtcOffset: rng.pick(['19800s', '0s', 'x', undefined, '999999s']), endTime: at(endSec), endUtcOffset: '19800s' },
    exerciseType: rng.pick(['RUNNING', 'RUNNING', 'TRAIL_RUN', 'TREADMILL', 'BIKING']),
    activeDuration: rng.pick([`${endSec}s`, `${endSec}s`, '0s', '-5s', 'x', undefined, '1e9s', `${endSec / 3}s`]),
    metricsSummary: { distanceMillimeters: odd(rng.chance(0.8) ? String(Math.round(metres * 1000)) : rng.pick([0, '1e15', -5])), averageHeartRateBeatsPerMinute: odd('149'), elevationGainMillimeters: odd(21_000) },
    exerciseEvents: rng.chance(0.05) ? rng.pick([null, 'x', [null]]) : pauses.flatMap((pause) => [
      { eventTime: at(pause.from), exerciseEventType: rng.pick(['PAUSE', 'AUTO_PAUSE', 'STOP', 'x']) }, ...(pause.written === 'stop' ? [] : [{ eventTime: at(pause.to), exerciseEventType: rng.pick(['RESUME', 'AUTO_RESUME']) }]),
    ]),
    splits: rng.chance(0.05) ? rng.pick([null, 'x', [null]]) : marks.map((row, i) => ({
      startTime: at(marks[i - 1]?.sec ?? 0), endTime: at(row.sec), activeDuration: rng.pick([`${row.sec - (marks[i - 1]?.sec ?? 0)}s`, undefined, '0s', '1e9s']),
      metricsSummary: { distanceMillimeters: odd(Math.round(((row.d ?? 0) - (marks[i - 1]?.d ?? 0)) * 1000)), averageHeartRateBeatsPerMinute: odd('150') },
    })),
  }
  const point = { dataPointName: 'users/1/dataTypes/exercise/dataPoints/77', exercise }
  const fitbit = provider('fitbit', { GOOGLE_HEALTH_CLIENT_ID: 'i', GOOGLE_HEALTH_CLIENT_SECRET: 's' }, (call) => (
    call.path.endsWith('/exercise/dataPoints:reconcile') ? json({ dataPoints: [point], nextPageToken: '' }) : new Response('', { status: 404 })))
  const scope = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly'
  return (await sync(fitbit, { accessToken: 't', refreshToken: 'r', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })).runs
}

// ---- one input through one reader ----

const stored = (parsed, provider) => {
  const run = toRun({ provider, providerRunId: 'r1', parsed, known: parsed.sport ? {} : { sport: 'run' } })
  return run && cleanRun(run, provider)
}
/** A refused file is fine. Any other error is a crash. */
const refusedOr = (read) => {
  try {
    return read()
  } catch (error) {
    if (error?.name === 'ImportError') return null
    throw error
  }
}

/** Each reader takes a generator and gives back the runs it made of one input. */
export const READERS = {
  fit: (rng) => {
    const file = randomFit(rng)
    return [refusedOr(() => stored(parseFit(rng.chance(0.5) ? damaged(rng, file) : file), 'coros'))]
  },
  tcx: (rng) => {
    const text = randomTcx(rng)
    return [refusedOr(() => stored(parseTcx(rng.chance(0.5) ? damagedText(rng, text) : text), 'polar'))]
  },
  coros: (rng) => {
    const reply = randomReply(rng)
    const { activities } = readActivities(reply)
    for (const item of activities) if (!/^[\w-]{4,64}$/.test(item.labelId) || !Number.isInteger(item.sportType)) throw new Error(`activity ${JSON.stringify(item)}`)
    for (const night of readSleep(reply)) {
      const real = new Date(`${night.date}T00:00:00Z`)
      if (!(real.getTime() > 0) || !real.toISOString().startsWith(night.date) || !(night.minutes > 0 && night.minutes < 1440)) throw new Error(`night ${JSON.stringify(night)}`)
    }
    for (const link of readLinks(reply)) if (typeof link !== 'string') throw new Error('link')
    const file = readInlineFile(reply)
    if (file !== null && !Buffer.isBuffer(file)) throw new Error('inline file')
    return []
  },
  garmin: (rng) => {
    const { runs, sleep } = parseGarminWebhook(rng.chance(0.02) ? rng.pick([null, 'x', 5, []]) : randomGarminPush(rng))
    if (!Array.isArray(sleep)) throw new Error('sleep')
    return runs.map(({ run }) => cleanRun(run, 'garmin'))
  },
  polar: async (rng) => (await polarRuns(rng)).map((run) => cleanRun(run, 'polar')),
  fitbit: async (rng) => (await fitbitRuns(rng)).map((run) => cleanRun(run, 'fitbit')),
}

/**
 * Puts `count` inputs through a reader. Throws on the first crash, slow input or impossible run, naming the seed that
 * brings it back. Returns how many runs came out, so a test can tell that the inputs were not all refused.
 */
export async function fuzz(reader, seed, count, { slowMs = 2000 } = {}) {
  let made = 0
  for (let i = 0; i < count; i += 1) {
    const one = seed + i
    const started = performance.now()
    let runs
    try {
      runs = await READERS[reader](random(one))
    } catch (error) {
      throw new Error(`${reader} seed ${one} crashed: ${error?.stack ?? error}`, { cause: error })
    }
    const took = performance.now() - started
    if (took > slowMs) throw new Error(`${reader} seed ${one} took ${Math.round(took)} ms`)
    for (const run of runs) {
      if (!run) continue
      made += 1
      const why = whyImpossible(run)
      if (why) throw new Error(`${reader} seed ${one} gave an impossible run: ${why}`)
    }
  }
  return made
}
