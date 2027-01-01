// A hard effort is offered only to a runner who already runs hard, and never in heat, soon after pain, or on the way
// back from a break. Each state below was once a way to be offered one.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { ago, makeRun, NOW, weather } from './helpers.js'

const run = (days, km = 8, pace = 330, more = {}) => {
  const timerSec = Math.round(km * pace)
  return makeRun({ startAt: ago(days), distanceM: km * 1000, timerSec, elapsedSec: timerSec, ...more })
}
/** Four runs a week for two months. `change(days)` gives what is different about the run that many days ago. */
const weeks = (change = () => ({})) => {
  const runs = []
  for (let days = 1.2; days <= 60; days += 1.8) {
    const { km = 8, pace = 330, ...more } = change(Math.round(days * 10) / 10) ?? {}
    runs.push(run(days, km, pace, { weather: weather(12), ...more }))
  }
  return runs
}
const HARD_DAYS = [8.4, 19.2]
const quickOn = (days) => (HARD_DAYS.includes(days) ? { pace: 290 } : {})
const ask = (runs, checkIns = []) => {
  const input = { runs, checkIns, profile: {}, nowIso: NOW }
  const [weekly, plan] = [weeklyAction(input), simplePlan(input)]
  const quality = plan.days.filter((day) => day.kind === 'quality')
  return { weekly, plan, quality, hard: weekly.kind === 'test_effort' || quality.length > 0 }
}

describe('who is offered a hard effort', () => {
  test('a runner with two hard runs in six weeks, in cool weather, with no pain and no break', () => {
    const { weekly, quality } = ask(weeks(quickOn))
    assert.equal(weekly.headline, 'Run one strong 5 km without stopping this week.')
    assert.equal(quality.length, 1)
    assert.equal(quality[0].note, 'Warm up, then run one strong 5 km without stopping.')
  })

  test('what counts as a hard run: a race, a run rated 8 or more, or one quicker over most of the usual distance', () => {
    const raced = weeks((days) => (HARD_DAYS.includes(days) ? { isRace: true } : {}))
    assert.equal(ask(raced).hard, true)
    // Rated by the runner, in a check-in on that run.
    const plain = weeks()
    const rated = (effort) => HARD_DAYS.map((days, i) => ({ id: `e${i}`, at: ago(days), pain: 0, effort, runId: plain.find((item) => item.startAt === ago(days)).id }))
    assert.equal(ask(plain, rated(8)).hard, true)
    assert.equal(ask(plain, rated(7)).hard, false)
    assert.equal(ask(plain, rated(8).slice(1)).hard, false, 'one is not a habit')
    // Quicker over three quarters of the usual distance counts. A short quick jog does not.
    assert.equal(ask(weeks((days) => (HARD_DAYS.includes(days) ? { pace: 290, km: 6 } : {}))).hard, true)
    assert.equal(ask(weeks((days) => (HARD_DAYS.includes(days) ? { pace: 290, km: 5.9 } : {}))).hard, false)
    assert.equal(ask(weeks((days) => (HARD_DAYS.includes(days) ? { pace: 280, km: 3 } : {}))).hard, false)
    // One quick kilometre in an easy run is not a hard run.
    const km = (sec) => Array.from({ length: 8 }, (_, i) => ({ km: i + 1, sec: i === 3 ? sec : 330 }))
    assert.equal(ask(weeks((days) => (HARD_DAYS.includes(days) ? { splits: km(270) } : {}))).hard, false)
    assert.equal(ask(weeks()).hard, false, 'all easy')
  })

  test('never when any run of the last 7 days felt 28 C or more, however cool the weeks before', () => {
    const wave = (c, from = 7) => weeks((days) => ({ ...quickOn(days), weather: weather(days < from ? c : 12) }))
    assert.equal(ask(wave(33)).hard, false)
    assert.equal(ask(wave(28)).hard, false)
    assert.equal(ask(wave(27.9)).hard, true)
    // One hot run this week is enough. A hot run eight days ago is not this week.
    assert.equal(ask(weeks((days) => ({ ...quickOn(days), weather: weather(days === 4.8 ? 30 : 12) }))).hard, false)
    assert.equal(ask(weeks((days) => ({ ...quickOn(days), weather: weather(days === 8.4 ? 30 : 12) }))).hard, true)
    // And as before, when most runs of four weeks were very hot.
    assert.equal(ask(weeks((days) => ({ ...quickOn(days), weather: weather(days < 7 ? 12 : 30) }))).hard, false)
  })

  test('says "not on a hot day" when we do not know the weather of this week', () => {
    const unknown = ask(weeks((days) => ({ ...quickOn(days), weather: null })))
    assert.equal(unknown.hard, true)
    assert.match(unknown.weekly.detail, /Pick a day you feel fresh, and not a hot day\. Warm up first/)
    assert.equal(unknown.quality[0].note, 'Warm up, then run one strong 5 km without stopping. Not on a hot day.')
    // On a treadmill there is no weather either.
    const inside = ask(weeks((days) => ({ ...quickOn(days), sport: days < 7 ? 'treadmill' : 'run' })))
    assert.match(inside.weekly.detail, /and not a hot day/)
    const known = ask(weeks(quickOn))
    assert.match(known.weekly.detail, /Pick a day you feel fresh\. Warm up first/)
    assert.doesNotMatch(JSON.stringify(known), /hot day/)
    assert.match(known.weekly.detail, /If you have a heart condition, or have been told to be careful with exercise, ask a doctor first\.$/)
  })

  test('never within three weeks of coming back from a break of two weeks or more', () => {
    // Back `back` days ago after `off` days without a run, and running hard since.
    const returned = (back, off) => {
      const runs = []
      for (let days = 1.2; days <= back; days += 1.8) runs.push(run(days, 8, runs.length % 4 === 1 ? 290 : 330, { weather: weather(12) }))
      for (let days = back + off; days <= back + off + 60; days += 1.8) runs.push(run(days, 8, 330, { weather: weather(12) }))
      return runs
    }
    assert.equal(ask(returned(11, 20)).hard, false)
    assert.equal(ask(returned(20, 14)).hard, false)
    assert.equal(ask(returned(20, 20)).hard, false)
    assert.equal(ask(returned(23, 20)).hard, true)
    // The distances relax sooner than that, as before: ten days after a shorter break the limit is back.
    const safe = safeDistance({ runs: returned(11, 20), checkIns: [], profile: {}, nowIso: NOW })
    assert.match(safe.headline, /sensible limit today/)
  })

  test('never within three weeks of the runner saying a doctor cleared them', () => {
    const cleared = (days) => [{ id: 'c', at: ago(40), pain: 0, area: 'chest', clearedAt: ago(days) }]
    assert.equal(ask(weeks(quickOn), cleared(0.01)).hard, false)
    assert.equal(ask(weeks(quickOn), cleared(20.9)).hard, false)
    assert.equal(ask(weeks(quickOn), cleared(21.1)).hard, true)
    // Everything else is back at once.
    const now = ask(weeks(quickOn), cleared(0.01))
    assert.ok(now.plan.days.some((day) => day.kind === 'long'))
  })
})

describe('the guide is about how far, not how soon', () => {
  // 30 km was run before, just out of the last 30 days. Without that the limit would be held for the week (see safe.test.js).
  const base = (first) => [first, run(30.1, 30), ...[3.2, 5.5, 7.8, 10.1, 12.4, 14.7].map((days) => run(days, 14))]
  const today = (runs, more = {}) => safeDistance({ runs, checkIns: [], profile: {}, nowIso: NOW, ...more })

  test('the day after the longest run, the limit is given as a sum and not as today\'s distance', () => {
    const after = today(base(run(1, 30)))
    assert.equal(after.headline, 'The 10% guide gives 33.0 km for one run. It does not tell you how soon.')
    assert.equal(after.limitKm, 33)
    assert.doesNotMatch(after.headline, /sensible|today/)
    // Two days on it is today's guide again, and a typed distance is answered as always.
    assert.equal(today(base(run(2, 30))).headline, 'Up to 33.0 km is a sensible limit today.')
    assert.match(today(base(run(1, 30)), { plannedKm: 10 }).headline, /^10\.0 km fits/)
    // On the day itself the answer already says what was run.
    assert.match(today(base(run(0.2, 30))).headline, /^You already ran 30\.0 km today\. For one whole run the limit is 33\.0 km\.$/)
  })
})
