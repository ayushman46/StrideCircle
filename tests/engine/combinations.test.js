// Every answer a runner can read at once, for every combination of pain, place, age, history and plan we could think
// of. No two of them may contradict each other, and none may allow running where another forbids it.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { STAGES } from '../../shared/engine/pain.js'
import { ago, effort, makeRun, NOW, seeded, weather } from './helpers.js'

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
// And two check-ins without pain that settle less than they seem to: one made the same day, and one about an older run.
const AFTER = ['nothing', 'no pain', 'again', 'no pain the same day', 'no pain about an older run']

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
            // The older run: the first one after the pain when two or more came after it, or else the one before the newest.
            // The check-in about it is kept under the start of that run, as the server keeps it (`checkInTime`).
            const since = runs.filter((r) => r.startAt > first.at).sort((a, b) => (a.startAt < b.startAt ? -1 : 1))
            const older = since.length > 1 ? since[0] : [...runs].sort((a, b) => (a.startAt < b.startAt ? 1 : -1))[1]
            if (after === 'no pain about an older run' && !older) continue
            const second = after === 'no pain' ? { id: `c${++id}`, at: ago(age - 1), pain: 0, area: null }
              : after === 'again' ? { ...first, id: `c${++id}`, at: ago(age - 2) }
                : after === 'no pain the same day' ? { id: `c${++id}`, at: ago(age, 3_600_000), pain: 0, area: null }
                  : after === 'no pain about an older run' ? { id: `c${++id}`, at: older.startAt, runId: older.id, pain: 0, area: null } : null
            for (const pastInjuries of [[], area && area !== 'other' ? [area] : ['hip']]) {
              for (const plannedKm of PLANS) {
                yield {
                  label: `${history}, pain ${level} in ${area} ${age} days ago, then ${after}, past ${pastInjuries}, plan ${plannedKm}`,
                  twin: (other) => `${history}, pain ${level} in ${area} ${age} days ago, then ${other}, past ${pastInjuries}, plan ${plannedKm}`,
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
const GO = /short and easy|keep it easy|easy run|Easy enough|well under|or less\b|sensible limit|is short for you|fits:|strong (?:5 km|mile)|faster stretches|nothing in your data asks for a change|Keep doing what you are doing/i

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
        // The pain card stands beside them. It may not tell the runner to keep runs short while they say to wait.
        assert.match(item.pain.detail, /Wait until it has gone\. Then start with short, easy runs/)
        assert.doesNotMatch(item.pain.detail, /Keep runs short and easy/)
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
          // Without a typed distance the headline names that size, and never "well under" the full limit.
          if (item.plannedKm === null) {
            const [, km] = /Keep today short and easy: ([\d.]+) km or less\.$/.exec(safe.headline) ?? []
            assert.ok(Number(km) > 0 && Number(km) <= safe.longestKm * 0.6 + 1e-9, safe.headline)
            for (const day of running) assert.ok(day.km <= Number(km), `${day.km} km planned, ${km} km on Today`)
          }
          // "Short" is one size everywhere: no planned run is longer than what Today would call short.
          for (const day of running) assert.ok(day.km <= safe.longestKm * 0.6 + 1e-9, `${day.km} of ${safe.longestKm}`)
          assert.equal(weekly.headline, 'Keep every run short and easy this week.')
        }
        assert.doesNotMatch(text, /sensible limit|nothing in your data|Keep doing what you are doing/)
      }
      if (stage === 'easy') {
        assert.ok(!long && !hard)
        assert.doesNotMatch(text, /sensible limit|nothing in your data|Keep doing what you are doing|well under|or less\b/)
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
      assert.match(item.pain.detail, /(?:^|\. )Until then, do not run\. If (?:the pain has gone|it has gone tomorrow), check in without pain\.$|came shortly before/)
      // Pain like this from today is not over today, and the words do not promise that it could be.
      if (item.pain.care.when === 'today') assert.doesNotMatch(item.text, /If the pain has gone, check in|checked in without pain\.(?! Your)/)
      else assert.doesNotMatch(item.text, /tomorrow/)
    })
  })

  test('after pain that stopped a run, a check-in without pain on the same day settles nothing; for sore and a little it does', () => {
    const byLabel = new Map(all.map((item) => [item.label, item]))
    let strict = 0
    each((item) => {
      if (item.after !== 'no pain the same day') return
      const [alone, later] = [byLabel.get(item.twin('nothing')), byLabel.get(item.twin('no pain'))]
      if (item.level === 3) {
        assert.equal(item.stage, alone.stage)
        assert.equal(item.text, alone.text)
        assert.deepEqual(item.plan.days, alone.plan.days)
        strict += later.stage !== alone.stage
      } else {
        assert.equal(item.stage, later.stage)
      }
    })
    assert.ok(strict > 300, String(strict))
  })

  test('a check-in without pain about a run that is not the newest settles nothing, whatever the pain was', () => {
    const byLabel = new Map(all.map((item) => [item.label, item]))
    let strict = 0
    each((item) => {
      if (item.after !== 'no pain about an older run') return
      const [alone, later] = [byLabel.get(item.twin('nothing')), byLabel.get(item.twin('no pain'))]
      assert.equal(item.text, alone.text)
      assert.deepEqual([item.stage, item.plan.days, item.race.caveat, item.race.detail], [alone.stage, alone.plan.days, alone.race.caveat, alone.race.detail])
      strict += later.stage !== alone.stage
    })
    assert.ok(strict > 1000, String(strict))
  })

  test('sore says the same sentence in every answer', () => {
    each((item) => {
      if (item.stage !== 'rest' || item.pain.care.level !== 2) return
      const { ask } = item.pain.care
      if (ask) assert.match(item.safe.headline, /^Do not run yet\. First tell us how (?:your [\w ]+|that pain) is now\.$/)
      else assert.equal(item.safe.headline, 'Do not run until it has settled.')
      assert.equal(item.weekly.headline, item.safe.headline)
      assert.ok(item.safe.detail.startsWith(item.weekly.detail))
      assert.match(item.pain.detail, /Do not run until it has settled\./)
      assert.match(item.plan.note, /^No runs planned\. (?:First tell us how .* is now\. )?Do not run until the pain has settled\./)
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
    assert.match(alone.safe.detail, new RegExp(`because ${WHY}\\. If it was a race, open it and choose “This was a race”\\.$`))
    assert.match(beside.safe.detail, / on foot\. If it was a race, open it and choose “This was a race”\./)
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

  test('a rest day never offers a walk while the advice is not to run, and only a walk without pain while pain asks for care', () => {
    each((item) => {
      const notes = new Set(item.plan.days.filter((day) => day.kind === 'rest').map((day) => day.note))
      notes.delete('You already ran today.')
      if (item.stage === 'rest') assert.deepEqual([...notes], ['Do not run.'])
      else if (item.safe.wait) assert.deepEqual([...notes], ['Do not run until the pain has gone.'])
      else if (item.stage === 'short' || item.stage === 'easy') assert.deepEqual([...notes], ['Rest, or a walk if it does not hurt.'])
      else assert.deepEqual([...notes], ['Rest, or a walk if you feel like it.'])
    })
  })

  test('the race page asks for no run, and calls its range no reason to race, while pain asks for rest or for short or easy runs', () => {
    let ranges = 0
    let asks = 0
    each((item) => {
      const { race, stage } = item
      const careful = ['rest', 'short', 'easy'].includes(stage)
      const told = /^You reported (?:a little )?[\w ]*pain (?:today|yesterday|\d+ days ago)/
      if (race.status === 'ok') {
        assert.equal(/^You reported .*\. This range is what your runs point to\. It does not say that you should race\. /.test(race.caveat), careful)
        if (careful) assert.match(race.caveat, told)
        ranges += careful
      } else {
        assert.equal(/^Run /.test(race.detail), !careful)
        if (careful) assert.match(race.detail, /^You reported .*, so this can wait\. Once you are running as usual again, run /)
        asks += careful
      }
    })
    assert.ok(ranges > 100 && asks > 1000, `${ranges} ranges and ${asks} questions`)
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

  test('time relaxes the advice after a little pain one step at a time, and after any more pain not at all', () => {
    let before = stageAt([pain(1, 0)])
    const seen = [before.stage]
    for (let age = 0.5; age <= 40; age += 0.5) {
      const now = stageAt([pain(1, age)])
      const step = index(now) - index(before)
      assert.ok(step === 0 || step === 1, `${before.stage} to ${now.stage} at ${age} days`)
      if (!before.long) assert.ok(!now.hard, `${age} days`)
      if (now.stage !== before.stage) seen.push(now.stage)
      before = now
      for (const level of [2, 3]) assert.equal(stageAt([pain(level, age)]).stage, 'rest', `pain ${level} at ${age} days`)
    }
    assert.deepEqual(seen, STAGES.slice(1))
    assert.equal(before.hard, true)
  })

  test('the days on which it moves on are the ones written in docs/ARCHITECTURE.md', () => {
    const days = (level) => {
      const out = {}
      for (let age = 0; age <= 40; age += 0.25) out[stageAt([pain(level, age)]).stage] ??= age
      return out
    }
    assert.deepEqual(days(1), { short: 0, easy: 7.25, no_hard: 14.25, none: 21.25 })
    // Sore pain, and pain that stopped a run, wait for an answer and not for a day.
    assert.deepEqual(days(2), { rest: 0 })
    assert.deepEqual(days(3), { rest: 0 })
  })

  test('pain that stopped a run stays at no runs however long ago it was, and every answer asks how it is after two weeks', () => {
    for (const age of [0, 14, 14.5, 21.5, 28.5, 35.5, 90, 400]) {
      const now = stageAt([pain(3, age)])
      assert.equal(now.stage, 'rest', `${age} days`)
      assert.equal(now.running.length, 0)
      assert.ok(now.safe.rest)
      const asks = age > 14
      assert.equal(now.safe.headline, asks ? 'Do not run yet. First tell us how your left knee is now.' : 'Do not run today. Please see a physiotherapist first.')
      assert.equal(now.pain.headline, asks ? 'How is your left knee now?' : 'Please see a physiotherapist about your left knee pain.')
      assert.equal(now.plan.note.includes('First tell us how your left knee is now. If it still hurts, please see a physiotherapist.'), asks)
      for (const text of [now.safe.detail, now.pain.detail]) {
        assert.equal(text.includes('You have not told us since that day that it has gone. '), asks)
        assert.equal(text.includes('If somebody has seen it already, go by what they told you.'), asks)
      }
    }
    // Nobody asks twice: a runner who says that it still hurts is told what to do about it. A check-in about another place is no answer.
    const still = stageAt([pain(3, 40), pain(1, 2)])
    assert.equal(still.stage, 'rest')
    assert.equal(still.safe.headline, 'Do not run today. Please see a physiotherapist first.')
    assert.match(stageAt([pain(3, 40), { ...pain(1, 2), area: 'hip' }]).safe.headline, /^Do not run yet\. First tell us how your left knee is now\.$/)
    assert.match(stageAt([{ ...pain(3, 40), area: null, side: null }]).safe.headline, /^Do not run yet\. First tell us how that pain is now\.$/)
  })

  test('a late answer opens the way back a stage a week, and never in a day', () => {
    for (const age of [20, 29, 60, 400]) {
      const sore = (days) => stageAt([pain(2, age), { id: 'free', at: ago(days), pain: 0, area: null }]).stage
      assert.deepEqual([0, 3, 3.1, 7, 7.1, 14].map(sore), ['short', 'short', 'easy', 'easy', age > 14 ? 'no_hard' : 'easy', 'no_hard'], `sore, ${age} days`)
      if (age > 28) assert.equal(sore(14.1), 'none')
      const after = (days) => stageAt([pain(3, age), { id: 'free', at: ago(days), pain: 0, area: null }])
      assert.deepEqual([0, 7, 7.1, 14].map((days) => after(days).stage), ['short', 'short', 'easy', 'easy'], `${age} days`)
      // Never sooner than the table either: 20 days after the pain it is still the easy week.
      assert.equal(after(14.1).stage, age > 21 ? 'no_hard' : 'easy', `${age} days`)
      if (age > 35) assert.deepEqual([21, 21.1].map((days) => after(days).stage), ['no_hard', 'none'], `${age} days`)
    }
  })

  test('an early answer leaves the days as they are in the table', () => {
    const from = (level) => {
      const seen = {}
      for (let age = 1; age <= 40; age += 0.25) seen[stageAt([pain(level, age), { id: 'free', at: ago(age - 1), pain: 0, area: null }]).stage] ??= age
      return seen
    }
    assert.deepEqual(from(2), { short: 1, easy: 7.25, no_hard: 14.25, none: 28.25 })
    assert.deepEqual(from(3), { short: 1, easy: 14.25, no_hard: 21.25, none: 35.25 })
  })

  test('a check-in without pain moves it on by one step at once, and only one', () => {
    for (const level of LEVELS) {
      for (let age = 1; age <= 34; age += 1) {
        const alone = stageAt([pain(level, age)])
        const settled = stageAt([pain(level, age), { id: 'free', at: ago(age - 0.5), pain: 0, area: null }])
        if (level === 1) assert.equal(settled.stage, age <= 21 ? 'no_hard' : 'none', `${age} days`)
        else if (level === 3) assert.deepEqual([alone.stage, settled.stage], ['rest', age - 0.5 > 14 && age > 21 ? 'no_hard' : age > 14 ? 'easy' : 'short'], `${age} days`)
        else assert.deepEqual([alone.stage, settled.stage], ['rest', age > 28 ? 'none' : age > 14 ? 'no_hard' : age > 7 ? 'easy' : 'short'], `sore, ${age} days`)
        // Hard efforts wait their three weeks whatever a check-in says.
        if (age <= 21) assert.equal(settled.hard, false)
        // A check-in without pain from before the pain changes nothing.
        assert.equal(stageAt([pain(level, age), { id: 'old', at: ago(age + 1), pain: 0, area: null }]).stage, alone.stage)
      }
    }
  })

  test('sore pain asks how it is after a week of silence, and not while the runner says that it still hurts', () => {
    const headline = (...checkIns) => stageAt(checkIns).safe.headline
    assert.equal(headline(pain(2, 7)), 'Do not run until it has settled.')
    assert.equal(headline(pain(2, 7.1)), 'Do not run yet. First tell us how your left knee is now.')
    assert.equal(headline(pain(2, 9), pain(1, 1)), 'Do not run until it has settled.')
    const { safe, pain: card } = stageAt([pain(2, 9)])
    assert.match(safe.detail, /^You reported left knee pain 9 days ago\. Do not run until it has settled\. Then check in without pain\. If it still hurts, see a physiotherapist\. You have not told us since that day that it has gone\. If somebody has seen it already, go by what they told you\. /)
    assert.equal(card.headline, 'How is your left knee now?')
    // Unlike pain that stopped a run, sore pain can be over the same day.
    assert.equal(stageAt([pain(2, 0.1), { id: 'free', at: ago(0), pain: 0, area: null }]).stage, 'short')
  })

  test('a pattern holds until a check-in without pain: one more report of pain does not take it back', () => {
    const at = (...days) => days.map(([level, age]) => pain(level, age))
    const free = (age) => ({ id: `free-${age}`, at: ago(age), pain: 0, area: null })
    for (const before of [at([1, 30], [1, 27], [1, 24]), at([2, 30], [2, 27], [2, 24]), at([1, 23], [2, 20])]) {
      assert.equal(stageAt(before).stage, 'rest')
      for (const level of LEVELS) for (const age of [0, 1, 5]) assert.equal(stageAt([...before, pain(level, age)]).stage, 'rest')
      assert.equal(stageAt([...before, pain(1, 1)]).pain.status, 'see_physio')
      assert.equal(stageAt([...before, free(2)]).stage, 'short')
    }
    // Three reports with more than 3 weeks between the first and the last never were a pattern.
    assert.equal(stageAt(at([1, 24], [1, 12], [1, 2])).stage, 'short')
  })

  test('the named pain is the newest of those that say the same, and today is too soon whichever is named', () => {
    const { care } = stageAt([pain(1, 9), pain(1, 7), pain(1, 5), pain(1, 2)]).pain
    assert.deepEqual([care.when, care.count], ['2 days ago', 4])
    const both = stageAt([pain(3, 20), { ...pain(3, 0), area: 'hip' }])
    assert.equal(both.pain.care.tooSoon, true)
    const old = stageAt([pain(3, 20), ...[4, 2, 0].map((age) => ({ ...pain(1, age), area: 'hip' }))])
    assert.deepEqual([old.pain.area, old.pain.care.tooSoon, old.pain.care.ask], ['knee', true, false])
  })

  test('a check-in without pain on the day itself is not denied two weeks later', () => {
    const late = stageAt([pain(3, 20), { id: 'free', at: ago(20, 3_600_000), pain: 0, area: null }])
    assert.equal(late.stage, 'rest')
    assert.match(late.safe.detail, /You have not told us since that day that it has gone\./)
  })

  test('for 3,000 invented runners, reporting pain never gives a longer distance than saying nothing, today or later', () => {
    const random = seeded(305)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const report = (age, level) => ({ id: `r${random()}`, at: ago(age), pain: level, area: level ? pick(['knee', 'knee', 'calf', null]) : null, side: pick(['left', 'right', null]) })
    // Steady, or just back from weeks off with runs longer than before: then the plan has a second reason to be careful.
    const backAgain = [1, 3, 5].map((d) => run(d, 10)).concat(every(40, 100, 2.3, (d) => run(d, 8)))
    const far = (checkIns, days, runs) => {
      const input = { runs, checkIns, profile: {}, nowIso: ago(-days) }
      const safe = safeDistance(input)
      const planned = simplePlan(input).days.map((day) => day.km ?? 0)
      return { today: safe.rest || safe.wait ? 0 : (safe.shortKm ?? safe.limitKm ?? Infinity), stage: STAGES.indexOf(painPattern(input).care?.stage ?? 'none'), longest: Math.max(...planned) }
    }
    let changed = 0
    for (let n = 0; n < 3000; n++) {
      const past = Array.from({ length: Math.floor(random() * 7) }, () => report(0.1 + random() * 45, pick([0, 1, 1, 1, 2, 2, 3])))
      const said = [...past, report(0, pick(LEVELS))]
      for (const days of [0, pick([1, 4, 8, 15, 22, 36])]) {
        const history = n % 2 ? runs : backAgain
        const [quiet, told] = [far(past, days, history), far(said, days, history)]
        const where = `runner ${n}, ${days} days on: ${JSON.stringify([quiet, told, said.map((c) => [c.at, c.pain, c.area])])}`
        assert.ok(told.today <= quiet.today && told.stage <= quiet.stage, where)
        assert.ok(told.longest <= quiet.longest + 1e-9, where)
        changed += told.stage < quiet.stage
      }
    }
    assert.ok(changed > 500, String(changed))
  })

  test('pain again starts the count again, and the most careful advice of two pains is the one given', () => {
    assert.equal(stageAt([pain(2, 20), pain(2, 1)]).stage, 'rest')
    assert.equal(stageAt([pain(3, 20), { ...pain(1, 2), area: 'hip' }]).stage, 'rest')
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
