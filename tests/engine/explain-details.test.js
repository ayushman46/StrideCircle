import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { explainRun } from '../../shared/engine/index.js'
import { ago, effort, makeRun, weather } from './helpers.js'

/** Earlier 5 km runs at about 5:31 per km, with nothing else known unless told. */
const past = (count, fields = {}) =>
  Array.from({ length: count }, (_, i) => makeRun({ id: `past-${i}`, startAt: ago(10 + i * 3), pace: 330 + (i % 3), ...fields }))
const explain = (run, runs = past(6), checkIns = []) => explainRun({ run: makeRun({ id: 'me', startAt: ago(1), ...run }), runs, checkIns })
const kinds = (answer) => answer.reasons.map((reason) => `${reason.kind} ${reason.strength}`)
const rows = (list) => list.map((row) => `${row.label}: ${row.value}`)

const START = 'We compared this 5.0 km run with 6 similar runs you did before it.'
const SURE = 'We are fairly sure, because there are plenty of similar runs to compare with.'
const UNSURE = 'We are not very sure, because we cannot measure how much that mattered.'
const NO_GUESS = 'We are not guessing further, because many everyday things never show up in the data.'
const CLOCK = 'Pace is measured without the time you were stopped.'
const NO_PROOF = 'This shows what was different about the run. It cannot prove what caused the change in pace.'

describe('too little to compare with', () => {
  test('says how much was found', () => {
    for (const [count, found] of [[0, 'none'], [1, 'only one'], [2, 'only two']]) {
      const answer = explain({}, past(count))
      assert.equal(answer.detail, `We need 3 runs of a similar length from the 120 days before this one, and found ${found}. A few more runs and we can say something fair.`)
      assert.deepEqual(rows(answer.numbers), ['This run: 5:30 /km', `Similar runs found: ${count}`])
      assert.equal(answer.comparedWith, count)
    }
  })
  test('says when the run itself is the problem, and still shows the stops', () => {
    const answer = explain({ distanceM: null, pausedSec: 60 })
    assert.equal(answer.detail, 'This run has no usable distance or time, so we cannot compare it.')
    assert.deepEqual(rows(answer.numbers), ['Similar runs found: 0'])
    assert.deepEqual(kinds(answer), ['stops likely'])
    assert.equal(explain({ startAt: null }).verdict, 'not_enough')
  })
})

describe('which runs are similar', () => {
  const count = (fields, run = {}) => explain(run, past(3, fields)).comparedWith
  test('within a quarter of the distance, on both sides', () => {
    assert.deepEqual([3750, 6250, 3740, 6260].map((distanceM) => count({ distanceM })), [3, 3, 0, 0])
  })
  test('from the 120 days before, and never the run itself', () => {
    assert.deepEqual([1, 121, 121.1].map((days) => count({ startAt: ago(days) })), [0, 3, 0])
    assert.equal(count({ id: 'me' }), 0)
    assert.equal(count({ id: undefined, providerRunId: 'same' }, { id: undefined, providerRunId: 'same' }), 0)
    assert.equal(count({ id: undefined, providerRunId: undefined }, { id: undefined, providerRunId: undefined }), 3)
  })
  test('of the same kind, a run without a kind being an ordinary one', () => {
    assert.deepEqual([count({ sport: null }), count({}, { sport: null }), count({ sport: 'trail' }), count({ sport: 'trail' }, { sport: 'trail' })], [3, 3, 0, 3])
  })
})

describe('what the answer says', () => {
  test('about a usual run', () => {
    const answer = explain({})
    assert.equal(answer.headline, 'About your usual pace for this distance, 5:31 /km.')
    assert.equal(answer.detail, `${START} The difference is no bigger than your normal day-to-day change.`)
    assert.deepEqual(rows(answer.numbers), ['This run: 5:30 /km', 'Your usual pace for this distance: 5:31 /km', 'Difference: within your normal range', 'Similar runs compared: 6'])
    assert.deepEqual([answer.confidence, answer.caveat], ['high', CLOCK])
    const few = explain({}, past(5))
    assert.equal(few.confidence, 'medium')
    assert.match(few.detail, /We are moderately sure, because there are only a few similar runs to compare with\.$/)
  })

  test('about an easier run', () => {
    const answer = explain({ pace: 380, avgHr: 130 }, past(6, { avgHr: 150 }))
    assert.equal(answer.headline, '49 s per km slower than usual, most likely because you took it easier.')
    assert.equal(answer.detail, `${START} You took this one easier. Your heart rate averaged 130, about 20 beats below your usual 150. An easy run is not a bad run. ${SURE}`)
    assert.deepEqual(rows(answer.reasons[0].numbers), ['Average heart rate: 130 bpm', 'Your usual: 150 bpm'])
    assert.equal(answer.numbers[2].value, '49 s per km slower')
    assert.deepEqual([answer.confidence, answer.caveat], ['high', NO_PROOF])
    assert.equal(explain({ pace: 380, avgHr: 130 }, past(5, { avgHr: 150 })).confidence, 'medium')
  })

  test('about a harder run', () => {
    const text = (run, runs = past(6, { avgHr: 150 }), checkIns = []) => explain({ pace: 300, ...run }, runs, checkIns).reasons[0]
    // A watch can say that the heart beat faster. Only the runner can say that they worked harder.
    assert.equal(explain({ pace: 300, avgHr: 156 }, past(6, { avgHr: 150 })).headline, '31 s per km faster than usual, and a harder effort may be part of it.')
    const HEART = 'Your heart rate averaged 156, about 6 beats above your usual 150. That can mean a harder effort, but heat, illness or a loose watch can do it too.'
    assert.equal(text({ avgHr: 156 }).text, HEART)
    assert.equal(text({ avgHr: 156 }).strength, 'possible')
    assert.equal(text({ avgHr: 170 }).text, `${HEART.replace('156, about 6', '170, about 20')} If you felt unwell during or after this run, talk to a doctor.`)
    assert.doesNotMatch(text({ avgHr: 169 }).text, /doctor/)
    assert.equal(explain({ pace: 300, isRace: true }, past(6)).headline, '31 s per km faster than usual, most likely because you worked harder.')
    assert.equal(text({ avgHr: 155 }), undefined)
    const felt = text({}, past(6), [{ runId: 'me', at: ago(1), effort: 8 }])
    assert.equal(felt.text, 'You worked harder on this one. You rated it 8 out of 10.')
    assert.deepEqual(rows(felt.numbers), ['How hard it felt: 8 out of 10'])
    assert.equal(text({}, past(6), [{ runId: 'me', at: ago(1), effort: 7 }]), undefined)
    assert.equal(text({ isRace: true }).text, 'You worked harder on this one. You marked it as a race.')
    assert.deepEqual(text({ isRace: true }).numbers, [])
  })

  test('about weather, hills and sleep', () => {
    for (const [run, history, kind, headline, reason, numbers] of [
      [{ pace: 360, weather: weather(30) }, { weather: weather(15) }, 'heat possible', '29 s per km slower than usual, and the heat may be part of it.',
        'It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs. You have fewer than 3 earlier hot runs of this length, so we cannot say how much heat slows you.', ['Felt like: 30 \u00b0C', 'Usual for similar runs: 15 \u00b0C']],
      [{ pace: 348, weather: weather(22) }, { weather: weather(18) }, 'heat possible', '17 s per km slower than usual, and the heat may be part of it.',
        'It felt like 22 \u00b0C, against 18 \u00b0C on your similar runs. You have fewer than 3 earlier hot runs of this length, so we cannot say how much heat slows you.', ['Felt like: 22 \u00b0C', 'Usual for similar runs: 18 \u00b0C']],
      [{ pace: 345, elevationGainM: 80 }, { elevationGainM: 10 }, 'hills likely', '14 s per km slower than usual, with more climbing than usual.',
        'This route was hillier than your similar runs: 16 m of climbing per km, against 2 m.', ['Climb per km: 16 m', 'Your usual: 2 m']],
      [{ pace: 380, elevationGainM: 80 }, { elevationGainM: 10 }, 'hills possible', '49 s per km slower than usual, and the hillier route may be part of it.',
        'This route was hillier than your similar runs: 16 m of climbing per km, against 2 m.', ['Climb per km: 16 m', 'Your usual: 2 m']],
      [{ pace: 300, elevationGainM: 5 }, { elevationGainM: 60 }, 'hills likely', '31 s per km faster than usual, on a flatter route than usual.',
        'This route was flatter than your similar runs: 1 m of climbing per km, against 12 m.', ['Climb per km: 1 m', 'Your usual: 12 m']],
      [{ pace: 300, elevationGainM: 5 }, { elevationGainM: 35 }, 'hills possible', '31 s per km faster than usual, and the flatter route may be part of it.',
        'This route was flatter than your similar runs: 1 m of climbing per km, against 7 m.', ['Climb per km: 1 m', 'Your usual: 7 m']],
      [{ pace: 380, sleepMin: 300 }, { sleepMin: 450 }, 'sleep possible', '49 s per km slower than usual, and a short night may be part of it.',
        'You slept 5 h the night before, against your usual 7 h 30 min. Short sleep can make running feel harder, but we cannot tell if it did here.', ['Sleep the night before: 5 h', 'Your usual: 7 h 30 min']],
    ]) {
      const answer = explain(run, past(6, history))
      assert.deepEqual(kinds(answer), [kind])
      assert.equal(answer.headline, headline)
      assert.equal(answer.reasons[0].text, reason)
      assert.deepEqual(rows(answer.reasons[0].numbers), numbers)
      assert.equal(answer.detail, `${START} ${reason} ${kind.endsWith('likely') ? SURE : UNSURE}`)
      assert.equal(answer.sure, kind.endsWith('likely') ? SURE : UNSURE)
      assert.equal(answer.caveat, NO_PROOF)
    }
  })

  test('about a run nothing explains: what we checked, and what we had no data for', () => {
    const known = { avgHr: 150, weather: weather(10), elevationGainM: 10, sleepMin: 450 }
    const middle = (run, history = known) => explain({ pace: 380, ...run }, past(6, history)).detail.replace(`${START} `, '').replace(` ${NO_GUESS}`, '')
    assert.equal(middle({}, {}), 'We do not have enough heart rate, weather, climbing or sleep data to compare.')
    assert.equal(middle(known), 'Heart rate, heat, hills and sleep do not explain the difference, as far as we can see.')
    assert.equal(middle({ avgHr: 150 }), 'Heart rate does not explain the difference, as far as we can see. We do not have enough weather, climbing or sleep data to compare.')
    assert.equal(middle({ elevationGainM: 10 }), 'Hills do not explain the difference, as far as we can see. We do not have enough heart rate, weather or sleep data to compare.')
    assert.equal(middle({ ...known, sleepMin: null }), 'Heart rate, heat and hills do not explain the difference, as far as we can see. We do not have enough sleep data to compare.')
    assert.equal(middle({ ...known, avgHr: 160 }), 'Heat, hills and sleep do not explain the difference, as far as we can see. Your heart rate averaged 160, about 10 beats above your usual 150. That can mean a harder effort, but heat, illness or a loose watch can do it too.')
    // Runs that are all hot: the heat is in the usual pace, which is not the same as heat not mattering.
    assert.equal(middle({ ...known, weather: weather(31) }, { ...known, weather: weather(30) }), 'It felt like 31 \u00b0C, against 30 \u00b0C on your similar runs, which were hot too. Your usual pace already has that heat in it. Many runners are quicker when it is cooler. Heart rate, hills and sleep do not explain the difference, as far as we can see.')
    // Outdoor weather and hills say nothing about a treadmill, so they are not called missing either.
    assert.equal(middle({ sport: 'treadmill', ...known }, { sport: 'treadmill', ...known }), 'Heart rate and sleep do not explain the difference, as far as we can see.')
    const answer = explain({ pace: 380 })
    assert.equal(answer.headline, '49 s per km slower than usual, and the data does not show why.')
    assert.deepEqual([answer.confidence, answer.caveat], ['low', CLOCK])
  })

  test('about a faster run on a cooler day, without calling it the cause', () => {
    const cool = (here, usual, more = {}) => explain({ pace: 300, weather: weather(here), ...more }, past(6, { weather: weather(usual) }))
    const answer = cool(18, 22)
    assert.equal(answer.headline, '31 s per km faster than usual, on a cooler day than usual.')
    assert.equal(answer.detail, `${START} It felt like 18 \u00b0C, against 22 \u00b0C on your similar runs. Many runners are quicker when it is cooler. We do not have enough heart rate, climbing or sleep data to compare. ${NO_GUESS}`)
    assert.deepEqual(answer.reasons, [])
    for (const other of [cool(17, 21), cool(19, 22), cool(18, 22, { pace: 380 }), explain({ pace: 300, weather: weather(5) })]) assert.doesNotMatch(other.headline, /cooler/)
  })

  test('about effort on a slow run and hills on a fast one', () => {
    const end = (run, runs, checkIns) => explain(run, runs, checkIns).detail
    const splits = (sec) => ({ splits: [{ km: 1, sec: 330 }, { km: 2, sec }] })
    assert.match(end({ pace: 380, ...splits(313) }, past(6, splits(331))), /This run had a fast stretch in it, so the average pace hides how hard you worked\./)
    assert.doesNotMatch(end({ pace: 380, ...splits(314) }, past(6, splits(331))), /fast stretch/)
    assert.doesNotMatch(end({ pace: 380, ...splits(124) }, past(6, splits(331))), /fast stretch/)
    assert.match(end({ pace: 380 }, past(6), [{ runId: 'me', at: ago(1), effort: 8 }]), /You rated it 8 out of 10, so this was not an easy day\./)
    assert.doesNotMatch(end({ pace: 300, avgHr: 160 }, past(6, { avgHr: 150 })), /not an easy day/)
    const hilly = 'You did this on a hillier route than usual.'
    assert.ok(end({ pace: 300, avgHr: 160, elevationGainM: 35 }, past(6, { avgHr: 150, elevationGainM: 10 })).includes(hilly))
    assert.ok(!end({ pace: 300, elevationGainM: 34 }, past(6, { elevationGainM: 10 })).includes(hilly))
    assert.ok(!end({ pace: 380, elevationGainM: 80 }, past(6, { elevationGainM: 10 })).includes(hilly))
  })
})

describe('what counts as easy', () => {
  const slow = (run, checkIns = [], runs = past(6, { avgHr: 150, maxHr: 170 })) => kinds(explain({ pace: 380, ...run }, runs, checkIns))
  const rated = (value, more = {}) => [{ runId: 'me', at: ago(1), effort: value, ...more }]

  test('a heart rate at least 6 beats lower, or a rating of 3 or less', () => {
    assert.deepEqual([slow({ avgHr: 144 }), slow({ avgHr: 145 })], [['easier_effort possible'], []])
    assert.deepEqual([slow({}, rated(3)), slow({}, rated(4))], [['easier_effort likely'], []])
    assert.equal(explain({ pace: 380 }, past(6), rated(2)).reasons[0].text, 'You took this one easier. You rated it 2 out of 10. An easy run is not a bad run.')
  })
  test('a lower heart rate is likely only when it could explain a third of the change', () => {
    // 49 s per km is 14.8% slower. Half a percent for each beat: 11 beats could explain a third of that, 10 could not.
    assert.deepEqual([slow({ avgHr: 139 }), slow({ avgHr: 140 })], [['easier_effort likely'], ['easier_effort possible']])
    const answer = explain({ pace: 380, avgHr: 140 }, past(6, { avgHr: 150 }))
    assert.equal(answer.headline, '49 s per km slower than usual, and an easier effort may be part of it.')
    assert.equal(answer.reasons[0].text, 'You may have taken this one easier. Your heart rate averaged 140, about 10 beats below your usual 150. An easy run is not a bad run.')
    assert.equal(explain({ pace: 380, avgHr: 139 }, past(6, { avgHr: 150 })).reasons[0].text, 'You took this one easier. Your heart rate averaged 139, about 11 beats below your usual 150. An easy run is not a bad run.')
    // The same 10 beats on a run that was only a little slower.
    assert.deepEqual(kinds(explain({ pace: 345, avgHr: 140 }, past(6, { avgHr: 150 }))), ['easier_effort likely'])
    // A rating is the runner's own word, however slow the run.
    assert.deepEqual(kinds(explain({ pace: 480 }, past(6), rated(3))), ['easier_effort likely'])
  })
  test('a heart rate that moves a lot from day to day needs a bigger gap, twice its usual spread', () => {
    const jumpy = past(6).map((run, i) => ({ ...run, avgHr: i % 2 ? 160 : 140, maxHr: 175 }))
    const low = (avgHr) => kinds(explain({ pace: 380, avgHr }, jumpy))
    assert.deepEqual([low(130), low(131)], [['easier_effort likely'], []])
    const high = (avgHr) => kinds(explain({ pace: 300, avgHr }, jumpy))
    assert.deepEqual([high(170), high(169)], [['harder_effort possible'], []])
  })
  test('a higher heart rate on a hot day needs a bigger gap', () => {
    const hard = (avgHr, here) => kinds(explain({ pace: 300, avgHr, weather: weather(here) }, past(6, { avgHr: 150, weather: weather(10) })))
    // 0.6 of a beat for each degree above 16: at 26 degrees that is 6 more beats.
    assert.deepEqual([hard(156, 16), hard(161, 26), hard(162, 26)], [['harder_effort possible'], [], ['harder_effort possible']])
  })
  test('never when anything says it was hard', () => {
    const low = { avgHr: 130 }
    assert.deepEqual(slow(low), ['easier_effort likely'])
    assert.deepEqual(slow({ ...low, maxHr: 174 }), ['easier_effort likely'])
    for (const [run, checkIns] of [[{ ...low, maxHr: 175 }], [{ ...low, isRace: true }], [low, rated(7)], [{ avgHr: 156 }, rated(3)]]) assert.deepEqual(slow(run, checkIns), [])
    assert.deepEqual(slow(low, rated(6)), ['easier_effort likely'])
    assert.deepEqual(slow({ ...low, efforts: [effort(1000, 300)] }, [], past(6, { avgHr: 150, efforts: [effort(1000, 320)] })), [])
  })
  test('the latest rating of this very run counts', () => {
    const at = (days, value, more) => rated(value, { at: ago(days), ...more })[0]
    assert.deepEqual(slow({}, [at(0.5, 2), at(0.8, 6)]), ['easier_effort likely'])
    assert.deepEqual(slow({}, [at(0.8, 2), at(0.5, 6)]), [])
    assert.deepEqual(slow({}, [at(0.8, 2), at(0.5, null)]), ['easier_effort likely'])
    assert.deepEqual(slow({}, rated(2, { runId: 'past-1' })), [])
    const byBrand = (more) => slow({ providerRunId: 'p' }, rated(2, { runId: null, providerRunId: 'p', ...more }))
    assert.deepEqual([byBrand(), byBrand({ runId: undefined }), byBrand({ providerRunId: 'q' }), byBrand({ runId: 'past-1' })], [['easier_effort likely'], ['easier_effort likely'], [], []])
  })
  test('a treadmill has no weather and no hills', () => {
    const indoors = { sport: 'treadmill', weather: weather(10), elevationGainM: 0 }
    assert.deepEqual(kinds(explain({ pace: 380, sport: 'treadmill', weather: weather(30), elevationGainM: 90 }, past(6, indoors))), [])
  })
})

describe('the runner\'s own hot runs', () => {
  const hot = (count, pace, fields = {}) => Array.from({ length: count }, (_, i) => makeRun({ startAt: ago(60 + i), pace, weather: weather(28), ...fields }))
  const answer = (...more) => explain({ pace: 360, weather: weather(24) }, [...past(9, { pace: 330, weather: weather(15) }), ...more]).reasons[0]
  const felt = 'It felt like 24 \u00b0C, against 15 \u00b0C on your similar runs.'
  const alone = `${felt} You have fewer than 3 earlier hot runs of this length, so we cannot say how much heat slows you.`

  test('give a number from three on, and make it likely', () => {
    const reason = answer(...hot(3, 350))
    assert.equal(reason.text, `${felt} On your 3 earlier hot runs of this length you were about 20 s per km slower.`)
    assert.equal(rows(reason.numbers)[2], 'Your earlier hot runs: 20 s per km slower')
    assert.equal(reason.strength, 'likely')
    assert.equal(answer(...hot(2, 350)).text, alone)
    assert.equal(answer(...hot(2, 350)).strength, 'possible')
  })
  test('turn a possible cause into a likely one', () => {
    const mild = (...more) => explain({ pace: 360, weather: weather(24) }, [...past(9, { pace: 330, weather: weather(18) }), ...more]).reasons[0].strength
    assert.deepEqual([mild(), mild(...hot(3, 350)), mild(...hot(3, 330))], ['possible', 'likely', 'possible'])
  })
  test('weaken it when they were not slower', () => {
    const reason = answer(...hot(3, 330))
    assert.equal(reason.text, `${felt} Your earlier hot runs were not slower, though, so it may be something else.`)
    assert.deepEqual([reason.strength, reason.numbers.length], ['possible', 2])
    // However hot it was: without the runner's own hot runs to show it, heat is never more than possible.
    const hotter = (...more) => explain({ pace: 360, weather: weather(30) }, [...past(9, { pace: 330, weather: weather(15) }), ...more]).reasons[0].strength
    assert.deepEqual([hotter(), hotter(...hot(3, 330)), hotter(...hot(3, 350))], ['possible', 'possible', 'likely'])
  })
  test('must be hot, of this length, and have weather', () => {
    assert.equal(answer(...hot(3, 350, { distanceM: 9000 })).text, alone)
    assert.equal(answer(...hot(3, 350, { weather: weather(21) })).text, alone)
    assert.match(answer(...hot(3, 350, { weather: weather(22) })).text, /On your 3 earlier hot runs/)
    assert.match(answer(...hot(3, 350), ...hot(12, 300, { weather: null })).text, /about 20 s per km slower/)
  })
  test('the temperature itself is used when how it felt is unknown', () => {
    const bare = (tempC) => ({ tempC, humidity: 60 })
    assert.match(explain({ pace: 360, weather: bare(27) }, past(6, { weather: bare(15) })).reasons[0].text, /^It felt like 27 \u00b0C, against 15 \u00b0C on/)
    const windy = { tempC: 30, apparentC: 15 }
    assert.deepEqual(explain({ pace: 360, weather: windy }, past(6, { weather: weather(15) })).reasons, [])
  })
  test('without them heat is only ever possible, and left out when it could explain under a fifth of the change', () => {
    // Earlier runs at 5:00 per km and this one at 5:30: 10% slower. A third of a percent for each degree above the usual.
    const strength = (here, usual, pace = 330) =>
      explain({ pace, weather: weather(here) }, past(6, { pace: 300, weather: weather(usual) })).reasons[0]?.strength ?? 'none'
    assert.deepEqual([strength(25, 15), strength(24, 15), strength(22, 16), strength(22, 17)], ['possible', 'possible', 'possible', 'none'])
    // Below 15 degrees it is not heat yet, so the count starts there.
    assert.deepEqual([strength(25, 5), strength(24, 5)], ['possible', 'possible'])
    // The same heat explains less of a bigger change.
    assert.deepEqual([strength(25, 15, 345), strength(25, 15, 360)], ['possible', 'none'])
    // Not hot, or not much hotter than usual, is no reason at all.
    assert.deepEqual([strength(21, 5), strength(22, 5), strength(30, 27), strength(31, 27, 306)], ['none', 'possible', 'none', 'possible'])
  })
  test('a runner slowed more by heat than most has a likely reason from their own runs', () => {
    const strength = (...more) => explain({ pace: 330, weather: weather(22) }, [...past(9, { pace: 300, weather: weather(18) }), ...more]).reasons[0]?.strength ?? 'none'
    assert.deepEqual([strength(), strength(...hot(3, 310)), strength(...hot(3, 311))], ['none', 'possible', 'likely'])
  })
})

describe('a walk', () => {
  test('is offered as an easy day, except where the same answer says that the day was not easy', () => {
    const easy = explain({ pace: 720 })
    assert.equal(easy.headline, '6 min 29 s per km slower than usual, so this may have been a walk or a very easy day.')
    assert.doesNotMatch(easy.detail, /not an easy day/)
    for (const hard of [explain({ pace: 720, avgHr: 165 }, past(6, { avgHr: 150 })), explain({ pace: 720 }, past(6), [{ at: ago(1), runId: 'me', effort: 9 }])]) {
      assert.match(hard.detail, /, so this was not an easy day\.|about 15 beats above your usual 150\./, hard.detail)
      assert.equal(hard.headline, '6 min 29 s per km slower than usual, so this may have been a walk.')
    }
  })
})

describe('order and edges', () => {
  test('the likely reason leads, then the more specific one', () => {
    const history = past(6, { avgHr: 150, weather: weather(15), elevationGainM: 10, sleepMin: 450 })
    assert.deepEqual(kinds(explain({ pace: 380, avgHr: 130, weather: weather(30), elevationGainM: 80, sleepMin: 300, pausedSec: 90 }, history)),
      ['easier_effort likely', 'heat possible', 'hills possible', 'sleep possible', 'stops likely'])
    const both = (usual) => kinds(explain({ pace: 345, weather: weather(22), elevationGainM: 80 }, past(6, { weather: weather(usual), elevationGainM: 10 })))
    assert.deepEqual(both(18), ['hills likely', 'heat possible'])
    assert.deepEqual(both(17), ['hills likely', 'heat possible'])
  })
  test('5 m per km more is hillier, 8 m can be a likely reason', () => {
    const hills = (elevationGainM) => kinds(explain({ pace: 342, elevationGainM }, past(6, { elevationGainM: 0 })))
    assert.deepEqual([hills(24), hills(25), hills(39), hills(40)], [[], ['hills possible'], ['hills possible'], ['hills likely']])
    assert.deepEqual(kinds(explain({ pace: 342, elevationGainM: 40 }, past(6, { elevationGainM: -1 }))), [])
    // Hills that could explain less than a fifth of the change are not worth naming: 8 m per km is about 2.8% of pace.
    const slower = (pace) => kinds(explain({ pace, elevationGainM: 40 }, past(6, { elevationGainM: 0 })))
    assert.deepEqual([slower(357), slower(358), slower(377), slower(378)], [['hills likely'], ['hills possible'], ['hills possible'], []])
  })
  test('under 6 hours, and at least an hour less than usual', () => {
    const sleep = (sleepMin, usual) => kinds(explain({ pace: 380, sleepMin }, past(6, { sleepMin: usual })))
    assert.deepEqual([sleep(359, 419), sleep(359, 418), sleep(360, 480)], [['sleep possible'], [], []])
  })
  test('a stop counts from one minute, with both clocks', () => {
    const stops = (run) => explain({ pace: 330, ...run }).reasons
    assert.deepEqual(stops({ pausedSec: 59 }), [])
    const [reason] = stops({ pausedSec: 60, timerSec: 1650, elapsedSec: 1712 })
    assert.equal(reason.text, 'You were stopped for 1 min. That adds to the total time, but it is not counted in the pace.')
    assert.deepEqual(rows(reason.numbers), ['Time stopped: 1 min', 'Watch time: 27:30', 'Start to finish: 28:32'])
    assert.equal(rows(stops({ pausedSec: 60, timerSec: 1650, elapsedSec: null })[0].numbers)[2], 'Start to finish: 28:30')
    assert.deepEqual(rows(stops({ pausedSec: 60, timerSec: null, elapsedSec: 1710 })[0].numbers), ['Time stopped: 1 min'])
  })
  test('a runner with an even pace is told from 2% on', () => {
    const even = past(6, { pace: 300 })
    assert.deepEqual([305, 306, 294].map((pace) => explain({ pace, distanceM: 10000 }, past(6, { pace: 300, distanceM: 10000 })).verdict), ['usual', 'slower', 'faster'])
    assert.equal(explain({ pace: 300 }, even).deltaPct, 0)
  })
})
