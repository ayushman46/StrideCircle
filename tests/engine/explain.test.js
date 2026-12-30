import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { explainRun } from '../../shared/engine/index.js'
import { ago, effort, makeRun, strings, weather } from './helpers.js'

/** Six ordinary 5 km runs at 5:30 per km, heart rate 150, mild weather, flat, normal sleep. */
const history = (fields = {}) =>
  Array.from({ length: 6 }, (_, i) =>
    makeRun({
      startAt: ago(10 + i * 4),
      pace: 328 + (i % 3) * 2,
      avgHr: 149 + (i % 3),
      maxHr: 165,
      weather: weather(14 + (i % 3)),
      elevationGainM: 20,
      sleepMin: 440,
      efforts: [effort(1000, 320)],
      ...fields,
    }),
  )

const today = (fields) =>
  makeRun({
    id: 'today',
    startAt: ago(1),
    avgHr: 150,
    maxHr: 165,
    weather: weather(15),
    elevationGainM: 20,
    sleepMin: 440,
    efforts: [effort(1000, 325)],
    ...fields,
  })

const explain = (run, { runs = history(), checkIns = [] } = {}) =>
  explainRun({ run, runs: [...runs, run], checkIns })
const kinds = (answer) => answer.reasons.map((r) => r.kind)

describe('verdict', () => {
  test('usual, slower, faster', () => {
    assert.equal(explain(today({ pace: 332 })).verdict, 'usual')
    const slower = explain(today({ pace: 363 }))
    assert.equal(slower.verdict, 'slower')
    assert.equal(slower.deltaSecPerKm, 33)
    assert.equal(slower.deltaPct, 10)
    assert.equal(slower.comparedWith, 6)
    const faster = explain(today({ pace: 300 }))
    assert.equal(faster.verdict, 'faster')
    assert.equal(faster.deltaSecPerKm, -30)
  })
  test('needs 3 similar runs', () => {
    const answer = explain(today({ pace: 400 }), { runs: history().slice(0, 2) })
    assert.equal(answer.verdict, 'not_enough')
    assert.equal(answer.status, 'needs_input')
    assert.equal(answer.deltaSecPerKm, null)
    assert.deepEqual(answer.reasons, [])
    assert.equal(explain(today({ pace: 400 }), { runs: history().slice(0, 3) }).verdict, 'slower')
  })
  test('compares only with earlier runs of the same sport and a similar length', () => {
    const others = [
      ...Array.from({ length: 5 }, () => makeRun({ startAt: ago(5), distanceM: 6300 })),
      ...Array.from({ length: 5 }, () => makeRun({ startAt: ago(5), sport: 'trail' })),
      ...Array.from({ length: 5 }, () => makeRun({ startAt: ago(0.5) })),
      ...Array.from({ length: 5 }, () => makeRun({ startAt: ago(122) })),
    ]
    assert.equal(explain(today({}), { runs: others }).verdict, 'not_enough')
  })
  test('a runner whose pace always varies is not told every run is odd', () => {
    const runs = [280, 300, 320, 340, 360, 380].map((pace, i) => makeRun({ startAt: ago(10 + i), pace }))
    assert.equal(explain(today({ pace: 350 }), { runs }).verdict, 'usual')
  })
  test('time stopped does not change the verdict', () => {
    assert.equal(explain(today({ pace: 330, pausedSec: 900 })).verdict, 'usual')
  })
})

describe('reasons', () => {
  test('slow on a hot day', () => {
    const answer = explain(today({ pace: 360, weather: weather(30), avgHr: 154 }))
    assert.deepEqual(kinds(answer), ['heat'])
    assert.equal(answer.reasons[0].strength, 'likely')
    assert.match(answer.reasons[0].text, /30 C.*15 C/)
    assert.match(answer.headline, /heat/)
  })
  test('heat needs both 22 C and 4 C more than usual', () => {
    assert.deepEqual(kinds(explain(today({ pace: 360, weather: weather(21) }))), [])
    assert.deepEqual(kinds(explain(today({ pace: 360, weather: weather(22) }))), ['heat'])
    const warm = history({ weather: weather(25) })
    assert.deepEqual(kinds(explain(today({ pace: 360, weather: weather(28) }), { runs: warm })), [])
  })
  test("the runner's own hot runs give a number", () => {
    const hot = Array.from({ length: 3 }, (_, i) => makeRun({ startAt: ago(40 + i), pace: 350, weather: weather(28) }))
    const answer = explain(today({ pace: 360, weather: weather(29) }), { runs: [...history(), ...history(), ...hot] })
    assert.match(answer.reasons[0].text, /3 earlier hot runs .* 20 s per km slower/)
  })
  test('hot runs that were not slower weaken the reason', () => {
    const hot = Array.from({ length: 3 }, (_, i) => makeRun({ startAt: ago(40 + i), pace: 326, weather: weather(28) }))
    const answer = explain(today({ pace: 360, weather: weather(30) }), { runs: [...history(), ...history(), ...hot] })
    assert.equal(answer.reasons[0].strength, 'possible')
    assert.match(answer.reasons[0].text, /not slower/)
  })
  test('a fast run on a hot day is not explained by heat', () => {
    assert.deepEqual(kinds(explain(today({ pace: 300, weather: weather(30) }))), [])
  })

  test('a deliberately easy run is not painted as bad', () => {
    const answer = explain(today({ pace: 380, avgHr: 136, maxHr: 145 }))
    assert.equal(kinds(answer)[0], 'easier_effort')
    assert.match(answer.reasons[0].text, /An easy run is not a bad run/)
    assert.match(answer.headline, /took it easier/)
    assert.doesNotMatch(strings(answer).join(' '), /poor|worse|struggl|disappoint|fail|unfit|bad day/i)
  })
  test('an easy rating is enough on its own', () => {
    const run = today({ pace: 380, avgHr: null, maxHr: null })
    const answer = explain(run, { checkIns: [{ runId: 'today', at: ago(0.9), effort: 3, pain: 0 }] })
    assert.equal(kinds(answer)[0], 'easier_effort')
    assert.match(answer.reasons[0].text, /3 out of 10/)
  })
  test('low heart rate that felt very hard is not called easy', () => {
    const run = today({ pace: 380, avgHr: 136, maxHr: 145 })
    const answer = explain(run, { checkIns: [{ runId: 'today', at: ago(0.9), effort: 8, pain: 0 }] })
    assert.ok(!kinds(answer).includes('easier_effort'))
  })

  test('hard repeats are never called easy or recovery, even with a slow average', () => {
    const intervals = today({ pace: 372, avgHr: 142, maxHr: 184, efforts: [effort(1000, 255)] })
    for (const checkIns of [[], [{ runId: 'today', at: ago(0.9), effort: 9, pain: 0 }]]) {
      const answer = explain(intervals, { checkIns })
      assert.equal(answer.verdict, 'slower')
      assert.deepEqual(kinds(answer), [])
      assert.doesNotMatch(strings(answer).join(' '), /recover|easier|took it easy/i)
      assert.match(answer.detail, /fast stretch/)
    }
  })
  test('a hard fast run is called harder, not recovery', () => {
    const answer = explain(today({ pace: 295, avgHr: 168, maxHr: 182 }))
    assert.deepEqual(kinds(answer), ['harder_effort'])
    assert.match(answer.reasons[0].text, /18 beats above/)
    assert.doesNotMatch(strings(answer).join(' '), /recover/i)
  })
  test('a slow run with a high heart rate is not blamed on effort', () => {
    const answer = explain(today({ pace: 360, avgHr: 160 }))
    assert.deepEqual(kinds(answer), [])
    assert.match(answer.headline, /does not show why/)
    assert.equal(answer.confidence, 'low')
  })

  test('slow on a hilly route', () => {
    const answer = explain(today({ pace: 350, elevationGainM: 120 }))
    assert.deepEqual(kinds(answer), ['hills'])
    assert.equal(answer.reasons[0].strength, 'likely')
  })
  test('hills too small for the gap are only possible', () => {
    const answer = explain(today({ pace: 430, elevationGainM: 65 }))
    assert.equal(answer.reasons[0].strength, 'possible')
  })
  test('hilly but faster: hills are not a reason', () => {
    const answer = explain(today({ pace: 300, elevationGainM: 150 }))
    assert.equal(answer.verdict, 'faster')
    assert.ok(!kinds(answer).includes('hills'))
    assert.match(answer.detail, /hillier route/)
  })
  test('faster on a flatter route', () => {
    const answer = explain(today({ pace: 312, elevationGainM: 10 }), { runs: history({ elevationGainM: 100 }) })
    assert.deepEqual(kinds(answer), ['hills'])
    assert.match(answer.reasons[0].text, /flatter/)
  })

  test('short sleep is only ever possible, with no number for its effect', () => {
    const answer = explain(today({ pace: 380, sleepMin: 240 }))
    assert.deepEqual(kinds(answer), ['sleep'])
    assert.equal(answer.reasons[0].strength, 'possible')
    assert.doesNotMatch(answer.reasons[0].text, /per km|%/)
    assert.match(answer.headline, /may be part/)
  })
  test('sleep needs under 6 h and an hour less than usual', () => {
    assert.deepEqual(kinds(explain(today({ pace: 380, sleepMin: 360 }))), [])
    const shortSleeper = history({ sleepMin: 390 })
    assert.deepEqual(kinds(explain(today({ pace: 380, sleepMin: 340 }), { runs: shortSleeper })), [])
  })
  test('short sleep does not explain a fast run', () => {
    assert.deepEqual(kinds(explain(today({ pace: 300, sleepMin: 240 }))), [])
  })

  test('stops explain the clock and never the pace', () => {
    const slow = explain(today({ pace: 360, pausedSec: 457 }))
    assert.deepEqual(kinds(slow), ['stops'])
    assert.match(slow.reasons[0].text, /7 min 37 s/)
    assert.match(slow.headline, /does not show why/)
    assert.deepEqual(kinds(explain(today({ pace: 330, pausedSec: 457 }))), ['stops'])
    assert.deepEqual(kinds(explain(today({ pace: 330, pausedSec: 20 }))), [])
  })
  test('likely reasons come before possible ones, stops last', () => {
    const answer = explain(today({ pace: 375, sleepMin: 240, weather: weather(31), pausedSec: 300 }))
    assert.deepEqual(kinds(answer), ['heat', 'sleep', 'stops'])
  })
})

describe('missing data', () => {
  test('no heart rate anywhere', () => {
    const bare = { avgHr: null, maxHr: null, weather: null, elevationGainM: null, sleepMin: null, efforts: [] }
    const answer = explain(today({ pace: 370, ...bare }), { runs: history(bare) })
    assert.equal(answer.verdict, 'slower')
    assert.deepEqual(answer.reasons, [])
    assert.match(answer.headline, /does not show why/)
  })
  test('fewer than 3 similar runs with a value is not enough to compare it', () => {
    const runs = history({ avgHr: null })
    runs[0].avgHr = 150
    runs[1].avgHr = 150
    assert.deepEqual(kinds(explain(today({ pace: 380, avgHr: 130, maxHr: null }), { runs })), [])
  })
  test('unusable runs do not throw', () => {
    for (const run of [null, undefined, {}, { startAt: 'x', distanceM: NaN }]) {
      assert.equal(explainRun({ run, runs: [null, {}], checkIns: null }).verdict, 'not_enough')
    }
    assert.equal(explainRun().verdict, 'not_enough')
  })
  test('elapsed time minus pauses stands in for a missing watch time', () => {
    const run = today({ pace: 330 })
    run.elapsedSec = run.timerSec + 600
    run.pausedSec = 600
    run.timerSec = null
    assert.equal(explain(run).verdict, 'usual')
  })
})
