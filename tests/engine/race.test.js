import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { honestRecords, raceRange, scorePredictions } from '../../shared/engine/index.js'
import { ago, effort, makeRun, NOW, seeded } from './helpers.js'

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
    assert.deepEqual(records[1].nonstop, { sec: 1700, runId: 'a', startAt: runs[0].startAt, utcOffsetMin: 0 })
    assert.deepEqual(records[1].watch, { sec: 1500, pausedSec: 400, runId: 'b', startAt: runs[1].startAt, utcOffsetMin: 0 })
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

  const raced5k = { ...recent5k, isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 }

  test('Riegel from a race', () => {
    assert.equal(race([raced5k], 10000).midSec, Math.round(1500 * 2 ** 1.06))
    assert.equal(race([raced5k], 10000).basis.kind, 'race')
  })
  test('the basis is the effort itself, as it was run', () => {
    const answer = race([recent5k], 10000)
    assert.equal(answer.status, 'ok')
    assert.deepEqual(answer.basis, {
      kind: 'effort',
      distanceM: 5000,
      sec: 1500,
      date: recent5k.startAt,
      utcOffsetMin: 0,
      runId: 'five',
    })
  })

  test('low, middle and high are always in order', () => {
    for (const target of [1000, 1609.34, 3000, 5000, 8000, 10000, 21097.5]) {
      const answer = race([recent5k], target)
      assert.ok(answer.lowSec < answer.midSec && answer.midSec < answer.highSec, String(target))
    }
  })

  test('a race gives an even range, an everyday run leaves more room at the fast end', () => {
    const fromRace = race([raced5k], 5000)
    assert.ok(Math.abs(fromRace.highSec - 1500 - (1500 - fromRace.lowSec)) <= 1)
    // Eight runs at one pace: the best 5 km is no quicker than any other day, so it was not a race effort.
    const everyday = Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(2 + i * 4), distanceM: 6000, pace: 305, efforts: [effort(5000, 1500)] }))
    const answer = race(everyday, 5000)
    assert.ok(answer.lowSec < 1500 * 0.85 && answer.highSec > 1500 && answer.midSec < 1500)
    assert.equal(answer.confidence, 'low')
    assert.match(answer.headline, /too wide to plan on/)
    assert.match(answer.detail, /not seen you run hard/)
    assert.match(answer.caveat, /race faster than they train/)
  })
  test('a run much quicker than usual, or with a much higher heart rate, counts as hard', () => {
    const easy = (more) => Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(5 + i * 4), distanceM: 6000, pace: 365, ...more }))
    const quick = race([...easy(), recent5k], 5000)
    assert.match(quick.headline, /^Your training points to/)
    assert.equal(quick.confidence, 'medium')
    const slightly = makeRun({ startAt: ago(3), distanceM: 6000, avgHr: 172, efforts: [effort(5000, 1700)] })
    assert.match(race([...easy({ avgHr: 150 }), slightly], 5000).headline, /^Your training points to/)
    assert.match(race([...easy({ avgHr: 170 }), slightly], 5000).sure, /not seen you run hard/)
  })
  test('a hot or hilly race leaves room for a cool, flat one', () => {
    const hot = race([{ ...raced5k, weather: { apparentC: 30 } }], 5000)
    const hilly = race([{ ...raced5k, elevationGainM: 180 }], 5000)
    for (const answer of [hot, hilly]) assert.ok(answer.lowSec < race([raced5k], 5000).lowSec - 20)
  })
  test('a marathon from a short race, without long runs, is slower than the usual formula', () => {
    const run = makeRun({ startAt: ago(5), distanceM: 10000, isRace: true, raceDistanceM: 10000, officialTimeSec: 3000 })
    const formula = 3000 * 4.2195 ** 1.06
    const long = makeRun({ startAt: ago(9), distanceM: 32000, pace: 380 })
    assert.ok(race([run], 42195).midSec > formula * 1.07)
    // A long run brings the slow end in, but the study found the formula too quick for most marathons all the same.
    assert.ok(race([run, long], 42195).highSec < race([run], 42195).highSec)
    assert.ok(race([run, long], 42195).midSec > formula * 1.05)
  })

  // Twelve weeks at about `weekKm` a week with one 30 km run, and a race three weeks ago.
  const marathonRunner = (weekKm, raceM = 21097.5, officialTimeSec = 6300) => [
    ...Array.from({ length: 36 }, (_, i) => makeRun({ startAt: ago(1 + i * 2.33), distanceM: ((weekKm * 12 - 30 - raceM / 1000) / 36) * 1000, pace: 340 })),
    makeRun({ startAt: ago(14), distanceM: 30000, pace: 360 }),
    makeRun({ startAt: ago(21), distanceM: raceM, isRace: true, raceDistanceM: raceM, officialTimeSec }),
  ]
  test('a marathon from a half is never "high", and is less sure on few kilometres a week or from a shorter race', () => {
    const usual = race(marathonRunner(64), 42195)
    assert.equal(usual.confidence, 'medium')
    assert.match(usual.sure, /because a marathon is hard to judge from a shorter distance\.$/)
    assert.match(usual.caveat, /Most people run a marathon slower than a shorter race suggests/)
    const few = race(marathonRunner(30), 42195)
    assert.equal(few.confidence, 'low')
    assert.match(few.sure, /and you have run about 3[01] km a week lately\.$/)
    assert.ok(few.midSec > usual.midSec * 1.03)
    const short = race(marathonRunner(64, 10000, 2850), 42195)
    assert.equal(short.confidence, 'low')
    assert.ok(width(short) > width(usual))
    // A marathon from a marathon has nothing to be stretched.
    const same = race(marathonRunner(64, 42195, 13800), 42195)
    assert.deepEqual([same.midSec, same.confidence], [13800, 'high'])
    assert.doesNotMatch(same.caveat, /shorter race suggests/)
  })
  test('with fewer than four weeks of runs it says that it cannot tell the weekly distance', () => {
    const runs = [
      makeRun({ startAt: ago(5), distanceM: 30000, pace: 360 }),
      makeRun({ startAt: ago(12), distanceM: 21097.5, isRace: true, raceDistanceM: 21097.5, officialTimeSec: 6300 }),
    ]
    const answer = race(runs, 42195)
    assert.equal(answer.confidence, 'low')
    assert.match(answer.sure, /we cannot tell yet how far you run in a week/)
  })
  test('the marathon range from a half holds about 8 in 10 of the results in the study', () => {
    // Vickers and Vertosick 2016, Table 4: how far the formula with 1.07 was off, in minutes (minus is too fast), at each
    // percentage of 156 runners. Read as a share of about 207 minutes, our estimate of the middle of its predictions.
    const table = [[5, -36.28], [10, -30.4], [25, -19.78], [33, -16.83], [50, -10.15], [67, -5.13], [75, -2.8], [90, 2.88], [95, 5.2]]
    const formula = 6300 * 2 ** 1.07
    const below = (sec) => {
      const off = (-(sec / formula - 1)) * 207
      const next = table.findIndex(([, minutes]) => minutes >= off)
      if (next === -1) return 95 // Past the last row: counted as no more than that row, so the share is never too high.
      assert.ok(next > 0, `${off} minutes is outside the table`)
      const [[p0, m0], [p1, m1]] = [table[next - 1], table[next]]
      return p0 + ((off - m0) / (m1 - m0)) * (p1 - p0)
    }
    const { lowSec, midSec, highSec } = race(marathonRunner(64), 42195)
    const inside = below(lowSec) - below(highSec)
    assert.ok(inside >= 75 && inside <= 88, `${inside.toFixed(1)}% inside`)
    assert.ok(Math.abs(below(midSec) - 50) <= 5, `the middle is at ${below(midSec).toFixed(1)}%`)
  })
  test('shorter races are worked out as before', () => {
    const answer = race(marathonRunner(30, 10000, 2850), 21097.5)
    assert.equal(answer.midSec, Math.round(2850 * 2.10975 ** 1.06))
    assert.equal(answer.confidence, 'high')
  })
  test('a treadmill effort is trusted less', () => {
    const indoors = race([{ ...recent5k, sport: 'treadmill' }], 5000)
    assert.ok(width(indoors) > width(race([recent5k], 5000)))
    assert.match(indoors.detail, /treadmill/)
  })

  test('widens with distance and with age, and narrows for a race', () => {
    const near = race([recent5k], 5000)
    const far = race([recent5k], 10000)
    const old = race([{ ...recent5k, startAt: ago(80) }], 5000)
    const raced = race([raced5k], 5000)
    assert.ok(width(far) > width(near))
    assert.ok(width(old) > width(near))
    assert.ok(width(raced) < width(near))
  })

  test('uses the exact range from the contract', () => {
    const run = makeRun({ startAt: ago(30), distanceM: 6000, isRace: true, raceDistanceM: 5000, officialTimeSec: 2000 })
    const since = makeRun({ startAt: ago(2), distanceM: 6000, pace: 480 })
    const answer = race([run, since], 5000)
    assert.deepEqual([answer.lowSec, answer.midSec, answer.highSec], [1910, 2000, 2090])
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

  test('about 8 in 10 made-up races land inside, for people who race, train or only jog', () => {
    const random = seeded(77)
    const spread = (size) => (random() + random() + random() - 1.5) * size // roughly a bell curve
    const seen = { racer: [], mixed: [], jogger: [] }
    for (let n = 0; n < 450; n++) {
      const kind = ['racer', 'mixed', 'jogger'][n % 3]
      const best5k = 1100 + random() * 1300
      const jog = (best5k / 5) * (1.15 + random() * 0.15)
      const power = 1.07 + spread(0.03)
      const runs = Array.from({ length: 12 }, (_, i) => {
        const distanceM = 5200 + random() * 7000
        const pace = jog * (1 + spread(0.08))
        return makeRun({ startAt: ago(2 + i * 6), distanceM, pace, efforts: [effort(5000, pace * 5 * (0.97 + random() * 0.02))] })
      })
      const hard = best5k * (1.01 + spread(0.05))
      if (kind === 'racer') Object.assign(runs[4], { distanceM: 5000, isRace: true, raceDistanceM: 5000, officialTimeSec: hard, efforts: [] })
      if (kind === 'mixed') Object.assign(runs[4], { timerSec: hard * 1.2, efforts: [effort(5000, hard)] })
      const target = [5000, 10000, 21097.5][Math.floor(random() * 3)]
      const actual = best5k * (target / 5000) ** power * (1.005 + spread(0.06))
      const answer = race(runs, target)
      seen[kind].push(actual >= answer.lowSec && actual <= answer.highSec)
    }
    for (const [kind, hits] of Object.entries(seen)) {
      const share = hits.filter(Boolean).length / hits.length
      assert.ok(share >= 0.75 && share <= 0.97, `${kind}: ${Math.round(share * 100)}% inside`)
    }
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
