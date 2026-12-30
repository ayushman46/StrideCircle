import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { connectUrl } from '../../src/lib/api.js'
import { formatDay, parseKm } from '../../src/lib/format.js'
import { readPlan } from '../../src/lib/plan.js'
import { raceChoices } from '../../src/lib/races.js'

describe('distances as typed', () => {
  it('takes a point or a comma, and km after it', () => {
    for (const [text, km] of [['8', 8], ['8.5', 8.5], ['8,5', 8.5], [' 10.25 km', 10.25], ['8.', 8], ['.5', 0.5], ['12KM', 12]]) {
      assert.equal(parseKm(text), km, text)
    }
  })

  it('refuses junk instead of guessing', () => {
    for (const text of ['', ' ', '0', '-5', '1e2', '0x10', '8.5.2', '1.234,5', 'ten', '8 miles', '301', 'Infinity']) {
      assert.equal(parseKm(text), null, text)
    }
    assert.equal(parseKm('0.3', { min: 0.5, max: 250 }), null)
  })
})

describe('the plan box', () => {
  const answerFor = (km) => ({ headline: 'x', planned: { km, level: 'within', jumpPct: 0 } })

  it('never shows the answer for an earlier distance', () => {
    const plan = readPlan({ typed: '80', settled: '8', safe: answerFor(8) })
    assert.equal(plan.answer, null)
    assert.equal(plan.waiting, true)
  })

  it('shows the answer once it is for the distance in the box', () => {
    const plan = readPlan({ typed: '8,5', settled: '8,5', safe: answerFor(8.5) })
    assert.equal(plan.answer.planned.km, 8.5)
    assert.equal(plan.waiting, false)
  })

  it('complains about junk only once typing has stopped, and never about an empty box', () => {
    assert.equal(readPlan({ typed: 'x', settled: '8', safe: null }).invalid, false)
    assert.equal(readPlan({ typed: 'x', settled: 'x', safe: null }).invalid, true)
    assert.equal(readPlan({ typed: '8', settled: 'x', safe: null }).invalid, false)
    assert.deepEqual(readPlan({ typed: '', settled: '8', safe: answerFor(8) }), {
      km: null, invalid: false, answer: null, waiting: false,
    })
  })
})

describe('race distances', () => {
  const values = (run) => raceChoices(run).options.map((option) => option.value)

  it('starts on the standard distance a run is close to', () => {
    assert.equal(raceChoices({ distanceM: 5080 }).initial, 5000)
    assert.deepEqual(values({ distanceM: 5080 }), [5000, 10000, 21097.5, 42195])
  })

  it('offers the real distance of a race that is not a standard one', () => {
    assert.equal(raceChoices({ distanceM: 15_040 }).initial, 15_000)
    assert.ok(values({ distanceM: 15_040 }).includes(15_000))
  })

  it('keeps a saved distance, and offers nothing the server refuses', () => {
    assert.equal(raceChoices({ distanceM: 16_200, raceDistanceM: 16_093 }).initial, 16_093)
    assert.deepEqual(values({ distanceM: 600 }), [5000, 10000, 21097.5, 42195])
  })
})

describe('days', () => {
  const short = { day: 'numeric', month: 'short' }

  it('shows a moment on the day it was for the runner', () => {
    assert.equal(formatDay('2026-01-04T23:30:00.000Z', short, 'Asia/Kolkata'), '5 Jan')
    assert.equal(formatDay('2026-01-05T03:00:00.000Z', short, 'America/New_York'), '4 Jan')
  })

  it('shows a plain day as that day in every time zone', () => {
    for (const zone of ['Asia/Kolkata', 'America/New_York', 'Pacific/Kiritimati']) {
      assert.equal(formatDay('2026-01-05', short, zone), '5 Jan')
    }
    assert.equal(formatDay(null), '')
  })
})

describe('the link to a brand', () => {
  it('carries both consents and the time zone', () => {
    assert.equal(connectUrl('coros', 330), '/api/connect/coros/start?adult=1&storage=1&utcOffsetMin=330')
    assert.equal(connectUrl('coros', 0), '/api/connect/coros/start?adult=1&storage=1&utcOffsetMin=0')
    assert.equal(connectUrl('coros', -300), '/api/connect/coros/start?adult=1&storage=1&utcOffsetMin=-300')
  })
})
