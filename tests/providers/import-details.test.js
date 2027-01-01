import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { describe, test } from 'node:test'
import { FitBaseType as B, FitEncoder } from 'fit-file-parser'
import { cleanPoints, fitSport, gunzipIfNeeded, parseFit, parseTcx, roundPosition, toRun, usableTrack } from '../../server/import/index.js'
import { MAX_FILE_BYTES, MAX_POINTS, toBuffer } from '../../server/import/limits.js'
import { makeTcx } from './helpers.js'

const START = '2026-12-20T06:00:00.000Z'
const T0 = FitEncoder.toFitTimestamp(new Date(START))
const iso = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
const u32 = (number, value) => ({ number, size: 4, baseType: B.Uint32, value })
const enumeration = (number, value) => ({ number, size: 1, baseType: B.Enum, value })

/** A FIT file from its parts. Records are [sec, metres or null, heart rate or null, height or null], events [sec, type], sessions as fields. */
function fit({ records = [], events = [], sessions = [], activity = null }) {
  const encoder = new FitEncoder()
  const invalid = 0xffffffff
  encoder.writeMessage(0, [enumeration(0, 4), u32(4, T0)], 0)
  for (const [sec, type] of events) encoder.writeMessage(21, [u32(253, T0 + sec), enumeration(0, 0), enumeration(1, type)], 1)
  for (const [sec, metres, hr = null, height = null] of records) {
    encoder.writeMessage(20, [u32(253, T0 + sec), u32(5, metres === null ? invalid : Math.round(metres * 100)), { number: 3, size: 1, baseType: B.Uint8, value: hr ?? 255 }, u32(78, height === null ? invalid : (height + 500) * 5)], 2)
  }
  for (const { start = 0, elapsed, timer = elapsed, metres, sport = 1, subSport = 0 } of sessions) {
    encoder.writeMessage(18, [
      u32(253, T0 + start + (elapsed ?? 0)), u32(2, start === null ? invalid : T0 + start), enumeration(5, sport), enumeration(6, subSport),
      u32(7, elapsed ? elapsed * 1000 : invalid), u32(8, timer ? timer * 1000 : invalid), u32(9, metres ? metres * 100 : invalid),
    ], 3)
  }
  if (activity) encoder.writeMessage(34, [u32(253, T0 + activity.utc), u32(5, T0 + activity.local)], 4)
  return parseFit(Buffer.from(encoder.close()))
}
const steady = (from, to, speed = 3, base = 0) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, base + i * speed, 150])
const ends = ({ track }) => [track.points[0].t, track.points.at(-1).t, track.points.at(-1).d]

describe('FIT files', () => {
  test('every kind of run has its name, and nothing else is a run', () => {
    const sports = Object.fromEntries([
      'generic', undefined, 'street', 'track', 'treadmill', 'indoor_running', 'virtual_activity', 'trail', 'backcountry', 'mountain',
      'indoor_wheelchair_run', 'run_to_bike_transition', 'bike_to_run_transition', 'swim_run',
    ].map((name) => [name, fitSport('running', name)]))
    assert.deepEqual(sports, {
      generic: 'run', undefined: 'run', street: 'run', track: 'run', treadmill: 'treadmill', indoor_running: 'treadmill', virtual_activity: 'treadmill',
      trail: 'trail', backcountry: 'trail', mountain: 'trail', indoor_wheelchair_run: null, run_to_bike_transition: null, bike_to_run_transition: null, swim_run: null,
    })
    assert.equal(fitSport('cycling', 'trail'), null)
  })

  test('only the running leg of a race with several sports is kept', () => {
    const records = [...steady(0, 600, 10), ...steady(601, 1200, 3, 6000), ...steady(1201, 1300, 1, 7797)]
    const sessions = [{ start: 0, elapsed: 600, metres: 6000, sport: 2 }, { start: 601, elapsed: 599, metres: 1797 }, { start: 1201, elapsed: 99, metres: 99, sport: 5 }]
    const parsed = fit({ records, sessions, events: [[0, 0], [300, 4], [320, 0], [700, 4], [760, 0], [1250, 4], [1280, 0]] })
    assert.equal(parsed.startAt, iso(601))
    assert.deepEqual(ends(parsed), [0, 599, 1797])
    assert.equal(parsed.sport, 'run')
    assert.deepEqual(parsed.track.pauses, [{ startSec: 99, endSec: 159 }])
    assert.deepEqual([parsed.summary.distanceM, parsed.summary.elapsedSec], [1797, 599])
    // Without a run in it, the first leg says what it was.
    assert.equal(fit({ records, sessions: [sessions[0], sessions[2]] }).sport, null)
  })

  test('the start is the session\'s, unless the first distance came more than a minute later', () => {
    const at = (first, sessions = [{ start: 0, elapsed: 600 }]) => fit({ records: steady(first, first + 300), sessions })
    assert.deepEqual([at(60).startAt, ends(at(60))], [iso(0), [0, 360, 900]])
    assert.deepEqual([at(61).startAt, ends(at(61))], [iso(61), [0, 300, 900]])
    assert.equal(at(5, []).startAt, iso(5))
    assert.equal(at(5, [{ start: null, elapsed: 600 }]).startAt, iso(5))
    assert.equal(at(5, [{ start: 20, elapsed: 600 }]).startAt, iso(5))
    assert.equal(fit({ sessions: [{ start: 0, elapsed: 600, metres: 1800 }] }).startAt, iso(0))
    assert.throws(() => fit({}), /no start time/)
    // Heart rate that started long before the distance did does not move the start.
    assert.equal(fit({ records: [[0, null, 90], ...steady(100, 400)] }).startAt, iso(100))
  })

  test('the last metres can stand in the total only', () => {
    const last = ({ stop = 610, metres = 1830, records = steady(0, 600), sessions = [{ elapsed: 610, metres }] } = {}) => ends(fit({ records, sessions, events: [[0, 0], [stop, 4]] })).slice(1)
    assert.deepEqual(last(), [610, 1830])
    assert.deepEqual(last({ stop: 630, metres: 1890 }), [630, 1890])
    assert.deepEqual(last({ stop: 631, metres: 1890 }), [600, 1800])
    assert.deepEqual(last({ metres: 1900 }), [610, 1900])
    assert.deepEqual(last({ metres: 1901 }), [600, 1800])
    assert.deepEqual(last({ metres: 1800 }), [600, 1800])
    assert.deepEqual(last({ stop: 600 }), [600, 1800])
    assert.deepEqual(last({ metres: 0 }), [600, 1800])
    // A last record without a distance does not hide the one before it.
    assert.deepEqual(last({ records: [...steady(0, 600), [605, null, 150]] }), [610, 1830])
  })

  test('height is kept, also for the added start and end', () => {
    const { points } = fit({ records: [[10, 30, 150, 900], [20, 60, 150, 910]], sessions: [{ elapsed: 25, metres: 75 }], events: [[0, 0], [25, 4]] }).track
    assert.deepEqual(points, [{ t: 0, d: 0, alt: 900, hr: null }, { t: 10, d: 30, alt: 900, hr: 150 }, { t: 20, d: 60, alt: 910, hr: 150 }, { t: 25, d: 75, alt: 910, hr: null }])
  })

  test('metres from before the recording are taken off, in one leg or in a later leg of several', () => {
    const run = (first, legs) => fit({ records: steady(0, 100, 3, first), sessions: legs }).track.points.at(-1).d
    const legs = [{ elapsed: 100 }, { start: 101, elapsed: 50, sport: 2 }]
    // Nobody is 500 m along in the first second. Up to 200 m is a watch that was slow to find its place.
    assert.deepEqual([run(500, legs.slice(0, 1)), run(201, legs), run(200, legs), run(200, legs.slice(0, 1))], [300, 300, 500, 500])
  })

  test('without totals or timer events nothing is said about pauses', () => {
    assert.equal(fit({ records: steady(0, 600), sessions: [{ metres: 1800 }] }).track.pauses, null)
    assert.equal(fit({ records: steady(0, 600), sessions: [{ elapsed: 600, timer: null }] }).track.pauses, null)
    assert.equal(fit({ records: steady(0, 600) }).track.pauses, null)
  })

  test('stops without a start are the end, and pauses stay inside the run', () => {
    const pauses = (events, more = {}) => fit({ records: steady(0, 600), sessions: [{ elapsed: 600, timer: 580 }], events, ...more }).track.pauses
    assert.deepEqual(pauses([[0, 0], [100, 4], [110, 1], [120, 0], [600, 4]]), [{ startSec: 100, endSec: 120 }])
    assert.deepEqual(pauses([[0, 0], [100, 1], [120, 0]], { sessions: [{ elapsed: 600, timer: 580 }] }), [{ startSec: 100, endSec: 120 }])
    assert.deepEqual(pauses([[120, 0], [100, 4], [0, 0]]), [{ startSec: 100, endSec: 120 }])
    assert.deepEqual(pauses([[0, 0], [100, 4], [100, 0], [600, 4]], { sessions: [{ elapsed: 600 }] }), [])
  })

  test('paused time the events do not explain means we do not know the pauses', () => {
    const known = (timer, elapsed = 600) => fit({ records: steady(0, 600), sessions: [{ elapsed, timer }], events: [[0, 0], [100, 4], [120, 0]] }).track.pauses !== null
    assert.deepEqual([known(580), known(571), known(570), known(null), known(580, 700)], [true, true, false, true, true])
  })

  test('without timer events, equal clocks and an unbroken recording mean no pauses', () => {
    const pauses = (timer, records = steady(0, 600)) => fit({ records, sessions: [{ elapsed: 600, timer }] }).track.pauses
    assert.deepEqual(pauses(600), [])
    assert.deepEqual([pauses(599), pauses(599.5)], [null, []])
    assert.deepEqual(pauses(600, [...steady(0, 300), ...steady(309, 600, 3, 900)]), [])
    assert.equal(pauses(600, [...steady(0, 300), ...steady(310, 600, 3, 900)]), null)
  })

  test('local time comes in quarters of an hour, up to 14 hours', () => {
    const offset = (sec) => fit({ records: steady(0, 60), activity: { utc: 60, local: 60 + sec } }).utcOffsetMin
    assert.deepEqual([offset(20_700), offset(20_702), offset(-12_600), offset(50_400), offset(51_300), offset(0)], [345, 345, -210, 840, null, 0])
    assert.equal(fit({ records: steady(0, 60) }).utcOffsetMin, null)
  })

  test('totals stand in for what was not recorded, and the other way round', () => {
    assert.deepEqual(fit({ records: steady(0, 60) }).summary, {
      distanceM: 180, elapsedSec: 60, timerSec: null, elevationGainM: null, avgHr: null, maxHr: null, startLat: null, startLon: null,
    })
    const totals = fit({ sessions: [{ elapsed: 600, timer: 590, metres: 1800 }] })
    assert.deepEqual([totals.track, totals.summary.distanceM, totals.summary.elapsedSec, totals.summary.timerSec], [null, 1800, 600, 590])
  })
})

describe('FIT files as watches pack them', () => {
  const u16 = (n) => [n & 255, n >> 8]
  const long = (n) => [...u16(n % 65536), ...u16(Math.floor(n / 65536))]
  const NIBBLES = [0, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400]
  const checksum = (bytes) => bytes.flatMap((byte) => [byte & 15, byte >> 4]).reduce((crc, nibble) => (crc >> 4) ^ NIBBLES[crc & 15] ^ NIBBLES[nibble], 0)
  const pack = (body) => {
    const header = [14, 0x10, ...u16(2100), ...long(body.length), ...Buffer.from('.FIT')]
    const all = [...header, ...u16(checksum(header)), ...body]
    return Buffer.from([...all, ...u16(checksum(all))])
  }
  const define = (local, message, fields, own = []) => [0x40 | (own.length ? 0x20 : 0) | local, 0, 0, ...u16(message), fields.length, ...fields.flat(), ...(own.length ? [own.length, ...own.flat()] : [])]
  const TIME = [253, 4, 0x86]
  const METRES = [5, 4, 0x86]
  const intro = [...define(0, 0, [[0, 1, 0], [4, 4, 0x86]]), 0, 4, ...long(T0)]
  const track = (body) => parseFit(pack([...intro, ...body])).track.points.map(({ t, d }) => [t, d])

  test('fields that an app on the watch added are skipped', () => {
    const app = [
      ...define(3, 207, [[3, 1, 2]]), 3, 0,
      ...define(4, 206, [[0, 1, 2], [1, 1, 2], [2, 1, 2], [3, 4, 7]]), ...[0, 1, 2].flatMap((number) => [4, 0, number, 2, ...Buffer.from('abc\0')]),
      ...define(1, 20, [TIME, METRES], [[0, 2, 0], [1, 1, 0], [2, 3, 0]]),
    ]
    const record = (sec, metres) => [1, ...long(T0 + sec), ...long(metres * 100), 7, 7, 7, 7, 7, 7]
    assert.deepEqual(track([...app, ...record(0, 0), ...record(10, 30), ...record(20, 60)]), [[0, 0], [10, 30], [20, 60]])
  })

  test('times packed into the first byte are read', () => {
    const from = T0 - (T0 % 32)
    const packed = (local, ...rows) => [...define(local, 20, [METRES]), ...rows.flatMap(([sec, metres]) => [0x80 | (local << 5) | sec, ...long(metres * 100)])]
    const body = [...define(1, 20, [TIME, METRES]), 1, ...long(from), ...long(0)]
    assert.deepEqual(track([...body, ...packed(2, [10, 30], [20, 60]), ...packed(3, [31, 93])]), [[0, 0], [10, 30], [20, 60], [31, 93]])
    assert.throws(() => track([...body, 0x80 | (3 << 5) | 1, 1, 1]), { name: 'ImportError' })
  })

  test('a file whose own length is wrong is refused', () => {
    const whole = pack([...intro, ...define(1, 20, [TIME, METRES]), 1, ...long(T0), ...long(0)])
    assert.throws(() => parseFit(whole.subarray(0, whole.length - 4)), /cut short/)
    assert.throws(() => parseFit(Buffer.alloc(MAX_FILE_BYTES + 1)), /Not a usable FIT file/)
  })
})

describe('TCX files', () => {
  const point = (sec, metres, extra = '') => `<Trackpoint><Time>${iso(sec)}</Time>${metres === null ? '' : `<DistanceMeters>${metres}</DistanceMeters>`}${extra}</Trackpoint>`
  const lap = (points, { start = iso(0), sec = '600', metres = '1800' } = {}) =>
    `<Lap${start ? ` StartTime="${start}"` : ''}>${sec ? `<TotalTimeSeconds>${sec}</TotalTimeSeconds>` : ''}${metres ? `<DistanceMeters>${metres}</DistanceMeters>` : ''}<Track>${points.join('')}</Track></Lap>`
  const activity = (body, { sport = 'Running', id = iso(0) } = {}) => `<Activity Sport="${sport}"><Id>${id}</Id>${body}</Activity>`
  const file = (...activities) => parseTcx(`<TrainingCenterDatabase><Activities>${activities.join('')}</Activities></TrainingCenterDatabase>`)
  const line = (from, to, base = 0) => Array.from({ length: (to - from) / 10 + 1 }, (_, i) => point(from + i * 10, base + i * 30))

  test('the run is found between other activities', () => {
    const ride = activity(lap(line(0, 100)), { sport: 'Biking' })
    assert.equal(file(ride, activity(lap(line(0, 600)))).summary.elapsedSec, 600)
    assert.deepEqual([file(ride).sport, file(activity(lap(line(0, 100)), { sport: 'running' })).sport], [null, 'run'])
    assert.throws(() => file(), /no activity/)
  })

  test('the start is the lap\'s, then the activity\'s, then the first point\'s, unless the distance came late', () => {
    const at = (points, lapOptions, options) => file(activity(lap(points, lapOptions), options)).startAt
    assert.equal(at(line(60, 600)), iso(0))
    assert.equal(at(line(70, 600)), iso(70))
    assert.equal(at(line(30, 600), { start: null }, { id: iso(20) }), iso(20))
    assert.equal(at(line(30, 600), { start: null }, { id: 'x' }), iso(30))
    assert.equal(at(line(30, 600), { start: iso(40) }), iso(30))
    assert.throws(() => at([], { start: null }, { id: 'x' }), /no start time/)
  })

  test('a point whose time does not fit is dropped, and one without a time or without a distance does no harm', () => {
    const timeless = '<Trackpoint><DistanceMeters>9000</DistanceMeters></Trackpoint>'
    const points = (...items) => file(activity(lap(items))).track.points.map(({ t, d }) => [t, d])
    // A time that goes back is a clock that was set while recording: the point is left out, not moved.
    assert.deepEqual(points(point(20, 60), point(0, 0), point(10, null), timeless, point(30, 90)), [[0, 0], [10, null], [30, 90]])
    assert.deepEqual(points(point(0, 0), point(10, null), timeless, point(20, 60), point(30, 90)), [[0, 0], [10, null], [20, 60], [30, 90]])
    assert.deepEqual(points(point(0, 0), point(10, 30), point(20, 60), point(5, 70), point(30, 90)), [[0, 0], [10, 30], [20, 60], [30, 90]])
  })

  test('heart rate, height and place are read, and only the rough place leaves', () => {
    const extra = (hr, lat) => `<Position><LatitudeDegrees>${lat}</LatitudeDegrees><LongitudeDegrees>77.5946</LongitudeDegrees></Position><AltitudeMeters>900</AltitudeMeters><HeartRateBpm><Value>${hr}</Value></HeartRateBpm>`
    const parsed = file(activity(lap([point(0, 0, extra(100, '')), point(10, 30, extra(150, 12.9716)), point(20, 60, extra(0, 40)), point(30, 90, '<HeartRateBpm>140</HeartRateBpm>')])))
    assert.deepEqual(parsed.track.points.map((item) => [item.alt, item.hr]), [[900, 100], [900, 150], [900, null], [null, 140]])
    assert.deepEqual([parsed.summary.avgHr, parsed.summary.maxHr, parsed.summary.startLat, parsed.summary.startLon], [130, 150, 13, 77.6])
    const bare = file(activity(lap(line(0, 100)))).summary
    assert.deepEqual([bare.avgHr, bare.maxHr, bare.startLat], [null, null, null])
  })

  test('laps are added up, and only a real restart of the distance is joined', () => {
    const two = (base) => file(activity(lap(line(0, 100)) + lap(line(110, 200, base), { start: iso(110) })))
    assert.deepEqual([two(330).summary.distanceM, two(330).summary.timerSec], [3600, 1200])
    assert.equal(two(330).track.points.at(-1).d, 600)
    assert.equal(two(0).track.points.at(-1).d, 570)
    assert.equal(two(260).track.points.at(-1).d, 530)
    const bare = file(activity(lap(line(0, 100), { sec: null, metres: null }))).summary
    assert.deepEqual([bare.distanceM, bare.timerSec, bare.elapsedSec], [300, null, 100])
    assert.equal(file(activity(lap([]))).summary.elapsedSec, 600)
  })

  test('a distance that restarts at every lap is joined every time, and gaps in it do not count as a restart', () => {
    const restarting = [0, 1, 2].map((i) => lap(line(i * 110, i * 110 + 100), { start: iso(i * 110) })).join('')
    assert.equal(file(activity(restarting)).track.points.at(-1).d, 900)
    const gap = lap(line(0, 100)) + lap([point(110, null), ...line(120, 200, 360)], { start: iso(110) })
    assert.equal(file(activity(gap)).track.points.at(-1).d, 600)
  })

  test('a late first distance still starts at zero, and a lap without totals is no trouble', () => {
    assert.deepEqual(file(activity(lap([point(20, 60, '<AltitudeMeters>7</AltitudeMeters>'), point(30, 90)]))).track.points[0], { t: 0, d: 0, alt: 7, hr: null })
    const summary = file(activity(lap(line(0, 100)) + lap(line(110, 200, 330), { sec: null, metres: null }))).summary
    assert.deepEqual([summary.distanceM, summary.timerSec], [1800, 600])
  })

  test('names may carry a prefix', () => {
    const text = `<t:TrainingCenterDatabase><t:Activities>${activity(lap(line(0, 100)))}</t:Activities></t:TrainingCenterDatabase>`
    assert.equal(parseTcx(text).track.points.at(-1).d, 300)
  })

  test('a long tag is no fault: that limit is for the website', () => {
    const text = makeTcx().replace('<Activity ', `<Activity a="${'x'.repeat(10_050)}" `)
    assert.equal(parseTcx(text).track.points.at(-1).d, 4500)
  })

  test('a file that is too large is refused', () => {
    assert.throws(() => parseTcx(' '.repeat(MAX_FILE_BYTES + 1)), /too large/)
    assert.throws(() => parseTcx(makeTcx({ seconds: 20 }).replace('?>', '?><!doctype x>')), /DOCTYPE/)
  })
})

describe('limits', () => {
  test('bytes in any wrapping, and nothing else', () => {
    const bytes = new Uint8Array([9, 104, 105, 9])
    assert.equal(toBuffer(new Uint8Array(bytes.buffer, 1, 2)).toString(), 'hi')
    assert.equal(toBuffer(bytes.buffer).length, 4)
    assert.equal(toBuffer('hi').toString(), 'hi')
    for (const bad of [null, 5, {}]) assert.throws(() => toBuffer(bad), { name: 'ImportError', message: 'Not a file' })
  })
  test('gzip is known by both of its first bytes, and size counts before and after unpacking', () => {
    for (const plain of [Buffer.from([0x1f, 0]), Buffer.from([0, 0x8b])]) assert.deepEqual(gunzipIfNeeded(plain), plain)
    assert.throws(() => gunzipIfNeeded(Buffer.from([0x1f, 0x8b, 1])), /could not be unpacked/)
    assert.throws(() => gunzipIfNeeded(Buffer.alloc(MAX_FILE_BYTES + 1)), /too large/)
    assert.equal(gunzipIfNeeded(gzipSync(Buffer.alloc(MAX_FILE_BYTES))).length, MAX_FILE_BYTES)
  })
  test('a position is rounded to about 11 km, or left out', () => {
    assert.deepEqual(roundPosition(12.9716, 77.5946), { startLat: 13, startLon: 77.6 })
    assert.deepEqual([roundPosition(90, -180), roundPosition(0, 5), roundPosition(-0.01, 5)], [{ startLat: 90, startLon: -180 }, { startLat: 0, startLon: 5 }, { startLat: 0, startLon: 5 }])
    for (const [lat, lon] of [[0, 0], [90.1, 5], [5, 180.1], [-91, 5], [null, 5], [5, undefined], ['5', '5']]) assert.deepEqual(roundPosition(lat, lon), { startLat: null, startLon: null })
  })
  test('points only move forward, and impossible values are unknown', () => {
    const points = cleanPoints([{ t: -1, d: 0 }, { t: 0, d: 0, hr: 0 }, { t: 5, d: -1, hr: 259 }, { t: 5, d: 12, alt: 3, hr: 100 }, { t: 4, d: 90 }, { t: null, d: 5 }, { t: 6, d: 20, hr: 260 }, { t: 6, hr: 99 }])
    assert.deepEqual(points, [{ t: 0, d: 0, alt: null, hr: null }, { t: 5, d: 12, alt: 3, hr: 259 }, { t: 6, d: 20, alt: null, hr: 99 }])
    const many = (count) => Array.from({ length: count }, (_, t) => ({ t }))
    assert.equal(cleanPoints(many(MAX_POINTS)).length, MAX_POINTS)
    assert.throws(() => cleanPoints(many(MAX_POINTS + 1)), /too many points/)
  })
  test('a track needs two readings and some movement', () => {
    const track = (...distances) => usableTrack(distances.map((d, t) => ({ t, d })), null)
    assert.deepEqual([track(0, null), track(0, 0), track(null, null)], [null, null, null])
    assert.equal(track(0, null, 1).points.length, 3)
  })
})

describe('the run that is stored', () => {
  const summary = { distanceM: 5000.04, elapsedSec: 1800.4, timerSec: 1700.4, elevationGainM: 12.4, avgHr: 150.6, maxHr: 170.2, startLat: 1, startLon: 30 }
  const build = (change = {}, more = {}) => toRun({ provider: 'polar', providerRunId: 7, parsed: { startAt: START, utcOffsetMin: 60, sport: 'trail', track: null, summary: { ...summary, ...change } }, ...more })

  test('from totals only', () => {
    assert.deepEqual(build(), {
      provider: 'polar', providerRunId: '7', startAt: START, utcOffsetMin: 60, name: 'Trail run', sport: 'trail', startLat: 1, startLon: 30, isRace: false, raceDistanceM: null,
      officialTimeSec: null, distanceM: 5000, elapsedSec: 1800, timerSec: 1700, pausedSec: 100, pauseCount: null, elevationGainM: 12, avgHr: 151, maxHr: 170, efforts: [], splits: [], detail: 'summary',
    })
    const clocks = (change) => {
      const run = build(change)
      return run && [run.elapsedSec, run.timerSec, run.pausedSec]
    }
    assert.deepEqual([clocks({ elapsedSec: null }), clocks({ timerSec: null }), clocks({ timerSec: 1900 }), clocks({ elapsedSec: null, timerSec: 0 })], [[1700, 1700, null], [1800, 1800, null], [1800, 1800, 0], null])
    assert.equal(build({ distanceM: 0 }), null)
  })
  test('from a track, with the totals only where the track is silent', () => {
    const track = (extra) => ({ points: [{ t: 0, d: 0, ...extra }, { t: 1000, d: 3000, ...extra }], pauses: [] })
    const from = (item, more) => toRun({ provider: 'polar', providerRunId: 'x', parsed: { startAt: START, utcOffsetMin: 0, sport: 'run', track: item, summary }, ...more })
    const silent = from(track({}))
    assert.deepEqual([silent.distanceM, silent.avgHr, silent.maxHr, silent.elevationGainM, silent.detail, silent.name], [3000, 151, 170, 12, 'samples', 'Run'])
    const full = from(track({ hr: 140, alt: 5 }), { detail: 'splits' })
    assert.deepEqual([full.avgHr, full.maxHr, full.elevationGainM, full.detail], [140, 140, 0, 'splits'])
    assert.equal(from({ points: [], pauses: null }), null)
  })
  test('what the brand states wins over the file', () => {
    const run = build({}, { known: { startAt: iso(5), utcOffsetMin: 0, sport: 'treadmill' } })
    assert.deepEqual([run.startAt, run.utcOffsetMin, run.sport, run.name], [iso(5), 0, 'treadmill', 'Treadmill run'])
    assert.equal(build({}, { known: { sport: 'ride' } }), null)
  })
  test('a guessed local time keeps to the usual one up to 90 minutes away', () => {
    const offset = (startLon, fallbackOffsetMin) => toRun({ provider: 'x', providerRunId: 'x', fallbackOffsetMin, parsed: { startAt: START, sport: 'run', track: null, summary: { ...summary, startLon } } }).utcOffsetMin
    assert.deepEqual([offset(30, 209), offset(30, 210), offset(30, 31), offset(30, 30), offset(null, null), offset(-0.1, null), offset(null, 841), offset(null, 840), offset(-165, 720)], [209, 120, 31, 120, 0, 0, 0, 840, 720])
  })
})
