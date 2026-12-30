import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EMPTY_TIME, parseClock, timeProblem, toFields, toSeconds } from '../../src/lib/time.js'

describe('finish times', () => {
  it('reads a pasted time by its number of parts', () => {
    assert.deepEqual(parseClock('24:37'), { h: '', m: '24', s: '37' })
    assert.deepEqual(parseClock(' 1:52:03 '), { h: '1', m: '52', s: '03' })
    assert.equal(toSeconds(parseClock('1:52:03')), 6723)
    assert.equal(toSeconds(parseClock('24:37.4')), 1477)
  })

  it('refuses text that is not a time', () => {
    for (const text of ['', '24', '24:75', '1:75:00', 'abc', '-1:20', '1:2:3:4', '24:3']) {
      assert.equal(parseClock(text), null, text)
    }
  })

  it('reads 90 minutes as an hour and a half, but not 1 hour 90', () => {
    assert.equal(toSeconds({ h: '', m: '90', s: '' }), 5400)
    assert.equal(toSeconds({ h: '1', m: '90', s: '' }), null)
    assert.equal(toSeconds({ h: '', m: '24', s: '75' }), null)
    assert.equal(toSeconds(EMPTY_TIME), null)
    assert.equal(toSeconds({ h: 'x', m: '1', s: '' }), null)
  })

  it('goes to fields and back', () => {
    for (const sec of [59, 1477, 3600, 6723, 36_000]) assert.equal(toSeconds(toFields(sec)), sec)
    assert.deepEqual(toFields(null), EMPTY_TIME)
  })

  it('says what it read when hours and minutes were mixed up', () => {
    assert.equal(timeProblem(21097.5, { h: '1', m: '52', s: '03' }), null)
    assert.match(timeProblem(21097.5, { h: '', m: '1', s: '52' }), /1:52, which does not fit/)
    assert.match(timeProblem(5000, { h: '24', m: '37', s: '' }), /24:37:00, which does not fit/)
    assert.match(timeProblem(5000, EMPTY_TIME), /Enter your finish time/)
    assert.match(timeProblem(5000, { h: '', m: '24', s: '99' }), /0 to 59/)
  })
})
