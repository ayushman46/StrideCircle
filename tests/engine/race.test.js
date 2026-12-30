import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { honestRecords, raceRange, scorePredictions } from '../../shared/engine/index.js'
import { ago, effort, makeRun, NOW } from './helpers.js'

const race = (runs, distanceM, profile = {}) => raceRange({ runs, profile, distanceM, nowIso: NOW })
const width = (a) => (a.highSec - a.lowSec) / a.midSec

describe('honestRecords', () => {
  test('best of each kind, across runs', () => {
    const runs = [
      makeRun({ id: 'a', efforts: [effort(1000, 300), effort(5000, 1700)] }),
      makeRun({ id: 'b', efforts: [effort(1000, 290), effort(5000, null, 1500, 400)] }),
    ]
    const { records } = honestRecords({ runs })
    assert.deepEqual(records.map((r) => r.label), ['1 km', '5 km'])
    assert.equal(records[0].nonstop.runId, 'b')
    assert.equal(records[0].differs, false)
    assert.deepEqual(records[1].nonstop, { sec: 1700, runId: 'a', startAt: runs[0].startAt })
    assert.deepEqual(records[1].watch, { sec: 1500, pausedSec: 400, runId: 'b', startAt: runs[1].startAt })
    assert.equal(records[1].differs, true)
  })
  test('a watch record with no unbroken run behind it still differs', () => {
    const { records } = honestRecords({ runs: [makeRun({ efforts: [effort(5000, null, 1500, 400)] })] })
    assert.equal(records[0].nonstop, null)
    assert.equal(records[0].differs, true)
  })
  test('missing or broken efforts are skipped', () => {
    const runs = [makeRun({ efforts: null }), makeRun({ efforts: [null, effort(5000, NaN, 0), effort(777, 100)] })]
    assert.deepEqual(honestRecords({ runs }), { records: [] })
    assert.deepEqual(honestRecords({}), { records: [] })
  })
})

describe('raceRange', () => {
  const recent5k = makeRun({ id: 'five', startAt: ago(3), distanceM: 6000, efforts: [effort(5000, 1500)] })

  test('Riegel from the best effort', () => {
    const answer = race([recent5k], 10000)
    assert.equal(answer.status, 'ok')
    assert.equal(answer.midSec, Math.round(1500 * 2 ** 1.06))
    assert.deepEqual(answer.basis, {
      kind: 'effort',
      distanceM: 5000,
      sec: 1500,
      date: recent5k.startAt,
      runId: 'five',
    })
  })

  test('low, middle and high are always in order', () => {
    for (const target of [1000, 1609.34, 3000, 5000, 8000, 10000, 21097.5]) {
      const answer = race([recent5k], target)
      assert.ok(answer.lowSec < answer.midSec && answer.midSec < answer.highSec, String(target))
    }
  })

  test('the slow side is wider than the fast side', () => {
    const answer = race([recent5k], 5000)
    assert.ok(answer.highSec - answer.midSec > answer.midSec - answer.lowSec)
  })

  test('widens with distance and with age, and narrows for a race', () => {
    const near = race([recent5k], 5000)
    const far = race([recent5k], 10000)
    const old = race([{ ...recent5k, startAt: ago(80) }], 5000)
    const raced = race([{ ...recent5k, isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 }], 5000)
    assert.ok(width(far) > width(near))
    assert.ok(width(old) > width(near))
    assert.ok(width(raced) < width(near))
  })

  test('uses the exact range from the contract', () => {
    const run = makeRun({ startAt: ago(30), distanceM: 6000, isRace: true, raceDistanceM: 5000, officialTimeSec: 2000 })
    const answer = race([run], 5000)
    assert.deepEqual([answer.lowSec, answer.midSec, answer.highSec], [1940, 2000, 2080])
  })

  test('the lowest prediction wins', () => {
    const slow10k = makeRun({ distanceM: 10000, efforts: [effort(5000, 1700), effort(10000, 3500)] })
    assert.equal(race([slow10k, recent5k], 10000).basis.runId, 'five')
  })

  test('of two equal efforts, the newer one is used', () => {
    const older = makeRun({ id: 'older', startAt: ago(70), efforts: [effort(5000, 1500)] })
    assert.equal(race([recent5k, older], 5000).basis.runId, 'five')
    assert.equal(race([older, recent5k], 5000).basis.runId, 'five')
  })

  test('5 km says nothing about a marathon', () => {
    const answer = race([recent5k], 42195)
    assert.equal(answer.status, 'needs_input')
    assert.equal(answer.midSec, null)
    assert.equal(answer.basis, null)
    assert.match(answer.detail, /10 km/)
  })

  test('a marathon from 10 km is allowed but uncertain', () => {
    const run = makeRun({ distanceM: 12000, efforts: [effort(10000, 3000)] })
    const answer = race([run], 42195)
    assert.equal(answer.status, 'ok')
    assert.equal(answer.confidence, 'low')
    assert.match(answer.caveat, /less than half/)
  })

  test('a short longest run lowers confidence and adds a caveat, only from 10 km up', () => {
    const run = (distanceM) =>
      makeRun({ distanceM, startAt: ago(3), isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
    assert.equal(race([run(5000)], 10000).confidence, 'high')
    const half = race([run(5000)], 21097.5)
    const halfReady = race([run(5000), makeRun({ distanceM: 15000 })], 21097.5)
    assert.match(half.caveat, /longest recent run/)
    assert.doesNotMatch(halfReady.caveat, /longest recent run/)
    assert.equal(half.confidence, 'low')
    assert.equal(halfReady.confidence, 'medium')
  })

  test('efforts under 1,500 m, over 90 days old, in the future or impossibly fast are not used', () => {
    const bad = [
      makeRun({ efforts: [effort(1000, 200)] }),
      makeRun({ startAt: ago(91), efforts: [effort(5000, 1200)] }),
      makeRun({ startAt: ago(-2), efforts: [effort(5000, 1200)] }),
      makeRun({ efforts: [effort(5000, 400)] }),
    ]
    assert.equal(race(bad, 5000).status, 'needs_input')
    assert.equal(race([makeRun({ startAt: ago(90), efforts: [effort(5000, 1500)] })], 5000).status, 'ok')
  })

  test('watch time with hidden pauses is never used', () => {
    const run = makeRun({ efforts: [effort(5000, null, 1000, 700)] })
    assert.equal(race([run], 5000).status, 'needs_input')
  })

  test('an official time beats the watch for that race', () => {
    const run = makeRun({
      isRace: true,
      raceDistanceM: 5000,
      officialTimeSec: 1520,
      distanceM: 5080,
      efforts: [effort(1609.34, 470), effort(5000, 1490)],
    })
    const answer = race([run], 5000)
    assert.equal(answer.basis.sec, 1520)
    assert.equal(answer.basis.kind, 'race')
  })

  test('a race the runner told us about', () => {
    const profile = { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-06-01' } }
    const answer = race([], 10000, profile)
    assert.equal(answer.basis.kind, 'declared')
    assert.equal(answer.basis.runId, null)
    assert.equal(answer.midSec, 3000)
    const old = { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-01-01' } }
    assert.equal(race([], 10000, old).status, 'needs_input')
  })

  test('bad distances ask for one', () => {
    for (const d of [null, 0, NaN, -5, undefined]) assert.equal(race([recent5k], d).status, 'needs_input')
  })
})

describe('scorePredictions', () => {
  const raced = makeRun({ id: 'r', startAt: ago(10), isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
  const guess = (days, lowSec, highSec, more = {}) => ({
    distanceM: 5000,
    lowSec,
    midSec: (lowSec + highSec) / 2,
    highSec,
    madeAt: ago(days),
    ...more,
  })

  test('uses the latest estimate from before the race, never one from after', () => {
    const predictions = [guess(9, 1490, 1510), guess(12, 1400, 1450), guess(20, 1490, 1510)]
    const { items, hits, total } = scorePredictions({ predictions, races: [raced] })
    assert.equal(total, 1)
    assert.equal(hits, 0)
    assert.equal(items[0].lowSec, 1400)
    assert.equal(items[0].inside, false)
    assert.equal(items[0].missSec, 50)
    assert.equal(items[0].missPct, 3.3)
    assert.equal(items[0].raceRunId, 'r')
  })
  test('an estimate made at the moment of the start or later is not used', () => {
    for (const predictions of [[guess(10, 1490, 1510)], [guess(9.99, 1490, 1510)]]) {
      assert.deepEqual(scorePredictions({ predictions, races: [raced] }), { items: [], hits: 0, total: 0 })
    }
  })
  test('a bare day on race day cannot be proven to come first', () => {
    const day = raced.startAt.slice(0, 10)
    const p = { distanceM: 5000, lowSec: 1490, highSec: 1510 }
    assert.equal(scorePredictions({ predictions: [{ ...p, day }], races: [raced] }).total, 0)
    assert.equal(scorePredictions({ predictions: [{ ...p, day: ago(11).slice(0, 10) }], races: [raced] }).total, 1)
  })
  test('the edges of the range count as inside', () => {
    for (const p of [guess(12, 1500, 1600), guess(12, 1400, 1500)]) {
      const { hits, items } = scorePredictions({ predictions: [p], races: [raced] })
      assert.equal(hits, 1)
      assert.equal(items[0].missSec, 0)
    }
  })
  test('other distances and unusable entries are ignored', () => {
    const predictions = [guess(12, 1490, 1510, { distanceM: 10000 }), guess(12, null, 1510), null]
    assert.equal(scorePredictions({ predictions, races: [raced] }).total, 0)
    assert.equal(scorePredictions({}).total, 0)
  })
  test('a real estimate is preferred to one worked out afterwards', () => {
    const predictions = [guess(10.1, 1490, 1510, { reconstructed: true }), guess(15, 1450, 1480)]
    const [item] = scorePredictions({ predictions, races: [raced] }).items
    assert.equal(item.reconstructed, false)
    assert.equal(item.lowSec, 1450)
    const [only] = scorePredictions({ predictions: predictions.slice(0, 1), races: [raced] }).items
    assert.equal(only.reconstructed, true)
  })
})
