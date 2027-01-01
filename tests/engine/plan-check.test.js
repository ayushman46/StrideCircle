import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { safeDistance } from '../../shared/engine/index.js'
import { checkPlan, marathonIn, placeRuns } from '../../shared/engine/plan-check.js'
import { DAY, makeRun, seeded } from './helpers.js'

// Invented plans only. A run is [week, place in the week (0 is the first day), distance].
let made = 0
const run = (week, pos, dist, more = {}) => ({ id: `r${++made}`, week, pos, dist, ...more })
const at = (result, week, pos) => result.runs.find((r) => r.week === week && r.pos === pos)

describe('plan check: the rule', () => {
  test('the longest run typed in counts for 30 days, and then drops out like any other run', () => {
    // Day 29 is week 5, the second day. Day 30 is the third.
    const result = checkPlan({ longest: 10, runs: [run(1, 0, 5), run(5, 1, 11), run(5, 2, 11.5)] })
    assert.deepEqual([at(result, 5, 1).day, at(result, 5, 2).day], [29, 30])
    assert.equal(at(result, 5, 1).before, 10, 'day 29: the typed run is 30 days back, and still counts')
    assert.equal(at(result, 5, 1).state, 'within')
    assert.equal(at(result, 5, 2).before, 11, 'day 30: the typed run is 31 days back; the run of the day before is the longest')
    assert.equal(at(result, 5, 2).state, 'within')
    const alone = checkPlan({ longest: 10, runs: [run(1, 0, 5), run(5, 2, 9)] })
    assert.equal(at(alone, 5, 2).before, 5, 'the run of day 0 is exactly 30 days back, and counts')
    assert.equal(at(alone, 5, 2).state, 'past')
    assert.equal(at(alone, 5, 2).pct, 80)
  })

  test('a run of the plan drops out 31 days after it too, and a run with nothing before it is not judged', () => {
    const result = checkPlan({ longest: 10, runs: [run(1, 0, 10), run(5, 3, 30)] })
    assert.equal(at(result, 5, 3).day, 31)
    assert.equal(at(result, 5, 3).state, 'none')
    assert.deepEqual(result.flags, [])
    assert.equal(result.unguided.length, 1)
    assert.equal(at(result, 5, 3).fit, 30, 'and it is not changed: there is no guide to bring it down to')
  })

  test('exactly 10% longer is inside the guide, and a step more is past it', () => {
    const result = checkPlan({ longest: 10, runs: [run(1, 0, 11), run(1, 0, 11.01)] })
    assert.deepEqual(result.runs.map((r) => [r.state, r.guide, r.pct]), [['within', 11, 10], ['past', 11, 11]])
    const small = checkPlan({ longest: 8, runs: [run(1, 0, 8.8), run(1, 0, 8.81), run(1, 0, 8.9)] })
    assert.deepEqual(small.runs.map((r) => r.state), ['within', 'past', 'past'])
  })

  test('miles are checked as miles: 10 miles plus 10% is 11 miles, whatever that is in kilometres', () => {
    const result = checkPlan({ unit: 'mi', longest: 10, runs: [run(1, 0, 11), run(1, 0, 11.1)] })
    assert.deepEqual(result.runs.map((r) => [r.state, r.guide]), [['within', 11], ['past', 11]])
    assert.equal(result.unit, 'mi')
  })

  test('runs of the plan count as done as written, and two runs on one day each count on their own', () => {
    const result = checkPlan({ longest: 10, runs: [run(1, 0, 6), run(1, 0, 7), run(1, 2, 12), run(1, 4, 13)] })
    assert.deepEqual(result.runs.map((r) => [r.dist, r.before, r.state]), [
      [6, 10, 'within'], [7, 10, 'within'], [12, 10, 'past'], [13, 12, 'within'],
    ])
    const sameDay = checkPlan({ longest: 10, runs: [run(1, 0, 12), run(1, 0, 13)] })
    assert.deepEqual(sameDay.runs.map((r) => [r.before, r.state]), [[10, 'past'], [10, 'past']], 'a run does not count for the same day')
  })

  test('what would fit: a flagged run comes down to the guide, and that lowers the guide for the runs after it', () => {
    const result = checkPlan({ longest: 14, runs: [run(1, 6, 18), run(2, 6, 19), run(3, 6, 20.5), run(4, 6, 12)] })
    assert.deepEqual(result.flags.map((r) => r.dist), [18], 'as written, only the first is past the guide')
    assert.deepEqual(result.runs.map((r) => [r.dist, r.fit, r.fitGuide]), [
      [18, 15.4, 15.4], [19, 16.9, 16.9], [20.5, 18.5, 18.5], [12, 12, 20.3],
    ], 'two runs that were inside the guide as written are past it once the first has come down')
    assert.deepEqual(result.fit.changes.map((r) => r.dist), [18, 19, 20.5])
    assert.deepEqual(result.fit.longest, { from: 20.5, to: 18.5 })
    for (const r of result.runs) assert.ok(r.fit <= r.dist, 'no run is made longer')
    assert.equal(result.runs.length, 4, 'and none is added')
  })

  test('a race past the guide is not called a mistake: it is named on its own, and keeps its distance', () => {
    const runs = [run(1, 6, 16), run(2, 6, 17), run(3, 6, 21.1, { race: true }), run(4, 2, 5)]
    const result = checkPlan({ longest: 15, runs })
    assert.deepEqual(result.flags, [])
    assert.deepEqual(result.races.map((r) => [r.kind, r.dist, r.before, r.pct]), [['race', 21.1, 17, 24]])
    assert.equal(at(result, 3, 6).fit, 21.1)
    assert.deepEqual(result.fit.changes, [])
    assert.deepEqual(result.fit.race && [result.fit.race.guide, result.fit.race.over], [18.7, 2.4])
  })

  test('the last run of a plan may be the race: past the guide it is named as the last run, not flagged', () => {
    const result = checkPlan({ longest: 15, runs: [run(1, 6, 16), run(2, 6, 21.1)] })
    assert.deepEqual(result.flags, [])
    assert.deepEqual(result.races.map((r) => r.kind), ['last'])
    const inside = checkPlan({ longest: 15, runs: [run(1, 6, 16), run(2, 6, 17)] })
    assert.deepEqual([inside.flags, inside.races], [[], []])
  })

  test('past a marathon the guide does not judge, in kilometres and in miles', () => {
    const km = checkPlan({ longest: 40, runs: [run(1, 0, 42), run(1, 3, 50), run(2, 0, 60), run(3, 0, 10)] })
    assert.deepEqual(km.runs.map((r) => r.state), ['within', 'beyond', 'beyond', 'within'])
    assert.equal(km.beyond.length, 2)
    assert.equal(at(km, 1, 3).fit, 50, 'and a run it cannot judge is not changed')
    // The longest run plus 10% is under a marathon here, so a 50 km run is compared like any other.
    const jump = checkPlan({ longest: 30, runs: [run(1, 0, 50), run(2, 0, 5)] })
    assert.equal(at(jump, 1, 0).state, 'past')
    const miles = checkPlan({ unit: 'mi', longest: 25, runs: [run(1, 0, 26.2), run(1, 3, 31), run(2, 0, 5)] })
    assert.deepEqual(miles.runs.map((r) => r.state), ['within', 'beyond', 'within'])
    assert.ok(marathonIn('mi') > 26.2 && marathonIn('mi') < 26.3)
  })

  test('a week with no days: the longest run goes last in the week, the others before it in their order', () => {
    const placed = placeRuns([run(3, null, 5), run(3, null, 12), run(3, null, 8), run(4, null, 20)])
    assert.deepEqual(placed.map((r) => [r.dist, r.day, r.placed]), [[5, 0, true], [8, 3, true], [12, 6, true], [20, 13, true]])
    const mixed = placeRuns([run(1, 2, 5), run(1, null, 6), run(2, 0, 7)])
    assert.deepEqual(mixed.map((r) => [r.dist, r.day]), [[5, 2], [6, 3], [7, 7]])
  })

  test('the weeks of the drawing: one for every week, the flagged run when a week has one', () => {
    const result = checkPlan({ longest: 10, runs: [run(1, 2, 12), run(1, 6, 13), run(3, 6, 13.5), run(4, 0, 4)] })
    assert.deepEqual(result.weeks.map(({ week, run: r }) => [week, r?.dist ?? null, r?.state ?? null]), [
      [1, 12, 'past'], [2, null, null], [3, 13.5, 'within'], [4, 4, 'within'],
    ])
  })

  test('no plan and odd numbers give an empty answer, never an error', () => {
    assert.deepEqual(checkPlan().runs, [])
    assert.deepEqual(checkPlan({ runs: [run(1, 0, 0), run(1, 1, NaN)], longest: 10 }).runs, [])
    assert.equal(checkPlan({ runs: [run(1, 0, 5)], longest: null }).runs[0].state, 'none')
  })
})

describe('plan check and Today give one answer', () => {
  test('for 300 invented plans, every day gets the guide that safeDistance gives for the same history', () => {
    const random = seeded(77)
    const start = Date.parse('2026-03-02T00:00:00.000Z')
    const iso = (day) => new Date(start + day * DAY).toISOString()
    let compared = 0
    let held = 0
    for (let n = 0; n < 300; n++) {
      const longest = Math.round((3 + random() * 38) * 100) / 100
      const runs = []
      const weeks = 2 + Math.floor(random() * 9)
      for (let week = 1; week <= weeks; week++) {
        for (let pos = 0; pos < 7; pos++) {
          if (random() < 0.45) runs.push(run(week, pos, Math.round((2 + random() * longest * 1.4) * 100) / 100))
        }
      }
      if (!runs.some((r) => r.week === 1)) runs.unshift(run(1, 0, 5))
      const result = checkPlan({ longest, runs })
      for (const mine of result.runs) {
        const earlier = result.runs.filter((r) => r.day < mine.day)
        const safe = safeDistance({
          runs: earlier.map((r) => makeRun({ distanceM: r.dist * 1000, startAt: iso(r.day) })),
          checkIns: [],
          profile: { declaredLongestKm: longest, declaredLongestAt: iso(-1).slice(0, 10) },
          nowIso: iso(mine.day),
          plannedKm: mine.dist,
        })
        if (mine.state === 'none') {
          assert.equal(safe.limitKm ?? null, null, `plan ${n}, day ${mine.day}: no guide on either side`)
          continue
        }
        compared++
        const where = `plan ${n}, day ${mine.day}, ${mine.dist} km after ${mine.before} km`
        // One thing differs on purpose. Today holds its limit for a week after a new longest run; a plan is only compared.
        if (safe.held) {
          held++
          assert.ok(safe.limitKm < mine.guide && safe.limitKm >= Math.floor(mine.before * 10 + 1e-6) / 10, where)
          continue
        }
        assert.equal(mine.guide, safe.limitKm, where)
        assert.equal(mine.before, safe.longestKm, where)
        assert.equal(mine.pct, safe.planned.jumpPct, where)
        assert.equal(mine.state === 'beyond', Boolean(safe.planned.beyond), where)
        if (mine.state !== 'beyond') assert.equal(mine.state === 'within', safe.planned.level === 'within', where)
      }
    }
    assert.ok(compared > 3000 && held > 300, `${compared} days compared, ${held} held`)
  })
})
