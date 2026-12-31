// Whole files the way watches write them. All runs are invented. Unless a test says otherwise the runner goes
// at 4 m/s, so by hand: 1 km = 250 s, 1 mile = 1609.34 / 4 = 402 s, 5 km = 1250 s.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFit, parseTcx, toRun } from '../../server/import/index.js'
import { effort } from './helpers.js'
import {
  INVALID, SPORT, SUB, activity, fileId, fitFile, fitTime, lap, record, session, tcxActivity, tcxFile, tcxLap, timerEvent, trackpoint,
} from './watch-files.js'

const START = '2026-12-20T06:00:00Z'
const T0 = fitTime(START)
const SEC = 1250
const toStored = (parsed, extra = {}) => toRun({ provider: 'coros', providerRunId: 'r1', parsed, ...extra })
const range = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)

const go = timerEvent(T0, 'start')
const stop = (sec = SEC) => timerEvent(T0 + sec, 'stopAll')
const totals = (extra = {}) => ({ start: T0, end: T0 + SEC, d: 5000, ...extra })
const steady = (more = () => ({})) => range(0, SEC).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150, ...more(sec) }))
const tail = (extra) => [lap(totals(extra)), session(totals(extra)), activity(T0 + SEC, 330)]
const whole = (records = steady(), options) => fitFile([fileId(T0), go, ...records, stop(), ...tail()], options)

/** The numbers of a 5 km run in 20:50 without a stop. */
function assertSteady5k(run, message) {
  assert.ok(run, message)
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec, run.pauseCount], [5000, 1250, 1250, 0, 0], message)
  assert.deepEqual(run.splits.map((split) => [split.km, split.sec, split.pausedSec]), [1, 2, 3, 4, 5].map((km) => [km, 250, 0]), message)
  assert.deepEqual([1000, 1609.34, 5000].map((m) => [effort(run, m).nonstopSec, effort(run, m).watchSec]), [[250, 250], [402, 402], [1250, 1250]], message)
}

/** The numbers of the same run with a 90 s stop after 600 s, which is at 2400 m. */
function assertPaused5k(run) {
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec, run.pauseCount], [5000, 1340, 1250, 90, 1])
  assert.deepEqual(run.splits.map((split) => [split.sec, split.pausedSec]), [[250, 0], [250, 0], [250, 90], [250, 0], [250, 0]])
  assert.equal(effort(run, 1000).nonstopSec, 250)
  assert.equal(effort(run, 1609.34).nonstopSec, 402)
  // 2400 m before the stop and 2600 m after it: 5 km without stopping never happened.
  assert.deepEqual([effort(run, 5000).nonstopSec, effort(run, 5000).watchSec, effort(run, 5000).watchPausedSec], [null, 1250, 90])
}

test('Garmin: smart recording with an auto-pause and a lap per kilometre', () => {
  // Records come 1 to 7 s apart. The watch writes one when it stops and one when it starts again.
  const steps = [1, 4, 2, 7, 3, 6]
  const smart = (from, to) => {
    const times = [from]
    for (let i = 0; times.at(-1) < to; i += 1) times.push(Math.min(to, times.at(-1) + steps[i % steps.length]))
    return times
  }
  const place = { alt: 900, lat: 12.9716, lon: 77.5946 }
  const laps = [0, 250, 500, 840, 1090].map((from, i) => {
    const to = [250, 500, 840, 1090, 1340][i]
    return lap({ start: T0 + from, end: T0 + to, timer: 250, d: 1000 })
  })
  const run = toStored(parseFit(fitFile([
    fileId(T0), go,
    ...smart(0, 600).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150, ...place })),
    timerEvent(T0 + 600, 'stopAll', true), timerEvent(T0 + 690, 'start', true),
    ...smart(690, 1340).map((sec) => record(T0 + sec, { d: (sec - 90) * 4, hr: 150, ...place })),
    stop(1340), ...laps, session({ start: T0, end: T0 + 1340, timer: 1250, d: 5000 }), activity(T0 + 1340, 330),
  ])))
  assertPaused5k(run)
  assert.deepEqual([run.utcOffsetMin, run.startLat, run.startLon, run.elevationGainM, run.avgHr], [330, 13, 77.6, 0, 150])
})

test('a stop of 6 s at a crossing is counted, and does not break a best effort', () => {
  const run = toStored(parseFit(fitFile([
    fileId(T0), go, ...range(0, 600).map((sec) => record(T0 + sec, { d: sec * 4 })),
    timerEvent(T0 + 600, 'stopAll', true), timerEvent(T0 + 606, 'start', true),
    ...range(606, 1256).map((sec) => record(T0 + sec, { d: (sec - 6) * 4 })),
    stop(1256), session({ start: T0, end: T0 + 1256, timer: 1250, d: 5000 }),
  ])))
  assert.deepEqual([run.elapsedSec, run.timerSec, run.pausedSec], [1256, 1250, 6])
  assert.deepEqual([effort(run, 5000).nonstopSec, effort(run, 5000).watchSec, effort(run, 5000).watchPausedSec], [1256, 1250, 6])
})

test('a watch that goes on writing records while its timer is stopped', () => {
  const run = toStored(parseFit(fitFile([
    fileId(T0), go, ...range(0, 1340).map((sec) => record(T0 + sec, { d: (sec <= 600 ? sec : Math.max(600, sec - 90)) * 4, hr: 150 })),
    timerEvent(T0 + 600, 'stop'), timerEvent(T0 + 690, 'start'), stop(1340), session({ start: T0, end: T0 + 1340, timer: 1250, d: 5000 }),
  ])))
  assertPaused5k(run)
})

test('a file with several legs gives the longest run, whichever way the distance is counted', () => {
  // Run 3 km, change 60 s, ride 10 km at 10 m/s, change 40 s, run 5 km.
  const legs = [[0, 750, 4, SPORT.running], [750, 810, 0, SPORT.transition], [810, 1810, 10, SPORT.cycling], [1810, 1850, 0, SPORT.transition], [1850, 3100, 4, SPORT.running]]
  for (const carriesOn of [true, false]) {
    let before = 0
    const messages = legs.flatMap(([from, to, speed, sport]) => {
      const base = carriesOn ? before : 0
      before += (to - from) * speed
      // The last record of a leg and the first of the next share a second.
      const records = range(from, to).map((sec) => record(T0 + sec, { d: base + (sec - from) * speed, hr: 150 }))
      const values = { start: T0 + from, end: T0 + to, d: (to - from) * speed, sport }
      return [...records, lap(values), session(values)]
    })
    const parsed = parseFit(fitFile([fileId(T0), go, ...messages, stop(3100), activity(T0 + 3100, 330, 5)]))
    assert.equal(parsed.startAt, '2026-12-20T06:30:50.000Z')
    assertSteady5k(toStored(parsed), carriesOn ? 'distance carries on' : 'distance starts again')
  }
})

test('missing lap, session and activity messages', () => {
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), session(totals())]))), 'no lap')
  const sport = { mesg: 12, fields: [[0, 'enum', SPORT.running], [1, 'enum', SUB.trail]] }
  const noSession = toStored(parseFit(fitFile([fileId(T0), sport, go, ...steady()])))
  assertSteady5k(noSession, 'no session: the sport message says what it was')
  assert.equal(noSession.sport, 'trail')
  const lapOnly = toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), lap(totals({ sub: SUB.treadmill }))])))
  assertSteady5k(lapOnly, 'no session: the lap says what it was')
  assert.equal(lapOnly.sport, 'treadmill')

  const silent = parseFit(fitFile([fileId(T0), go, ...steady(), stop()]))
  assert.deepEqual([silent.sport, silent.sportStated], [null, false])
  assert.equal(toStored(silent), null)
  assertSteady5k(toStored(silent, { known: { sport: 'run' } }), 'the brand says what it was')
  const ride = parseFit(fitFile([fileId(T0), go, ...steady(), stop(), session(totals({ sport: SPORT.cycling }))]))
  assert.deepEqual([ride.sport, ride.sportStated], [null, true])
})

test('fields added by a watch app never replace the fields of the watch', () => {
  const developer = { mesg: 207, fields: [[3, 'uint8', 0], [4, 'uint32', 1]] }
  const describe = (number, type, name, units) => ({ mesg: 206, fields: [[0, 'uint8', 0], [1, 'uint8', number], [2, 'uint8', type], [3, 'string', name], [8, 'string', units]] })
  const records = range(0, SEC).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150 }, { dev: [[0, 'float32', sec * 0.004], [1, 'uint8', 99]] }))
  // The app calls its fields "distance", in kilometres, and "heart_rate".
  for (const bigEndian of [false, true]) {
    const run = toStored(parseFit(fitFile([
      fileId(T0), developer, describe(0, 0x88, 'distance', 'km'), describe(1, 0x02, 'heart_rate', 'bpm'), go, ...records, stop(), ...tail(),
    ], { bigEndian })))
    assertSteady5k(run)
    assert.deepEqual([run.avgHr, run.maxHr], [150, 150])
  }
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), go, ...records, stop(), ...tail()]))), 'fields nobody described')
  const damaged = fitFile([fileId(T0), developer, describe(0, 0x88, 'distance', 'km'), go, ...records, stop(), ...tail()])
  damaged[2000] ^= 0xff
  assert.throws(() => parseFit(damaged), { name: 'ImportError' })
})

test('values marked invalid are left out, one by one', () => {
  const records = range(0, SEC).map((sec) => ({
    mesg: 20,
    fields: [
      [253, 'uint32', T0 + sec], [0, 'sint32', INVALID.sint32], [1, 'sint32', INVALID.sint32], [2, 'uint16', sec % 2 ? INVALID.uint16 : (900 + 500) * 5],
      [3, 'uint8', sec % 3 ? 150 : INVALID.uint8], [5, 'uint32', sec % 5 ? sec * 400 : INVALID.uint32], [6, 'uint16', INVALID.uint16],
    ],
  }))
  const unknown = {
    mesg: 18,
    fields: [
      [253, 'uint32', T0 + SEC], [2, 'uint32', T0], [7, 'uint32', INVALID.uint32], [8, 'uint32', INVALID.uint32], [9, 'uint32', INVALID.uint32],
      [5, 'enum', SPORT.running], [6, 'enum', SUB.generic], [16, 'uint8', INVALID.uint8], [17, 'uint8', INVALID.uint8], [22, 'uint16', INVALID.uint16],
    ],
  }
  const run = toStored(parseFit(fitFile([fileId(T0), go, ...records, stop(), unknown])))
  // Second 1250 has no distance, so the last reading is at 1249 s: 4996 m.
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec], [4996, 1250, 1250])
  assert.deepEqual(run.splits.map((split) => split.sec), [250, 250, 250, 250])
  assert.deepEqual([run.avgHr, run.maxHr, run.elevationGainM, run.startLat, run.startLon], [150, 150, 0, null, null])
})

test('one wrong time costs one record, wherever it is', () => {
  const day = 86_400
  for (const [name, wrong, index] of [
    ['future', T0 + 6 * day, 300], ['past', T0 - 6 * day, 300], ['future, first', T0 + 6 * day, 0], ['past, first', T0 - 6 * day, 0],
    ['future, last', T0 + 6 * day, SEC + 1], ['a minute ahead', T0 + 360, 300],
  ]) {
    const records = steady()
    records.splice(index, 0, record(wrong, { d: Math.max(0, index - 1) * 4, hr: 150 }))
    const parsed = parseFit(whole(records))
    assert.equal(parsed.startAt, '2026-12-20T06:00:00.000Z', name)
    assertSteady5k(toStored(parsed), name)
  }
})

test('a clock that is set during the run does not change the run', () => {
  const stepped = (at, bySec) => {
    const times = range(0, SEC).map((sec) => T0 + sec + (sec > at ? bySec : 0))
    // The watch wrote its start with the old clock and everything else with the new one.
    const end = times.at(-1)
    return parseFit(fitFile([
      fileId(T0), go, ...times.map((time, sec) => record(time, { d: sec * 4, hr: 150 })), timerEvent(end, 'stopAll'),
      session({ start: T0, end, elapsed: SEC, d: 5000 }), activity(end, 330),
    ]))
  }
  const forward = stepped(30, 7200)
  assertSteady5k(toStored(forward), 'two hours forward after 30 s')
  assert.equal(forward.startAt, '2026-12-20T08:00:00.000Z', 'the new clock is the right one')
  const back = stepped(300, -60)
  assertSteady5k(toStored(back), 'a minute back after 300 s')
  assert.equal(back.startAt, '2026-12-20T05:59:00.000Z')
})

test('a real pause is not taken for a clock that was set', () => {
  // The total leaves the pause out, as some apps write it. The timer events still show it.
  const messages = (events) => fitFile([
    fileId(T0), ...(events ? [go] : []), ...range(0, 600).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150 })),
    ...(events ? [timerEvent(T0 + 600, 'stopAll'), timerEvent(T0 + 690, 'start')] : []),
    ...range(690, 1340).map((sec) => record(T0 + sec, { d: (sec - 90) * 4, hr: 150 })), ...(events ? [stop(1340)] : []),
    session({ start: T0, end: T0 + 1340, elapsed: 1250, timer: 1250, d: 5000 }),
  ])
  for (const events of [true, false]) {
    const parsed = parseFit(messages(events))
    assert.equal(parsed.startAt, '2026-12-20T06:00:00.000Z')
    assertPaused5k(toStored(parsed))
  }
})

test('records written after the last stop, while the runner looks at the watch, are not part of the run', () => {
  const after = range(1, 40).map((sec) => record(T0 + SEC + sec, { d: 5000 + (sec % 3), hr: 110 }))
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), ...after, ...tail()]))), 'with totals')
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), ...after])), { known: { sport: 'run' } }), 'without totals')
  // A stop that was not the last one: the runner went on, and the watch did not write the start.
  const wentOn = toStored(parseFit(fitFile([
    fileId(T0), go, ...range(0, 600).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150 })), timerEvent(T0 + 600, 'stopAll'),
    ...range(690, 1340).map((sec) => record(T0 + sec, { d: (sec - 90) * 4, hr: 150 })), session({ start: T0, end: T0 + 1340, timer: 1250, d: 5000 }),
  ])))
  assertPaused5k(wentOn)
})

test('laps in miles, the pause written as "stop and disable", and a climb in the long altitude field', () => {
  // A lap every 1609.34 m, which is every 402.335 s. The kilometres are still ours: 250 s each.
  const miles = [0, 1, 2].map((i) => lap({ start: T0 + Math.round(i * 402.335), end: T0 + Math.round((i + 1) * 402.335), d: 1609.34 }))
  const rest = lap({ start: T0 + 1207, end: T0 + SEC, d: 5000 - 3 * 1609.34 })
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), ...miles, rest, session(totals()), activity(T0 + SEC, 330)]))), 'laps in miles')

  // Event type 9, stop_disable_all, is what some watches write for a pause.
  const disable = (sec) => ({ mesg: 21, fields: [[253, 'uint32', T0 + sec], [0, 'enum', 0], [1, 'enum', 9]] })
  assertPaused5k(toStored(parseFit(fitFile([
    fileId(T0), go, ...range(0, 600).map((sec) => record(T0 + sec, { d: sec * 4, hr: 150 })), disable(600), timerEvent(T0 + 690, 'start'),
    ...range(690, 1340).map((sec) => record(T0 + sec, { d: (sec - 90) * 4, hr: 150 })), disable(1340), session({ start: T0, end: T0 + 1340, timer: 1250, d: 5000 }),
  ]))))

  // Field 78, enhanced_altitude, in 0.2 m steps with the short field marked invalid. 8 cm a second for 1250 s is 100 m.
  const climbing = range(0, SEC).map((sec) => ({
    mesg: 20, fields: [[253, 'uint32', T0 + sec], [78, 'uint32', Math.round((900 + sec * 0.08 + 500) * 5)], [2, 'uint16', INVALID.uint16], [5, 'uint32', sec * 400]],
  }))
  const climbed = toStored(parseFit(whole(climbing)))
  assertSteady5k(climbed)
  assert.equal(climbed.elevationGainM, 100)
})

test('waiting for satellites with the watch running is time on the watch, not a pause', () => {
  // 45 s of records with a heart rate and no distance, then 5 km. The watch says 1295 s, and so do we.
  const run = toStored(parseFit(fitFile([
    fileId(T0), go, ...range(0, 44).map((sec) => record(T0 + sec, { hr: 100 })), ...range(45, SEC + 45).map((sec) => record(T0 + sec, { d: (sec - 45) * 4, hr: 150 })),
    stop(SEC + 45), session({ start: T0, end: T0 + SEC + 45, d: 5000 }),
  ])))
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec], [5000, 1295, 1295, 0])
  assert.deepEqual(run.splits.map((split) => split.sec), [295, 250, 250, 250, 250])
  assert.deepEqual([effort(run, 1000).nonstopSec, effort(run, 5000).nonstopSec], [250, 1250])
  // (45 * 100 + 1250 * 150) / 1295 = 148.3
  assert.equal(run.avgHr, 148)
})

test('a treadmill run with a foot pod', () => {
  const run = toStored(parseFit(fitFile([fileId(T0), go, ...steady(), stop(), ...tail({ sub: SUB.treadmill })])))
  assertSteady5k(run)
  assert.deepEqual([run.sport, run.name, run.startLat, run.startLon, run.utcOffsetMin], ['treadmill', 'Treadmill run', null, null, 330])
})

test('a run across midnight, and one across the change to summer time', () => {
  const at = (iso, offsetMin) => {
    const from = fitTime(iso)
    return parseFit(fitFile([
      fileId(from), timerEvent(from, 'start'), ...range(0, SEC).map((sec) => record(from + sec, { d: sec * 4 })), timerEvent(from + SEC, 'stopAll'),
      session({ start: from, end: from + SEC, d: 5000 }), activity(from + SEC, offsetMin),
    ]))
  }
  // 23:50 in India to 00:10:50 the next day. It belongs to the day it started.
  const midnight = toStored(at('2026-12-20T18:20:00Z', 330))
  assertSteady5k(midnight)
  assert.equal(new Date(Date.parse(midnight.startAt) + midnight.utcOffsetMin * 60_000).toISOString(), '2026-12-20T23:50:00.000Z')
  // 01:50 to 03:10:50 on the clock in New York. FIT gives the local time at the end only, so without help from the
  // brand the start shows as 02:50. The length of the run is not affected.
  const summer = at('2026-03-08T06:50:00Z', -240)
  assertSteady5k(toStored(summer))
  assert.equal(toStored(summer).utcOffsetMin, -240)
  assert.equal(toStored(summer, { known: { utcOffsetMin: -300 } }).utcOffsetMin, -300, 'the offset at the start, from the brand, wins')
})

test('a file cut off on the way is refused wherever the cut is', () => {
  for (const cutAt of [0.001, 0.1, 0.5, 0.9, 0.9999]) assert.throws(() => parseFit(whole(steady(), { cutAt })), { name: 'ImportError' }, String(cutAt))
})

test('every way the protocol allows to write the same run', () => {
  const short = [record(T0, { d: 0, hr: 150 }), ...range(1, SEC).map((sec) => record(0, { d: sec * 4, hr: 150 }, { short: (T0 + sec) & 31 }))]
  assertSteady5k(toStored(parseFit(whole(short))), 'compressed timestamps')
  assertSteady5k(toStored(parseFit(whole(steady(), { bigEndian: true }))), 'big endian')
  assertSteady5k(toStored(parseFit(whole(steady(), { header: 12 }))), '12 byte header')
  assertSteady5k(toStored(parseFit(whole(steady(), { headerCrc: false }))), 'no header checksum')
  assertSteady5k(toStored(parseFit(fitFile([fileId(T0), activity(T0 + SEC, 330), session(totals()), lap(totals()), go, ...steady(), stop()]))), 'totals first')
  assertSteady5k(toStored(parseFit(Buffer.concat([whole(), whole()]))), 'chained files')
})

// ---- TCX ----

const iso = (sec, from = START) => new Date(Date.parse(from) + sec * 1000).toISOString()
const tcxRun = (parsed, extra) => toRun({ provider: 'polar', providerRunId: 'r1', parsed, known: { sport: 'run' }, ...extra })
const points = (from, to, metresAt, more = {}) => range(from, to, 5).map((sec) => trackpoint(iso(sec), { d: metresAt(sec), hr: 150, ...more }))

test('TCX: a stop between two tracks of one lap, and a second shared by two laps', () => {
  const place = { alt: 900, lat: 12.9716, lon: 77.5946 }
  const early = (sec) => sec * 4
  const late = (sec) => (sec - 90) * 4
  const parsed = parseTcx(tcxFile(tcxActivity(START, [
    tcxLap(START, { sec: 750, d: 3000 }, [points(0, 600, early, place), points(690, 840, late, place)]),
    tcxLap(iso(840), { sec: 500, d: 2000 }, [points(840, 1340, late, place)]),
  ])))
  assertPaused5k(tcxRun(parsed))
  assert.deepEqual([parsed.summary.distanceM, parsed.summary.timerSec, parsed.summary.elapsedSec], [5000, 1250, 1340])
  assert.deepEqual([parsed.summary.startLat, parsed.summary.startLon], [13, 77.6])
})

const steadyTcx = (inside) => tcxFile(tcxActivity(START, [tcxLap(START, { sec: SEC, d: 5000 }, [inside ?? points(0, SEC, (sec) => sec * 4)])]))

test('TCX: a treadmill run has no positions, and Other leaves the sport to the brand', () => {
  const parsed = parseTcx(steadyTcx().replace('Sport="Running"', 'Sport="Other"'))
  assert.equal(parsed.sport, null)
  const run = tcxRun(parsed, { known: { sport: 'treadmill', utcOffsetMin: 330 } })
  assertSteady5k(run)
  assert.deepEqual([run.sport, run.startLat, run.utcOffsetMin], ['treadmill', null, 330])
})

test('TCX: one wrong time costs one point', () => {
  const day = 86_400
  for (const [name, wrong, index] of [['future', 6 * day, 60], ['past', -6 * day, 60], ['future, last', 6 * day, 251], ['past, first', -6 * day, 0]]) {
    const list = points(0, SEC, (sec) => sec * 4)
    list.splice(index, 0, trackpoint(iso(wrong), { d: Math.max(0, index - 1) * 20, hr: 150 }))
    assertSteady5k(tcxRun(parseTcx(steadyTcx(list))), name)
  }
})

test('TCX: laps out of order, and times without a zone', () => {
  const laps = [
    tcxLap(iso(625), { sec: 625, d: 2500 }, [points(625, 1250, (sec) => sec * 4)]), tcxLap(START, { sec: 625, d: 2500 }, [points(0, 625, (sec) => sec * 4)]),
  ]
  assertSteady5k(tcxRun(parseTcx(tcxFile(tcxActivity(START, laps)))))
  const zoneless = parseTcx(steadyTcx().replaceAll(/(\d\d:\d\d:\d\d)(?:\.000)?Z/g, '$1'))
  assert.equal(zoneless.startAt, '2026-12-20T06:00:00.000Z', 'UTC, whatever zone the server is in')
  assertSteady5k(tcxRun(zoneless))
})

test('TCX: the run inside a multisport session', () => {
  const part = (from, sec, speed, sport) => tcxActivity(iso(from), [
    tcxLap(iso(from), { sec, d: sec * speed }, [points(from, from + sec, (at) => (at - from) * speed)]),
  ], sport)
  const parsed = parseTcx(tcxFile(`<MultiSportSession><Id>${START}</Id><FirstSport>${part(0, 500, 4, 'Running')}</FirstSport>` +
    `<NextSport>${part(560, 1000, 10, 'Biking')}</NextSport><NextSport>${part(1600, SEC, 4, 'Running')}</NextSport></MultiSportSession>`))
  assert.equal(parsed.startAt, '2026-12-20T06:26:40.000Z')
  assertSteady5k(tcxRun(parsed))
})

test('TCX: a file cut off half way is refused', () => {
  const text = steadyTcx()
  for (const part of [0.05, 0.5, 0.95]) assert.throws(() => parseTcx(text.slice(0, Math.floor(text.length * part))), { name: 'ImportError' })
})
