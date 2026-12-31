import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runToCheckIn } from '../../src/lib/checkin.js'

const NOW = Date.parse('2026-11-18T09:00:00Z')
const DAY = 86_400_000
const lastRun = (daysAgo, more = {}) => ({ run: { id: 'run-1', startAt: new Date(NOW - daysAgo * DAY).toISOString() }, checkedIn: false, ...more })

describe('the run a check-in on its own page is about', () => {
  it('is the last run while it is under a week old and has no check-in', () => {
    assert.equal(runToCheckIn(lastRun(0.1), NOW)?.id, 'run-1')
    assert.equal(runToCheckIn(lastRun(6.9), NOW)?.id, 'run-1')
  })

  it('is no run at all when the last one is old, already has a check-in, or is missing', () => {
    assert.equal(runToCheckIn(lastRun(7.1), NOW), null)
    assert.equal(runToCheckIn(lastRun(1, { checkedIn: true }), NOW), null)
    assert.equal(runToCheckIn(lastRun(-1), NOW), null) // a watch with the wrong date
    for (const nothing of [null, undefined, {}, { run: {} }, { run: { id: 'x', startAt: 'soon' } }]) {
      assert.equal(runToCheckIn(nothing, NOW), null)
    }
  })
})
