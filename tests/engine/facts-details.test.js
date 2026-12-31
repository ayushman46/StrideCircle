import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildRunFacts } from '../../shared/engine/index.js'
import { fastestWindow } from '../../shared/engine/facts.js'

/** Readings as [sec, metres, heart rate, height]. Pauses as [from, to]. */
const facts = (rows, pauses = null) => buildRunFacts({
  points: rows.map(([t, d = null, hr = null, alt = null]) => ({ t, d, hr, alt })),
  pauses: pauses && pauses.map(([startSec, endSec]) => ({ startSec, endSec })),
})
const km = (result) => {
  const found = result.efforts.find((e) => e.distanceM === 1000)
  return found ? [found.nonstopSec, found.watchSec, found.watchPausedSec] : null
}
const paused = (rows, pauses) => {
  const result = facts(rows, pauses)
  return [result.pausedSec, result.pauseCount]
}

describe('which readings count', () => {
  test('one single distance is a distance, and pauses stay unknown', () => {
    const one = facts([[0, 12.36], [60]])
    assert.deepEqual([one.distanceM, one.elapsedSec, one.timerSec, one.pausedSec, one.pauseCount, one.efforts, one.splits], [12.4, 60, 60, null, null, [], []])
    assert.deepEqual(paused([[0, 12], [60]], []), [0, 0])
    assert.deepEqual(paused([[0], [60]], [[10, 30]]), [20, 1])
  })

  test('the clock starts at zero when the first distance comes late, unless that would be faster than running', () => {
    assert.deepEqual(km(facts([[10, 50], [200, 1000]])), [200, 200, 0])
    assert.deepEqual(km(facts([[10, 80], [150, 1000]])), [150, 150, 0])
    const jump = facts([[10, 81], [150, 1000]])
    // Metres that came faster than running are not in the length of the run either.
    assert.deepEqual([km(jump), jump.distanceM, jump.splits.map((s) => s.sec)], [null, 919, []])
    assert.deepEqual([facts([[10, 50], [200, 1000]]).splits[0].sec, facts([[20, 0], [220, 1000]]).pausedSec], [200, 20])
  })

  test('times before the start and impossible values are ignored', () => {
    const run = facts([[-10, 0, 200], [0, 0, 100], [20, 60, 100]])
    assert.deepEqual([run.distanceM, run.elapsedSec, run.maxHr], [60, 20, 100])
    assert.equal(facts([[10, -5], [20]]).distanceM, 0)
    assert.equal(facts([[10, -5], [20]]).pausedSec, null)
    const rates = (...values) => {
      const { avgHr, maxHr } = facts(values.map((hr, i) => [i * 10, i * 30, hr]))
      return [avgHr, maxHr]
    }
    assert.deepEqual([rates(30, 30), rates(240, 240), rates(29, 100, 100), rates(241, 100, 100), rates(29, 241)], [[30, 30], [240, 240], [100, 100], [100, 100], [null, null]])
  })

  test('readings of the same second keep the furthest distance and the latest other values', () => {
    const last = (...rows) => {
      const run = facts([[0, 0, 100, 10], ...rows.map((row) => [20, ...row])])
      return [run.distanceM, run.maxHr, run.elevationGainM]
    }
    assert.deepEqual(last([60, 120, 10], [50, 110, 40]), [60, 110, 30])
    assert.deepEqual(last([60, 120, 40], [70, null, null]), [70, 120, 30])
    assert.deepEqual(last([60, 120, 40], [null, 125, 50]), [60, 125, 40])
    assert.deepEqual(last([null, null, null], [60, 120, 40]), [60, 120, 30])
  })

  test('clocks and distance are rounded, not cut', () => {
    const run = facts([[0, 0], [100, 500], [110.6, 500], [211.2, 1000.06]])
    assert.deepEqual([run.elapsedSec, run.pausedSec, run.timerSec, run.distanceM], [211, 11, 200, 1000.1])
    assert.deepEqual(km(facts([[0, 0], [200.6, 1000]])), [201, 201, 0])
    assert.deepEqual(km(facts([[0, 0], [100.6, 500], [120.2, 500], [220.2, 1000]])), [null, 201, 20])
  })

  test('wrong distances leave no trace', () => {
    const clean = Array.from({ length: 61 }, (_, i) => [i * 10, i * 40])
    const wrong = { 4: 5000, 5: 5100, 20: 3, 21: 2, 22: 1, 40: 1601, 41: 100, 58: 9000 }
    const spoilt = clean.flatMap((row, i) => (wrong[i] ? [row, [i * 10 + 5, wrong[i]]] : [row]))
    const same = clean.flatMap((row, i) => (wrong[i] ? [row, [i * 10 + 5, i === 40 ? 1601 : null]] : [row]))
    assert.deepEqual(facts(spoilt), facts(same))
    assert.equal(facts(spoilt).pausedSec, 0)
  })

  test('of two readings that disagree the earlier one is kept, and standing readings all count', () => {
    assert.deepEqual(km(facts([[0, 0], [100, 500], [200, 400], [350, 1500]], [])), [225, 225, 0])
    assert.deepEqual(paused([[0, 0], [100, 500], [200, 500], [300, 1000], [310, 900]]), [100, 1])
    const first = facts([[0, 900], [100, 400], [200, 700], [300, 1000]])
    assert.deepEqual([first.pausedSec, km(first)], [0, [300, 300, 0]])
  })
})

describe('pauses', () => {
  const rows = [[0, 0], [100, 300]]
  test('from the watch: joined when they touch, cut to the run, and never empty', () => {
    assert.deepEqual(paused(rows, [[10, 20], [20, 30]]), [20, 1])
    assert.deepEqual(paused(rows, [[10, 20], [21, 30]]), [19, 2])
    assert.deepEqual(paused(rows, [[-10, 20], [50, 50], [90, null]]), [30, 2])
    assert.deepEqual(paused(rows, [[10, 40], [20, 30]]), [30, 1])
  })

  test('without the watch: slower than half a metre a second for 10 seconds', () => {
    assert.deepEqual(paused([[0, 0], [100, 50], [200, 350]]), [0, 0])
    assert.deepEqual(paused([[0, 0], [100, 49], [200, 350]]), [100, 1])
    assert.deepEqual(paused([[0, 0], [20, 0], [120, 300]]), [20, 1])
  })

  test('a blip of 3 seconds and 3 metres while standing is noise, more than that is moving', () => {
    const blip = (sec, metres) => paused([[0, 0], [100, 300], [120, 300], [120 + sec, 300 + metres], [140 + sec, 300 + metres], [240 + sec, 700]])
    assert.deepEqual([blip(3, 3), blip(4, 3), blip(3, 4)], [[43, 1], [40, 2], [40, 2]])
    assert.deepEqual(paused([[0, 0], [100, 300], [120, 300], [122, 302], [142, 302], [144, 304], [164, 304], [264, 700]]), [64, 1])
  })
})

describe('best efforts around pauses and GPS errors', () => {
  test('metres drifted during one pause count up to 20', () => {
    assert.deepEqual(km(facts([[0, 0], [98, 490], [108, 500], [118, 510], [216, 1000]], [[98, 118]])), [null, 196, 20])
    const more = facts([[0, 0], [98, 490], [108, 500], [118, 511], [216, 1001]], [[98, 118]])
    assert.deepEqual([km(more), more.distanceM], [null, 990])
    // Each pause has its own 20 metres.
    assert.deepEqual(km(facts([[0, 0], [98, 490], [118, 505], [213, 980], [233, 995], [234, 1000]], [[98, 118], [213, 233]])), [null, 194, 40])
  })

  test('8 m/s is the fastest that counts as running', () => {
    assert.deepEqual(km(facts([[0, 0], [125, 1000]])), [125, 125, 0])
    assert.equal(km(facts([[0, 0], [124, 1000]])), null)
  })

  test('a distance that arrives in steps is spread over the time since the last step, and no further', () => {
    assert.deepEqual(km(facts([[0, 0], [100, 500], [103, 500], [106, 500], [107, 535], [200, 1000]], [])), [200, 200, 0])
    assert.deepEqual(km(facts([[0, 0], [100, 500], [105, 500], [115, 590], [200, 1000]], [])), [200, 200, 0])
    assert.equal(km(facts([[0, 0], [100, 500], [105, 500], [106, 530], [107, 560], [200, 1000]], [])), null)
    assert.equal(km(facts([[0, 0], [100, 500], [104, 500], [124, 500], [125, 530], [225, 1000]], [[104, 124]])), null)
  })

  test('the metres in a gap belong to the moving part of it', () => {
    const run = facts([[0, 0], [100, 500], [300, 1000], [450, 1750]], [[150, 250]])
    assert.deepEqual(km(run), [200, 200, 0])
    assert.deepEqual(run.splits, [{ km: 1, sec: 200, pausedSec: 100, avgHr: null }])
    // Drift while standing does not complete an unbroken kilometre.
    assert.deepEqual(km(facts([[0, 0], [100, 500], [110, 500], [120, 510], [318, 1500]], [[100, 120]])), [null, 198, 10])
  })

  test('the fastest stretch wins, wherever it is', () => {
    const legs = (first, second) => km(facts([[0, 0], [first, 1000], [first + 50, 1000], [first + 50 + second, 2000]]))
    assert.deepEqual([legs(200, 250), legs(250, 200)], [[200, 200, 0], [200, 200, 0]])
  })

  test('a pause that gained less than a second is not reported', () => {
    assert.deepEqual(km(facts([[0, 0], [100.2, 500], [200.1, 1000], [260.1, 1000], [360.1, 1500]])), [200, 200, 0])
  })

  test('the time without stopping is never the shorter one, not by a rounded second either', () => {
    // The same kilometre on both clocks, 325.5 s. Added up in two ways it once gave 325 without stopping and 326 on the watch.
    const [nonstop, watch, hidden] = km(facts([[0, 0], [174.7, 0], [210.2, 0], [210.2 + 43.6, 844.9], [579.3, 1844.9]], [[84, 101.6]]))
    assert.deepEqual([nonstop - watch, hidden], [0, 0])
    const [later, shown] = km(facts([[0, 0], [38.3, 0], [224.7, 600.6], [618, 600.6 + 1198.2]]))
    assert.equal(later, shown)
  })

  test('of equally fast windows the one with the least standing is used', () => {
    assert.deepEqual(fastestWindow([0, 500, 1000, 2000], [0, 100, 200, 400], [0, 200, 300, 500], 1000, 0, 3), { sec: 200, wallSec: 200 })
    assert.deepEqual(fastestWindow([0, 1000, 1500, 2000], [0, 200, 300, 400], [0, 200, 400, 500], 1000, 0, 3), { sec: 200, wallSec: 200 })
    assert.deepEqual(fastestWindow([0, 1000, 2000], [0, 0, 200], [0, 50, 250], 1000, 0, 2), { sec: 200, wallSec: 200 })
    assert.equal(fastestWindow([0, 999], [0, 200], [0, 200], 1000, 0, 1), null)
    // Only the asked part is searched.
    assert.deepEqual(fastestWindow([0, 1000, 2000, 3000], [0, 100, 300, 350], [0, 100, 300, 350], 1000, 1, 2), { sec: 200, wallSec: 200 })
  })
})

describe('kilometres', () => {
  test('a kilometre is timed where it ends, between two readings', () => {
    assert.deepEqual(facts([[0, 0], [300, 1500], [500, 2000]]).splits.map((s) => [s.km, s.sec]), [[1, 200], [2, 300]])
    // A count that began before the recording: only what is in the recording was run in it.
    const midCount = facts([[0, 2500], [100, 3000], [300, 4000], [400, 4400]])
    assert.deepEqual([midCount.distanceM, midCount.splits.map((s) => [s.km, s.sec])], [1900, [[1, 200]]])
    assert.deepEqual(facts([[0, 2000], [200, 3000]]).splits.map((s) => [s.km, s.sec]), [[1, 200]])
  })

  test('a pause is counted in the kilometre in which it happened', () => {
    assert.deepEqual(facts([[0, 0], [100, 500], [130, 500], [330, 1500], [350, 1500], [450, 2000]]).splits.map((s) => [s.sec, s.pausedSec]), [[200, 30], [200, 20]])
  })

  test('heart rate goes to the kilometre that holds the middle of the interval', () => {
    const beats = Array.from({ length: 20 }, (_, i) => [10 + i * 20, 50 + i * 100, i < 10 ? 100 : 200])
    assert.deepEqual(facts([[0, 0], ...beats, [400, 2000]]).splits.map((s) => s.avgHr), [105, 200])
  })
})

describe('climb and heart rate', () => {
  const climb = (...heights) => facts(heights.map((alt, i) => [i * 10, i * 30, null, alt])).elevationGainM
  test('a climb counts from 2 metres, from its lowest to its highest point', () => {
    assert.deepEqual([climb(10, 12), climb(10, 11.9), climb(10, 10), climb(10)], [2, 0, 0, null])
    assert.deepEqual([climb(10, 10, 20, 20, 18, 18, 25, 25), climb(10, 10, 20, 20, 18.1, 18.1, 25, 25)], [17, 15])
    assert.deepEqual([climb(10, 10, 5, 5, 9, 9), climb(10, 10, 11, 11, 5, 5, 9, 9), climb(30, 30, 20, 20)], [4, 4, 0])
    assert.equal(climb(10, 10, 12.6, 12.6), 3)
  })
  test('one bad height is ignored, at the start, in the middle, up or down', () => {
    assert.deepEqual([climb(10, 10, 90, 10, 10), climb(50, 50, 0, 50, 50), climb(10, 14, 12, 16, 16)], [0, 0, 6])
  })
  test('heights within 5 seconds are averaged', () => {
    const each = (step, ...heights) => facts(heights.map((alt, i) => [i * step, i * step * 3, null, alt])).elevationGainM
    assert.deepEqual([each(5, 10, 10, 10, 20, 20, 10, 10, 10), each(6, 10, 10, 10, 20, 20, 10, 10, 10)], [7, 10])
  })
  test('the average weighs time, up to 30 seconds for one interval, and leaves pauses out', () => {
    const average = (rows, pauses = []) => facts(rows.map(([t, hr]) => [t, t * 3, hr]), pauses).avgHr
    assert.equal(average([[0, 100], [10, 100], [40, 200]]), 138)
    assert.equal(average([[0, 100], [10, 100], [400, 200]]), 138)
    assert.equal(average([[0, 100], [20, 100], [40, 200], [60, 200]], [[20, 40]]), 150)
    assert.equal(average([[0, 100], [20, 100], [40, 200], [60, 200]], [[30, 40]]), 150)
    assert.equal(average([[0, 100], [20, 100], [50, 180]], [[36, 40]]), 124)
    assert.equal(average([[0, 100], [20, 100], [51, 180]], [[36, 40]]), 100)
    assert.equal(average([[0, 100], [20, 100], [40, 180]], [[40, 50]]), 120)
    assert.equal(average([[0, 100], [20, 100], [40, 180]], [[10, 20]]), 140)
    assert.equal(average([[0, 100], [40, 200], [60, 200]], [[58, 60]]), 170)
    assert.equal(average([[0, 101], [60, 150]], [[10, 50]]), 126)
  })
})
