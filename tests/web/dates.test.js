import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { dayBefore, localDay, offsetToSend, raceDateProblem, utcOffsetMin, whenFor } from '../../src/lib/dates.js'

const home = process.env.TZ
const inZone = (zone) => {
  process.env.TZ = zone
}
afterEach(() => {
  if (home === undefined) delete process.env.TZ
  else process.env.TZ = home
})

describe('dates where the runner is', () => {
  it('gives minutes east of UTC', () => {
    const winter = '2026-01-15T12:00:00Z'
    for (const [zone, minutes] of [['Asia/Kolkata', 330], ['UTC', 0], ['America/New_York', -300], ['Asia/Kathmandu', 345]]) {
      inZone(zone)
      assert.ok(Object.is(utcOffsetMin(new Date(winter)), minutes), zone)
    }
    inZone('America/New_York')
    assert.equal(utcOffsetMin(new Date('2026-07-15T12:00:00Z')), -240)
  })

  it('uses the local day, not the UTC one', () => {
    inZone('Asia/Kolkata')
    assert.equal(localDay(new Date('2026-01-04T20:00:00Z')), '2026-01-05')
    assert.equal(dayBefore(3, new Date('2026-01-01T20:00:00Z')), '2025-12-30')
    inZone('America/New_York')
    // The clocks changed on 8 March, which must not lose a day.
    assert.equal(dayBefore(1, new Date('2026-03-09T04:30:00Z')), '2026-03-08')
  })

  it('accepts only races that can still count', () => {
    inZone('Asia/Kolkata')
    const now = new Date('2026-06-30T20:00:00Z') // already 1 July there
    assert.equal(raceDateProblem('2026-07-01', now), null)
    assert.match(raceDateProblem('2026-07-02', now), /future/)
    assert.equal(raceDateProblem('2026-04-03', now), null)
    assert.match(raceDateProblem('2026-04-02', now), /90 days/)
    assert.match(raceDateProblem('', now), /Choose the day/)
  })

  it('keeps the week that was picked before', () => {
    const now = Date.parse('2026-06-30T12:00:00Z')
    assert.equal(whenFor('2026-06-27', now), 3)
    assert.equal(whenFor('2026-06-19', now), 11)
    assert.equal(whenFor('2026-06-09', now), 21)
    for (const none of [null, undefined, '2026-01-01']) assert.equal(whenFor(none, now), 3)
  })
})

describe('sending the time zone', () => {
  const user = { id: 'u1', profile: { utcOffsetMin: 330 } }

  it('sends only a change, once', () => {
    assert.equal(offsetToSend({ user, offsetMin: 330, lastSent: null }), null)
    const key = offsetToSend({ user, offsetMin: 0, lastSent: null })
    assert.ok(key)
    assert.equal(offsetToSend({ user, offsetMin: 0, lastSent: key }), null)
    assert.ok(offsetToSend({ user, offsetMin: 60, lastSent: key }))
    assert.ok(offsetToSend({ user: { id: 'u2', profile: {} }, offsetMin: 0, lastSent: key }))
    assert.equal(offsetToSend({ user: null, offsetMin: 0, lastSent: null }), null)
  })
})
