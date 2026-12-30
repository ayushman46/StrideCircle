import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkAiText, explainRun, factsForAi } from '../../shared/engine/index.js'
import { ago, effort, inventedRunner, makeRun, seeded, strings, weather } from './helpers.js'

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
    assert.match(answer.reasons[0].text, /^It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs\./)
    assert.match(answer.detail, /It felt like 30 \u00b0C, against 15 \u00b0C/)
    // The rows of figures use the same degree sign as the sentences.
    assert.deepEqual(answer.reasons[0].numbers.slice(0, 2), [
      { label: 'Felt like', value: '30 °C' },
      { label: 'Usual for similar runs', value: '15 °C' },
    ])
    assert.match(answer.headline, /heat/)
  })
  test('a usual temperature below zero keeps its sign', () => {
    const answer = explain(today({ pace: 360, weather: weather(23) }), { runs: history({ weather: weather(-3) }) })
    assert.match(answer.reasons[0].text, /^It felt like 23 \u00b0C, against -3 \u00b0C on your similar runs\./)
    const facts = factsForAi('run', answer)
    assert.equal(checkAiText(answer.detail, facts).reason, null)
    assert.equal(checkAiText('It felt like 23 \u00b0C, against 3 \u00b0C on your similar runs.', facts).reason, 'unknown_number')
  })
  test('heat needs both 22 \u00b0C and 4 \u00b0C more than usual', () => {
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
    const answer = explain(today({ pace: 375, elevationGainM: 65 }))
    assert.equal(answer.reasons[0].strength, 'possible')
  })
  test('something far too small to explain the gap is not named at all', () => {
    // 9 m of climbing per km, or 7 C more, costs about 3%. This run was 30% slower.
    for (const more of [{ elevationGainM: 65 }, { weather: weather(22) }]) {
      const answer = explain(today({ pace: 430, ...more }))
      assert.deepEqual(kinds(answer), [])
      assert.match(answer.headline, /does not show why/)
    }
  })
  test('warm but not warm enough for the gap is only possible', () => {
    const answer = explain(today({ pace: 385, weather: weather(28) }))
    assert.deepEqual(answer.reasons.map((r) => [r.kind, r.strength]), [['heat', 'possible']])
    assert.match(answer.headline, /the heat may be part of it/)
  })
  test('a few beats less do not fully explain a very slow run', () => {
    const answer = explain(today({ pace: 380, avgHr: 144, maxHr: 158 }))
    assert.deepEqual(answer.reasons.map((r) => [r.kind, r.strength]), [['easier_effort', 'possible']])
    assert.match(answer.reasons[0].text, /may have taken this one easier/)
  })
  test('a heart rate raised by heat is not taken for a harder effort', () => {
    const warm = { pace: 318, avgHr: 158, weather: weather(30) }
    assert.deepEqual(kinds(explain(today(warm))), [])
    assert.deepEqual(kinds(explain(today({ ...warm, weather: weather(15) }))), ['harder_effort'])
  })
  test('a heart rate that always jumps around says less', () => {
    const jumpy = history().map((run, i) => ({ ...run, avgHr: 150 + [-12, 10, -8, 12, -10, 8][i] }))
    assert.deepEqual(kinds(explain(today({ pace: 380, avgHr: 142, maxHr: 158 }), { runs: jumpy })), [])
  })
  test('short nights that never slowed this runner are not blamed', () => {
    const short = history({ sleepMin: 250 }).slice(0, 3)
    const answer = explain(today({ pace: 380, sleepMin: 240 }), { runs: [...history(), ...short.map((r, i) => ({ ...r, id: `s${i}` }))] })
    assert.deepEqual(kinds(answer), [])
  })

  const splits = (secs) => secs.map((sec, i) => ({ km: i + 1, sec, pausedSec: 0, avgHr: null }))
  const even = (n = 8) => splits(Array.from({ length: n }, () => 330))
  test('a fast start that faded is a possible reason, with both paces', () => {
    const runs = history({ splits: even(5) })
    const answer = explain(today({ pace: 356, splits: splits([305, 310, 385, 390, 390]) }), { runs })
    assert.deepEqual(answer.reasons.map((r) => [r.kind, r.strength]), [['fast_start', 'possible']])
    assert.match(answer.reasons[0].text, /first 2 km at 5:08 \/km and the rest at 6:28 \/km/)
    // Repeats, a steady slow run, and a runner who always fades.
    assert.ok(!kinds(explain(today({ pace: 356, splits: splits([300, 420, 300, 420, 340]) }), { runs })).includes('fast_start'))
    assert.ok(!kinds(explain(today({ pace: 356, splits: splits([356, 356, 356, 356, 356]) }), { runs })).includes('fast_start'))
    const fader = history({ splits: splits([305, 310, 345, 345, 345]) })
    assert.ok(!kinds(explain(today({ pace: 356, splits: splits([305, 310, 350, 360, 360]) }), { runs: fader })).includes('fast_start'))
  })
  test('a very long run the day before is a possible reason, unless that is this runner\'s routine', () => {
    const long = makeRun({ startAt: ago(2), distanceM: 16000, pace: 350 })
    const answer = explain(today({ pace: 356 }), { runs: [...history(), long] })
    assert.deepEqual(answer.reasons.map((r) => [r.kind, r.strength]), [['day_before', 'possible']])
    assert.match(answer.reasons[0].text, /You ran 16\.0 km the day before.*cannot tell/)
    assert.match(answer.headline, /slower than usual, the day after a 16\.0 km run\.$/)
    assert.deepEqual(kinds(explain(today({ pace: 330 }), { runs: [...history(), long] })), [])
    assert.deepEqual(kinds(explain(today({ pace: 300 }), { runs: [...history(), long] })), [])
    const routine = history().slice(0, 3).map((run) => makeRun({ startAt: new Date(Date.parse(run.startAt) - 86400000).toISOString(), distanceM: 16000, pace: 350 }))
    assert.deepEqual(kinds(explain(today({ pace: 356 }), { runs: [...history(), ...routine, long] })), [])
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
    const slow = explain(today({ pace: 360, pausedSec: 412 }))
    assert.deepEqual(kinds(slow), ['stops'])
    assert.match(slow.reasons[0].text, /6 min 52 s/)
    assert.match(slow.headline, /does not show why/)
    assert.deepEqual(kinds(explain(today({ pace: 330, pausedSec: 412 }))), ['stops'])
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

describe('temperatures, for 2,000 invented runners', () => {
  const random = seeded(47)
  const explained = Array.from({ length: 2000 }, () => inventedRunner(random)).flatMap((input) =>
    input.runs.slice(0, 3).map((run) => ({ run, answer: explainRun({ run, runs: input.runs, checkIns: input.checkIns }) })),
  )
  const sentences = (answer) => [answer.headline, answer.detail, answer.caveat ?? '', ...answer.reasons.map((r) => r.text)]
  const warm = explained.filter(({ answer }) => /\u00b0/.test(answer.detail))
  const hot = explained.flatMap(({ run, answer }) => answer.reasons.filter((r) => r.kind === 'heat').map((reason) => ({ run, reason })))
  const felt = (text) => [...text.matchAll(/(-?\d+) \u00b0C/g)].map((match) => match[1])

  test('heat and a cooler day both come up often enough for this to mean something', () => {
    assert.ok(hot.length >= 50, `heat: ${hot.length}`)
    const cooler = warm.filter(({ answer }) => /quicker when it is cooler/.test(answer.detail))
    assert.ok(cooler.length >= 10, `cooler: ${cooler.length}`)
  })
  test('a temperature in a sentence always reads like "29 \u00b0C"', () => {
    for (const { answer } of explained) {
      for (const text of sentences(answer)) {
        assert.doesNotMatch(text, /\d ?C\b/, text) // the old form
        for (const [written] of text.matchAll(/\S* ?\u00b0\S*/g)) assert.match(written, /^-?\d+ \u00b0C,?$/, text)
      }
    }
  })
  test('the number is the one that was measured, and the rows of figures match the sentence', () => {
    for (const { run, reason } of hot) {
      const [here, usual] = felt(reason.text)
      assert.equal(here, String(Math.round(run.weather.apparentC)))
      assert.deepEqual(reason.numbers.slice(0, 2), [
        { label: 'Felt like', value: `${here} °C` },
        { label: 'Usual for similar runs', value: `${usual} °C` },
      ])
    }
    for (const { run, answer } of warm) assert.equal(felt(answer.detail)[0], String(Math.round(run.weather.apparentC)))
  })
  test('our own sentences and fair rewordings pass the check on AI wording, and a changed temperature does not', () => {
    for (const { answer } of warm) {
      const facts = factsForAi('run', answer)
      const check = (text) => checkAiText(text, facts).reason
      for (const text of [answer.headline, answer.detail.slice(0, 600), ...answer.reasons.map((r) => r.text)]) {
        assert.equal(check(text), null, text)
      }
      const [ours] = answer.detail.match(/It felt like [^.]+\./)
      const reworded = [
        ours.replaceAll(' \u00b0C', ' C'),
        ours.replaceAll(' \u00b0C', '\u00b0C'),
        ours.replaceAll('\u00b0C', 'degrees'),
        ours.replaceAll('\u00b0C', 'degrees Celsius').replace('against', 'compared with'),
      ]
      for (const text of reworded) assert.equal(check(text), null, text)
      const changed = [
        ours.replace(/-?\d+(?= \u00b0C)/, (degrees) => String(Number(degrees) + 1)),
        ours.replace(/-?\d+(?= \u00b0C on)/, (degrees) => String(Number(degrees) - 1)),
        ours.replaceAll('\u00b0C', '\u00b0F'),
        ours.replaceAll('\u00b0C', 'degrees Fahrenheit'),
      ]
      for (const text of changed) assert.equal(check(text), 'unknown_number', text)
    }
  })
})
