import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readTyped } from '../../src/lib/format.js'
import { ownAnswer, ownProblem } from '../../src/lib/own.js'
import { planWords } from '../../src/lib/words.js'

const A_DAY = /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\b\d{4}-\d{2}-\d{2}\b|yesterday/i
// Every sentence and figure a visitor can read in the answer.
const wordsOf = (answer) =>
  [answer.headline, answer.detail, answer.caveat, answer.sure, ...answer.numbers.flatMap(({ label, value }) => [label, value])].join(' ')

describe("a visitor's own limit on the front page", () => {
  const now = new Date(2026, 10, 18, 9, 0)

  it('is the longest run they typed plus 10%, and says it rests on their word', () => {
    const answer = ownAnswer({ typed: '8', now })
    assert.deepEqual([answer.status, answer.limitKm, answer.longestKm, answer.basis, answer.confidence], ['ok', 8.8, 8, 'declared', 'low'])
    assert.equal(answer.headline, 'Up to 8.8 km is a sensible limit today.')
    assert.match(answer.sure, /the distance you told us, not a recorded run/)
    assert.match(answer.detail, /^The longest run you told us about was 8\.0 km\. We add 10% to that\./)
    assert.match(answer.caveat, /guide, not a guarantee/)
    assert.equal(ownAnswer({ typed: '8,5 km', now }).limitKm, 9.3)
    assert.equal(ownAnswer({ typed: ' 0.5', now }).limitKm, 0.5)
    assert.equal(ownAnswer({ typed: '250', now }).limitKm, 275)
  })

  it('past a marathon gives the sum and does not call it sensible or safe', () => {
    const far = ownAnswer({ typed: '250', now })
    assert.equal(far.headline, 'Your longest run plus 10% is 275.0 km. This guide cannot say if that is safe.')
    assert.match(far.caveat, /^The study behind this guide was of ordinary training runs\. It says nothing about distances past a marathon\. This is a guide, not a guarantee\./)
    assert.doesNotMatch(wordsOf(far), /sensible/)
    // The drawer names the same figure for what it is. It was "Guide for today" under a headline that gives no guide.
    assert.deepEqual(far.numbers.filter((row) => row.value === '275.0 km'), [{ label: 'Longest run plus 10%', value: '275.0 km' }])
    assert.doesNotMatch(wordsOf(far), /Guide for today/)
    assert.match(wordsOf(ownAnswer({ typed: '38', now })), /Guide for today 41\.8 km/)
    // A typed plan is not called inside the limit there, however it compares.
    for (const plannedKm of [100, 270, 400]) {
      const answer = ownAnswer({ typed: '250', plannedKm, now })
      assert.equal(planWords(answer).strong, 'This guide cannot judge a run this long.', String(plannedKm))
      assert.doesNotMatch(`${answer.headline} ${planWords(answer).strong} ${planWords(answer).rest}`, /sensible|Inside the limit|fits/)
    }
    // A plan no longer than a marathon is an ordinary run: "cannot judge a run this long" is not true of it. It is
    // compared with the longest run, and still not called inside a limit, because there is none.
    for (const plannedKm of [5, 14, 42.2]) {
      const answer = ownAnswer({ typed: '250', plannedKm, now })
      const words = planWords(answer)
      assert.match(words.strong, /^No longer than a marathon: \d+% shorter than your longest recent run\.$/, String(plannedKm))
      assert.equal(words.rest, null)
      assert.doesNotMatch(`${answer.headline} ${words.strong}`, /sensible|limit|cannot judge/i)
    }
    assert.equal(planWords(ownAnswer({ typed: '250', plannedKm: 42.3, now })).strong, 'This guide cannot judge a run this long.')
    // The line is the marathon itself: a limit of 42.2 km is still the ordinary answer, one step more is not.
    assert.equal(ownAnswer({ typed: '38.4', now }).headline, 'Up to 42.2 km is a sensible limit today.')
    assert.equal(ownAnswer({ typed: '38.5', now }).headline, 'Your longest run plus 10% is 42.3 km. This guide cannot say if that is safe.')
  })

  it('never shows or invents the day of a run nobody was asked about', () => {
    // The turn of a month and of a year, and both ends of a day.
    for (const at of [now, new Date(2027, 0, 1, 0, 5), new Date(2026, 11, 31, 23, 55), new Date(2028, 2, 1, 6, 0)]) {
      for (const plannedKm of [null, 8.8, 12, 40]) {
        const answer = ownAnswer({ typed: '8', plannedKm, now: at })
        assert.doesNotMatch(wordsOf(answer), A_DAY, `${at} ${plannedKm}`)
        assert.equal(answer.longestAt, null)
        assert.deepEqual(answer.numbers.map((row) => row.label).filter((label) => /\bdate\b|\bday\b|\bwhen\b/i.test(label)), [])
        assert.equal(answer.status, 'ok')
      }
    }
  })

  it('checks a plan against that limit', () => {
    const levels = ['8.8', '10', '12', '17'].map((plan) => ownAnswer({ typed: '8', plannedKm: Number(plan), now }).planned.level)
    assert.deepEqual(levels, ['within', 'over', 'far_over', 'double'])
    assert.equal(ownAnswer({ typed: '8', now }).planned, null)
  })

  it('says nothing until the distance can be read, and complains only about what cannot be a distance', () => {
    for (const typed of ['', ' ', ',', 'ten', '0', '0.2', '300', '99999999', '-4']) assert.equal(ownAnswer({ typed, now }), null, typed)
    for (const typed of ['', ' ', '8', '8.', '.', '0', '0,', '12,']) assert.equal(ownProblem(typed), false, typed)
    for (const typed of ['ten', '0.2', '300', '99999999', '-4', '8 m', '200 miles', '00']) assert.equal(ownProblem(typed), true, typed)
  })

  it('takes miles, as Plan check does, and says the limit in kilometres', () => {
    for (const typed of ['6.2 miles', '6.2mi', '6,2 mile', ' 6.2 MI ']) {
      const answer = ownAnswer({ typed, now })
      assert.deepEqual([answer.longestKm, answer.limitKm], [9.98, 10.9], typed)
      assert.equal(ownProblem(typed), false, typed)
    }
    assert.deepEqual(readTyped('9 mi'), { km: 14.48, said: '9 mi' })
    assert.deepEqual(readTyped('8,5 km'), { km: 8.5, said: '8.5 km' })
    assert.deepEqual(readTyped('200 mi'), { km: null, said: null }, 'over the limit once it is in kilometres')
  })

  it('never promises safety', () => {
    assert.doesNotMatch(wordsOf(ownAnswer({ typed: '5', plannedKm: 9, now })), /prevent|risk|\bsafe\b/i)
  })
})
