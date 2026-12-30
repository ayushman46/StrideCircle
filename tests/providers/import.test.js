import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import { gunzipIfNeeded, parseFit, parseTcx, toRun } from '../../server/import/index.js'
import { SPORT, SUB, effort, makeFit, makeTcx } from './helpers.js'

const run = (parsed, extra = {}) => toRun({ provider: 'coros', providerRunId: 'a1', parsed, ...extra })

test('a FIT run keeps its distance, clocks and local time', () => {
  const parsed = parseFit(makeFit())
  assert.equal(parsed.startAt, '2026-12-20T06:00:00.000Z')
  assert.equal(parsed.utcOffsetMin, 330)
  assert.equal(parsed.sport, 'run')
  const result = run(parsed)
  assert.equal(result.distanceM, 4500)
  assert.equal(result.elapsedSec, 1500)
  assert.equal(result.timerSec, 1500)
  assert.equal(result.pausedSec, 0)
  assert.equal(result.avgHr, 150)
  assert.equal(result.splits.length, 4)
  assert.equal(result.detail, 'samples')
})

test('a timer pause shows up as paused time and is hidden from the watch clock only', () => {
  const parsed = parseFit(makeFit({ seconds: 2200, pauses: [[600, 1057]] }))
  assert.deepEqual(parsed.track.pauses, [{ startSec: 600, endSec: 1057 }])
  const result = run(parsed)
  assert.equal(result.pausedSec, 457)
  assert.equal(result.pauseCount, 1)
  assert.equal(result.elapsedSec, 2200)
  assert.equal(result.timerSec, 1743)
  const fiveK = effort(result, 5000)
  assert.equal(fiveK.watchPausedSec, 457)
  assert.ok(Math.abs(fiveK.watchSec - 5000 / 3) <= 2)
  assert.equal(fiveK.nonstopSec, null)
})

test('pauses missing from the FIT events are found from the totals and the gap', () => {
  const parsed = parseFit(makeFit({ seconds: 1500, pauses: [[600, 700]], events: false }))
  assert.equal(parsed.track.pauses, null)
  const result = run(parsed)
  assert.equal(result.pausedSec, 100)
  assert.equal(result.pauseCount, 1)
})

test('only a rounded start position leaves the parser', () => {
  const parsed = parseFit(makeFit())
  assert.equal(parsed.summary.startLat, 13)
  assert.equal(parsed.summary.startLon, 77.6)
  assert.doesNotMatch(JSON.stringify(parsed), /12\.97|77\.59|position/)
  assert.doesNotMatch(JSON.stringify(run(parsed)), /12\.97|77\.59|points|track/)
})

test('sports are mapped from the file', () => {
  assert.equal(parseFit(makeFit({ seconds: 60, subSport: SUB.trail })).sport, 'trail')
  assert.equal(parseFit(makeFit({ seconds: 60, subSport: SUB.treadmill })).sport, 'treadmill')
  const ride = parseFit(makeFit({ seconds: 60, sport: SPORT.cycling }))
  assert.equal(ride.sport, null)
  assert.equal(run(ride), null)
})

test('without distance samples the run falls back to its totals', () => {
  const parsed = parseFit(makeFit({ distance: false, pauses: [[100, 200]] }))
  assert.equal(parsed.track, null)
  const result = run(parsed)
  assert.equal(result.detail, 'summary')
  assert.equal(result.distanceM, 4200)
  assert.equal(result.elapsedSec, 1500)
  assert.equal(result.timerSec, 1400)
  assert.equal(result.pausedSec, 100)
  assert.deepEqual(result.efforts, [])
})

test('an unknown local time is estimated from the longitude', () => {
  assert.equal(run(parseFit(makeFit({ offsetMin: null }))).utcOffsetMin, 300)
  assert.equal(run(parseFit(makeFit({ offsetMin: null })), { known: { utcOffsetMin: 330 } }).utcOffsetMin, 330)
})

test('broken FIT files are refused', () => {
  const good = makeFit({ seconds: 100 })
  const flipped = Buffer.from(good)
  flipped[200] ^= 0xff
  const manyMessages = Buffer.alloc(3 * 1024 * 1024)
  makeFit({ seconds: 1 }).copy(manyMessages)
  manyMessages.writeUInt32LE(manyMessages.length - 16, 4)
  manyMessages.set([0x40, 0, 0, 20, 0, 0], 14) // a message type with no fields: one byte per message
  manyMessages.fill(0, 20)
  assert.throws(() => parseFit(manyMessages), /too many messages/)
  for (const bad of [Buffer.alloc(0), Buffer.from('not a fit file at all'), good.subarray(0, 300), flipped, Buffer.alloc(16 * 1024 * 1024)]) {
    assert.throws(() => parseFit(bad), { name: 'ImportError' })
  }
})

test('a zip bomb stops at the size limit', () => {
  const bomb = gzipSync(Buffer.alloc(40 * 1024 * 1024))
  assert.ok(bomb.length < 100_000)
  assert.throws(() => gunzipIfNeeded(bomb), { name: 'ImportError' })
  assert.equal(gunzipIfNeeded(gzipSync('hello')).toString(), 'hello')
  assert.equal(gunzipIfNeeded(Buffer.from('plain')).toString(), 'plain')
})

test('a TCX run has no explicit pauses, and the engine finds the gap', () => {
  const parsed = parseTcx(makeTcx({ seconds: 1500, pause: [600, 720] }))
  assert.equal(parsed.track.pauses, null)
  assert.equal(parsed.sport, 'run')
  assert.equal(parsed.summary.startLat, 13)
  const result = run(parsed)
  assert.equal(result.distanceM, 4140)
  assert.equal(result.elapsedSec, 1500)
  assert.equal(result.pausedSec, 120)
  assert.equal(result.avgHr, 151)
})

test('TCX with a DOCTYPE or broken XML is refused', () => {
  const entities = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>'
  const attack = makeTcx({ seconds: 20 }).replace('?>', `?>${entities}`)
  for (const bad of [attack, '<a><b></a>', '', 'hello', makeTcx({ seconds: 20 }).slice(0, 400)]) {
    assert.throws(() => parseTcx(bad), { name: 'ImportError' })
  }
  assert.throws(() => parseTcx(null), { name: 'ImportError' })
})

test('a TCX that restarts its distance every lap is joined up', () => {
  const lap = (from, start) => `<Lap StartTime="${start}"><TotalTimeSeconds>400</TotalTimeSeconds><Track>${[0, 100, 200, 300, 400]
    .map((sec) => `<Trackpoint><Time>${new Date(Date.parse('2026-12-20T06:00:00Z') + (from + sec) * 1000).toISOString()}</Time><DistanceMeters>${sec * 3}</DistanceMeters></Trackpoint>`).join('')}</Track></Lap>`
  const text = `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>2026-12-20T06:00:00Z</Id>${lap(0, '2026-12-20T06:00:00Z')}${lap(401, '2026-12-20T06:06:41Z')}</Activity></Activities></TrainingCenterDatabase>`
  assert.equal(run(parseTcx(text)).distanceM, 2400)
})

test('the usual offset of the runner beats the rough hour nearby, and loses far away', () => {
  const offset = (fit, fallbackOffsetMin, extra = {}) => run(parseFit(makeFit({ offsetMin: null, seconds: 60, ...fit })), { fallbackOffsetMin, ...extra }).utcOffsetMin
  assert.equal(offset({}, 330), 330)
  assert.equal(offset({ lon: 88.4 }, 330), 330, 'Kolkata, where the rough hour is +6:00')
  assert.equal(offset({ lon: 100.5 }, 330), 420, 'on holiday in Bangkok')
  assert.equal(offset({ lon: -0.1 }, 330), 0, 'on holiday in London')
  assert.equal(offset({ lon: -175.2 }, 780), 780, 'Tonga: the other side of the date line')
  assert.equal(offset({ lat: 0, lon: 0 }, 330), 330, 'a treadmill has no position')
  for (const bad of [null, undefined, NaN, 5000, '330']) assert.equal(offset({}, bad), 300)
  assert.equal(offset({}, 330, { known: { utcOffsetMin: 345 } }), 345)
  assert.equal(run(parseFit(makeFit({ offsetMin: 60 })), { fallbackOffsetMin: 330 }).utcOffsetMin, 60, 'the file knows best')
})

test('a second spread over two FIT records keeps its distance', () => {
  const result = run(parseFit(makeFit({ hrApart: true })))
  assert.equal(result.detail, 'samples')
  assert.equal(result.distanceM, 4500)
  assert.equal(result.avgHr, 150)
})

test('standing still while the watch runs on is not called a pause', () => {
  const result = run(parseFit(makeFit({ timer: false, still: [600, 660] })))
  assert.equal(result.timerSec, 1500, 'the watch shows 25:00')
  assert.equal(result.pausedSec, 0)
  // The same file with a hole in the recording is still searched for pauses.
  const hole = parseFit(makeFit({ timer: false, pauses: [[600, 660]] }))
  assert.equal(hole.track.pauses, null)
  assert.equal(run(hole).pausedSec, 60)
})
