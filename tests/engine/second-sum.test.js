import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { raceRange, safeDistance } from '../../shared/engine/index.js'
import { ago, DAY, effort, inventedRunner, makeRun, NOW, seeded } from './helpers.js'

// Found by working every answer out a second time, on 5,200 invented runners, and comparing.
describe('found by a second, separate sum', () => {
  test('a plan just past 30% is never shown as 30% next to "a big jump"', () => {
    const runs = [makeRun({ startAt: ago(3), distanceM: 10000 })]
    const at = (plannedKm) => safeDistance({ runs, profile: {}, checkIns: [], nowIso: NOW, plannedKm }).planned
    assert.deepEqual(at(13), { km: 13, jumpPct: 30, level: 'over' })
    assert.deepEqual(at(13.02), { km: 13.02, jumpPct: 31, level: 'far_over' })
    assert.deepEqual(at(13.04), { km: 13.04, jumpPct: 31, level: 'far_over' })
  })

  test('a race that shows little is left to find counts for every distance, not only those it can estimate', () => {
    // The half marathon stretch is the best effort for both. The 10 km race was no faster, and is too short to say anything about 50 km.
    const everyday = Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(6 + i * 4), distanceM: 12000, pace: 300 }))
    const long = makeRun({ id: 'long', startAt: ago(20), distanceM: 30000, pace: 290, efforts: [effort(21097.5, 6000)] })
    const raced = makeRun({ id: 'raced', startAt: ago(12), distanceM: 10000, isRace: true, raceDistanceM: 10000, officialTimeSec: 2800 })
    const range = (distanceM) => raceRange({ runs: [...everyday, long, raced], profile: {}, distanceM, nowIso: NOW })
    const marathon = range(42195)
    const fifty = range(50000)
    assert.equal(marathon.basis.runId, 'long')
    assert.equal(fifty.basis.runId, 'long')
    assert.ok(fifty.lowSec > marathon.lowSec, `50 km fast end ${fifty.lowSec} s, marathon ${marathon.lowSec} s`)
    assert.ok(fifty.lowSec / 50 >= marathon.lowSec / 42.195, 'the longer race has the faster pace at the fast end')
    assert.ok(fifty.midSec / 50 >= marathon.midSec / 42.195, 'the longer race has the faster pace in the middle')
    assert.match(marathon.headline, /^Your training points to/)
    assert.match(fifty.headline, /^Your training points to/)
  })
  test('a faster race never makes the most likely time slower', () => {
    const everyday = Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(6 + i * 4), distanceM: 12000, pace: 330 }))
    const hard = makeRun({ id: 'hard', startAt: ago(9), distanceM: 12000, pace: 275, efforts: [effort(10000, 2700)] })
    const mid = (officialTimeSec) => {
      const raced = makeRun({ id: 'raced', startAt: ago(4), isRace: true, raceDistanceM: 5000, officialTimeSec })
      return raceRange({ runs: [...everyday, hard, raced], profile: {}, distanceM: 10000, nowIso: NOW }).midSec
    }
    // Before, the 21:30 race took over from the training run and the middle went from 44:35 to 44:50.
    assert.ok(mid(1290) <= mid(1296), `5 km race in 21:36 gives ${mid(1296)} s, in 21:30 gives ${mid(1290)} s`)
  })
})

describe('a race is the real thing', () => {
  const easy = Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(5 + i * 4), distanceM: 6000, pace: 320, efforts: [effort(5000, 1560)] }))
  const raced = makeRun({ id: 'raced', startAt: ago(3), isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
  const ends = (runs, distanceM = 5000) => {
    const answer = raceRange({ runs, profile: {}, distanceM, nowIso: NOW })
    return { basis: answer.basis.runId, range: [answer.lowSec, answer.midSec, answer.highSec] }
  }

  test('easy runs with room to spare do not move a race estimate, at any distance the race reaches', () => {
    // The same runs without their timed stretches: they still count as runs, so only the efforts differ.
    const untimed = easy.map((run) => ({ ...run, efforts: [] }))
    for (const distanceM of [5000, 10000, 21097.5]) {
      assert.deepEqual(ends([...easy, raced], distanceM), ends([...untimed, raced], distanceM))
      assert.equal(ends([...easy, raced], distanceM).basis, 'raced')
    }
    // Without the race the same runs leave room: the fast end is well before the race's own.
    assert.ok(ends(easy).range[0] < ends([raced]).range[0] - 60)
  })

  test('a training run that was quicker than the race takes over, with no room beyond what it showed', () => {
    const quick = makeRun({ id: 'quick', startAt: ago(2), distanceM: 6000, efforts: [effort(5000, 1470)] })
    const answer = ends([...easy, raced, quick])
    assert.equal(answer.basis, 'quick')
    assert.equal(answer.range[1], 1470)
    assert.ok(answer.range[0] >= Math.floor(1470 * (1 - 0.035)), `fast end ${answer.range[0]} s`)
  })
})

describe('back from a break', () => {
  // Seven runs at about 5:30 a kilometre, 64 days without one, then three short runs at 6:00 to 5:50.
  const rows = [[100, 12, 330], [95, 8, 330], [90, 15, 335], [85, 8, 330], [80, 10, 330], [75, 14, 330], [70, 8, 330], [6, 3, 360], [3, 4, 355], [1, 5, 350]]
  const runs = rows.map(([days, km, pace]) => makeRun({
    startAt: ago(days), distanceM: km * 1000, pace, efforts: [1609.34, 5000, 10000].filter((m) => m <= km * 1000).map((m) => effort(m, Math.round((pace * m) / 1000))),
  }))

  test('the break moves the fast end as far as the middle, not only the middle and the slow end', () => {
    const answer = raceRange({ runs, profile: {}, distanceM: 5000, nowIso: NOW })
    // It was 21:03, 4:13 a kilometre: the fast end of somebody who never stopped running.
    assert.deepEqual([answer.lowSec, answer.midSec, answer.highSec].map((sec) => Math.round(sec)), [1332, 1542, 1778])
    // The same runs without the gap between them: both ends and the middle are earlier, the fast end by the same share as the middle.
    const noBreak = raceRange({ runs: runs.map((run, i) => (i < 7 ? { ...run, startAt: ago(8 + i * 4) } : run)), profile: {}, distanceM: 5000, nowIso: NOW })
    assert.ok(Math.abs(answer.lowSec / noBreak.lowSec - answer.midSec / noBreak.midSec) < 0.01, `${noBreak.lowSec} ${noBreak.midSec}`)
    assert.match(answer.caveat, /We allowed for a break of 64 days/)
  })
})

describe('a race estimate moves the way a runner expects', () => {
  const ENDS = ['lowSec', 'midSec', 'highSec']
  const DISTANCES = [3000, 5000, 8000, 10000, 15000, 21097.5, 30000, 42195, 50000]
  const runners = Array.from({ length: 150 }, (_, n) => inventedRunner(seeded(900 + n)))
  const range = (runner, distanceM, change = {}) => raceRange({ ...runner, ...change, distanceM })
  const recent = (run) => Date.parse(run.startAt) >= Date.parse(NOW) - 89 * DAY && run.timerSec / (run.distanceM / 1000) < 500
  const quicker = (run, by) => ({
    ...run,
    timerSec: Math.round(run.timerSec * by),
    elapsedSec: Math.round(run.elapsedSec * by),
    officialTimeSec: run.officialTimeSec && Math.round(run.officialTimeSec * by),
    efforts: run.efforts.map((e) => ({ ...e, nonstopSec: Math.round(e.nonstopSec * by), watchSec: Math.round(e.watchSec * by) })),
  })

  test('a faster race or training run never gives a slower fast end, middle or slow end', () => {
    let compared = 0
    for (const runner of runners) {
      const picked = runner.runs.filter((run) => recent(run) && (run.isRace || run.efforts.length)).slice(0, 4)
      for (const run of picked) {
        for (const by of [0.995, 0.97]) {
          const runs = runner.runs.map((r) => (r === run ? quicker(run, by) : r))
          for (const distanceM of [5000, 10000, 21097.5, 42195]) {
            const before = range(runner, distanceM)
            const after = range(runner, distanceM, { runs })
            if (before.status !== 'ok') continue
            compared += 1
            for (const end of ENDS) assert.ok(after[end] <= before[end], `${end} ${before[end]} -> ${after[end]} at ${distanceM} m, run ${run.id} x ${by}`)
          }
        }
      }
    }
    assert.ok(compared > 500, `only ${compared} compared`)
  })

  test('a longer race never gets a shorter time or a faster pace, at either end or in the middle', () => {
    let compared = 0
    for (const runner of runners) {
      let shorter = null
      for (const distanceM of DISTANCES) {
        const answer = range(runner, distanceM)
        if (answer.status !== 'ok') {
          shorter = null
          continue
        }
        if (shorter) {
          compared += 1
          for (const end of ENDS) {
            assert.ok(answer[end] >= shorter[end], `${end}: ${shorter.distanceM} m in ${shorter[end]} s, ${distanceM} m in ${answer[end]} s`)
            assert.ok(answer[end] / distanceM >= shorter[end] / shorter.distanceM, `${end} pace: ${shorter.distanceM} m in ${shorter[end]} s, ${distanceM} m in ${answer[end]} s`)
          }
        }
        shorter = answer
      }
    }
    assert.ok(compared > 300, `only ${compared} compared`)
  })

  // A race keeps its age on both sides, a training run only on the slow side. So an old race can open the fast end as far as
  // that race alone would, and no further.
  test('a slower race from longer ago never makes the middle or the slow end faster, nor the fast end faster than its own', () => {
    let compared = 0
    for (const runner of runners) {
      for (const distanceM of [5000, 10000, 21097.5]) {
        const before = range(runner, distanceM, { profile: { ...runner.profile, declaredRace: null } })
        if (before.status !== 'ok') continue
        const { sec, distanceM: basisM, date } = before.basis
        for (const slowerBy of [1, 1.02, 1.1]) {
          const declaredRace = { distanceM: basisM, timeSec: Math.ceil(sec * slowerBy), date: new Date(Date.parse(date) - 3 * DAY).toISOString() }
          if (Date.parse(declaredRace.date) < Date.parse(NOW) - 89 * DAY) continue
          const after = range(runner, distanceM, { profile: { ...runner.profile, declaredRace } })
          compared += 1
          const alone = raceRange({ runs: [], profile: { declaredRace }, distanceM, nowIso: NOW })
          const least = { lowSec: Math.min(before.lowSec, alone.lowSec), midSec: before.midSec, highSec: before.highSec }
          for (const end of ENDS) assert.ok(after[end] >= least[end], `${end} ${before[end]} -> ${after[end]} at ${distanceM} m, race x ${slowerBy}`)
        }
      }
    }
    assert.ok(compared > 300, `only ${compared} compared`)
  })

  test('a slower training effort over the same distance, from an earlier run in the same conditions, changes nothing', () => {
    let compared = 0
    for (const runner of runners) {
      for (const distanceM of [5000, 10000]) {
        const first = range(runner, distanceM)
        const basis = first.status === 'ok' && first.basis.kind === 'effort' && runner.runs.find((run) => run.id === first.basis.runId)
        const earlier = basis && runner.runs.find((run) => recent(run) && !run.isRace && Date.parse(run.startAt) < Date.parse(basis.startAt))
        if (!earlier) continue
        // The earlier run gets the day and the course of the run the estimate rests on, so only the effort differs.
        const alike = { ...earlier, sport: basis.sport, weather: basis.weather, avgHr: basis.avgHr, elevationGainM: basis.elevationGainM && (basis.elevationGainM / basis.distanceM) * earlier.distanceM }
        const withRun = (run) => runner.runs.map((r) => (r === earlier ? run : r))
        const before = range(runner, distanceM, { runs: withRun(alike) })
        if (before.basis?.runId !== basis.id) continue
        for (const slowerBy of [1, 1.03, 1.15]) {
          const added = effort(first.basis.distanceM, Math.ceil(first.basis.sec * slowerBy))
          const after = range(runner, distanceM, { runs: withRun({ ...alike, efforts: [...alike.efforts, added] }) })
          compared += 1
          assert.deepEqual(ENDS.map((end) => after[end]), ENDS.map((end) => before[end]), `at ${distanceM} m, effort x ${slowerBy}`)
        }
      }
    }
    assert.ok(compared > 60, `only ${compared} compared`)
  })
})
