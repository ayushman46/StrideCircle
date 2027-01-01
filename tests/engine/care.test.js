// Advice that has to be careful for every kind of runner. Invented runs only.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explainRun, painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { ago, effort, makeRun, NOW, strings, weather } from './helpers.js'

const all = (answer) => strings(answer).join(' ')
const steady = (fields = {}) => [22, 19, 16, 13, 10, 7, 4, 1].map((days) => makeRun({ startAt: ago(days), ...fields }))
const ask = (runner) => ({ nowIso: NOW, profile: {}, checkIns: [], ...runner })
const everyAnswer = (runner) => [safeDistance(runner), weeklyAction(runner), simplePlan(runner), painPattern(runner)]

// ---- 1. chest ----

test('Chest in a check-in stops every piece of running advice, at any level and with no pain at all', () => {
  for (const pain of [0, 1, 2, 3]) {
    const runner = ask({ runs: steady(), checkIns: [{ id: 'c1', at: ago(2), pain, area: 'chest', side: null }] })
    const [safe, weekly, plan, pattern] = everyAnswer(runner)
    assert.equal(safe.status, 'stop')
    assert.equal(safe.limitKm, null)
    assert.equal(safe.planned, null)
    assert.equal(safe.rest, true)
    assert.equal(weekly.kind, 'medical_stop')
    assert.equal(plan.status, 'stop')
    assert.deepEqual(plan.days, [])
    assert.equal(pattern.status, 'stop')
    assert.deepEqual(pattern.checkInIds, ['c1'])
    for (const answer of [safe, weekly, pattern]) {
      assert.equal(answer.headline, 'Stop running and get medical help now.')
      // What to do stands first, on a line of its own.
      assert.equal(answer.detail.split('\n')[0], 'Call your local emergency number if you have chest pain, trouble breathing or feel faint.')
      assert.equal(answer.detail.split('\n').length, 2)
    }
    assert.match(plan.note, /^Stop running and get medical help now\./)
    const text = everyAnswer(runner).map(all).join(' ')
    assert.doesNotMatch(text, /physiotherapist|\d km|easy|limit|caus/i)
  }
})

test('Chest is not cleared by time, by a later pain-free check-in, by a typed plan or by a clock that is behind, only by a doctor', () => {
  const chest = { id: 'c1', at: ago(140), pain: 1, area: 'chest' }
  const runner = ask({ runs: steady(), checkIns: [chest, { id: 'c2', at: ago(1), pain: 0, area: null }], plannedKm: 4 })
  assert.equal(safeDistance(runner).status, 'stop')
  assert.equal(safeDistance(runner).planned, null)
  assert.equal(weeklyAction(runner).kind, 'medical_stop')
  assert.match(painPattern(runner).detail, /until a doctor has said you can run again\. Then tell us, and your answers come back\.$/)
  // A check-in dated after "now", as a server with a slow clock sees one saved by another: it counts all the same.
  const ahead = { ...runner, checkIns: [{ ...chest, at: ago(-0.01) }] }
  assert.equal(safeDistance(ahead).status, 'stop')
  assert.equal(simplePlan(ahead).status, 'stop')
  assert.equal(raceRange({ ...ahead, distanceM: 5000 }).status, 'stop')
  // The runner says a doctor has cleared them: the check-in stays, marked, and the answers come back.
  const cleared = { ...runner, checkIns: [{ ...chest, clearedAt: ago(0.5) }, runner.checkIns[1]] }
  assert.equal(safeDistance(cleared).status, 'ok')
  assert.equal(painPattern(cleared).status, 'none')
  assert.equal(simplePlan(cleared).status, undefined)
  // Two of them, one cleared: still stopped, and the words count only the open one.
  const two = { ...runner, checkIns: [{ ...chest, clearedAt: ago(0.5) }, { id: 'c3', at: ago(3), pain: 0, area: 'chest' }] }
  assert.equal(safeDistance(two).status, 'stop')
  assert.deepEqual(painPattern(two).checkInIds, ['c3'])
  assert.match(painPattern(two).detail, /\nYou reported this in a check-in\. /)
})

test('Chest stops the race estimate too, and without a watch it still stops Today', () => {
  const runs = steady({ efforts: [effort(5000, 1650)] })
  const checkIns = [{ id: 'c1', at: ago(1), pain: 2, area: 'chest' }]
  const race = raceRange(ask({ runs, checkIns, distanceM: 5000 }))
  assert.equal(race.status, 'stop')
  assert.equal(race.lowSec, null)
  assert.equal(race.headline, 'Stop running and get medical help now.')
  assert.equal(raceRange(ask({ runs, distanceM: 5000 })).status, 'ok')
  assert.equal(safeDistance(ask({ runs: [], checkIns })).status, 'stop')
})

test('Pain somewhere else, or in no named place, is for a doctor or a physiotherapist', () => {
  for (const area of ['other', null]) {
    const three = [5, 3, 1].map((days) => ({ at: ago(days), pain: 1, area }))
    const stopped = [{ at: ago(1), pain: 3, area }]
    const sore = [{ at: ago(1), pain: 2, area }]
    const niggle = [{ at: ago(1), pain: 1, area }]
    for (const checkIns of [three, stopped, sore, niggle]) {
      const text = everyAnswer(ask({ runs: steady(), checkIns })).map(all).join(' ')
      assert.doesNotMatch(text.replaceAll('a doctor or a physiotherapist', ''), /physiotherapist/, text)
    }
    if (area === 'other') assert.equal(painPattern(ask({ runs: steady(), checkIns: three })).headline, 'Please see a doctor or a physiotherapist about your pain.')
    assert.equal(painPattern(ask({ runs: steady(), checkIns: stopped })).headline, 'Please see a doctor or a physiotherapist about your pain.')
  }
  const knee = [5, 3, 1].map((days) => ({ at: ago(days), pain: 1, area: 'knee' }))
  assert.equal(painPattern(ask({ runs: steady(), checkIns: knee })).headline, 'Please see a physiotherapist about your knee pain.')
})

// ---- 2. hard running ----

const hardWords = /strong (?:5 km|mile)|faster stretches/
const weekText = (runner) => `${all(weeklyAction(runner))} ${all(simplePlan(runner))}`
const days = [41, 39, 36, 34, 32, 29, 27, 25, 22, 20, 18, 15, 13, 11, 8, 6, 4, 1]
const easyOnly = () => days.map((d) => makeRun({ startAt: ago(d), distanceM: 6000, pace: 400 }))
/** The same weeks, with a quicker run in each. */
const withHarder = (fields = {}) =>
  days.map((d, i) => makeRun({ startAt: ago(d), distanceM: 6000, pace: i % 3 === 1 ? 340 : 400, ...fields }))

test('A hard effort is suggested only when recent runs already include harder running', () => {
  assert.doesNotMatch(weekText(ask({ runs: easyOnly() })), hardWords)
  assert.equal(simplePlan(ask({ runs: easyOnly() })).days.some((day) => day.kind === 'quality'), false)
  assert.equal(weeklyAction(ask({ runs: easyOnly() })).kind, 'keep_going')

  const used = ask({ runs: withHarder() })
  assert.match(weekText(used), hardWords)
  assert.equal(weeklyAction(used).kind, 'test_effort')
  assert.match(weeklyAction(used).detail, /told to be careful with exercise, ask a doctor first/)
})

test('Never a hard effort at run-walk paces, after recent pain, back from a break or in great heat', () => {
  const slow = days.map((d, i) => makeRun({ startAt: ago(d), distanceM: 6000, pace: i % 3 === 1 ? 470 : 540 }))
  assert.doesNotMatch(weekText(ask({ runs: slow })), hardWords)

  const niggle = ask({ runs: withHarder(), checkIns: [{ at: ago(18), pain: 1, area: 'knee' }, { at: ago(10), pain: 0 }] })
  assert.doesNotMatch(weekText(niggle), hardWords)

  const back = [...[90, 87, 84, 81, 78, 75].map((d, i) => makeRun({ startAt: ago(d), distanceM: 6000, pace: i % 2 ? 340 : 400 })),
    ...[12, 9, 6, 3, 1].map((d, i) => makeRun({ startAt: ago(d), distanceM: 6000, pace: i % 2 ? 340 : 400 }))]
  assert.doesNotMatch(weekText(ask({ runs: back })), hardWords)

  assert.doesNotMatch(weekText(ask({ runs: withHarder({ weather: weather(31) }) })), hardWords)
  assert.match(weekText(ask({ runs: withHarder({ weather: weather(18) }) })), hardWords)
})

// ---- 3. heart rate ----

const withHeart = (hr, fields = {}) => [
  ...[30, 26, 22, 18, 14, 10, 6].map((d, i) => makeRun({ startAt: ago(d), avgHr: 127 + (i % 3) })),
  makeRun({ startAt: ago(1), pace: 318, avgHr: hr, ...fields }),
]

test('A heart rate above usual is one possible reading, never simply "you worked harder"', () => {
  const runs = withHeart(140)
  const answer = explainRun({ run: runs.at(-1), runs, checkIns: [] })
  assert.equal(answer.verdict, 'faster')
  const reason = answer.reasons.find((r) => r.kind === 'harder_effort')
  assert.equal(reason.strength, 'possible')
  assert.match(reason.text, /about 12 beats above your usual 128/)
  assert.match(reason.text, /heat, illness or a loose watch/)
  assert.doesNotMatch(all(answer), /You worked harder|because you worked harder|fairly sure|doctor/)
  assert.equal(answer.confidence, 'low')
})

test('A heart rate that is extreme for the runner adds: talk to a doctor if you felt unwell, whatever the pace', () => {
  for (const pace of [318, 330, 350]) {
    const runs = withHeart(152, { pace })
    const answer = explainRun({ run: runs.at(-1), runs, checkIns: [] })
    assert.match(answer.detail, /about 24 beats above your usual 128/, answer.verdict)
    assert.match(answer.detail, /If you felt unwell during or after this run, talk to a doctor\./, answer.verdict)
    assert.doesNotMatch(all(answer), /You worked harder|not an easy day|fairly sure/)
  }
})

test('The runner\'s own rating still says they worked harder', () => {
  const runs = withHeart(128)
  const answer = explainRun({ run: runs.at(-1), runs, checkIns: [{ runId: runs.at(-1).id, at: ago(1), pain: 0, effort: 9 }] })
  assert.match(answer.detail, /You worked harder on this one\. You rated it 9 out of 10\./)
})

// ---- 4. heat ----

const hotDay = (earlierHot) => {
  const earlier = [40, 36, 32, 28, 24, 20, 16, 12, 8].map((d, i) =>
    i < earlierHot ? makeRun({ startAt: ago(d), pace: 352, weather: weather(29) }) : makeRun({ startAt: ago(d), weather: weather(15) }))
  return [...earlier, makeRun({ startAt: ago(1), pace: 356, weather: weather(30) })]
}

test('Heat is only "likely" when three of the runner\'s own earlier hot runs show it', () => {
  for (const [earlierHot, strength] of [[0, 'possible'], [2, 'possible'], [3, 'likely']]) {
    const runs = hotDay(earlierHot)
    const answer = explainRun({ run: runs.at(-1), runs, checkIns: [] })
    const heat = answer.reasons.find((r) => r.kind === 'heat')
    assert.equal(heat?.strength, strength, `${earlierHot} earlier hot runs`)
    assert.doesNotMatch(all(answer), /Heat slows most runners/)
    if (strength === 'possible') {
      assert.match(answer.headline, /the heat may be part of it/)
      assert.match(heat.text, /fewer than 3 earlier hot runs/)
    } else assert.match(answer.headline, /with the heat the most likely reason/)
  }
})

test('A runner whose runs are all hot is not told that heat does not explain it', () => {
  const runs = [...[30, 26, 22, 18, 14, 10, 6].map((d) => makeRun({ startAt: ago(d), weather: weather(32) })),
    makeRun({ startAt: ago(1), pace: 380, weather: weather(33) })]
  const answer = explainRun({ run: runs.at(-1), runs, checkIns: [] })
  assert.equal(answer.verdict, 'slower')
  assert.doesNotMatch(answer.detail, /Heat (?:does|and \w+ do) not explain/)
  assert.match(answer.detail, /It felt like 33 °C, against 32 °C on your similar runs, which were hot too\. Your usual pace already has that heat in it\. Many runners are quicker when it is cooler\./)
})

// ---- 5. fast start ----

const splits = (...secs) => secs.map((sec, i) => ({ km: i + 1, sec, pausedSec: 0, avgHr: null }))

test('A quicker first part is described, never given as a cause', () => {
  const earlier = [30, 26, 22, 18, 14, 10, 6].map((d) => makeRun({ startAt: ago(d), distanceM: 8000, splits: splits(330, 330, 330, 330, 330, 330, 330, 330) }))
  const run = makeRun({ startAt: ago(1), distanceM: 8000, timerSec: 2920, splits: splits(310, 310, 370, 380, 385, 385, 390, 390) })
  const answer = explainRun({ run, runs: [...earlier, run], checkIns: [] })
  assert.equal(answer.verdict, 'slower')
  assert.equal(answer.reasons.some((r) => r.kind === 'fast_start'), false)
  assert.match(answer.detail, /You ran the first 2 km faster than the rest: 5:10 \/km, then 6:23 \/km\./)
  assert.doesNotMatch(all(answer), /fast start|costs time/)
  assert.match(answer.headline, /the data does not show why/)

  // Not clear: one later kilometre was as quick as the start.
  const mixed = makeRun({ startAt: ago(1), distanceM: 8000, timerSec: 2920, splits: splits(310, 310, 370, 305, 400, 400, 410, 415) })
  assert.doesNotMatch(explainRun({ run: mixed, runs: [...earlier, mixed], checkIns: [] }).detail, /faster than the rest/)
})

// ---- 6. niggle ----

test('With a niggle, Today opens with the niggle and not with the full limit', () => {
  const runner = ask({ runs: steady(), checkIns: [{ at: ago(1), pain: 1, area: 'calf', side: 'left' }] })
  const safe = safeDistance(runner)
  assert.equal(safe.headline, 'You reported a little left calf pain. Keep today short and easy: 3.0 km or less.')
  assert.equal(safe.limitKm, 5.5)
  // "Short" is 6 tenths of the longest recent run, whatever the limit allows.
  assert.equal(safeDistance({ ...runner, plannedKm: 3 }).headline, 'You reported a little left calf pain. 3.0 km is short for you, but stop if it hurts.')
  assert.equal(safeDistance({ ...runner, plannedKm: 5 }).headline, 'You reported a little left calf pain. 5.0 km is too far today: keep it short and easy.')
  assert.equal(safeDistance({ ...runner, plannedKm: 8 }).headline, 'You reported a little left calf pain. 8.0 km is too far today: keep it short and easy.')
  const unnamed = safeDistance({ ...runner, checkIns: [{ at: ago(1), pain: 1, area: 'other' }] })
  assert.match(unnamed.headline, /^You reported a little pain\. /)
})

test('The past-injury note stays when the sore place is the old injury, and gives the size of the study', () => {
  const profile = { pastInjuries: ['calf'] }
  const calm = safeDistance(ask({ runs: steady(), profile }))
  assert.match(calm.caveat, /In one study of 224 runners, those who had been injured before were about twice as likely to be injured again/)
  for (const pain of [1, 2]) {
    const safe = safeDistance(ask({ runs: steady(), profile, checkIns: [{ at: ago(1), pain, area: 'calf' }] }))
    assert.match(safe.caveat, /^Your calf is where you told us about a past injury\. In one study of 224 runners/, `pain ${pain}`)
  }
  const elsewhere = safeDistance(ask({ runs: steady(), profile, checkIns: [{ at: ago(1), pain: 2, area: 'knee' }] }))
  // The answer is not to run, and nothing stands under it: the guide sentence is with the numbers.
  assert.equal(elsewhere.caveat, null)
  assert.match(elsewhere.detail, /This is a guide, not a guarantee\./)
})

// ---- 7. race day ----

const week = (w, long) => [makeRun({ startAt: ago(w * 7 + 6), distanceM: 8000 }), makeRun({ startAt: ago(w * 7 + 4), distanceM: 12000, pace: 300 }),
  makeRun({ startAt: ago(w * 7 + 2), distanceM: 10000 }), makeRun({ startAt: ago(w * 7), distanceM: long * 1000, pace: 345 })]
const block = () => [...week(11, 18), ...week(10, 20), ...week(9, 22), ...week(8, 16), ...week(7, 26), ...week(6, 28), ...week(5, 20)]
// No fortnight without a run between the build and the easing off: that would be a break, and the week would say so.
const tapered = () => [...block(), ...[[27, 12], [20, 8], [18, 16], [15, 10], [12, 14], [9, 8], [6, 10], [3, 6], [1, 4]].map(([d, km]) => makeRun({ startAt: ago(d), distanceM: km * 1000 }))]

test('A race distance typed on race morning is compared with the longest run of 16 weeks, and not approved', () => {
  const runner = ask({ runs: tapered(), profile: { goalDistanceM: 42195 }, plannedKm: 42.2 })
  const safe = safeDistance(runner)
  assert.equal(safe.limitKm, 17.6)
  assert.equal(safe.planned.level, 'double')
  assert.equal(safe.headline, '42.2 km is far past today\'s guide of 17.6 km for a training run.')
  assert.match(safe.planned.note, /^A race you have trained for is a different case from a training run\./)
  assert.match(safe.planned.note, /Your longest run in the past 16 weeks was 28\.0 km on \d+ \w+, and 42\.2 km is 51% longer than that\./)
  assert.match(safe.planned.note, /This guide cannot tell you whether to run it\.$/)
  assert.doesNotMatch(all(safe), /more than double|fits|fine|ready/)
  assert.ok(safe.numbers.some((row) => row.label === 'Longest run in the last 16 weeks' && row.value === '28.0 km'))
  // Not a race distance: the plain answer stays.
  assert.equal(safeDistance({ ...runner, plannedKm: 38 }).planned.note, undefined)
  assert.match(safeDistance({ ...runner, plannedKm: 38 }).headline, /more than double/)
})

test('The week does not tell a runner whose long runs fell on purpose to go longer or harder', () => {
  const runner = ask({ runs: tapered(), profile: { goalDistanceM: 42195 } })
  const weekly = weeklyAction(runner)
  assert.equal(weekly.kind, 'keep_going')
  assert.equal(weekly.headline, 'Keep to your own plan this week.')
  assert.match(weekly.detail, /If you are easing off before a race, keep to your plan\./)
  const plan = simplePlan(runner)
  assert.doesNotMatch(`${all(weekly)} ${all(plan)}`, /a little longer|strong 5 km|faster stretches/)
  assert.ok(Math.max(...plan.days.map((day) => day.km ?? 0)) <= 16)
  // Still building: the old advice stands.
  assert.equal(weeklyAction(ask({ runs: block().map((r) => ({ ...r, startAt: new Date(Date.parse(r.startAt) + 34 * 86400000).toISOString() })), profile: { goalDistanceM: 42195 } })).kind, 'stretch_long_run')
})

// ---- 8. very short runs ----

test('A step of a few hundred metres is not called a jump', () => {
  const runs = [makeRun({ startAt: ago(8), distanceM: 1500, pace: 560 }), makeRun({ startAt: ago(6), distanceM: 1800, pace: 540 }),
    makeRun({ startAt: ago(3), distanceM: 2000, pace: 530 }), makeRun({ startAt: ago(1), distanceM: 2200, pace: 520 })]
  const runner = ask({ runs, checkIns: [] })
  const safe = safeDistance(runner)
  // 10% past the longest run done. The limit itself went up once this week already.
  assert.equal(safe.limitKm, 2.2)
  assert.doesNotMatch(`${all(safe)} ${all(weeklyAction(runner))} ${all(simplePlan(runner))}`, /big step|bigger step|longer than anything/)
  assert.notEqual(weeklyAction(runner).kind, 'recover_from_jump')
  const sore = painPattern({ ...runner, checkIns: [{ at: ago(0.5), pain: 1, area: 'calf' }] })
  assert.doesNotMatch(sore.detail, /longer run than usual/)
  // A real step still counts.
  const big = ask({ runs: [...runs.slice(0, 3), makeRun({ startAt: ago(1), distanceM: 2600, pace: 520 })] })
  assert.equal(weeklyAction(big).kind, 'recover_from_jump')
})

// ---- 9. race range ----

test('A range too wide to plan on says so, and names the run that would narrow it', () => {
  const runs = steady({ distanceM: 10000, efforts: [effort(5000, 1650), effort(10000, 3300)] })
  const race = raceRange(ask({ runs, distanceM: 42195 }))
  assert.equal(race.status, 'ok')
  assert.ok((race.highSec - race.lowSec) / race.midSec > 0.2)
  assert.match(race.headline, /^A marathon could take you anywhere from [\d:]+ to [\d:]+\. That is too wide to plan on\.$/)
  assert.match(race.detail, /A recent half marathon result would narrow it most, when you are ready to run one\.$/)
})

test('From a training run the words are softer than from a race', () => {
  const hard = [...steady({ pace: 400 }), makeRun({ startAt: ago(2), pace: 300, efforts: [effort(5000, 1500)] })]
  const training = raceRange(ask({ runs: hard, distanceM: 5000 }))
  assert.match(training.headline, /^Your training points to a 5 km race in [\d:]+ to [\d:]+\.$/)
  const raced = [...steady({ pace: 400 }), makeRun({ startAt: ago(2), pace: 300, isRace: true, raceDistanceM: 5000, officialTimeSec: 1500, efforts: [effort(5000, 1500)] })]
  assert.match(raceRange(ask({ runs: raced, distanceM: 5000 })).headline, /^You can honestly aim for a 5 km race in/)
})

test('A runner who takes walk breaks gets a careful estimate from whole-run clock time, clearly labelled', () => {
  const stops = (d, km, pausedSec) => makeRun({
    startAt: ago(d), distanceM: km * 1000, pace: 550, pausedSec, pauseCount: 4,
    efforts: [1000, 1609.34, 5000].filter((m) => m <= km * 1000).map((m) => ({ distanceM: m, nonstopSec: null, watchSec: Math.round(m * 0.55), watchPausedSec: pausedSec })),
  })
  const runs = [stops(20, 4, 240), stops(15, 5, 300), stops(10, 6, 420), stops(5, 5, 330), stops(1, 5, 300)]
  const race = raceRange(ask({ runs, distanceM: 5000 }))
  assert.equal(race.status, 'ok')
  assert.equal(race.basis.kind, 'clock')
  assert.equal(race.confidence, 'low')
  assert.match(race.headline, /^With your walk breaks counted, a 5 km race may take about [\d:]+ to [\d:]+\.$/)
  assert.match(race.detail, /whole time of your 6\.0 km run, 1:02:00 from start to finish, stops included, on \d+ \w+\./)
  assert.ok(race.lowSec > 2800 && race.lowSec < 3066 && race.highSec > 3066 && race.highSec < 3300, `${race.lowSec} ${race.highSec}`)
  // Too few such runs: no estimate.
  assert.equal(raceRange(ask({ runs: runs.slice(0, 2), distanceM: 5000 })).status, 'needs_input')
})
