import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ownAnswer, ownProblem } from '../../src/lib/own.js'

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
    for (const typed of ['ten', '0.2', '300', '99999999', '-4', '8 miles', '00']) assert.equal(ownProblem(typed), true, typed)
  })

  it('never promises safety', () => {
    assert.doesNotMatch(wordsOf(ownAnswer({ typed: '5', plannedKm: 9, now })), /prevent|risk|\bsafe\b/i)
  })
})
