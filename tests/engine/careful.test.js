import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { STAGES } from '../../shared/engine/pain.js'
import { ago, DAY, makeRun, NOW, randomRunner, seeded } from './helpers.js'

const HOUR = DAY / 24
const checkIn = (hours, pain, area = null) => ({ id: `c${hours}-${pain}`, at: ago(0, -hours * HOUR), pain, area, runId: null })
const tens = [2, 5, 8, 12, 16].map((days) => makeRun({ startAt: ago(days), distanceM: 10000 }))
const stageOf = (input) => STAGES.indexOf(painPattern(input).care?.stage ?? 'none')
/** How far Today lets this runner go: nothing at rest, the short run, or the limit. Null without a distance to start from. */
const allowed = (input) => {
  const safe = safeDistance(input)
  return safe.rest ? 0 : (safe.shortKm ?? safe.limitKm)
}

describe('one more report of pain never loosens an answer', () => {
  test('a little yesterday, sore today, none today: sore yesterday evening as well is still no run', () => {
    const said = [checkIn(28, 1, 'knee'), checkIn(4, 2, 'knee'), checkIn(1, 0)]
    const more = [...said, checkIn(16, 2, 'knee')]
    for (const checkIns of [said, more]) {
      const safe = safeDistance({ runs: tens, checkIns, nowIso: NOW })
      assert.equal(safe.headline, 'Do not run today. Please see a physiotherapist first.')
      assert.equal(simplePlan({ runs: tens, checkIns, nowIso: NOW }).days.filter((day) => day.km > 0).length, 0)
    }
    // Yesterday ended as sore as today, so it does not say that the last time was worse.
    const why = (checkIns) => painPattern({ runs: tens, checkIns, nowIso: NOW }).detail
    assert.match(why(said), /^You reported it on 2 days within 3 weeks, and it was worse the last time\./)
    assert.match(why(more), /^You reported it on 2 days within 3 weeks, and it got worse\./)
  })

  test('holds for 2,000 invented runners, whatever was said before and wherever and whenever the new pain was', () => {
    const random = seeded(4207)
    const one = (list) => list[Math.floor(random() * list.length)]
    // Few places and few days, so that reports meet. A third of them say that nothing hurts. For every second runner all
    // of it is about one knee within three days: that is where a pattern begins and ends.
    const report = (pains, close) => ({
      id: `x${random()}`, at: ago(0, -one(close ? [1, 4, 9, 16, 20, 28, 33, 52] : [0.5, 3, 9, 20, 30, 50, 80, 170, 340, 500, 800]) * HOUR * (0.9 + random() / 5)),
      pain: one(pains), area: close ? 'knee' : one(['knee', 'knee', 'calf', null]), runId: null,
    })
    let changed = 0
    for (let i = 0; i < 2000; i += 1) {
      const runner = randomRunner(random)
      const before = { ...runner, checkIns: Array.from({ length: Math.floor(random() * 6) }, () => report([0, 0, 1, 1, 2, 3], i % 2)) }
      const after = { ...before, checkIns: [...before.checkIns, report([1, 2, 3], i % 2)] }
      const told = () => `runner ${i}: ${JSON.stringify(after.checkIns.map(({ at, pain, area }) => [((Date.parse(NOW) - Date.parse(at)) / HOUR).toFixed(1), pain, area]))}`
      const [was, is] = [stageOf(before), stageOf(after)]
      assert.ok(is <= was, `${STAGES[was]} became ${STAGES[is]}, ${told()}`)
      if (is < was) changed += 1
      const [couldRun, canRun] = [allowed(before), allowed(after)]
      if (couldRun !== null) assert.ok(canRun <= couldRun, `${couldRun} km became ${canRun} km, ${told()}`)
    }
    assert.ok(changed > 300, `only ${changed} of them changed anything`)
  })

  test('a little pain five days running is pain that keeps coming back, with a place or without one', () => {
    for (const area of ['knee', null]) {
      const checkIns = [2, 26, 50, 74, 98].map((hours) => checkIn(hours, 1, area))
      assert.equal(safeDistance({ runs: tens, checkIns: checkIns.slice(0, 2), nowIso: NOW }).rest, false, 'two days are not yet a pattern')
      const safe = safeDistance({ runs: tens, checkIns, nowIso: NOW })
      assert.equal(safe.rest, true, String(area))
      assert.match(painPattern({ runs: tens, checkIns, nowIso: NOW }).detail, area ? /^You reported it on 5 days within 3 weeks\./ : /^You reported pain on 5 days within 3 weeks\./)
      // As the terms say, days going by do not end it. A check-in without pain from the next day on does.
      const later = (days) => new Date(Date.parse(NOW) + days * DAY).toISOString()
      const runs = [...tens, makeRun({ startAt: ago(-20), distanceM: 10000 })]
      assert.equal(safeDistance({ runs, checkIns, nowIso: later(30) }).rest, true)
      assert.equal(safeDistance({ runs, checkIns: [...checkIns, { ...checkIn(0, 0), at: later(29) }], nowIso: later(30) }).rest, false)
    }
  })
})

describe('the day of a runner with no recorded run', () => {
  // 10 January 2027, 09:50 in Brisbane, is still 9 January in UTC.
  const profile = { declaredLongestKm: 10, declaredLongestAt: '2027-01-05', utcOffsetMin: 600 }

  test('is the day on their device: none the same morning does not settle a pain that made them stop', () => {
    const checkIns = [
      { id: 'a', at: '2027-01-09T23:50:00Z', pain: 3, area: 'knee', runId: null },
      { id: 'b', at: '2027-01-10T00:10:00Z', pain: 0, area: null, runId: null },
    ]
    const input = { runs: [], profile, checkIns, nowIso: '2027-01-10T00:11:00Z' }
    assert.equal(safeDistance(input).rest, true)
    assert.ok(simplePlan(input).days.every((day) => day.km === null))
  })

  test('starts the plan on that day', () => {
    const days = simplePlan({ runs: [], profile, checkIns: [], nowIso: '2027-01-09T22:10:00Z' }).days
    assert.equal(days[0].dateIso, '2027-01-10')
    // A run says where the runner was, so it still comes first.
    const runs = [makeRun({ startAt: '2027-01-05T10:00:00Z', utcOffsetMin: 0 })]
    assert.equal(simplePlan({ runs, profile, checkIns: [], nowIso: '2027-01-09T22:10:00Z' }).days[0].dateIso, '2027-01-09')
  })
})

describe('after a big step, Today says what the week and the plan say', () => {
  const jumped = (days) => [makeRun({ startAt: ago(days), distanceM: 20000 }), ...[5, 9, 12, 14, 20].map((day) => makeRun({ startAt: ago(day + 3), distanceM: 10000 }))]
  const today = (days, plannedKm) => safeDistance({ runs: jumped(days), nowIso: NOW, plannedKm })

  test('from 10 to 20 km, for the 7 days after it', () => {
    for (const days of [1, 2, 6]) {
      const safe = today(days)
      assert.equal(safe.headline, 'You took a big step in the last 7 days. Keep today easy, and well inside 20.0 km.')
      assert.equal(safe.limitKm, 20)
      assert.equal(today(days, 8).headline, '8.0 km is inside the limit, but keep it easy.')
      assert.equal(today(days, 24).headline, '24.0 km is too far today: keep it shorter and easy.')
    }
    assert.equal(today(0).headline, 'You already ran 20.0 km today. Keep the rest of this week easy.')
    assert.equal(today(7.5).headline, 'Up to 22.0 km is a sensible limit today.')
  })

  test('for invented runners: no full limit offered in a week that is all easy', () => {
    const random = seeded(88)
    let seen = 0
    for (let i = 0; i < 1500; i += 1) {
      const runner = { ...randomRunner(random), checkIns: [] }
      if (weeklyAction(runner).kind !== 'recover_from_jump') continue
      seen += 1
      for (const plannedKm of [undefined, 3, 12]) {
        const { headline } = safeDistance({ ...runner, plannedKm })
        assert.match(headline, /easy|short|gently|far past/, `runner ${i}: ${headline}`)
        assert.doesNotMatch(headline, /sensible limit|fits/, `runner ${i}: ${headline}`)
      }
    }
    assert.ok(seen > 50, String(seen))
  })
})
