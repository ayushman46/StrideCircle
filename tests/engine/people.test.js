import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as engine from '../../shared/engine/index.js'
import { ago, compareCost, effort, makeRun, NOW, seeded, strings, weather } from './helpers.js'

// Runners the simple rules were not written for.

const answers = (input) => {
  const full = { profile: {}, checkIns: [], nowIso: NOW, ...input }
  return {
    safe: engine.safeDistance(full),
    weekly: engine.weeklyAction(full),
    plan: engine.simplePlan(full),
    race: (distanceM) => engine.raceRange({ ...full, distanceM }),
    why: engine.explainRun({ run: full.runs[0], ...full }),
  }
}
/** `count` runs, one every `step` days, the last one `first` days ago. */
const every = (step, count, fields, first = 1.3) =>
  Array.from({ length: count }, (_, i) => makeRun({ startAt: ago(first + i * step), ...fields }))
const planned = (plan) => plan.days.filter((d) => d.km)

describe('walks saved as runs', () => {
  const runs = every(2.5, 12, { distanceM: 5000, pace: 340 })
  const hike = makeRun({ id: 'hike', startAt: ago(6), distanceM: 20000, pace: 800, efforts: [effort(10000, 7900)] })

  test('a long hike does not raise the limit, count as a jump or set a race time, and we say so', () => {
    const { safe, weekly, race } = answers({ runs: [...runs, hike] })
    assert.equal(safe.limitKm, 5.5)
    assert.match(safe.detail, /left out your 20\.0 km recording from 24 Jun, because the speed looks more like a walk/)
    assert.notEqual(weekly.kind, 'recover_from_jump')
    assert.equal(race(10000).status, 'needs_input')
  })
  test('a slow race, trail run or ultra is not a walk', () => {
    for (const more of [{ isRace: true }, { sport: 'trail' }, { distanceM: 50000 }]) {
      const { safe } = answers({ runs: [...runs, { ...hike, ...more }] })
      assert.ok(safe.limitKm >= 20, JSON.stringify(more))
    }
  })
  test('someone who always goes at walking pace keeps every recording, with a word of care', () => {
    const { safe, why } = answers({ runs: every(2.5, 12, { distanceM: 6000, pace: 750 }) })
    assert.equal(safe.limitKm, 6.6)
    assert.match(safe.caveat, /If many of these were walks/)
    assert.equal(why.verdict, 'usual')
  })
  test('the explanation of a walk does not call it a slow run without a reason', () => {
    const walk = makeRun({ startAt: ago(1), distanceM: 5000, pace: 720 })
    assert.match(answers({ runs: [walk, ...runs] }).why.headline, /may have been a walk or a very easy day/)
  })
})

describe('coming back', () => {
  test('28 days without a run: a short start in all three answers, and the limit itself stays', () => {
    const { safe, weekly, plan } = answers({ runs: every(3, 12, { distanceM: 16000, pace: 330 }, 28.5) })
    assert.equal(safe.limitKm, 17.6)
    assert.match(safe.headline, /last run was 28 days ago/)
    assert.equal(weekly.kind, 'start_short')
    assert.ok(planned(plan).every((d) => d.kind === 'easy' && d.km <= 8))
  })
  test('three weeks off, then one run', () => {
    const runs = [makeRun({ startAt: ago(2), distanceM: 3000 }), ...every(3, 12, { distanceM: 12000 }, 24)]
    const { weekly, plan } = answers({ runs })
    assert.equal(weekly.kind, 'start_short')
    assert.ok(planned(plan).every((d) => d.kind === 'easy' && d.km <= 6))
  })
  test('running every other week is a habit, not a break', () => {
    assert.equal(answers({ runs: every(15, 6, { distanceM: 6000 }, 3) }).weekly.kind, 'add_easy_run')
  })
  test('a race time from before a break is slower and less certain, and says why', () => {
    const before = every(3, 10, { distanceM: 10000 }, 48)
    before[0] = { ...before[0], isRace: true, raceDistanceM: 10000, officialTimeSec: 3000 }
    const back = answers({ runs: [...every(2, 2, { distanceM: 3000 }), ...before] }).race(10000)
    const noBreak = answers({ runs: [...every(3, 15, { distanceM: 6000 }), ...before] }).race(10000)
    assert.ok(back.midSec > noBreak.midSec && back.highSec > noBreak.highSec + 60)
    assert.match(back.caveat, /break of 44 days/)
    assert.doesNotMatch(noBreak.caveat, /break/)
  })
})

describe('very short, very long, and stop and go', () => {
  test('a first recording of a few hundred metres is not called a sensible limit', () => {
    const { safe, plan } = answers({ runs: [makeRun({ startAt: ago(1), distanceM: 400, pace: 480 })] })
    assert.match(safe.headline, /^Start gently today/)
    assert.doesNotMatch(strings(safe).join(' '), /\bonly 0|0\.0 km/)
    assert.ok(planned(plan).every((d) => d.km <= safe.limitKm))
  })
  test('a 100 km race counts, as a ceiling, and the plan does not repeat it', () => {
    const ultra = makeRun({ startAt: ago(9), distanceM: 101000, pace: 460, isRace: true, raceDistanceM: 100000, officialTimeSec: 46000 })
    const { safe, plan } = answers({ runs: [...every(1.8, 16, { distanceM: 18000, pace: 370 }), ultra] })
    assert.equal(safe.limitKm, 111.1)
    assert.match(safe.caveat, /ceiling and not a target/)
    assert.ok(planned(plan).every((d) => d.km <= 27))
  })
  test('run-walkers with stops get an estimate with the stops in it, or are told about the stops, not that they ran too little', () => {
    const runs = every(2.5, 12, { distanceM: 5000, pace: 460, pausedSec: 600, efforts: [effort(1000, 430), effort(5000, null, 2280, 600)] })
    const answer = answers({ runs }).race(5000)
    assert.equal(answer.basis.kind, 'clock')
    assert.equal(answer.basis.sec, 2900)
    assert.match(answer.headline, /^With your walk breaks counted, a 5 km race may take about/)
    assert.ok(answer.lowSec > 2600 && answer.highSec < 3100)
    // Two such runs are too few to say what a usual day is.
    const few = answers({ runs: runs.slice(0, 2) }).race(5000)
    assert.equal(few.status, 'needs_input')
    assert.match(few.detail, /had stops in them/)
    assert.doesNotMatch(few.detail, /too short/)
  })
  test('a big jump is told in plain numbers', () => {
    const jump = (distanceM) => answers({ runs: [makeRun({ startAt: ago(2), distanceM }), ...every(3, 6, { distanceM: 5000 }, 5)] }).weekly.detail
    assert.match(jump(8000), /was 60% longer than anything/)
    assert.match(jump(20000), /was 4 times as long as anything/)
  })
})

describe('years of runs', () => {
  const history = (count) => {
    const random = seeded(4)
    const runs = Array.from({ length: count }, (_, i) => {
      const pace = 320 + random() * 40
      return makeRun({
        startAt: ago(i + 0.3), distanceM: 4000 + random() * 12000, pace, avgHr: 150, sleepMin: 430,
        weather: weather(10 + random() * 15), efforts: [effort(1000, pace - 10), effort(5000, pace * 5)],
      })
    })
    return {
      runs, nowIso: NOW, run: runs[0], distanceM: 10000, profile: { goalDistanceM: 21097.5 },
      checkIns: runs.map((run) => ({ runId: run.id, at: run.startAt, pain: 0, effort: 4 })),
      races: runs.filter((_, i) => i % 5 === 0).map((run) => ({ ...run, isRace: true, raceDistanceM: 5000, officialTimeSec: 1700 })),
      predictions: runs.flatMap((run) => [5000, 10000].map((distanceM) => ({ distanceM, lowSec: 1600, highSec: 1800, madeAt: run.startAt }))),
    }
  }
  const [short, long] = [history(750), history(6000)]
  // Each answer on its own, so a slow one cannot hide another. Eight short histories against one eight times as long is the
  // same work when the cost grows in line with the runs, and 8 times as much when it is quadratic. On a crowded machine a
  // long list costs up to 3.5 times as much by itself, because it no longer fits in the memory close to the processor.
  for (const name of [
    'safeDistance', 'weeklyAction', 'simplePlan', 'painPattern', 'raceRange', 'explainRun', 'honestRecords', 'mergeRuns', 'scorePredictions',
  ]) {
    test(`${name} does not get disproportionately slow`, () => {
      const call = (input) => engine[name](name === 'mergeRuns' ? input.runs : input)
      const { ratio, bigMs } = compareCost({ small: () => { for (let i = 0; i < 8; i++) call(short) }, big: () => call(long), tries: 5 })
      assert.ok(ratio < 5, `8 times the runs cost ${ratio.toFixed(1)} times as much per run`)
      assert.ok(bigMs < 1000, `took ${bigMs.toFixed(0)} ms of processor time`)
    })
  }
})
