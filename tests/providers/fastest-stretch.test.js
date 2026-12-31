// "Your fastest 5 km without stopping" is the claim this product stands on. Here the quick calculation is checked
// against a slow one that tries every second as the start and as the end of a stretch (stretch-oracle.js), on
// invented recordings with pauses, halts, gaps in the readings, GPS jumps and single wrong readings.
// Fixed seeds. STRETCH_RECORDINGS=5000 runs the long version.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanPoints, usableTrack } from '../../server/import/index.js'
import { buildRunFacts } from '../../shared/engine/index.js'
import { DISTANCES } from '../../shared/engine/util.js'
import { random } from './fuzz-lib.js'
import { effort } from './helpers.js'
import { asTrack, expectedEffort, expectedTotals, inventRecording, slowestByTenths } from './stretch-oracle.js'

const COUNT = Number(process.env.STRETCH_RECORDINGS ?? 120)
const facts = ({ points, pauses }) => buildRunFacts(usableTrack(cleanPoints(points), pauses))
// The product shows whole seconds, so it may differ from the exact time by the rounding and no more.
const close = (shown, exact) => (exact === null ? shown === null : shown !== null && Math.abs(shown - exact) <= 0.5 + 1e-6)

/** `expected` is the slow answer for each distance, worked out once for a recording. */
function check(recording, expectedAll, style, seed) {
  const run = facts(asTrack(recording, style, random(seed)))
  const name = `seed ${seed}, ${style}, ${recording.watchKnowsPauses ? 'pause marks' : 'no pause marks'}`
  for (const [i, { distanceM, label }] of DISTANCES.entries()) {
    const expected = expectedAll[i]
    const found = effort(run, distanceM) ?? null
    if (!expected || !found) {
      assert.equal(found, expected, `${name}: ${label}`)
      continue
    }
    assert.ok(close(found.nonstopSec, expected.nonstopSec), `${name}: ${label} without stopping is ${expected.nonstopSec}, shown ${found.nonstopSec}`)
    assert.ok(close(found.watchSec, expected.watchSec), `${name}: ${label} on the watch is ${expected.watchSec}, shown ${found.watchSec}`)
    assert.ok(Math.abs(found.watchPausedSec - expected.watchPausedSec) <= 1 + 1e-6, `${name}: ${label} hides ${expected.watchPausedSec} s, shown ${found.watchPausedSec}`)
  }
  return run
}

test('the fastest stretch is the same as the slow calculation finds, whatever the watch wrote', () => {
  let efforts = 0
  let withBreak = 0
  for (let seed = 1; seed <= COUNT; seed += 1) {
    const recording = inventRecording(random(seed))
    const styles = ['every', 'smart', 'wrong', ...(recording.watchKnowsPauses ? ['gaps'] : [])]
    const expected = DISTANCES.map(({ distanceM }) => expectedEffort(distanceM, recording))
    for (const style of styles) {
      const run = check(recording, expected, style, seed)
      efforts += run.efforts.length
      withBreak += run.efforts.filter((item) => item.nonstopSec === null || item.nonstopSec > item.watchSec).length
      if (recording.seconds.some(({ state }) => state === 'jump')) continue
      // Counted second by second. A jump is left out here: its metres stay in the distance, which is reported apart.
      const totals = expectedTotals(recording)
      assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec], [Math.round(totals.distanceM * 10) / 10, totals.elapsedSec, totals.timerSec, totals.pausedSec], `seed ${seed}, ${style}`)
    }
  }
  // The invented recordings must be worth the name: plenty of efforts, and plenty that a stop changed.
  assert.ok(efforts > COUNT * 4 && withBreak > COUNT / 2, `${efforts} efforts, ${withBreak} changed by a stop`)
})

test('the slow calculation agrees with an even slower one that tries every tenth of a second', () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const recording = inventRecording(random(seed))
    for (const distanceM of [1000, 1609.34]) {
      const expected = expectedEffort(distanceM, recording)
      if (!expected) continue
      for (const nonstop of [true, false]) {
        const exact = nonstop ? expected.nonstopSec : expected.watchSec
        const sampled = slowestByTenths(distanceM, recording, { nonstop })
        if (exact === null) assert.equal(sampled, Infinity, `seed ${seed}`)
        // No start a tenth of a second apart is faster, and one of them is within a tenth of the best.
        else assert.ok(sampled >= exact - 1e-6 && sampled <= exact + 0.2, `seed ${seed}: ${exact} against ${sampled}`)
      }
    }
  }
})
