import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { changeAhead, raceWeekOf, weeksToMiss } from '../../shared/engine/plan-ahead.js'
import { checkPlan } from '../../shared/engine/plan-check.js'
import { seeded } from './helpers.js'

// Weeks away, or a race on another day. Every plan is invented.
const LONG = [12, 13, 14, 10, 12, 16, 17, 20, 12, 21.1]
const plan = (long = LONG, more = {}) => ({
  runs: long.flatMap((dist, i) => [
    { id: `${i + 1}a`, week: i + 1, pos: 1, dist: 6 },
    { id: `${i + 1}b`, week: i + 1, pos: 6, dist, race: i === long.length - 1 },
  ]),
  longest: 11, unit: 'km', from: 6, ran: {}, first: 1, last: long.length, ...more,
})
const sources = (answer) => answer.order.map((one) => (one.away ? null : one.was))
const cutOf = (runs) => runs.reduce((sum, run) => sum + run.dist - run.fit, 0)

describe('weeks away', () => {
  it('the longest run from before the plan keeps its age: an old one does not count for the moved weeks', () => {
    const runs = [5, 5, 11, 5, 5].map((dist, i) => ({ id: `w${i + 1}`, week: i + 1, pos: 6, dist, race: i === 4 }))
    const cut = (ago, change) => changeAhead({ runs, longest: 11, ago, unit: 'km', from: 2, first: 1, last: 5 }, change).runs.filter((run) => run.fit < run.dist).map((run) => run.was)
    const change = { kind: 'later', weeks: 1 }
    assert.deepEqual(cut(1, change), [])
    assert.ok(cut(14, change).includes(3))
  })

  it('is what "No runs" says once the weeks are behind', () => {
    const answer = changeAhead(plan(), { kind: 'away', week: 7, weeks: 1 })
    assert.deepEqual([sources(answer), answer.lost], [[6, null, 8, 9, 10], [7]])
    const before = checkPlan(plan()).runs.filter((run) => run.week === 6)
    const fitted = plan().runs.map((run) => ({ ...run, dist: before.find((one) => one.id === run.id)?.fit ?? run.dist }))
    const later = checkPlan(plan(LONG, { runs: fitted, from: 8, ran: { 7: 0 } }))
    assert.deepEqual(answer.runs.filter((run) => run.week > 7).map((run) => [run.id, run.day, run.fit, run.guide]), later.runs.map((run) => [run.id, run.day, run.fit, run.guide]))
  })

  it('two weeks with no run give no distance after them, and the weeks before them stay', () => {
    const answer = changeAhead(plan(), { kind: 'away', week: 7, weeks: 2 })
    assert.equal(answer.back, true)
    assert.deepEqual(answer.runs.map((run) => run.id), ['6a', '6b'])
  })

  it('never takes the race week', () => {
    assert.deepEqual(weeksToMiss(plan().runs, plan()), [6, 7, 8, 9])
    assert.equal(changeAhead(plan(), { kind: 'away', week: 9, weeks: 1 }).fits, true)
    assert.deepEqual(changeAhead(plan(), { kind: 'away', week: 9, weeks: 2 }), { fits: false, why: 'short' })
    assert.deepEqual(changeAhead(plan(), { kind: 'away', week: 5, weeks: 1 }), { fits: false, why: 'short' })
  })
})

describe('a later race', () => {
  it('does a block of weeks twice in its own order, and leaves the way into the race alone', () => {
    const answer = changeAhead(plan(), { kind: 'later', weeks: 2 })
    assert.deepEqual([sources(answer), answer.twice], [[6, 5, 6, 7, 8, 9, 10], [5, 6]])
    assert.deepEqual([answer.runs.at(-1).id, answer.runs.at(-1).week, answer.runs.at(-1).race], ['10b', 12, true])
  })

  it('does not hold one light week until the long runs behind it no longer count', () => {
    // Week 4 is light. Done five times, 14 km from week 3 would be out of the 30 days, and the 15 km after it too far.
    const long = [12, 13, 14, 10, 15, 16, 17, 12, 21.1]
    const answer = changeAhead(plan(long, { from: 4 }), { kind: 'later', weeks: 4 })
    assert.equal(cutOf(answer.runs), 0)
    const held = [4, 4, 4, 4, 4, 5, 6, 7, 8, 9]
    const runs = [...plan(long).runs.filter((run) => run.week < 4), ...held.flatMap((was, i) => plan(long).runs.filter((run) => run.week === was).map((run) => ({ ...run, id: `${run.id}${i}`, week: 4 + i })))]
    assert.ok(cutOf(checkPlan(plan(long, { runs, from: 4 })).runs) > 0)
  })

  it('in the easier weeks the block ends with the week just behind', () => {
    assert.deepEqual(sources(changeAhead(plan(LONG, { from: 10 }), { kind: 'later', weeks: 3 })), [7, 8, 9, 10])
  })

  it('says so when the plan is too short, or another race stands between', () => {
    assert.deepEqual(changeAhead(plan([10, 11, 12, 15], { from: 2 }), { kind: 'later', weeks: 4 }), { fits: false, why: 'few' })
    const two = plan()
    two.runs.find((run) => run.id === '8b').race = true
    for (const kind of ['later', 'earlier']) assert.deepEqual(changeAhead(two, { kind, weeks: 1 }), { fits: false, why: 'others' })
  })
})

describe('a sooner race', () => {
  it('drops the last weeks before the easier ones, and jumps over no step', () => {
    const answer = changeAhead(plan(), { kind: 'earlier', weeks: 2 })
    assert.deepEqual([sources(answer), answer.lost], [[6, 9, 10], [7, 8]])
    assert.deepEqual([answer.runs.at(-1).id, answer.runs.at(-1).week], ['10b', 8])
  })

  it('needs a training week before the race, unless the longest run is behind', () => {
    assert.deepEqual(sources(changeAhead(plan(), { kind: 'earlier', weeks: 3 })), [9, 10])
    assert.deepEqual(changeAhead(plan(), { kind: 'earlier', weeks: 4 }), { fits: false, why: 'short' })
    assert.deepEqual(sources(changeAhead(plan(LONG, { from: 9 }), { kind: 'earlier', weeks: 1 })), [10])
    assert.deepEqual(changeAhead(plan(LONG, { from: 9 }), { kind: 'earlier', weeks: 2 }), { fits: false, why: 'short' })
  })

  it('a race behind the runner cannot move, and nothing is moved by more than four weeks', () => {
    const over = plan()
    over.runs.push({ id: '11a', week: 11, pos: 6, dist: 5 })
    assert.deepEqual(changeAhead({ ...over, from: 11, last: 11 }, { kind: 'later', weeks: 1 }), { fits: false, why: 'behind' })
    for (const weeks of [0, 5, 1.5, null]) assert.equal(changeAhead(plan(), { kind: 'later', weeks }).why, 'range')
  })
})

/** An invented plan: some follow a steady build, some are any numbers at all. */
function anyPlan(random) {
  const pick = (most) => Math.floor(random() * most)
  const steady = random() < 0.6
  const last = 3 + pick(16)
  const runs = []
  const longest = 5 + pick(20)
  let top = longest
  for (let week = 1; week <= last; week++) {
    const days = random() < 0.2 ? null : [...new Set(Array.from({ length: 1 + pick(4) }, () => pick(7)))].sort()
    if (!steady && week < last && random() < 0.1) continue
    const count = days?.length ?? 1 + pick(3)
    if (steady) top = week >= last - 1 ? top * 0.7 : week % 4 ? top * (1 + random() * 0.09) : top
    for (let i = 0; i < count; i++) {
      const dist = steady ? (i === count - 1 ? top * (week % 4 ? 1 : 0.7) : top / 2) : 2 + random() * 40
      runs.push({ id: `${week}.${i}`, week, pos: days ? days[i] : null, dist: Math.round(dist * 100) / 100, race: (week === last && i === count - 1 && random() < 0.8) || (!steady && random() < 0.02) })
    }
  }
  const from = 2 + pick(last - 1)
  const ran = {}
  for (let week = 1; week < from; week++) if (random() < 0.25) ran[week] = random() < 0.4 ? 0 : 2 + pick(20)
  const real = random() < 0.5 ? null : { weeks: {}, before: null, weekday: pick(7), today: (from - 1) * 7 + pick(random() < 0.2 ? 20 : 7) - 1 }
  const unread = random() < 0.3 ? [{ id: 'u', week: 1 + pick(last), pos: null }] : []
  const change = [{ kind: 'away', week: from + pick(4), weeks: 1 + pick(3) }, { kind: 'later', weeks: 1 + pick(4) }, { kind: 'earlier', weeks: 1 + pick(4) }][pick(3)]
  return [{ runs, longest, unit: random() < 0.5 ? 'km' : 'mi', from, ran, first: 1, last, unread, real }, change]
}

describe('thousands of invented plans', () => {
  it('keep the limit, the race, every run and every day', () => {
    const random = seeded(4417)
    const seen = { away: 0, later: 0, earlier: 0, back: 0, no: 0 }
    for (let i = 0; i < 6000; i++) {
      const [given, change] = anyPlan(random)
      const now = checkPlan(given)
      if (now.back || !given.runs.some((run) => run.week >= given.from)) continue
      const answer = changeAhead(given, change)
      const told = `plan ${i} ${JSON.stringify([change, given])}`
      if (!answer.fits) {
        seen.no++
        continue
      }
      seen[answer.back ? 'back' : change.kind]++
      const { runs, order, lost, twice } = answer
      const source = new Map(given.runs.map((run) => [run.id, run]))

      // Nothing is made up and no run is longer than the plan has it. Race distances stay.
      for (const run of runs) {
        const own = source.get(run.source)
        assert.ok(own && run.was === own.week && Boolean(run.race) === Boolean(own.race), told)
        assert.ok(run.fit <= own.dist && (!run.race || run.fit === own.dist), told)
      }
      // No run above the limit is ever shown as fine: counted again with a loop of our own, from the runs as they would be run.
      const behind = Math.max(given.longest, ...given.runs.filter((run) => run.week < given.from).map((run) => given.ran[run.week] ?? run.dist), ...Object.values(given.ran))
      for (const run of runs) {
        // After two weeks with no run that are still ahead, only the runs since then count.
        const since = runs.findLast((one, at) => at > 0 && one.day <= run.day && one.day - runs[at - 1].day >= 14)?.day ?? -Infinity
        const from = (day) => Math.max(0, ...runs.filter((one) => one.day < run.day && one.day >= Math.max(day, run.day - 30)).map((one) => one.fit))
        const ahead = from(since)
        // A run that we could not read can stand in those two weeks. Then they are none.
        const most = since === -Infinity ? Math.max(ahead, behind) : given.unread.length ? Math.max(from(-Infinity), behind) : ahead
        assert.ok(run.fitBefore === null || (run.fitBefore <= most + 1e-9 && run.fitBefore >= ahead - 0.011), told)
        if (run.fitState === 'within' || (run.fitState === 'past' && run.kind === 'run')) assert.ok(run.fit <= run.fitBefore * 1.1 + 1e-9, told)
        if (run.fitState === 'past' && run.kind === 'run') assert.ok(run.fit < run.dist, told)
      }

      // Every run of the weeks ahead is there, or its week is in `lost`. Runs of the weeks done twice are there twice.
      const placed = new Map()
      for (const run of runs) placed.set(run.source, (placed.get(run.source) ?? 0) + 1)
      for (const run of given.runs) {
        const times = (run.week >= given.from && !lost.includes(run.week) ? 1 : 0) + (twice.includes(run.week) ? 1 : 0)
        if (answer.back && run.week >= change.week) assert.equal(placed.get(run.id), undefined, told)
        else assert.equal(placed.get(run.id) ?? 0, times, told)
      }

      // The race, or the last run, moves by whole weeks and nothing of its plan comes after it that came before.
      const race = raceWeekOf(given.runs, given.last)
      const moved = { away: 0, later: change.weeks, earlier: -change.weeks }[change.kind]
      assert.equal(order.find((one) => one.was === race.week && !one.again).week, race.week + moved, told)
      assert.deepEqual(order.map((one) => one.week), order.map((_, at) => given.from + at), told)
      const ends = now.runs.at(-1)
      // A day of this week that has gone by is run today, so only a later one can be compared.
      if (!answer.back && ends.week >= race.week && !(given.real?.today >= ends.day)) {
        const at = runs.at(-1)
        assert.deepEqual([at.source, at.day], [ends.id, ends.day + moved * 7], told)
      }

      // A plan that builds up within the guide still does after the race moved later or sooner, but for the easier weeks at its end.
      if (change.kind === 'earlier' && given.from <= (race.peak ?? 0)) {
        const fitOf = new Map(now.runs.map((run) => [run.id, run.fit]))
        for (const run of runs) if (run.week === run.was && run.kind === 'run') assert.equal(run.fit, fitOf.get(run.source), told)
      }
    }
    for (const [name, count] of Object.entries(seen)) assert.ok(count > 200, `${name}: ${count}`)
  })

  it('a steady build needs no shorter run after the race moved', () => {
    const random = seeded(12)
    for (let i = 0; i < 2000; i++) {
      const last = 6 + Math.floor(random() * 12)
      const start = Math.round(80 + random() * 80) / 10
      let top = start
      const long = Array.from({ length: last }, (_, at) => {
        if (at === last - 1) return 21.1
        if (at >= last - 3) return Math.floor(top * (at === last - 3 ? 8 : 6)) / 10
        if ((at + 1) % 4 === 0) return Math.floor(top * 7) / 10
        top = Math.floor(top * (1.02 + random() * 0.07) * 10) / 10
        return top
      })
      const given = plan(long, { from: 2 + Math.floor(random() * (last - 1)), longest: start })
      for (const kind of ['later', 'earlier']) {
        const answer = changeAhead(given, { kind, weeks: 1 + Math.floor(random() * 4) })
        if (answer.fits) assert.deepEqual(answer.result.fit.changes, [], JSON.stringify([kind, given.from, long, answer.order]))
      }
    }
  })
})
