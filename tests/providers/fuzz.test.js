// A few thousand random and damaged inputs through every reader of watch data, with fixed seeds, in a few seconds.
// None may crash a reader, hold it up, or come out as a run that cannot have happened. FUZZ_SCALE=100 runs more.
// The long runs (200,000 inputs a reader) were done by hand with the same library; a seed in a failure message
// brings the input back with READERS[reader](random(seed)).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fuzz, random, whyImpossible } from './fuzz-lib.js'

const SCALE = Number(process.env.FUZZ_SCALE ?? 1)
// [inputs, the fewest runs that must come out: random input that is always refused would test nothing]
const PLAN = { fit: [1200, 250], tcx: [700, 80], coros: [3000, 0], garmin: [1500, 300], polar: [1200, 150], fitbit: [1200, 400] }

for (const [reader, [count, fewest]] of Object.entries(PLAN)) {
  test(`${reader}: ${count * SCALE} random and damaged inputs give no crash, no hold-up and no impossible run`, async () => {
    const made = await fuzz(reader, 20_261_231, count * SCALE)
    assert.ok(made >= fewest * SCALE, `only ${made} runs came out`)
  })
}

test('the check itself knows an impossible run when it sees one', () => {
  const run = {
    startAt: '2026-12-20T06:00:00.000Z', utcOffsetMin: 330, distanceM: 5000, elapsedSec: 1340, timerSec: 1250, pausedSec: 90, pauseCount: 1,
    elevationGainM: 20, avgHr: 150, maxHr: 171, startLat: 13, startLon: 77.6,
    efforts: [{ distanceM: 1000, nonstopSec: 250, watchSec: 250, watchPausedSec: 0 }, { distanceM: 5000, nonstopSec: null, watchSec: 1250, watchPausedSec: 90 }],
    splits: [1, 2, 3, 4, 5].map((km) => ({ km, sec: 250, pausedSec: km === 3 ? 90 : 0, avgHr: 150 })),
  }
  assert.equal(whyImpossible(run), null)
  const wrong = {
    distanceM: -1, elapsedSec: 0, timerSec: 1341, pausedSec: 1340, startAt: '1989-12-31T00:16:40.000Z', utcOffsetMin: 16_667, avgHr: 29, elevationGainM: -1,
    efforts: [{ distanceM: 1000, nonstopSec: 60, watchSec: 60, watchPausedSec: 0 }], splits: [{ km: 1, sec: -5, pausedSec: 0, avgHr: null }],
  }
  for (const [key, value] of Object.entries(wrong)) assert.notEqual(whyImpossible({ ...run, [key]: value }), null, key)
  assert.match(whyImpossible({ ...run, distanceM: 20_000, efforts: [], splits: [] }), /faster than any human/)
  assert.equal(random(7).int(1, 1000), random(7).int(1, 1000), 'the same seed gives the same input')
})
