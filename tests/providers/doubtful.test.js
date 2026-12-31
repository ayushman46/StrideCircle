// Recordings that are not a run all the way: a car ride home left on the watch, a ride saved as a run. A wrong record
// is worse than no record, so the reader stops where the watch itself counted no steps at a speed nobody strolls at.
// All runs are invented. The runner goes at 4 m/s with 85 strides a minute: 5 km = 1250 s, 1 km = 250 s.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFit, parseTcx, toRun } from '../../server/import/index.js'
import { honestRecords } from '../../shared/engine/index.js'
import { effort } from './helpers.js'
import { fileId, fitFile, fitTime, record, session, tcxActivity, tcxFile, tcxLap, timerEvent, trackpoint } from './watch-files.js'

const START = '2026-12-20T06:00:00Z'
const T0 = fitTime(START)
const range = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)
const stored = (parsed) => toRun({ provider: 'coros', providerRunId: 'r1', parsed, known: { sport: 'run' } })
const records = (run) => honestRecords({ runs: [run] }).records.map((item) => [item.label, item.nonstop?.sec ?? null])
const iso = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()

/** `parts` is a list of [seconds, metres a second, strides a minute]. One record a second. */
function fit(parts, { noCadence = false } = {}) {
  const messages = [fileId(T0), timerEvent(T0, 'start'), record(T0, { d: 0, hr: 150, ...(noCadence ? {} : { cad: parts[0][2] }) })]
  let sec = 0
  let metres = 0
  for (const [length, speed, cad] of parts) {
    for (let i = 0; i < length; i += 1) {
      sec += 1
      metres += speed
      messages.push(record(T0 + sec, { d: metres, hr: 150, ...(noCadence ? {} : { cad }) }))
    }
  }
  return fitFile([...messages, timerEvent(T0 + sec, 'stopAll'), session({ start: T0, end: T0 + sec, d: metres })])
}

function assertFiveKm(run, message) {
  assert.ok(run, message)
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec], [5000, 1250, 1250, 0], message)
  assert.deepEqual(run.splits.map((split) => split.sec), [250, 250, 250, 250, 250], message)
  assert.deepEqual(records(run), [['1 km', 250], ['1 mile', 402], ['5 km', 1250]], message)
}

test('a car ride home left on the watch ends the run where the steps end', () => {
  // 10 km through town at 6 m/s. Without the steps it would be a 10 km record of 27:47.
  assertFiveKm(stored(parseFit(fit([[1250, 4, 85], [1667, 6, 0]]))), 'through town')
  // Stop and go: 30 s standing, 60 s at 7 m/s, again and again.
  assertFiveKm(stored(parseFit(fit([[1250, 4, 85], ...range(1, 10).flatMap(() => [[30, 0, 0], [60, 7, 0]])]))), 'stop and go')
  // 20 s of walking to the car do not hide the ride. They are on foot, so they stay: 5030 m in 1270 s.
  const walked = stored(parseFit(fit([[1250, 4, 85], [20, 1.5, 55], [900, 6, 0]])))
  assert.deepEqual([walked.distanceM, walked.elapsedSec, effort(walked, 5000).nonstopSec, effort(walked, 10000)], [5030, 1270, 1250, undefined])
})

test('a ride saved as a run is not a run', () => {
  // The wrist is still on the handlebar, and shakes now and then.
  const ride = parseFit(fit(range(1, 20).flatMap(() => [[5, 5.5, 70], [175, 5.5, 0]])))
  assert.equal(stored(ride), null)
  assert.equal(ride.track, null)
})

test('standing, fast running and a watch that loses the steps for a moment stay as they are', () => {
  // 85 strides, 30 s at a crossing, 20 s at 5.5 m/s while the watch shows no steps, then on to 5 km.
  const run = stored(parseFit(fit([[600, 4, 85], [30, 0, 0], [20, 5.5, 0], [300, 5.5, 95], [210, 4, 85]])))
  assert.deepEqual([run.distanceM, run.elapsedSec], [600 * 4 + 320 * 5.5 + 210 * 4, 1160])
  // A file without steps says nothing either way, and so does one whose steps are always 0.
  assert.equal(stored(parseFit(fit([[1250, 4, 0], [1667, 6, 0]], { noCadence: true }))).distanceM, 15002)
  assert.equal(stored(parseFit(fit([[1250, 4, 0], [1667, 6, 0]]))).distanceM, 15002)
})

test('TCX: the same car ride, with the steps where Garmin and where Polar write them', () => {
  for (const key of ['cad', 'runCad']) {
    const points = [
      ...range(0, 1250, 5).map((sec) => trackpoint(iso(sec), { d: sec * 4, hr: 150, [key]: 85 })),
      ...range(1255, 2915, 5).map((sec) => trackpoint(iso(sec), { d: 5000 + (sec - 1250) * 6, hr: 90, [key]: 0 })),
    ]
    const parsed = parseTcx(tcxFile(tcxActivity(START, [tcxLap(START, { sec: 2915, d: 14990 }, [points])])))
    assertFiveKm(stored(parsed), key)
    assert.deepEqual([parsed.summary.distanceM, parsed.summary.elapsedSec, parsed.summary.timerSec], [5000, 1250, null], key)
  }
})
