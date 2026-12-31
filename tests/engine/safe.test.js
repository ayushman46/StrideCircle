import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { safeDistance } from '../../shared/engine/index.js'
import { ago, DAY, makeRun, NOW } from './helpers.js'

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
    const runs = [makeRun({ distanceM: 6000 }), makeRun({ id: 'long', distanceM: 9000 }), makeRun({ distanceM: 7000 })]
    const answer = safe(runs)
    assert.equal(answer.longestRunId, 'long')
    assert.equal(answer.longestKm, 9)
    assert.equal(answer.basis, 'runs')
    assert.equal(answer.status, 'ok')
    assert.match(answer.headline, /9\.9 km/)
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
    const little = safe(runs, pain(1, 3))
    assert.equal(little.headline, 'You reported a little knee pain. Keep today short and easy, well under 11.0 km.')
    assert.doesNotMatch(`${little.detail} ${little.caveat}`, /pain/i)
    const old = safe(runs, pain(2, 22))
    assert.equal(old.headline, 'Up to 11.0 km is a sensible limit today.')
    assert.match(old.caveat, /^You reported knee pain 22 days ago, so leave hard efforts for later\. /)
    assert.doesNotMatch(safe(runs, pain(2, 29)).caveat, /pain/)
  })
  test('pain is mentioned even without a limit', () => {
    const answer = safe([], pain(2, 1))
    assert.match(answer.detail, /^You reported knee pain yesterday\. Do not run until it has settled\./)
    assert.equal(answer.caveat, null)
  })
  test('always says it is a guide, and only claims a link', () => {
    const answer = safe(runs)
    assert.match(answer.caveat, /guide, not a guarantee/)
    assert.match(answer.detail, /A bigger jump was linked with more injuries in one large study\./)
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
