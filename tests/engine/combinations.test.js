// Every answer a runner can read at once, for every combination of pain, place, age, history and plan we could think
// of. No two of them may contradict each other, and none may allow running where another forbids it.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { STAGES } from '../../shared/engine/pain.js'
import { ago, effort, makeRun, NOW, weather } from './helpers.js'

const every = (from, to, step, make) => {
  const out = []
  for (let days = from; days <= to; days += step) out.push(make(days))
  return out
}
const run = (days, km = 8, pace = 330, more = {}) => {
  const timerSec = Math.round(km * pace)
  return makeRun({ startAt: ago(days), distanceM: km * 1000, timerSec, elapsedSec: timerSec, ...more })
}
const quick = (days, at) => at.some((day) => Math.abs(days - day) < 0.1)

const HISTORIES = {
  // 3 a week, all easy, nothing fast
  steady: () => every(1.2, 60, 2.3, (d) => run(d)),
  // 4 a week with two quick runs in six weeks and no effort on file: the state in which a hard effort is offered
  hard: () => every(1.2, 60, 1.8, (d) => run(d, 8, quick(d, [8.4, 19.2]) ? 290 : 330, { weather: weather(12) })),
  // the same, in heat
  hardHot: () => every(1.2, 60, 1.8, (d) => run(d, 8, quick(d, [8.4, 19.2]) ? 290 : 330, { weather: weather(31) })),
  // the same, cool for weeks and hot only this week
  hardHeatWave: () => every(1.2, 60, 1.8, (d) => run(d, 8, quick(d, [8.4, 19.2]) ? 290 : 330, { weather: weather(d < 7 ? 33 : 12) })),
  // back three days ago after 40 days off
  back: () => [run(1.2), run(3.2, 6), ...every(44, 100, 1.8, (d) => run(d, 8, quick(d, [51.2, 58.4]) ? 290 : 330))],
  // back 18 days ago after 20 days off, running hard since
  backLately: () => [...every(1.2, 18, 1.8, (d) => run(d, 8, quick(d, [4.8, 12]) ? 290 : 330, { weather: weather(12) })), ...every(38, 100, 1.8, (d) => run(d))],
  // still away: last run 20 days ago
  away: () => every(20, 80, 2.3, (d) => run(d)),
  // nothing for 45 days
  gone: () => every(45, 100, 2.3, (d) => run(d)),
  // 16 km two days ago, twice the usual
  longJump: () => [run(2, 16), ...every(4.2, 60, 2.3, (d) => run(d))],
  // 30 km yesterday
  longYesterday: () => [run(1, 30), ...every(3.2, 60, 2.3, (d) => run(d, 14))],
  // marathon build, easing off: race today
  taper: () => [...every(1.2, 20, 2.3, (d) => run(d, 10)), run(21, 32), run(28, 30), run(35, 28), ...every(37, 100, 2.3, (d) => run(d, 12))],
  // with a 10 km effort two weeks ago, so the race page has an answer
  racer: () => [run(14, 10, 300, { efforts: [effort(5000, 1450), effort(10000, 3000)] }), ...every(1.2, 60, 2.3, (d) => (Math.abs(d - 14) < 1 ? null : run(d))).filter(Boolean)],
  // three slow runs, and a 20 km recording yesterday that is too fast to place: a bike ride, or a very good day
  heldBack: () => [run(1, 20, 225), run(3, 8, 390), run(6, 8, 390), run(9, 8, 390)],
  // nothing but one such recording
  heldBackOnly: () => [run(1, 10, 181.8)],
  none: () => [],
}
const PLACES = ['knee', 'achilles', 'back', 'other', null]
const AGES = [0, 3, 7, 14, 22, 29, 36]
const LEVELS = [1, 2, 3]
const PLANS = [null, 3, 5, 21.0975, 42.195]
// What comes after the pain: nothing, a check-in without pain, or the same pain again a little later.
const AFTER = ['nothing', 'no pain', 'again']

const words = (answer) => [answer?.headline, answer?.detail, answer?.caveat, answer?.note, answer?.planned?.note].filter(Boolean).join(' ')

function read({ runs, checkIns, profile, plannedKm }) {
  const base = { runs, checkIns, profile, nowIso: NOW }
  const safe = safeDistance({ ...base, plannedKm })
  const weekly = weeklyAction(base)
  const pain = painPattern(base)
  const plan = simplePlan(base)
  const race = raceRange({ ...base, distanceM: 10000 })
  const running = plan.days.filter((day) => day.km > 0)
  return {
    safe, weekly, pain, plan, race, running,
    stage: pain.care?.stage ?? (pain.status === 'stop' ? 'stop' : 'none'),
    text: [words(safe), words(weekly), words(pain), plan.note, ...running.map((day) => day.note)].join(' | '),
    hard: weekly.kind === 'test_effort' || running.some((day) => day.kind === 'quality'),
    long: running.some((day) => day.kind === 'long'),
  }
}

/** One runner for every combination. `label` says which, for the message of a failed check. */
function* combinations() {
  let id = 0
  for (const [history, make] of Object.entries(HISTORIES)) {
    const runs = make()
    for (const level of LEVELS) {
      for (const area of PLACES) {
        for (const age of AGES) {
          for (const after of AFTER) {
            if (after !== 'nothing' && age < 3) continue
            const first = { id: `c${++id}`, at: ago(age), pain: level, area, side: area && area !== 'back' ? 'left' : null }
            const second = after === 'no pain' ? { id: `c${++id}`, at: ago(age - 1), pain: 0, area: null } : after === 'again' ? { ...first, id: `c${++id}`, at: ago(age - 2) } : null
            for (const pastInjuries of [[], area && area !== 'other' ? [area] : ['hip']]) {
              for (const plannedKm of PLANS) {
                yield {
                  label: `${history}, pain ${level} in ${area} ${age} days ago, then ${after}, past ${pastInjuries}, plan ${plannedKm}`,
                  history, level, area, age, after, plannedKm,
                  input: { runs, checkIns: second ? [first, second] : [first], profile: { pastInjuries }, plannedKm },
                }
              }
            }
          }
        }
      }
    }
  }
}

const all = [...combinations()].map((item) => ({ ...item, ...read(item.input) }))
const each = (check, list = all) => {
  for (const item of list) {
    try {
      check(item)
    } catch (error) {
      error.message = `${item.label}: ${error.message}\n${item.text}`
      throw error
    }
  }
}

// What an answer says about running at all, read from its fields and never from its words.
const forbids = {
  safe: ({ safe }) => safe.rest === true,
  plan: ({ running }) => running.length === 0,
  weekly: ({ weekly }) => weekly.kind === 'see_physio' || weekly.kind === 'medical_stop' || /^Do not run/.test(weekly.headline),
  pain: ({ pain }) => /do not run/i.test(pain.detail) && !/If it has not gone, do not run/.test(pain.detail),
}
// Words that tell somebody to go and run. None of them may stand in a set of answers that also says not to.
const GO = /short and easy|keep it easy|easy run|Easy enough|well under|sensible limit|is short for you|fits:|strong (?:5 km|mile)|faster stretches|nothing in your data asks for a change|Keep doing what you are doing/i

describe('every combination of pain, place, age, history and plan', () => {
  test('there are thousands of them, and every stage of care comes up', () => {
    assert.ok(all.length > 15000, String(all.length))
    for (const stage of STAGES) assert.ok(all.filter((item) => item.stage === stage).length > 300, stage)
    assert.ok(new Set(all.map((item) => item.text)).size > 1500)
  })

  test('when one answer says not to run, they all do, and none says how to run', () => {
    each((item) => {
      const said = Object.fromEntries(Object.entries(forbids).map(([name, ask]) => [name, ask(item)]))
      // A plan can be empty for a second reason, pain that waits for a first run after a break. That is `wait`.
      if (item.safe.wait && !item.safe.rest) {
        assert.equal(item.running.length, 0)
        assert.match(item.safe.headline, /Start short once it has gone\.$/)
        assert.match(item.weekly.headline, /^Start short once the pain has gone\.$/)
        return
      }
      assert.equal(new Set(Object.values(said)).size, 1, JSON.stringify(said))
      assert.equal(said.safe, item.stage === 'rest')
      if (said.safe) assert.doesNotMatch(item.text, GO)
    })
  })

  test('each stage means the same thing on Today, in the week and in the plan', () => {
    each((item) => {
      const { stage, safe, weekly, running, long, hard, text } = item
      if (stage === 'rest') {
        assert.match(safe.headline, /^Do not run/)
        assert.equal(safe.planned === null || !/fits|inside|short for you/.test(safe.headline), true)
      }
      if (stage === 'short') {
        assert.ok(!long && !hard)
        assert.ok(running.every((day) => day.kind === 'easy'))
        if (safe.status === 'ok') {
          assert.match(safe.headline, /short/)
          // "Short" is one size everywhere: no planned run is longer than what Today would call short.
          for (const day of running) assert.ok(day.km <= safe.longestKm * 0.6 + 1e-9, `${day.km} of ${safe.longestKm}`)
          assert.equal(weekly.headline, 'Keep every run short and easy this week.')
        }
        assert.doesNotMatch(text, /sensible limit|nothing in your data|Keep doing what you are doing/)
      }
      if (stage === 'easy') {
        assert.ok(!long && !hard)
        assert.doesNotMatch(text, /sensible limit|nothing in your data|Keep doing what you are doing|well under/)
        if (safe.status === 'ok') assert.match(safe.headline, /easy/)
      }
      if (stage === 'no_hard') {
        assert.ok(!hard)
        assert.doesNotMatch(text, /nothing in your data asks for a change/)
        if (weekly.kind === 'keep_going') assert.match(weekly.detail, /Leave hard efforts for later\.$/)
      }
    })
  })

  test('pain that stopped a run, or that should be seen, never gets "short and easy" while it says not to run', () => {
    each((item) => {
      if (item.pain.status !== 'see_physio') return
      assert.equal(item.stage, 'rest')
      assert.doesNotMatch(item.text, GO)
      assert.match(item.pain.detail, /Until then, do not run\. If the pain has gone, check in without pain\.$|came shortly before/)
    })
  })

  test('sore says the same sentence in every answer', () => {
    each((item) => {
      if (item.stage !== 'rest' || item.pain.care.level !== 2) return
      assert.equal(item.safe.headline, 'Do not run until it has settled.')
      assert.equal(item.weekly.headline, 'Do not run until it has settled.')
      assert.match(item.pain.detail, /Do not run until it has settled\./)
      assert.match(item.plan.note, /^No runs planned\. Do not run until the pain has settled\./)
    })
  })

  test('no hard effort within three weeks of any pain, in heat, or on the way back from a break', () => {
    each((item) => {
      const cool = item.history === 'hard'
      if (item.age <= 21 || !cool) assert.equal(item.hard, false)
    })
    // And the same runner without pain is offered one, so the checks above are not empty.
    assert.equal(read({ runs: HISTORIES.hard(), checkIns: [], profile: {} }).hard, true)
    for (const history of ['hardHot', 'hardHeatWave', 'back', 'backLately', 'away', 'gone', 'steady']) {
      assert.equal(read({ runs: HISTORIES[history](), checkIns: [], profile: {} }).hard, false, history)
    }
  })

  test('a recording that is too fast to place sets no limit, is no hard run, and is never a reason to run', () => {
    const WHY = 'we have too few of your runs to tell whether one this fast was on foot'
    const quiet = (history) => read({ runs: HISTORIES[history](), checkIns: [], profile: {} })
    // Without pain: the limit comes from the slow runs, the answer says what was left out, and nothing is hard.
    const beside = quiet('heldBack')
    assert.equal(beside.safe.limitKm, 8.8)
    assert.match(beside.safe.detail, new RegExp(` We left out your 20\\.0 km recording from 29 Jun, because ${WHY}\\.`))
    assert.equal(beside.hard, false)
    assert.ok(beside.running.every((day) => day.km <= 8.8))
    const alone = quiet('heldBackOnly')
    assert.deepEqual([alone.safe.status, alone.safe.limitKm], ['needs_input', null])
    assert.match(alone.safe.detail, new RegExp(`because ${WHY}\\.$`))
    assert.equal(alone.hard, false)
    assert.equal(alone.race.status, 'needs_input')
    // With pain, in every combination: never a number from that recording, in any answer.
    each((item) => {
      if (item.plannedKm === null) assert.doesNotMatch(`${item.safe.headline} ${item.weekly.headline} ${item.plan.note}`, /\b(?:2[0-9]|1[1-9])(?:\.\d)? km/)
      assert.ok(item.running.every((day) => day.km <= 8.8), 'a planned run past the limit of the slow runs')
      assert.equal(item.hard, false)
      if (item.history === 'heldBackOnly') assert.equal(item.safe.limitKm, null)
      else assert.equal(item.safe.limitKm, 8.8)
      // The sentence about the recording stays beside "do not run": it explains a missing number and asks for nothing.
      if (item.stage === 'rest' && item.history === 'heldBack') assert.match(item.safe.detail, /^You reported .* Do not run until .* We left out your 20\.0 km recording/)
    }, all.filter((item) => item.history.startsWith('heldBack')))
  })

  test('a past injury in the same place is said whenever that pain still asks for care, and never otherwise', () => {
    each((item) => {
      if (item.safe.status !== 'ok') return
      const same = item.input.profile.pastInjuries[0] === item.area && item.stage !== 'none'
      assert.equal(/is where you told us about a past injury/.test(item.safe.caveat), same)
    })
  })

  test('a typed distance is never called fine while pain asks for rest, and a race distance gets no race note then', () => {
    each((item) => {
      if (item.plannedKm === null || item.safe.status !== 'ok') return
      if (item.stage === 'rest') assert.doesNotMatch(item.safe.headline, /km/)
      if (['rest', 'short', 'easy'].includes(item.stage)) assert.equal(item.safe.planned.note, undefined)
    })
  })

  test('nothing is a diagnosis, a promise, or surer than one study', () => {
    each((item) => {
      assert.doesNotMatch(item.text, /niggle|injur(?:y|ed) (?:is|was) caused|you have (?:a|an) (?!heart)|will not get hurt|is safe\b|safe to run|proves\b|!/)
      if (/more injuries/.test(item.text)) assert.match(item.text, /was linked with more injuries in one large study/)
    })
  })
})

describe('time alone, and a check-in without pain', () => {
  const runs = HISTORIES.hard()
  const stageAt = (checkIns) => read({ runs, checkIns, profile: {} })
  const pain = (level, age) => ({ id: `p${level}-${age}`, at: ago(age), pain: level, area: 'knee', side: 'left' })
  const index = (item) => STAGES.indexOf(item.stage)

  test('time relaxes the advice one step at a time, never from no runs to carry on in a day', () => {
    for (const level of LEVELS) {
      let before = stageAt([pain(level, 0)])
      const seen = [before.stage]
      for (let age = 0.5; age <= 40; age += 0.5) {
        const now = stageAt([pain(level, age)])
        const step = index(now) - index(before)
        assert.ok(step === 0 || step === 1, `pain ${level}: ${before.stage} to ${now.stage} at ${age} days`)
        // The plan follows: runs come back short, then easy, then with a long run, and hard efforts last of all.
        if (before.running.length === 0) assert.ok(!now.long && !now.hard, `pain ${level} at ${age} days`)
        if (!before.long) assert.ok(!now.hard, `pain ${level} at ${age} days`)
        if (now.stage !== before.stage) seen.push(now.stage)
        before = now
      }
      assert.deepEqual(seen, level === 1 ? STAGES.slice(1) : STAGES, `pain ${level}`)
      assert.equal(before.hard, true)
    }
  })

  test('the days on which it moves on are the ones written in docs/ARCHITECTURE.md', () => {
    const days = (level) => {
      const out = {}
      for (let age = 0; age <= 40; age += 0.25) out[stageAt([pain(level, age)]).stage] ??= age
      return out
    }
    assert.deepEqual(days(1), { short: 0, easy: 7.25, no_hard: 14.25, none: 21.25 })
    assert.deepEqual(days(2), { rest: 0, short: 7.25, easy: 14.25, no_hard: 21.25, none: 28.25 })
    assert.deepEqual(days(3), { rest: 0, short: 14.25, easy: 21.25, no_hard: 28.25, none: 35.25 })
  })

  test('a check-in without pain moves it on by one step at once, and only one', () => {
    for (const level of LEVELS) {
      for (let age = 1; age <= 34; age += 1) {
        const alone = stageAt([pain(level, age)])
        const settled = stageAt([pain(level, age), { id: 'free', at: ago(age - 0.5), pain: 0, area: null }])
        const step = index(settled) - index(alone)
        if (level === 1) assert.equal(settled.stage, age <= 21 ? 'no_hard' : 'none', `${age} days`)
        else assert.ok(alone.stage === 'none' || alone.stage === 'no_hard' ? step === 0 : step === 1, `pain ${level} at ${age} days: ${alone.stage} to ${settled.stage}`)
        // Hard efforts wait their three weeks whatever a check-in says.
        if (age <= 21) assert.equal(settled.hard, false)
        // A check-in without pain from before the pain changes nothing.
        assert.equal(stageAt([pain(level, age), { id: 'old', at: ago(age + 1), pain: 0, area: null }]).stage, alone.stage)
      }
    }
  })

  test('pain again starts the count again, and the most careful advice of two pains is the one given', () => {
    assert.equal(stageAt([pain(2, 20), pain(2, 1)]).stage, 'rest')
    assert.equal(stageAt([pain(3, 20), { ...pain(1, 2), area: 'hip' }]).stage, 'short')
    assert.equal(stageAt([pain(3, 10), { ...pain(1, 2), area: 'hip' }]).pain.area, 'knee')
    assert.equal(stageAt([pain(1, 30), pain(1, 16)]).stage, 'no_hard')
  })
})

describe('the sample runner', () => {
  test('does not contradict itself, on any day of its week', async () => {
    const { buildDemoRunner } = await import('../../shared/demo.js')
    for (let day = 0; day < 10; day += 1) {
      const nowIso = new Date(Date.parse('2026-12-30T10:00:00.000Z') + day * 86_400_000).toISOString()
      const demo = buildDemoRunner(nowIso)
      const input = { runs: demo.runs, checkIns: demo.checkIns, profile: demo.profile, nowIso }
      const [safe, weekly, pain, plan] = [safeDistance(input), weeklyAction(input), painPattern(input), simplePlan(input)]
      const text = [words(safe), words(weekly), words(pain), plan.note].join(' | ')
      assert.equal(pain.status, 'watch', text)
      assert.equal(pain.care.stage, 'no_hard', text)
      assert.match(pain.detail, /^You reported a little left calf pain 17 days ago\. Leave hard efforts for later, and check in after each run\./)
      assert.doesNotMatch(text, /nothing in your data asks for a change|strong 5 km|faster stretches/)
      assert.ok(plan.days.every((item) => item.kind !== 'quality'))
      assert.match(safe.caveat, /^Your calf is where you told us about a past injury\./)
    }
  })
})
