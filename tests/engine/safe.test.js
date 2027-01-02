import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { safeDistance } from '../../shared/engine/index.js'
import { ago, DAY, makeRun, NOW, seeded } from './helpers.js'

const safe = (runs, more = {}) => safeDistance({ runs, profile: {}, checkIns: [], nowIso: NOW, ...more })
const limitFor = (distanceM) => safe([makeRun({ distanceM })]).limitKm

describe('the limit', () => {
  test('is exact where floating point usually slips', () => {
    assert.equal(limitFor(10000), 11)
    assert.equal(limitFor(8000), 8.8)
    assert.equal(limitFor(3000), 3.3)
    assert.equal(limitFor(7000), 7.7)
    assert.equal(limitFor(21000), 23.1)
  })
  test('rounds down, never up', () => {
    assert.equal(limitFor(8050), 8.8) // 8.855
    assert.equal(limitFor(9990), 10.9) // 10.989
    assert.equal(limitFor(5999.9), 6.5)
  })
  test('is never above 110% for any distance', () => {
    for (let m = 500; m < 43000; m += 37) {
      const limit = limitFor(m)
      // The longest run is shown in whole tens of metres, rounded down, and the limit is that figure plus 10%.
      const shownM = Math.floor(m / 10) * 10
      assert.ok(limit * 1000 <= m * 1.1 + 1e-6 && limit * 1000 > shownM * 1.1 - 100 - 1e-6, `${m} -> ${limit}`)
    }
  })
  test('uses one longest run, not the total', () => {
    const runs = [makeRun({ distanceM: 6000 }), makeRun({ id: 'long', distanceM: 9000, startAt: ago(8) }), makeRun({ distanceM: 7000 })]
    const answer = safe(runs)
    assert.equal(answer.longestRunId, 'long')
    assert.equal(answer.longestKm, 9)
    assert.equal(answer.basis, 'runs')
    assert.equal(answer.status, 'ok')
    assert.match(answer.headline, /9\.9 km/)
  })
})

describe('one step a week: a new longest run does not raise the limit again for 7 days', () => {
  const run = (days, km, more = {}) => makeRun({ startAt: ago(days), distanceM: km * 1000, ...more })
  const limit = (...runs) => [safe(runs).limitKm, safe(runs).held]
  const told = (km, days) => ({ profile: { declaredLongestKm: km, declaredLongestAt: ago(days).slice(0, 10) } })

  test('10, 11 and 12.1 km in six days: the limit stays at 12.1 km, and the answer says why in one sentence', () => {
    const answer = safe([run(6, 10), run(4, 11), run(2, 12.1)])
    assert.equal(answer.headline, 'Up to 12.1 km is a sensible limit today.')
    assert.deepEqual([answer.limitKm, answer.held, answer.longestKm], [12.1, true, 12.1])
    assert.ok(answer.detail.includes(
      'We normally add 10% to that. Runs more than 10% longer were linked with more overuse injuries in one large study. Your longest run went up in the last 7 days, so we keep the limit at 12.1 km for now: that is our own caution, not a finding of the study.',
    ))
    assert.deepEqual(answer.numbers.slice(2, 4), [{ label: 'Added on top', value: 'Nothing for now' }, { label: 'Guide for today', value: '12.1 km' }])
  })
  test('somebody who runs the whole limit every other day goes up by one step a week', () => {
    const DAY = 86400000
    const runs = [run(20, 10)]
    const seen = []
    for (let day = 19; day >= 0; day -= 2) {
      const nowMs = Date.parse(ago(day))
      const { limitKm } = safeDistance({ runs, profile: {}, checkIns: [], nowIso: new Date(nowMs).toISOString() })
      runs.push(makeRun({ startAt: new Date(nowMs).toISOString(), distanceM: limitKm * 1000 }))
      seen.push([nowMs, limitKm])
    }
    for (const [ms, km] of seen) {
      const before = seen.filter(([other]) => other <= ms - 7 * DAY)
      if (before.length) assert.ok(km <= before.at(-1)[1] * 1.1 + 1e-9, `${km} after ${before.at(-1)[1]}`)
    }
    assert.ok(seen.at(-1)[1] <= 13.3, JSON.stringify(seen))
  })
  test('the limit stays where it stood, or at the longest run when that is further', () => {
    assert.deepEqual(limit(run(20, 10), run(2, 10.5)), [11, true])
    assert.deepEqual(limit(run(20, 10), run(2, 11)), [11, true])
    assert.deepEqual(limit(run(20, 10), run(2, 14)), [14, true])
    // A few metres more than last time is no step, and costs nothing.
    assert.deepEqual(limit(run(20, 10), run(2, 10.02)), [11, false])
    assert.equal(safe([run(20, 10), run(2, 10.5)]).numbers[2].value, '0.5 km')
  })
  test('after exactly 7 days the full 10% is back', () => {
    assert.deepEqual(limit(run(20, 10), run(7, 11)), [12.1, false])
    assert.deepEqual(limit(run(20, 10), makeRun({ startAt: ago(7, 1), distanceM: 11000 })), [11, true])
    // A newer, shorter run does not start the week again.
    assert.deepEqual(limit(run(20, 10), run(7, 11), run(1, 11)), [12.1, false])
  })
  test('the same distance again, or a shorter one, holds nothing', () => {
    assert.deepEqual(limit(run(20, 10), run(2, 10)), [11, false])
    assert.deepEqual(limit(run(2, 10), run(4, 10)), [11, false])
    assert.deepEqual(limit(run(5, 10), run(2, 6)), [11, false])
  })
  test('as far as a run that has just left the 30 days is not a new longest', () => {
    assert.deepEqual(limit(run(33, 20), run(20, 12), run(3, 13)), [14.3, false])
    assert.deepEqual(limit(run(33.1, 20), run(20, 12), run(3, 13)), [13.2, true])
  })
  const later = (runs, days) => safeDistance({ runs, profile: {}, checkIns: [], nowIso: ago(-days) }).limitKm
  test('the limit does not go down and up again while nobody runs', () => {
    const dipped = [run(35, 20), run(20, 10), run(2, 13)]
    assert.deepEqual([0, 3, 4.9, 5].map((days) => later(dipped, days)), [13, 13, 13, 14.3])
    // Back from a break the first run has nothing before it, on the day and for the whole week.
    const back = [run(36, 10), run(2, 12)]
    assert.deepEqual([0, 1.5, 3, 5, 8].map((days) => later(back, days)), [13.2, 13.2, 13.2, 13.2, 13.2])
  })
  test('for 3,000 invented runners it is never more than the longest run plus 10%, never less than that run, and only goes up while nobody runs', () => {
    const random = seeded(11)
    let held = 0
    for (let n = 0; n < 3000; n++) {
      const runs = Array.from({ length: 1 + Math.floor(random() * 9) }, () => run(random() * 45, 3 + random() * 20, { pace: 340 }))
      let before = null
      for (let days = 0; days <= 8; days += 0.5) {
        const answer = safeDistance({ runs, profile: {}, checkIns: [], nowIso: ago(-days) })
        if (answer.limitKm === null) break
        const tens = Math.round(answer.longestKm * 100)
        assert.ok(answer.limitKm <= Math.floor((tens * 11) / 100) / 10 && answer.limitKm >= Math.floor(tens / 10) / 10, `runner ${n}, ${days} days`)
        // A limit may fall only because the longest run itself has left the 30 days.
        if (before?.longestRunId === answer.longestRunId) assert.ok(answer.limitKm >= before.limitKm, `runner ${n}, ${days} days: ${before.limitKm} to ${answer.limitKm}`)
        held += answer.held
        before = answer
      }
    }
    assert.ok(held > 3000, String(held))
  })
  test('a first run ever, and the first run back from a break, have nothing before them', () => {
    assert.deepEqual(limit(run(1.5, 8)), [8.8, false])
    assert.deepEqual(limit(run(90, 15), run(1.5, 8)), [8.8, false])
    assert.deepEqual(limit(run(90, 15), run(5, 3), run(2, 5)), [5, true])
  })
  test('a longest run the runner typed in', () => {
    // Alone it is the start, on whatever day it was.
    for (const days of [1, 3, 11]) assert.deepEqual([safe([], told(10, days)).limitKm, safe([], told(10, days)).held], [11, false])
    // It is a longest from before the week, and it is a new longest when recorded runs say so.
    assert.deepEqual([safe([run(2, 11)], told(10, 11)).limitKm, safe([run(2, 11)], told(10, 11)).held], [11, true])
    assert.deepEqual([safe([run(20, 10)], told(13, 3)).limitKm, safe([run(20, 10)], told(13, 3)).held], [13, true])
  })
  test('a race: no more than the race itself for a week', () => {
    const race = run(2, 21.1, { isRace: true, raceDistanceM: 21097.5 })
    assert.deepEqual(limit(run(20, 16), race), [21.1, true])
    // The day after it, the answer still does not read as leave to do it again.
    assert.equal(safe([run(20, 16), run(1, 21.1)]).headline, 'You took a big step in the last 7 days. Keep today easy, and well inside 21.1 km.')
    assert.equal(safe([run(20, 20), run(1, 21.1)]).headline, 'The limit for one run is 22.0 km. It does not tell you how soon.')
  })
  test('a typed plan is judged by the held limit', () => {
    const at = (plannedKm) => {
      const { headline, planned } = safe([run(20, 10), run(2, 11)], { plannedKm })
      return [planned.level, headline]
    }
    assert.deepEqual(at(11), ['within', '11.0 km fits: it is inside the limit of 11.0 km.'])
    assert.deepEqual(at(11.5), ['over', '11.5 km is a bit far today. Up to 11.0 km is a sensible limit.'])
    assert.equal(at(14.4)[0], 'far_over')
    // The run already done is never past the limit, whatever the rounding.
    assert.deepEqual(safe([run(20, 10), run(2, 11.07)], { plannedKm: 11.07 }).headline, '11.07 km is right at the limit, so keep it easy.')
    assert.deepEqual(safe([run(20, 10.1), run(2, 11.11)], { plannedKm: 11.11 }).headline, '11.11 km is right at the limit for now.')
  })
  test('past a marathon the figure is a sum, and there is no limit to hold', () => {
    const answer = safe([run(20, 40), run(2, 50)])
    assert.deepEqual([answer.limitKm, answer.held, answer.beyond], [55, false, true])
    assert.deepEqual(limit(run(20, 36), run(2, 39)), [39.6, true])
  })
})

describe('the 30 day window', () => {
  test('is measured by exact time', () => {
    assert.equal(safe([makeRun({ startAt: ago(30) })]).status, 'ok')
    assert.equal(safe([makeRun({ startAt: ago(30, -1) })]).status, 'returning')
  })
  test('ignores runs in the future', () => {
    assert.equal(safe([makeRun({ startAt: ago(-1) })]).status, 'needs_input')
  })
  test('returning: older runs only, so no limit', () => {
    const answer = safe([makeRun({ startAt: ago(60), distanceM: 20000 })], { plannedKm: 10 })
    assert.equal(answer.status, 'returning')
    assert.equal(answer.limitKm, null)
    assert.equal(answer.longestKm, null)
    assert.equal(answer.planned, null)
    assert.match(answer.headline, /short/i)
  })
  test('needs_input: nothing to go on', () => {
    const answer = safe([])
    assert.equal(answer.status, 'needs_input')
    assert.equal(answer.basis, 'none')
    assert.match(answer.headline, /longest run/i)
  })
})

describe('the distance the runner told us', () => {
  const declared = (km, days) => ({ profile: { declaredLongestKm: km, declaredLongestAt: ago(days) } })
  test('counts when there are no runs', () => {
    const answer = safe([], declared(12, 5))
    assert.equal(answer.basis, 'declared')
    assert.equal(answer.limitKm, 13.2)
    assert.equal(answer.longestRunId, null)
    assert.equal(answer.confidence, 'low')
  })
  test('counts only when longer than the recorded runs', () => {
    const runs = [makeRun({ distanceM: 9000 })]
    assert.equal(safe(runs, declared(12, 5)).basis, 'declared')
    assert.equal(safe(runs, declared(9, 5)).basis, 'runs')
    assert.equal(safe(runs, declared(6, 5)).basis, 'runs')
  })
  test('expires after 30 days', () => {
    assert.equal(safe([], declared(12, 30)).status, 'ok')
    assert.equal(safe([], declared(12, 31)).status, 'needs_input')
    assert.equal(safe([makeRun({ startAt: ago(50) })], declared(12, 31)).status, 'returning')
  })
  test('accepts a plain date that is already tomorrow in UTC terms', () => {
    const profile = { declaredLongestKm: 5, declaredLongestAt: '2026-07-01' }
    assert.equal(safe([], { profile }).basis, 'declared')
  })
})

describe('a planned distance', () => {
  const runs = [makeRun({ distanceM: 10000 })]
  const level = (km) => safe(runs, { plannedKm: km }).planned.level
  test('levels and their edges', () => {
    assert.equal(level(5), 'within')
    assert.equal(level(11), 'within')
    assert.equal(level(11.1), 'over')
    assert.equal(level(13), 'over')
    assert.equal(level(13.1), 'far_over')
    assert.equal(level(20), 'far_over')
    assert.equal(level(20.1), 'double')
  })
  test('exactly 10% is within for awkward numbers too', () => {
    for (const km of [3, 7, 8, 9, 12.3, 16.1]) {
      const answer = safe([makeRun({ distanceM: km * 1000 })], { plannedKm: km * 1.1 })
      assert.equal(answer.planned.level, 'within', String(km))
      assert.equal(answer.planned.jumpPct, 10)
    }
  })
  test('jump is signed', () => {
    assert.equal(safe(runs, { plannedKm: 12 }).planned.jumpPct, 20)
    assert.equal(safe(runs, { plannedKm: 5 }).planned.jumpPct, -50)
  })
  test('nonsense plans are ignored', () => {
    for (const plannedKm of [null, undefined, 0, -3, NaN, 'x']) assert.equal(safe(runs, { plannedKm }).planned, null)
  })
  test('arrives as text from a web address', () => {
    assert.equal(safe(runs, { plannedKm: '12' }).planned.level, 'over')
  })
})

describe('caution', () => {
  const runs = [makeRun({ distanceM: 10000 })]
  const pain = (score, days) => ({ checkIns: [{ at: ago(days), pain: score, area: 'knee' }] })
  test('recent pain changes the advice', () => {
    const answer = safe(runs, pain(2, 3))
    assert.match(answer.detail, /^You reported knee pain 3 days ago\. Do not run until it has settled\./)
    assert.equal(answer.headline, 'Do not run until it has settled.')
    assert.equal(answer.limitKm, 11)
  })
  test('a little pain is said in the headline and changes no other word; old pain is said last, and only for hard efforts', () => {
    const after = (days, freeDays) => ({ checkIns: [...pain(2, days).checkIns, { at: ago(freeDays), pain: 0, area: null }] })
    const little = safe(runs, pain(1, 3))
    assert.equal(little.headline, 'You reported a little knee pain. Keep today short and easy: 6.0 km or less.')
    assert.doesNotMatch(`${little.detail} ${little.caveat}`, /pain/i)
    const old = safe(runs, after(22, 15))
    assert.equal(old.headline, 'Up to 11.0 km is a sensible limit today.')
    assert.match(old.caveat, /^You reported knee pain 22 days ago, so leave hard efforts for later\. /)
    assert.doesNotMatch(safe(runs, after(29, 20)).caveat, /pain/)
  })
  test('pain is mentioned even without a limit', () => {
    const answer = safe([], pain(2, 1))
    assert.match(answer.detail, /^You reported knee pain yesterday\. Do not run until it has settled\./)
    assert.equal(answer.caveat, null)
  })
  test('always says it is a guide, and only claims a link', () => {
    const answer = safe(runs)
    assert.match(answer.caveat, /guide, not a guarantee/)
    assert.match(answer.detail, /Runs more than 10% longer were linked with more overuse injuries in one large study\./)
  })
  test('more runs, more certain', () => {
    const many = Array.from({ length: 4 }, (_, i) => makeRun({ startAt: ago(i + 1) }))
    assert.equal(safe(many).confidence, 'high')
    assert.equal(safe(many.slice(0, 2)).confidence, 'medium')
  })
})

test('the date shown is the day where the runner was', () => {
  const startAt = new Date(Date.parse('2026-06-20T20:30:00Z')).toISOString()
  assert.ok(Date.parse(NOW) - Date.parse(startAt) < 30 * DAY)
  assert.match(safe([makeRun({ startAt, utcOffsetMin: 330 })]).detail, /21 Jun/)
})
