import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeRuns } from '../../shared/engine/index.js'
import { ago, deepFreeze, effort, makeRun, weather } from './helpers.js'

const pair = (first = {}, second = {}) => [
  makeRun({ id: 'a', provider: 'polar', startAt: ago(3), distanceM: 10000, detail: 'summary', ...first }),
  makeRun({ id: 'b', provider: 'coros', startAt: ago(3, 60000), distanceM: 10200, detail: 'samples', ...second }),
]

test('two brands, one run: the richer copy stays', () => {
  assert.deepEqual(mergeRuns(pair()).map((r) => r.id), ['b'])
  assert.deepEqual(mergeRuns(pair().reverse()).map((r) => r.id), ['b'])
  assert.deepEqual(mergeRuns(pair({ detail: 'splits' }, { detail: 'summary' })).map((r) => r.id), ['a'])
})
test('limits: 3 minutes and 5%', () => {
  assert.equal(mergeRuns(pair({}, { startAt: ago(3, 180000) })).length, 1)
  assert.equal(mergeRuns(pair({}, { startAt: ago(3, 180001) })).length, 2)
  assert.equal(mergeRuns(pair({ distanceM: 9500 }, { distanceM: 10000 })).length, 1)
  assert.equal(mergeRuns(pair({ distanceM: 9400 }, { distanceM: 10000 })).length, 2)
})
test('short repeats saved by one brand are separate runs', () => {
  const reps = Array.from({ length: 4 }, (_, i) =>
    makeRun({ provider: 'coros', startAt: ago(3, i * 150000), distanceM: 400 }),
  )
  assert.equal(mergeRuns(reps).length, 4)
})
test('the same record twice is one run', () => {
  const run = makeRun({ provider: 'coros' })
  assert.equal(mergeRuns([run, { ...run }]).length, 1)
})
test('three brands, one run', () => {
  const third = makeRun({ id: 'c', provider: 'fitbit', startAt: ago(3, 90000), distanceM: 10100, detail: 'splits' })
  assert.deepEqual(mergeRuns([...pair(), third]).map((r) => r.id), ['b'])
})
test('what the runner added is not lost with the poorer copy', () => {
  const [merged] = mergeRuns(
    pair(
      { isRace: true, raceDistanceM: 10000, officialTimeSec: 3000, weather: weather(12), sleepMin: 400 },
      { efforts: [effort(5000, 1600)] },
    ),
  )
  assert.equal(merged.id, 'b')
  assert.equal(merged.isRace, true)
  assert.equal(merged.officialTimeSec, 3000)
  assert.equal(merged.weather.apparentC, 12)
  assert.equal(merged.sleepMin, 400)
})
test('keeps the order it was given, and its input untouched', () => {
  const runs = deepFreeze([makeRun({ id: 'new', startAt: ago(1) }), ...pair(), makeRun({ id: 'old', startAt: ago(9) })])
  assert.deepEqual(mergeRuns(runs).map((r) => r.id), ['new', 'b', 'old'])
  assert.deepEqual(mergeRuns(null), [])
})
