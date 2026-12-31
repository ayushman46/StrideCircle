import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { randomRunner, seeded, strings } from './helpers.js'

// The weekly tip, the plan and the distance for today are three answers on one screen. For any runner they must agree.

const kmIn = (text) => [...text.matchAll(/(\d+(?:\.\d+)?) km/g)].map((m) => Number(m[1]))

describe('the plan, the weekly tip and the distance for today', () => {
  const random = seeded(2024)
  // A hard effort is only suggested to somebody who already runs hard, so every third runner here does: one run in three
  // is clearly quicker than the rest.
  const quicker = (run, i) => (i % 3 ? run : { ...run, timerSec: Math.round(run.timerSec * 0.85), elapsedSec: Math.round(run.elapsedSec * 0.85) })
  const people = Array.from({ length: 1500 }, (_, n) => {
    const runner = randomRunner(random)
    return n % 3 ? runner : { ...runner, runs: runner.runs.map(quicker) }
  })
  const answers = people.map((input) => {
    const plan = simplePlan(input)
    return {
      input, plan,
      safe: safeDistance(input),
      weekly: weeklyAction(input),
      pain: painPattern(input),
      running: plan.days.filter((d) => d.kind !== 'rest'),
      hard: plan.days.filter((d) => d.kind === 'long' || d.kind === 'quality'),
    }
  })
  const each = (check) => {
    for (const [i, answer] of answers.entries()) {
      try {
        check(answer)
      } catch (error) {
        error.message = `runner ${i}, ${answer.weekly.kind}: ${error.message}`
        throw error
      }
    }
  }

  test('every kind of weekly tip comes up often enough for this to mean something', () => {
    const count = {}
    for (const { weekly } of answers) count[weekly.kind] = (count[weekly.kind] ?? 0) + 1
    for (const kind of [
      'see_physio', 'ease_pain', 'recover_from_jump', 'start_short', 'add_easy_run', 'stretch_long_run', 'test_effort', 'keep_going',
    ]) {
      assert.ok(count[kind] >= 10, `${kind}: ${count[kind] ?? 0}`)
    }
  })
  test('no planned run and no tip goes past the limit', () => {
    each(({ safe, weekly, running }) => {
      for (const day of running) assert.ok(day.km > 0 && day.km <= (safe.limitKm ?? 3), `${day.km} km against ${safe.limitKm}`)
      for (const km of kmIn(weekly.headline)) assert.ok(km <= safe.limitKm, `${weekly.headline} against ${safe.limitKm}`)
    })
  })
  test('when today is for rest, nothing is planned for today and nothing hard this week', () => {
    each(({ safe, plan, weekly, hard }) => {
      if (!safe.rest) return
      assert.equal(plan.days[0].kind, 'rest')
      assert.equal(hard.length, 0)
      assert.ok(weekly.kind === 'see_physio' || weekly.kind === 'ease_pain')
    })
  })
  test('see a physiotherapist: all three say so, and the plan is empty', () => {
    each(({ safe, weekly, pain, running }) => {
      assert.equal(pain.status === 'see_physio', weekly.kind === 'see_physio')
      if (pain.status !== 'see_physio') return
      assert.equal(safe.rest, true)
      assert.equal(running.length, 0)
    })
  })
  test('a tip to take it easy comes with an easy week', () => {
    each(({ weekly, hard }) => {
      if (['ease_pain', 'recover_from_jump', 'start_short'].includes(weekly.kind)) assert.equal(hard.length, 0)
    })
  })
  test('a tip that says to keep runs easy, or to add an easy one, comes without a faster run', () => {
    each(({ weekly, plan }) => {
      if (/Keep them easy|^Add one short, easy run/.test(`${weekly.headline} ${weekly.detail}`)) {
        assert.ok(plan.days.every((d) => d.kind !== 'quality'), plan.days.map((d) => d.kind).join(' '))
      }
    })
  })
  test('a tip to add a run, or to keep the number, is what the plan does', () => {
    each(({ weekly, running, plan }) => {
      const recorded = Number(weekly.detail.match(/(?:You recorded|We counted) (\d+) (?:of your \d+ )?runs?/)?.[1])
      if (/^Add one/.test(weekly.headline)) {
        assert.ok(running.length > recorded / 4, `${running.length} runs`)
        const extra = plan.days.filter((d) => /extra run/.test(d.note))
        assert.ok(extra.length === 1 && running.every((d) => d.km >= extra[0].km))
      }
      if (/same number/.test(weekly.headline)) assert.equal(running.length, Math.min(5, recorded))
    })
  })
  test('a longer run in the tip is the longer run in the plan', () => {
    each(({ weekly, plan }) => {
      if (weekly.kind !== 'stretch_long_run') return
      const long = plan.days.find((d) => d.kind === 'long')
      assert.equal(long?.km, kmIn(weekly.headline)[0])
    })
  })
  test('a strong effort in the tip has its day in the plan', () => {
    each(({ weekly, plan }) => {
      const strong = plan.days.filter((d) => /strong/.test(d.note))
      assert.equal(strong.length, weekly.kind === 'test_effort' ? 1 : 0)
      if (strong.length) assert.ok(strong[0].km >= (/5 km/.test(strong[0].note) ? 5 : 1.6))
    })
  })
  test('at most one long and one faster run, never on days next to each other', () => {
    each(({ hard, plan }) => {
      assert.ok(hard.filter((d) => d.kind === 'long').length <= 1 && hard.filter((d) => d.kind === 'quality').length <= 1)
      plan.days.forEach((day, i) => assert.ok(!(hard.includes(day) && hard.includes(plan.days[i + 1])), day.dateIso))
    })
  })
  test('a past injury is always mentioned, unless something more urgent is', () => {
    each(({ input, safe }) => {
      if (safe.status !== 'ok' || !input.profile.pastInjuries.length) return
      // The reason to rest is the most urgent of all, and it opens the answer instead of sitting in the caution.
      if (safe.rest) assert.match(safe.detail, /^You reported [a-zA-Z ]*pain (?:today|yesterday|\d+ days ago)\. Do not run until /)
      else assert.match(safe.caveat, /past injury|hard efforts for later|break|days ago|big step/)
    })
  })
  test('every sentence is calm, and has no broken value in it', () => {
    each(({ input, ...rest }) => {
      const race = raceRange({ ...input, distanceM: input.profile.goalDistanceM ?? 5000 })
      const text = strings({ ...rest, race }).join(' ')
      assert.doesNotMatch(text, /!|\u2014|NaN|undefined|null|Infinity|-\d+(?:\.\d)?%|\b0 runs|\b0\.0 km/)
      assert.doesNotMatch(text, /prevent|guaranteed|diagnos|danger|must|fail|poor|bad for|should have|overdid|warning|never run|injury[- ]free/i)
    })
  })
})
