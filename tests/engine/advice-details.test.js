import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { ago, effort, makeRun, NOW, seeded } from './helpers.js'

const GUIDE = ' This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently. It knows your runs, not your health.'
const safe = (runs, more = {}) => safeDistance({ runs, profile: {}, checkIns: [], nowIso: NOW, ...more })
const check = (days, pain, area = 'knee', more = {}) => ({ at: ago(days), pain, area, side: 'left', ...more })
const ten = [makeRun({ distanceM: 10000 })]
const values = (answer) => answer.numbers.map((row) => row.value)
const regular = ({ weeks = 8, perWeek = 3, distanceM = 8000, first = 2, ...more } = {}) =>
  Array.from({ length: weeks * perWeek }, (_, i) => makeRun({ startAt: ago(first + (i * 7) / perWeek), distanceM, ...more }))

/** The same runs for somebody whose weeks already hold harder running: every third run is clearly quicker. */
const used = (runs) => runs.map((run, i) => (i % 3 === 1 ? { ...run, timerSec: Math.round(run.timerSec * 0.85), elapsedSec: Math.round(run.elapsedSec * 0.85) } : run))

describe('what the limit says', () => {
  test('about each size of plan', () => {
    const LIMIT = 'Up to 11.0 km is a sensible limit.'
    for (const [plannedKm, headline, shown, jump] of [
      [5, '5.0 km fits: it is no more than 10% past your longest recent run.', '5.0 km', '50% shorter'],
      [10, '10.0 km fits: it is no more than 10% past your longest recent run.', '10.0 km', 'the same'],
      [10.1, '10.1 km fits: it is no more than 10% past your longest recent run.', '10.1 km', '1% longer'],
      [11, '11.0 km fits: it is no more than 10% past your longest recent run.', '11.0 km', '10% longer'],
      [11.04, `11.04 km is a bit far today. ${LIMIT}`, '11.04 km', '11% longer'],
      [12.557, `12.56 km is a bit far today. ${LIMIT}`, '12.56 km', '26% longer'],
      [13.1, `13.1 km is a big jump today. ${LIMIT}`, '13.1 km', '31% longer'],
      [20.1, `20.1 km is more than double your longest recent run. ${LIMIT}`, '20.1 km', '101% longer'],
    ]) {
      const answer = safe(ten, { plannedKm })
      assert.equal(answer.headline, headline)
      assert.deepEqual(values(answer), ['10.0 km', '25 Jun', '10%', '11.0 km', shown, jump])
    }
    assert.deepEqual(values(safe(ten)), ['10.0 km', '25 Jun', '10%', '11.0 km'])
  })

  test('that a plan just past the rounded limit, but within 10%, is right at it', () => {
    const answer = safe([makeRun({ distanceM: 8050 })], { plannedKm: 8.85 })
    assert.equal(answer.headline, '8.85 km is right at the limit: no more than 10% past your longest recent run.')
  })

  test('that you already ran today, by the runner\'s own calendar', () => {
    const today = [makeRun({ startAt: ago(0.1), distanceM: 3000 }), makeRun({ startAt: ago(0.2), distanceM: 2000 })]
    assert.equal(safe([...ten, ...today]).headline, 'You already ran 5.0 km today. For one whole run the limit is 11.0 km.')
    // 14 hours ago is 22:00 yesterday in London, but 01:00 today for someone three hours ahead.
    const night = (utcOffsetMin) => safe([...ten, makeRun({ startAt: ago(0, -14 * 3_600_000), distanceM: 4000, utcOffsetMin })]).headline
    assert.equal(night(0), 'Up to 11.0 km is a sensible limit today.')
    assert.match(night(180), /^You already ran 4\.0 km today/)
    assert.equal(night(840), 'Up to 11.0 km is a sensible limit today.')
  })

  test('how many runs it rests on, counting only the last 30 days', () => {
    const at = (...days) => safe(days.map((day) => makeRun({ startAt: ago(day) })))
    assert.match(at(1).detail, / study\. This uses 1 run from the last 30 days, so we are only moderately sure\.$/)
    assert.match(at(1, 5, 30, 31, 32).detail, / study\. This uses 3 runs from the last 30 days, so we are only moderately sure\.$/)
    assert.equal(at(1, 5, 9, 31, 32, 33).confidence, 'medium')
    assert.match(at(1, 5, 9, 30).detail, /This uses 4 runs from the last 30 days, so we are fairly sure/)
  })

  test('where a distance you told us comes from', () => {
    const told = (declaredLongestAt) => safe(ten, { profile: { declaredLongestKm: 12, declaredLongestAt } })
    const answer = told('2026-06-28')
    assert.match(answer.detail, /was 12\.0 km on 28 Jun\. .* This uses the distance you told us, not a recorded run/)
    assert.deepEqual([answer.longestKm, answer.longestAt], [12, '2026-06-28'])
    for (const at of [undefined, 'soon', ago(-1, 1), ago(31)]) assert.equal(told(at).basis, 'runs')
    assert.equal(told(ago(-1)).basis, 'declared')
    assert.equal(safe(ten, { profile: { declaredLongestAt: ago(1) } }).basis, 'runs')
  })

  test('that a recording was left out, only when it is recent and would have set the limit', () => {
    const ride = (days, distanceM = 40000) => makeRun({ startAt: ago(days), distanceM, timerSec: distanceM / 11, utcOffsetMin: 720 })
    const end = ', because the speed or length does not look like a run on foot.'
    const text = (...rides) => safe([...ten, ...rides]).detail.split('moderately sure.')[1]
    assert.equal(text(ride(2)), ` We left out your 40.0 km recording from 29 Jun${end}`)
    assert.equal(text(ride(2), ride(4, 30000)), ` We left out your 40.0 km recording from 29 Jun and 1 other recording${end}`)
    assert.equal(text(ride(2), ride(4), ride(6)), ` We left out your 40.0 km recording from 29 Jun and 2 other recordings${end}`)
    assert.equal(text(ride(31), ride(3, 9000), ride(3, 10000)), '')
    assert.match(safe([ride(2)]).detail, /We have no recent runs to work from\. .* We left out your 40\.0 km/)
    // A walk saved as a run by someone who normally runs is named as a walk.
    const usual = Array.from({ length: 6 }, (_, i) => makeRun({ startAt: ago(10 + i), distanceM: 10000 }))
    const walk = makeRun({ startAt: ago(2), distanceM: 12000, pace: 660, utcOffsetMin: 720 })
    assert.match(safe([...usual, walk]).detail, /sure of the starting point\. We left out your 12\.0 km recording from 29 Jun, because the speed looks more like a walk\.$/)
  })

  test('to someone without a recent run', () => {
    const answer = safe([makeRun({ startAt: ago(60), utcOffsetMin: 780 })])
    assert.equal(answer.headline, 'Start short today: you have no runs from the last 30 days.')
    assert.match(answer.detail, /^Your last run we know of was on 2 May\./)
    assert.equal(answer.caveat, 'After time off, how you feel matters more than any number here.')
    assert.equal(answer.rest, false)
    assert.equal(safe([]).caveat, null)
    assert.equal(safe(ten, { nowIso: null }).status, 'needs_input')
    assert.equal(safeDistance().status, 'needs_input')
  })
})

describe('the longest run, the 10% and the limit add up', () => {
  const shown = (distanceM, more) => values(safe([makeRun({ distanceM })], more))

  test('a longest run of 8,050 m is 8.05 km, and the limit is worked out from that figure and rounded down', () => {
    assert.deepEqual(shown(8050), ['8.05 km', '25 Jun', '10%', '8.8 km'])
    assert.match(safe([makeRun({ distanceM: 8050 })]).detail, /^Your longest run in the last 30 days was 8\.05 km on 25 Jun\. We add 10% to that\./)
    // Rounded to 8.1 km it looked like 8.9. And 7,996 m, shown as 8.0 km, looked like 8.8 where the limit is 8.7.
    assert.deepEqual(shown(7996), ['7.99 km', '25 Jun', '10%', '8.7 km'])
    // A whole tenth needs no second digit, and the last metres of a run are not shown as more than they are.
    assert.deepEqual([shown(8000)[0], shown(8009)[0], shown(8010)[0], shown(8099.9)[0], shown(10000)[0]], ['8.0 km', '8.0 km', '8.01 km', '8.09 km', '10.0 km'])
    assert.deepEqual([shown(8000)[3], shown(8090)[3], shown(8091)[3], shown(8099)[3], shown(8100)[3]], ['8.8 km', '8.8 km', '8.8 km', '8.8 km', '8.9 km'])
    const told = (declaredLongestKm) => values(safe([], { profile: { declaredLongestKm, declaredLongestAt: '2026-06-28' } }))
    assert.deepEqual([told(8.05), told(12), told(0.25)], [['8.05 km', '28 Jun', '10%', '8.8 km'], ['12.0 km', '28 Jun', '10%', '13.2 km'], ['0.25 km', '28 Jun', '10%', '0.2 km']])
  })

  test('the fields say what the sentences say', () => {
    const answer = safe([makeRun({ distanceM: 8057 })], { plannedKm: 8.86 })
    assert.deepEqual([answer.longestKm, answer.limitKm], [8.05, 8.8])
    // 8.86 km is more than 8.05 km and a tenth of it, whatever the last 7 metres of the run would add.
    assert.equal(answer.headline, '8.86 km is a bit far today. Up to 8.8 km is a sensible limit.')
    assert.deepEqual([answer.planned.level, answer.planned.jumpPct, values(answer)[5]], ['over', 11, '11% longer'])
    assert.equal(safe([makeRun({ distanceM: 8057 })], { plannedKm: 8.85 }).headline, '8.85 km is right at the limit: no more than 10% past your longest recent run.')
  })

  test('on 5,000 random distances: nothing shown is more than the run allows, and the three figures agree to the last digit shown', () => {
    const random = seeded(5000)
    const kmIn = (text) => [...text.matchAll(/(\d+(?:\.\d+)?) km/g)].map((m) => Number(m[1]))
    let twoDigits = 0
    let atTheLimit = 0
    let stretched = 0
    let past = 0
    for (let i = 0; i < 5000; i++) {
      // Half of them anywhere up to 60 km, half of them where most runs are, and every fifth a distance the runner typed in.
      const distanceM = i % 2 ? 200 + random() * 59800 : 1000 * 30 ** random()
      const isTold = i % 5 === 0
      const toldKm = Math.round(distanceM) / 1000
      const exactM = isTold ? toldKm * 1000 : distanceM
      const runs = isTold ? [] : [makeRun({ startAt: ago(6), distanceM })]
      const profile = isTold ? { declaredLongestKm: toldKm, declaredLongestAt: ago(6) } : {}
      const input = { runs, profile, checkIns: [], nowIso: NOW }
      const answer = safeDistance(input)
      const [longestText, , added, limitText] = values(answer)
      const where = `${exactM} m: ${longestText}, ${added}, ${limitText}`
      assert.match(longestText, /^\d+\.\d{1,2} km$/, where)
      assert.match(limitText, /^\d+\.\d km$/, where)
      assert.equal(added, '10%')
      // Whole numbers from here on: the longest run in units of 10 m, the limit in units of 100 m.
      const longest = Math.round(parseFloat(longestText) * 100)
      const limit = Math.round(parseFloat(limitText) * 10)
      if (longest % 10) twoDigits += 1
      assert.ok(longest * 10 <= exactM + 1e-6 && longest * 10 > exactM - 10 - 1e-6, `the longest run as shown, ${where}`)
      assert.ok(limit * 100 <= exactM * 1.1 + 1e-6, `the limit is never more than the run plus 10%, ${where}`)
      // The sum a runner can do: the longest run as shown plus a tenth of it, in metres, against the limit as shown.
      const sum = longest * 11
      assert.ok(sum - limit * 100 >= 0 && sum - limit * 100 < 100, `longest plus 10% is the limit, to the last digit shown, ${where}`)
      // Every place the two figures appear says the same.
      assert.deepEqual([answer.longestKm, answer.limitKm], [longest / 100, limit / 10], where)
      assert.ok(answer.detail.includes(` was ${longestText} on `), where)
      assert.ok(answer.headline.includes(exactM < 1000 ? longestText : limitText), `${answer.headline}, ${where}`)

      // The plan and the weekly tip never go past the limit as shown.
      const plan = simplePlan(input)
      for (const day of plan.days) assert.ok(day.km === null || day.km <= Math.min(answer.limitKm, 42.2), `${day.km} km planned, ${where}`)
      // Past a marathon the figure is a sum, in every place: never a limit, a guide or sensible.
      assert.equal(answer.beyond, limit > 422, where)
      if (answer.beyond) {
        past += 1
        assert.equal(answer.headline, `Your longest run plus 10% is ${limitText}. This guide cannot say if that is safe.`, where)
        assert.match(answer.caveat, /^The study behind this guide was of ordinary training runs\. It says nothing about distances past a marathon\. /, where)
        assert.equal(answer.numbers[3].label, 'Longest run plus 10%', where)
        assert.match(plan.note, /^No run here is longer than a marathon\. This guide cannot say if a longer run is safe\. /, where)
        assert.doesNotMatch(JSON.stringify([answer, plan, weeklyAction(input)]), /sensible|Guide for today|today's guide|the limit/, where)
      }
      if (/guide of/.test(plan.note)) assert.deepEqual(kmIn(plan.note), [limit / 10], plan.note)
      if (i % 5 <= 1) {
        // A regular runner with a marathon in mind is told to go a little further: up to this limit, and no more.
        const usual = Array.from({ length: 12 }, (_, n) => makeRun({ startAt: ago(1 + n * 2.3), distanceM: distanceM * 0.7 }))
        // Nine days ago, so that the limit is not held for the week.
        const long = runs.map((run) => ({ ...run, startAt: ago(9) }))
        const steady = { ...input, runs: [...long, ...usual], profile: { ...profile, ...(isTold ? { declaredLongestAt: ago(9) } : {}), goalDistanceM: 42195 } }
        const tip = weeklyAction(steady)
        if (tip.kind === 'stretch_long_run') {
          stretched += 1
          assert.equal(tip.headline, `Make one run a little longer this week, up to ${limit >= 300 ? '30.0 km' : limitText}.`, where)
          assert.ok(tip.detail.startsWith(`Your longest run in the last 30 days is ${longestText}.`), `${tip.detail}, ${where}`)
          assert.equal(simplePlan(steady).days.find((day) => day.kind === 'long').km, Math.min(30, limit / 10), where)
        }
      }

      // A planned run is judged against the same figures: inside while it is no more than the longest run as shown plus 10%.
      const plans = [limit / 10, (limit + 1) / 10, Math.floor(sum / 10) / 100, (Math.floor(sum / 10) + 1) / 100, Math.round(exactM * 0.011 + random() * 30) / 100]
      for (const plannedKm of plans) {
        if (!(plannedKm > 0)) continue
        const checked = safeDistance({ ...input, plannedKm })
        const planned = Math.round(plannedKm * 100)
        const inside = planned * 10 <= sum
        const said = `${checked.headline} (${where})`
        if (answer.beyond && plannedKm > 42.2) {
          // A plan past a marathon is not judged, whichever side of the sum it is on.
          assert.equal(checked.planned.beyond, true, said)
          assert.match(checked.headline, / is past a marathon\. This guide cannot judge a run this long\.$/, said)
          continue
        }
        assert.equal(checked.planned.beyond, undefined, said)
        assert.equal(checked.planned.level === 'within', inside, said)
        assert.equal(checked.limitKm, limit / 10)
        const jump = values(checked)[5]
        if (!inside) {
          assert.match(checked.headline, new RegExp(` Up to ${limitText.replace('.', '\\.')} is a sensible limit\\.$`), said)
          assert.ok(Number(jump.match(/^(\d+)% longer$/)?.[1]) >= 11, `${jump}, ${said}`)
        } else if (planned * 10 > limit * 100) {
          atTheLimit += 1
          assert.match(checked.headline, /is right at the limit: no more than 10% past your longest recent run\.$/, said)
          assert.match(jump, /^(?:[1-9]|10)% longer$/, said)
        } else {
          assert.match(checked.headline, / fits: it is no more than 10% past your longest recent run\.$/, said)
          assert.match(jump, /^(?:the same|\d+% shorter|(?:[1-9]|10)% longer)$/, said)
        }
      }
    }
    assert.ok(twoDigits > 4000 && atTheLimit > 1000 && stretched > 800 && past > 500, `${twoDigits} with two digits, ${atTheLimit} at the limit, ${stretched} longer runs, ${past} past a marathon`)
  })
})

describe('why to stay below the limit', () => {
  const caveat = (runs, checkIns = [], profile = {}) => safe(runs, { checkIns, profile }).caveat.replace(GUIDE, '')
  const back = [60, 55, 50, 4].map((days) => makeRun({ startAt: ago(days) }))
  const jump = [makeRun({ startAt: ago(12) }), makeRun({ startAt: ago(3), distanceM: 9000 })]
  const past = { pastInjuries: ['knee'] }

  test('the most serious reason is the one given', () => {
    const SAME_PLACE = 'Your knee is where you told us about a past injury. In one study of 224 runners, those who had been injured before were about twice as likely to be injured again, so it is worth being extra careful with it.'
    const LATER = (told, when) => `You reported ${told} ${when}, so leave hard efforts for later.`
    const BACK = 'You are just back from a break of 46 days, so stay well inside this for now.'
    const JUMP = 'Your 9.0 km run on 27 Jun was already a big step, so keep the next few days easy.'
    // A little pain is told in the headline. What stays here is that it is in the place of the old injury.
    assert.equal(caveat(back, [check(7, 1)], past), SAME_PLACE)
    assert.equal(safe(back, { checkIns: [check(7, 1)], profile: past }).headline, 'You reported a little left knee pain. Keep today short and easy: 3.0 km or less.')
    assert.match(caveat(ten, [check(7, 1, 'hip')], past), /^You told us about a past injury\./)
    assert.equal(caveat(back, [check(7, 1)]), BACK)
    // While pain asks for short or easy runs the headline says so, and the caution is free for the next reason.
    assert.equal(safe(back, { checkIns: [check(8, 1)] }).headline, 'You reported a little left knee pain. Keep today easy, and inside 5.5 km.')
    assert.equal(caveat(back, [check(8, 1)]), BACK)
    assert.equal(safe(jump, { checkIns: [check(14, 2), check(3, 0)] }).headline, 'You reported left knee pain. Keep today short and easy: 4.2 km or less.')
    // Once it only keeps hard efforts away, it is said here, before anything else.
    assert.equal(caveat(back, [check(14.1, 1)]), LATER('a little left knee pain', '14 days ago'))
    assert.equal(caveat(jump, [check(21.5, 2), check(8, 0)]), LATER('left knee pain', '21 days ago'))
    assert.equal(caveat(back, [check(21.1, 1)]), BACK)
    assert.equal(caveat(jump, [], past), JUMP)
    assert.match(caveat(ten, [], past), /^You told us about a past injury\./)
    for (const pastInjuries of [[], null, 'knee']) assert.equal(safe(ten, { profile: { pastInjuries } }).caveat, GUIDE.trim())
    assert.equal(safe([makeRun({ startAt: ago(20) }), makeRun({ startAt: ago(7.1), distanceM: 9000 })]).caveat, GUIDE.trim())
    assert.match(caveat([makeRun({ startAt: ago(20) }), makeRun({ startAt: ago(7), distanceM: 9000 })]), /already a big step/)
  })

  test('a reason to rest opens the answer, and the caution keeps only the guide and an old injury in the same place', () => {
    const REST = 'You reported left knee pain 7 days ago. Do not run until it has settled. Then check in without pain. If it keeps coming back, see a physiotherapist. '
    const SEEN = (when) => `You reported left knee pain ${when}. Do not run until a physiotherapist has seen it, or until it has gone and you have checked in without pain. `
    const PHYSIO = SEEN('8 days ago')
    // What follows is the detail without pain, with the guide sentence moved in from the caution: under "do not run" it
    // would read as leave to run, so it stands with the working, in the drawer.
    const plain = safe(back).detail.replace('one large study. ', `one large study.${GUIDE} `)
    assert.match(plain, /^Your longest run in the last 30 days was 5\.0 km on 26 Jun\./)
    // Of two reasons, the one that asks to be seen is the one given.
    for (const [checkIns, opening] of [[[check(7, 2)], REST], [[check(8, 3)], PHYSIO], [[check(7, 2), check(8, 3)], PHYSIO]]) {
      const answer = safe(back, { checkIns, profile: { pastInjuries: ['hip'] } })
      assert.equal(answer.detail, opening + plain)
      assert.equal(answer.caveat, null)
      assert.match(safe(back, { checkIns, profile: past }).caveat, /^Your knee is where you told us about a past injury\.(?!.*guide)/)
    }
    // Without a recent run there is no number to explain, and no other caution either.
    const away = [makeRun({ startAt: ago(60) })]
    const resting = safe(away, { checkIns: [check(7, 2)] })
    assert.equal(resting.detail, `${REST}Your last run we know of was on 1 May. After a break we cannot give a fair distance.`)
    assert.equal(resting.caveat, null)
    assert.equal(safe([], { checkIns: [check(10, 3)] }).detail, `${SEEN('10 days ago')}We have no recent runs to work from. One number from you is enough to start.`)
    assert.equal(safe([], { checkIns: [check(10, 3)] }).caveat, null)
  })

  test('pain means rest, with or without a number', () => {
    for (const [runs, checkIns] of [[ten, [check(7, 2)]], [ten, [check(13, 3)]], [[makeRun({ startAt: ago(60) })], [check(1, 2)]], [[], [check(10, 3)]]]) {
      assert.equal(safe(runs, { checkIns }).rest, true)
    }
    const painful = safe(ten, { checkIns: [check(1, 2)] })
    assert.equal(painful.headline, 'Do not run until it has settled.')
    assert.equal(safe(ten, { checkIns: [check(13, 3)] }).headline, 'Do not run today. Please see a physiotherapist first.')
    assert.equal(safe(ten, { checkIns: [check(13, 3, null)] }).headline, 'Do not run today. Please see a doctor or a physiotherapist first.')
    assert.equal(painful.numbers[3].label, 'Guide once you are free of pain')
    assert.equal(safe(ten).numbers[3].label, 'Guide for today')
    assert.equal(safe([makeRun({ startAt: ago(60) })], { checkIns: [check(1, 2)] }).headline, 'Do not run until it has settled.')
    // A little pain and no recent run: there is no day to start on until it has gone.
    const waiting = safe([makeRun({ startAt: ago(60) })], { checkIns: [check(1, 1)] })
    assert.deepEqual([waiting.headline, waiting.rest, waiting.wait], ['You reported a little left knee pain. Start short once it has gone.', false, true])
  })

  test('being just back changes the headline, the number stays', () => {
    const answer = safe(back)
    assert.equal(answer.headline, 'You are just back from a break. Keep it short, and stay well under 5.5 km.')
    assert.equal(answer.limitKm, 5.5)
  })
})

describe('what the pain pattern says', () => {
  const pattern = (checkIns, runs = []) => painPattern({ checkIns, runs, nowIso: NOW })
  const END = ' That is worth having checked in person. This site cannot tell you what is causing it. Until then, do not run. If the pain has gone, check in without pain.'

  test('for each reason to see a physiotherapist', () => {
    for (const [checkIns, where, why] of [
      [[check(14, 3, 'achilles')], 'left Achilles pain', 'You reported pain that made you stop a run 14 days ago.'],
      [[check(1, 1), check(3, 1), check(21, 1)], 'left knee pain', 'You reported it on 3 days within 3 weeks.'],
      [[check(8, 1, 'it_band'), check(2, 2, 'it_band', { side: 'both' })], 'outer thigh or knee pain', 'You reported it on 2 days within 3 weeks, and it was worse the last time.'],
      [[check(2, 3, 'elbow')], 'pain', 'You reported pain that made you stop a run 2 days ago.'],
    ]) {
      const answer = pattern(checkIns)
      assert.equal(answer.status, 'see_physio')
      assert.equal(answer.headline, `Please see ${where === 'pain' ? 'a doctor or ' : ''}a physiotherapist about your ${where}.`)
      assert.equal(answer.detail, why + END)
    }
  })

  test('while there is no clear pattern', () => {
    assert.equal(pattern([check(2, 1)]).headline, 'Keep an eye on your left knee.')
    assert.equal(pattern([check(2, 1)], [makeRun()]).detail, 'You reported a little left knee pain 2 days ago. Keep runs short and easy, and stop if it hurts. Check in after each one.')
    // With no run in 30 days there is nothing to keep short: the week and the plan say to wait, and so does this.
    assert.equal(pattern([check(2, 1)]).detail, 'You reported a little left knee pain 2 days ago. Wait until it has gone. Then start with short, easy runs, and check in after each one.')
    assert.equal(pattern([check(4, 1), check(2, 1, 'knee', { side: null })]).side, 'left', 'a side left out is not another side')
    assert.equal(pattern([check(2, 1, null, { side: null })]).headline, 'Keep an eye on that pain.')
    assert.match(pattern([check(2, 1, null, { side: null })]).detail, /^You reported a little pain 2 days ago\./)
  })

  test('about the place that matters most: how serious, how sore, how often, how recent', () => {
    const area = (...checkIns) => pattern(checkIns).area
    assert.equal(area(check(1, 1, 'hip'), check(2, 1, 'hip'), check(3, 1, 'hip'), check(3, 3, 'calf')), 'calf')
    assert.equal(area(check(1, 1, 'hip'), check(2, 1, 'hip'), check(3, 2, 'calf')), 'calf')
    assert.equal(area(check(1, 1, 'hip'), check(3, 1, 'calf'), check(5, 1, 'calf')), 'calf')
    assert.equal(area(check(3, 1, 'hip'), check(1, 1, 'calf')), 'calf')
    assert.equal(area(check(1, 1, 'calf'), check(3, 1, 'hip')), 'calf')
  })

  test('pain of the same strength, or better again, is not getting worse', () => {
    assert.equal(pattern([check(8, 1), check(5, 2), check(5.01, 1)]).status, 'see_physio')
    assert.equal(pattern([check(8, 1, null), check(2, 2, null)]).status, 'watch')
    assert.equal(pattern([check(14.1, 3)]).status, 'see_physio')
    assert.equal(pattern([check(-0.1, 3)]).status, 'none')
  })

  test('with the runs of the week before this spell began', () => {
    const run = (days, distanceM = 5000) => makeRun({ id: `d${days}`, startAt: ago(days), distanceM })
    const before = (checkIns, ...runs) => pattern(checkIns, runs).runsBefore.map((item) => [item.runId, item.jumpPct])
    // A gap of 21 days starts a new spell, a shorter one does not.
    const runs = [run(48), run(41), run(33), run(22), run(20)]
    assert.deepEqual(before([check(20, 1), check(41, 1)], ...runs), [['d48', null], ['d41', 0]])
    assert.deepEqual(before([check(20, 1), check(41.1, 1)], ...runs), [['d22', 0], ['d20', 0]])
    assert.deepEqual(before([check(3, 1, 'hip'), check(20, 1), check(20, 1, 'hip')], ...runs), [['d22', 0], ['d20', 0]])
    assert.match(pattern([check(2, 1)], [run(9), run(5, 5600)]).detail, /A longer run than usual came shortly before/)
    assert.doesNotMatch(pattern([check(2, 1)], [run(9), run(5, 5500)]).detail, /A longer run than usual/)
  })
})

describe('the week', () => {
  const ask = (input) => {
    const all = { profile: {}, checkIns: [], runs: [], nowIso: NOW, ...input }
    const plan = simplePlan(all)
    return { ...weeklyAction(all), days: plan.days.map((day) => (day.kind === 'rest' ? '-' : `${day.kind[0]}${day.km}`)).join(' '), note: plan.note, plan }
  }
  const fresh = { efforts: [effort(5000, 1700)] }
  const ranToday = makeRun({ startAt: ago(0.1) })
  const jump = [...regular({ distanceM: 6000, first: 8 }), makeRun({ startAt: ago(2), distanceM: 9000 })]
  const NORMAL = /^No run here goes past today's guide of/

  for (const [name, input, kind, headline, days, note] of [
    ['pain that stopped a run', { runs: regular(), checkIns: [check(1, 3)] }, 'see_physio', /physiotherapist about your left knee/, '- - - - - - -', /^No runs planned\. Please see a physiotherapist first\. If the pain has gone, check in without pain\.$/],
    ['a niggle that keeps coming back', { runs: regular(), checkIns: [check(15, 1), check(12, 1), check(9, 1)] }, 'see_physio', /physiotherapist about your left knee/, '- - - - - - -', /^No runs planned\. Please see a physio/],
    ['sore', { runs: regular(), checkIns: [check(1, 2)] }, 'ease_pain', /^Do not run until it has settled\.$/, '- - - - - - -', /^No runs planned\. Do not run until the pain has settled\. Then check in without pain\.$/],
    ['a niggle', { runs: regular(), checkIns: [check(1, 1)] }, 'ease_pain', /^Keep every run short and easy/, 'e4.8 - - e4.8 - - e4.8', /^Short, easy runs only/],
    ['a niggle, two runs a week', { runs: regular({ perWeek: 2 }), checkIns: [check(1, 1)] }, 'ease_pain', /./, 'e4.8 - - e4.8 - - -', /^Short/],
    ['a niggle after running today', { runs: [...regular(), ranToday], checkIns: [check(0, 1)] }, 'ease_pain', /./, '- e4.8 - - e4.8 - -', /^Short/],
    ['sore ten days ago, and nothing since', { runs: regular(), checkIns: [check(10, 2)] }, 'ease_pain', /^Do not run yet\. First tell us how your left knee is now\.$/, '- - - - - - -', /^No runs planned\. First tell us how your left knee is now\. Do not run until the pain has settled\. Then check in without pain\.$/],
    ['sore ten days ago, and gone', { runs: regular(), checkIns: [check(10, 2), check(1, 0)] }, 'ease_pain', /^Keep every run short and easy this week\.$/, 'e4.8 - - e4.8 - - e4.8', /^Short, easy runs only, because you reported left knee pain 10 days ago\.$/],
    ['sore sixteen days ago, and gone', { runs: regular(), checkIns: [check(16, 2), check(5, 0)] }, 'ease_pain', /^Keep every run easy this week\.$/, 'e6 - e6 - - e6 -', /^All easy this week, because you reported left knee pain 16 days ago\.$/],
    ['sore, then a check-in without pain', { runs: regular(), checkIns: [check(2, 2), check(1, 0)] }, 'ease_pain', /^Keep every run short and easy this week\.$/, 'e4.8 - - e4.8 - - e4.8', /^Short, easy runs only/],
    ['pain that stopped a run, sixteen days ago', { runs: regular(), checkIns: [check(16, 3)] }, 'see_physio', /^How is your left knee now\?$/, '- - - - - - -', /^No runs planned\. First tell us how your left knee is now\. If it still hurts, please see a physiotherapist\. If the pain has gone, check in without pain\.$/],
    ['pain that stopped a run, sixteen days ago, and gone since', { runs: regular(), checkIns: [check(16, 3), check(14, 0)] }, 'ease_pain', /^Keep every run easy this week\.$/, 'e6 - e6 - - e6 -', /^All easy this week/],
    ['a niggle that cleared', { runs: regular(fresh), checkIns: [check(10, 1), check(8, 0)] }, 'keep_going', /./, 'e6 - e6 - - l8 -', NORMAL],
    ['a big jump', { runs: jump }, 'recover_from_jump', /^Keep the rest of this week easy/, 'e6 - e6 - - e6 -', /your 9\.0 km run was a bigger step/],
    ['away for two months', { runs: [makeRun({ startAt: ago(60) })] }, 'start_short', /^Start with short, easy runs this week\.$/, 'e2.5 - - e2.5 - - -', /^Two short runs/],
    ['away, used to run far', { runs: [makeRun({ startAt: ago(60), distanceM: 15000 })] }, 'start_short', /./, 'e3 - - e3 - - -', /^Two short runs/],
    ['away, with shorter runs long ago', { runs: Array.from({ length: 20 }, (_, i) => makeRun({ startAt: ago(60 + i), distanceM: i < 10 ? 4000 : 2000 })) }, 'start_short', /./, 'e2 - - e2 - - -', /^Two short runs/],
    ['away, a false start yesterday', { runs: [makeRun({ startAt: ago(60), distanceM: 800 }), makeRun({ startAt: ago(1), distanceM: 100 })] }, 'start_short', /./, '- e0.5 - - e0.5 - -', /./],
    ['new', {}, 'start_short', /^Start with short, easy runs this week\.$/, 'e2 - - e2 - - -', /^Two short runs/],
    ['new, with pain', { checkIns: [check(1, 1)] }, 'ease_pain', /^Start short once the pain has gone\.$/, '- - - - - - -', /^No runs planned yet\. Start short once the pain has gone\.$/],
    ['back from a break', { runs: [70, 65, 60, 55, 10, 7].map((day) => makeRun({ startAt: ago(day), distanceM: 9000 })) }, 'start_short', /short and easy for now/, 'e4.5 - - e4.5 - - -', /a break of 45 days/],
    ['back, never ran far', { runs: [70, 55, 10].map((day) => makeRun({ startAt: ago(day), distanceM: 5000 })) }, 'start_short', /./, 'e3 - - e3 - - -', /./],
    ['only a distance we were told', { profile: { declaredLongestKm: 6, declaredLongestAt: ago(2) } }, 'add_easy_run', /^Record one/, 'e3.6 - - l6 - - -', NORMAL],
    ['two runs a week', { runs: regular({ perWeek: 2 }) }, 'add_easy_run', /^Add one/, 'e3.6 - e6 - - l8 -', NORMAL],
    ['three runs, all this week', { runs: [1.5, 3, 7].map((day) => makeRun({ startAt: ago(day) })) }, 'keep_going', /^Keep the same number/, '- e3.7 - e3.7 - - l5', NORMAL],
    ['five runs a week', { runs: used(regular({ perWeek: 5, ...fresh })) }, 'keep_going', /^Keep doing/, 'e6 q6 - e6 e6 - l8', NORMAL],
    ['four a week, one of them today', { runs: used(regular({ perWeek: 4, first: 0.2, ...fresh })) }, 'keep_going', /./, '- e6 - q6 e6 - l8', NORMAL],
    ['very short runs', { runs: regular({ distanceM: 2000 }) }, 'keep_going', /./, 'e1.5 - e1.5 - - l2 -', NORMAL],
    ['tiny runs', { runs: regular({ distanceM: 700 }) }, 'keep_going', /./, 'e0.7 - e0.7 - - l0.7 -', NORMAL],
    ['easy runs only: nothing harder is asked for', { runs: regular() }, 'keep_going', /^Keep doing/, 'e6 - e6 - - l8 -', NORMAL],
    ['no recent effort', { runs: used(regular()) }, 'test_effort', /^Run one strong 5 km/, 'e6 - q6 - - l8 -', NORMAL],
    ['no recent effort, short runs', { runs: used(regular({ distanceM: 5000 })) }, 'test_effort', /^Run one strong mile without stopping this week\.$/, 'e3.7 - q3.7 - - l5 -', NORMAL],
  ]) {
    test(name, () => {
      const answer = ask(input)
      assert.equal(answer.kind, kind)
      assert.match(answer.headline, headline)
      assert.equal(answer.days, days)
      assert.match(answer.note, note)
    })
  }

  test('steps toward the goal, never past what the goal needs or the limit allows', () => {
    const runs = [...used(regular({ distanceM: 6000, ...fresh })), makeRun({ startAt: ago(12), distanceM: 6500 })]
    const toward = (goalDistanceM, list = runs) => {
      const { kind, headline, days } = ask({ runs: list, profile: { goalDistanceM } })
      return [kind, headline.match(/[\d.]+ km/)?.[0], days]
    }
    assert.deepEqual(toward(5000), ['stretch_long_run', '7.0 km', 'e5.2 - q5.2 - - l7 -'])
    assert.deepEqual(toward(10000), ['stretch_long_run', '7.1 km', 'e5.3 - q5.3 - - l7.1 -'])
    const far = [...used(regular({ distanceM: 6000, ...fresh })), makeRun({ startAt: ago(35), distanceM: 19000 }), makeRun({ startAt: ago(20), distanceM: 20000 })]
    assert.deepEqual(toward(10000, far), ['keep_going', undefined, 'e6 - q6 - - l8 -'])
    assert.equal(toward(42195, far)[1], '22.0 km')
    // Far enough for a marathon is 30 km. A long run this week is not followed by a longer one at once.
    const long = (days, distanceM) => [...regular({ distanceM: 20000, efforts: [effort(10000, 3000)] }), makeRun({ startAt: ago(days), distanceM })]
    assert.equal(toward(42195, long(12, 29000))[1], '30.0 km')
    assert.equal(toward(42195, long(12, 30000))[0], 'keep_going')
    assert.equal(toward(42195, long(5, 21000))[0], 'keep_going')
    // Nor is it while the limit is held because that run was a new longest.
    assert.equal(toward(42195, long(6.9, 21000))[0], 'keep_going')
    assert.equal(toward(42195, long(7, 21000))[0], 'stretch_long_run')
  })

  test('a week that adds a run, or keeps a new number of runs, has no faster run in it', () => {
    const notes = (runs) => ask({ runs }).plan.days.filter((day) => day.kind !== 'rest').map((day) => day.note)
    const EASY = 'Easy enough to hold a conversation.'
    const LONG = 'Your longest run of the week. Keep it slow.'
    assert.deepEqual(notes(regular({ perWeek: 2 })), ['The extra run. Keep it short and easy.', EASY, LONG])
    // "Keep them easy", says the tip for someone who ran three times in their first week.
    assert.match(ask({ runs: [1.5, 3, 7].map((day) => makeRun({ startAt: ago(day) })) }).detail, /Keep them easy/)
    assert.deepEqual(notes([1.5, 3, 7].map((day) => makeRun({ startAt: ago(day) }))), [EASY, EASY, LONG])
    // Three a week as a habit keeps its faster run.
    assert.deepEqual(notes(regular(fresh)), [EASY, EASY, LONG])
    // These runs carry no weather, so the faster run says what we cannot check.
    assert.deepEqual(notes(used(regular(fresh))), [EASY, 'Warm up, run a few short faster stretches, then finish easy. Not on a hot day.', LONG])
  })

  test('says why an effort is worth doing', () => {
    const old = ask({ runs: [...used(regular({ weeks: 5 })), makeRun({ startAt: ago(60), efforts: [effort(5000, 1500)] })] })
    assert.match(old.detail, /^Your race estimate rests on an effort from more than 6 weeks ago\./)
    assert.match(ask({ runs: used(regular()) }).detail, /^We have no recent effort to base a race estimate on\./)
    const race = (date) => ask({ runs: used(regular()), profile: { declaredRace: { distanceM: 5000, timeSec: 1500, date } } }).kind
    assert.deepEqual([race(ago(42)), race(ago(43))], ['keep_going', 'test_effort'])
  })

  test('gives the details that go with each answer', () => {
    const detail = (input) => ask(input).detail
    assert.match(detail({ runs: jump }), /^Your 9\.0 km run was 50% longer than anything in the 30 days before it\./)
    assert.match(detail({ runs: regular(), checkIns: [check(1, 1, 'it_band')] }), /^You reported a little left outer thigh or knee pain yesterday\. Leave out long and fast runs, and stop if it hurts\./)
    assert.match(detail({ runs: regular(), checkIns: [check(1, 1, null)] }), /^You reported a little pain yesterday\. .* see a doctor or a physiotherapist\.$/)
    assert.match(detail({ runs: regular(), checkIns: [check(10, 1, 'shin')] }), /^You reported a little left shin pain 10 days ago\. Leave out long and fast runs for now\./)
    assert.match(detail({ runs: regular(), checkIns: [check(10, 1, null)] }), /^You reported a little pain 10 days ago\./)
    assert.match(detail({ runs: [makeRun({ startAt: ago(60) })] }), /^You have no runs from the last 30 days/)
    assert.match(detail({}), /^We have no recent runs from you yet/)
    assert.match(detail({ runs: [ago(60), ago(10)].map((startAt) => makeRun({ startAt })) }), /^You came back on 20 Jun after 50 days/)
    assert.match(detail({ runs: [makeRun()] }), /^You recorded 1 run in the last 4 weeks/)
    assert.match(detail({ runs: regular({ perWeek: 2 }) }), /^You recorded 8 runs in the last 4 weeks/)
    assert.match(detail({ runs: regular(fresh) }), /^You recorded 12 runs in the last 4 weeks and nothing in your data/)
    assert.match(detail({ runs: regular(fresh), checkIns: [check(10, 1), check(8, 0)] }), /^You recorded 12 runs in the last 4 weeks\. You reported a little left knee pain 10 days ago\. Leave hard efforts for later\.$/)
  })

  test('rests the day after a run, even one with a distance nobody believes', () => {
    const plan = (...extra) => ask({ runs: [...regular(), ...extra] }).plan.days[0]
    assert.equal(plan(makeRun({ startAt: ago(0.1), distanceM: 50 })).note, 'You already ran today.')
    assert.deepEqual([plan(makeRun({ startAt: ago(1), distanceM: 50 })).kind, plan().kind], ['rest', 'easy'])
    assert.match(plan(makeRun({ startAt: ago(1) })).note, /^Rest, or a walk/)
    assert.equal(plan(makeRun({ startAt: ago(-0.1) })).kind, 'easy')
  })

  test('has no plan without a date', () => {
    assert.deepEqual(simplePlan({ nowIso: null }), { days: [], note: 'We could not work out the date for this plan.' })
    assert.deepEqual(simplePlan().days, [])
    assert.equal(weeklyAction().kind, 'start_short')
  })
})
