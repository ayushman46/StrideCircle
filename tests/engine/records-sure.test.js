import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { honestRecords } from '../../shared/engine/index.js'
import { ago, effort, makeRun } from './helpers.js'

const measured = (count, more = {}) =>
  Array.from({ length: count }, (_, i) => makeRun({ startAt: ago(2 + i * 3), efforts: [effort(5000, 1650 - i)], ...more }))

describe('honestRecords: how sure', () => {
  test('says how many runs were measured, and is surer with more of them', () => {
    for (const [count, confidence, words] of [
      [1, 'low', 'We are not very sure this is your best, because only one run came in enough detail to measure.'],
      [2, 'low', 'We are not very sure this is your best, because only two runs came in enough detail to measure.'],
      [3, 'medium', 'We are moderately sure, because only 3 runs came in enough detail to measure.'],
      [9, 'medium', 'We are moderately sure, because only 9 runs came in enough detail to measure.'],
      [10, 'high', 'We are fairly sure, because these are the fastest of 10 runs your watch sent in detail.'],
    ]) {
      const answer = honestRecords({ runs: measured(count) })
      assert.deepEqual([answer.confidence, answer.sure], [confidence, words], String(count))
    }
  })

  test('counts only runs that gave a time, and says nothing when there is no record', () => {
    const bare = Array.from({ length: 12 }, (_, i) => makeRun({ startAt: ago(40 + i) }))
    assert.equal(honestRecords({ runs: [...bare, ...measured(2)] }).confidence, 'low')
    // A bike ride and a time no human could run are not measurements of this runner.
    const junk = [makeRun({ sport: 'ride', efforts: [effort(5000, 500)] }), makeRun({ efforts: [effort(5000, 200)] })]
    assert.equal(honestRecords({ runs: [...junk, ...measured(1)] }).sure, honestRecords({ runs: measured(1) }).sure)
    for (const nothing of [{ runs: bare }, { runs: [] }, {}, undefined]) {
      const answer = honestRecords(nothing)
      assert.deepEqual(answer, { records: [] })
    }
  })

  test('never claims more than "fairly sure", and uses the words the page marks', () => {
    const { sure } = honestRecords({ runs: measured(200) })
    assert.match(sure, /^We are fairly sure\b/)
    assert.doesNotMatch(sure, /certain|definitely|exact/i)
  })
})
