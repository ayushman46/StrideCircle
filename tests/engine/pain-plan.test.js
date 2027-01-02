import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { painPattern, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { ago, effort, makeRun, NOW, seeded } from './helpers.js'

let n = 0
const check = (days, pain, area = 'knee', more = {}) => ({ id: `c${++n}`, at: ago(days), pain, area, side: 'left', ...more })
const pattern = (checkIns, runs = []) => painPattern({ checkIns, runs, nowIso: NOW })

/** Three or four runs a week for `weeks` weeks. */
const regular = ({ weeks = 8, perWeek = 3, distanceM = 8000, first = 2, ...more } = {}) =>
  Array.from({ length: weeks * perWeek }, (_, i) =>
    makeRun({ startAt: ago(first + (i * 7) / perWeek), distanceM, ...more }),
  )

describe('painPattern', () => {
  test('nothing reported', () => {
    for (const checkIns of [[], null, [check(2, 0)], [check(36, 3), check(30, 0)], [check(29, 2), check(25, 0)], [check(22, 1)], [null, {}, { at: 'x', pain: 3 }]]) {
      const answer = pattern(checkIns)
      assert.equal(answer.status, 'none')
      assert.equal(answer.count, 0)
      assert.equal(answer.area, null)
    }
  })
  test('one or two niggles: watch', () => {
    const answer = pattern([check(2, 1), check(9, 1)])
    assert.equal(answer.status, 'watch')
    assert.equal(answer.area, 'knee')
    assert.equal(answer.side, 'left')
    assert.equal(answer.count, 2)
  })
  test('three separate days in the same place', () => {
    assert.equal(pattern([check(2, 1), check(9, 1), check(20, 1)]).status, 'see_physio')
    // Three weeks, counted back from the last report: so the pattern does not come apart as its first day gets older.
    assert.equal(pattern([check(2, 1), check(9, 1), check(22, 1)]).status, 'see_physio')
    assert.equal(pattern([check(2, 1), check(9, 1), check(24, 1)]).status, 'watch')
    assert.equal(pattern([check(2, 1), check(9, 1, 'calf'), check(20, 1, 'hip')]).status, 'watch')
  })
  test('three check-ins on one day are one day', () => {
    assert.equal(pattern([check(2, 1), check(2.01, 1), check(2.02, 1)]).count, 1)
  })
  test('days follow the clock where the runner lives', () => {
    // 19:00 and 21:00 UTC on one day are two different days in a place 3 hours ahead.
    const at = (time) => check(0, 1, 'knee', { at: `2026-06-25T${time}:00Z` })
    const checkIns = [at('19:00'), at('21:30')]
    assert.equal(pattern(checkIns, [makeRun({ utcOffsetMin: 0 })]).count, 1)
    assert.equal(pattern(checkIns, [makeRun({ utcOffsetMin: 180 })]).count, 2)
  })
  test('pain that stopped a run, anywhere, until a check-in without pain', () => {
    assert.equal(pattern([check(13, 3)]).status, 'see_physio')
    assert.equal(pattern([check(15, 3)]).status, 'see_physio')
    assert.equal(pattern([check(15, 3), check(10, 0)]).status, 'watch')
    // Which runs came before it is old news after 5 weeks.
    const runs = [makeRun({ startAt: ago(42) }), makeRun({ startAt: ago(36) })]
    assert.equal(pattern([check(34.9, 3)], runs).runsBefore.length, 1)
    assert.deepEqual([pattern([check(35.1, 3)], runs).status, pattern([check(35.1, 3)], runs).runsBefore], ['see_physio', []])
    const noArea = pattern([check(3, 3, null, { side: null })])
    assert.equal(noArea.status, 'see_physio')
    assert.equal(noArea.area, null)
  })
  test('getting worse over two days', () => {
    assert.equal(pattern([check(8, 1), check(2, 2)]).status, 'see_physio')
    assert.equal(pattern([check(8, 2), check(2, 1)]).status, 'watch')
    assert.equal(pattern([check(8, 2), check(2, 2)]).status, 'watch')
  })
  test('without a body area we never claim it is the same pain, and on three days we do not count on it being another', () => {
    const answer = pattern([check(1, 1, null), check(3, 1, null), check(5, 1, null)])
    assert.equal(answer.status, 'see_physio')
    assert.match(answer.detail, /^You reported pain on 3 days within 3 weeks\./)
    assert.equal(pattern([check(1, 1, null), check(3, 1, null)]).status, 'watch')
  })
  test('both sides', () => {
    assert.equal(pattern([check(2, 1), check(9, 1, 'knee', { side: 'right' })]).side, 'both')
  })
  test('the runs before it started, with their jumps', () => {
    const runs = [
      makeRun({ id: 'base', startAt: ago(25), distanceM: 5000 }),
      makeRun({ id: 'jump', startAt: ago(12), distanceM: 8000 }),
      makeRun({ id: 'after', startAt: ago(4), distanceM: 6000 }),
    ]
    const answer = pattern([check(9, 1), check(2, 1)], runs)
    assert.deepEqual(answer.runsBefore, [
      { runId: 'jump', startAt: runs[1].startAt, utcOffsetMin: 0, distanceM: 8000, longestBeforeM: 5000, jumpPct: 60 },
    ])
    assert.match(answer.detail, /does not prove/)
  })
  test('never names a condition', () => {
    const text = JSON.stringify([pattern([check(2, 3)]), pattern([check(8, 1), check(2, 2)]), pattern([check(2, 1)])])
    assert.doesNotMatch(text, /diagnos|tendin|fractur|strain|syndrome|prevent/i)
  })
})

/** The same runs for somebody whose weeks already hold harder running: every third run is clearly quicker. */
const used = (runs) => runs.map((run, i) => (i % 3 === 1 ? { ...run, timerSec: Math.round(run.timerSec * 0.85), elapsedSec: Math.round(run.elapsedSec * 0.85) } : run))

describe('weeklyAction, in order of importance', () => {
  const kind = (input) => weeklyAction({ profile: {}, checkIns: [], runs: [], nowIso: NOW, ...input }).kind
  const jumpRuns = [...regular({ distanceM: 6000, first: 8 }), makeRun({ startAt: ago(2), distanceM: 9000 })]

  test('each step', () => {
    assert.equal(kind({ checkIns: [check(1, 3)], runs: jumpRuns }), 'see_physio')
    assert.equal(kind({ checkIns: [check(1, 1)], runs: jumpRuns }), 'ease_pain')
    assert.equal(kind({ runs: jumpRuns }), 'recover_from_jump')
    assert.equal(kind({ runs: [makeRun({ startAt: ago(45) })] }), 'start_short')
    assert.equal(kind({}), 'start_short')
    assert.equal(kind({ runs: regular({ perWeek: 2 }) }), 'add_easy_run')
    const goal = { goalDistanceM: 21097.5 }
    const longAgo = [...regular({ distanceM: 6000 }), makeRun({ startAt: ago(12), distanceM: 9000 })]
    assert.equal(kind({ runs: longAgo, profile: goal }), 'stretch_long_run')
    // A strong effort is only for somebody whose weeks already hold harder running.
    assert.equal(kind({ runs: regular() }), 'keep_going')
    assert.equal(kind({ runs: used(regular()) }), 'test_effort')
    assert.equal(kind({ runs: used(regular({ efforts: [effort(5000, 1700)] })) }), 'keep_going')
  })
  test('a fresh effort close to an older best does not ask for another test', () => {
    const old = makeRun({ startAt: ago(60), distanceM: 6000, efforts: [effort(5000, 1500)] })
    assert.equal(kind({ runs: [...used(regular({ efforts: [effort(5000, 1550)] })), old] }), 'keep_going')
    assert.equal(kind({ runs: [...used(regular({ efforts: [effort(5000, 1700)] })), old] }), 'test_effort')
  })
  test('a niggle that has cleared is not still pain', () => {
    const runs = regular({ efforts: [effort(5000, 1700)] })
    assert.equal(kind({ runs, checkIns: [check(5, 1), check(1, 0, null)] }), 'keep_going')
    assert.equal(kind({ runs, checkIns: [check(5, 2), check(1, 0, null)] }), 'ease_pain')
  })
  test('a longer run is never suggested past the limit', () => {
    const runs = [...regular({ distanceM: 6000 }), makeRun({ startAt: ago(12), distanceM: 9000 })]
    const action = weeklyAction({ runs, profile: { goalDistanceM: 42195 }, checkIns: [], nowIso: NOW })
    assert.match(action.headline, /up to 9\.9 km/)
  })
})

describe('simplePlan', () => {
  const plan = (input) => simplePlan({ profile: {}, checkIns: [], runs: [], nowIso: NOW, ...input })
  const running = (p) => p.days.filter((d) => d.kind !== 'rest')

  test('seven days in a row from today', () => {
    const { days } = plan({ runs: regular() })
    assert.deepEqual(days.map((d) => d.dateIso), [
      '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05', '2026-07-06',
    ])
  })
  test('follows how often the runner already runs, between 2 and 5', () => {
    assert.equal(running(plan({ runs: regular({ perWeek: 1 }) })).length, 2)
    assert.equal(running(plan({ runs: regular({ perWeek: 3 }) })).length, 3)
    assert.equal(running(plan({ runs: regular({ perWeek: 4 }) })).length, 4)
    assert.equal(running(plan({ runs: regular({ perWeek: 7 }) })).length, 5)
  })
  test('one long and at most one faster run in a normal week', () => {
    const kinds = plan({ runs: used(regular({ perWeek: 4 })) }).days.map((d) => d.kind)
    assert.equal(kinds.filter((k) => k === 'long').length, 1)
    assert.equal(kinds.filter((k) => k === 'quality').length, 1)
  })
  test('today is a rest day after running today', () => {
    const { days } = plan({ runs: [...regular(), makeRun({ startAt: ago(0.1) })] })
    assert.equal(days[0].kind, 'rest')
    assert.match(days[0].note, /already ran/)
  })
  test('no long or fast run while pain is active', () => {
    for (const checkIns of [[check(1, 1)], [check(6, 2)], [check(6, 2), check(1, 0)], [check(1, 3)]]) {
      const p = plan({ runs: regular({ perWeek: 4 }), checkIns })
      assert.ok(p.days.every((d) => d.kind === 'rest' || d.kind === 'easy'))
      assert.ok(running(p).every((d) => d.km <= 5))
    }
  })
  test('nothing at all when a physiotherapist should look first', () => {
    assert.equal(running(plan({ runs: regular(), checkIns: [check(1, 3)] })).length, 0)
  })
  test('easy week after a jump', () => {
    const p = plan({ runs: [...regular({ distanceM: 6000, first: 8 }), makeRun({ startAt: ago(2), distanceM: 9000 })] })
    assert.ok(running(p).length > 0 && running(p).every((d) => d.kind === 'easy'))
  })
  test('after a break: two short runs', () => {
    const p = plan({ runs: [makeRun({ startAt: ago(60), distanceM: 15000 })] })
    assert.equal(running(p).length, 2)
    assert.ok(running(p).every((d) => d.kind === 'easy' && d.km <= 3))
  })
  test('property: never above the safe limit, whatever the history', () => {
    const random = seeded(5)
    for (let round = 0; round < 300; round++) {
      const runs = Array.from({ length: Math.floor(random() * 25) }, () =>
        makeRun({ startAt: ago(random() * 45), distanceM: 400 + random() * 30000 }),
      )
      const checkIns = random() < 0.4 ? [check(random() * 25, Math.floor(random() * 4))] : []
      const profile = random() < 0.5 ? { goalDistanceM: 42195 } : { declaredLongestKm: 6, declaredLongestAt: ago(3) }
      const input = { runs, checkIns, profile, nowIso: NOW }
      const { limitKm } = safeDistance(input)
      const { days } = simplePlan(input)
      assert.equal(days.length, 7)
      for (const day of days) {
        if (day.kind === 'rest') assert.equal(day.km, null)
        else assert.ok(day.km > 0 && day.km <= (limitKm ?? 3), `${day.km} against ${limitKm}`)
      }
      const painful = checkIns.some((c) => c.pain >= 1 && Date.parse(c.at) >= Date.parse(ago(7)))
      if (painful) assert.ok(days.every((d) => d.kind !== 'long' && d.kind !== 'quality'))
    }
  })
})
