import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { honestRecords, mergeRuns, raceRange, safeDistance } from '../../shared/engine/index.js'
import { formatClock, formatDuration, formatKm, formatPace } from '../../shared/engine/format.js'
import { recentBreak, recentJumps } from '../../shared/engine/jumps.js'
import {
  credibleRuns, DISTANCES, distanceLabel, floor1, isPossibleTime, localDay, longestBetween, median, num, positive, round1, runId, timerSeconds, toMs,
  usableRuns, wholePct,
} from '../../shared/engine/util.js'
import { ago, DAY, effort, makeRun, NOW } from './helpers.js'

const nowMs = Date.parse(NOW)
const ids = (list) => list.map((item) => item.run.id)

describe('numbers and days', () => {
  test('unknown is never zero', () => {
    for (const value of [null, undefined, '', '  ', 'x', NaN, Infinity, true, []]) assert.equal(num(value), null)
    assert.deepEqual([num('0'), num(' 5 '), num(-1)], [0, 5, -1])
    for (const value of [0, -1, '', null]) assert.equal(positive(value), null)
    assert.equal(positive(0.5), 0.5)
    for (const value of [null, undefined, '', 'x', NaN]) assert.equal(toMs(value), null)
    assert.deepEqual([toMs(0), toMs('1970-01-01')], [0, 0])
  })
  test('the middle value, also of two and of an unsorted list', () => {
    assert.deepEqual([median([5, 1, 100]), median([4, 1]), median([10, 9, 1, 2]), median([null, 3]), median([])], [5, 2.5, 5.5, 3, null])
    const values = [3, 1, 2]
    median(values)
    assert.deepEqual(values, [3, 1, 2])
  })
  test('rounding', () => {
    assert.ok(Object.is(round1(-0.04), 0) && Object.is(wholePct(0.999), 0))
    assert.deepEqual([round1(1.26), floor1(8.8), floor1(8.79)], [1.3, 8.8, 8.7])
    assert.deepEqual([wholePct(1.1), wholePct(1.1004), wholePct(1.106), wholePct(2), wholePct(2.004), wholePct(1.996), wholePct(0.5)], [10, 11, 11, 100, 101, 100, -50])
  })
  test('the day where the runner is', () => {
    const ms = Date.parse('2026-06-30T20:00:00Z')
    assert.deepEqual([localDay(ms), localDay(ms, null), localDay(ms, 239), localDay(ms, 240), localDay(ms, -720)], ['2026-06-30', '2026-06-30', '2026-06-30', '2026-07-01', '2026-06-30'])
    assert.deepEqual([localDay(ms - 10 * 3600_000, -660), localDay(ms - 10 * 3600_000, 840)], ['2026-06-29', '2026-07-01'])
    // No clock is more than 12 hours behind UTC or 14 ahead. Such an offset is a fault in a file, and counts as none.
    assert.deepEqual([localDay(ms, -1201), localDay(ms, 841)], ['2026-06-30', '2026-06-30'])
  })
  test('less than nothing is unknown, and nothing is nothing', () => {
    assert.deepEqual([formatClock, formatPace, formatKm, formatDuration].map((format) => [format(-1), format(0)]), [['unknown', '0:00'], ['unknown', 'unknown'], ['unknown', '0.0 km'], ['unknown', '0 s']])
  })
  test('names and ids', () => {
    assert.deepEqual(DISTANCES.map((item) => item.distanceM), [1000, 1609.34, 5000, 10000, 21097.5, 42195])
    assert.deepEqual([distanceLabel(1609), distanceLabel(21098), distanceLabel(5002), distanceLabel(7250)], ['1 mile', 'Half marathon', '5 km', '7.3 km'])
    assert.deepEqual([runId({ id: 'a', providerRunId: 'b' }), runId({ providerRunId: 'b' }), runId({}), runId(null)], ['a', 'b', null, null])
  })
  test('watch time, or the clock without the stops', () => {
    assert.equal(timerSeconds({ timerSec: 100, elapsedSec: 150 }), 100)
    assert.equal(timerSeconds({ elapsedSec: 150, pausedSec: 50 }), 100)
    assert.equal(timerSeconds({ elapsedSec: 150 }), 150)
    assert.equal(timerSeconds({ elapsedSec: 50, pausedSec: 50 }), null)
    assert.equal(timerSeconds(null), null)
  })
})

describe('recordings no human could run', () => {
  test('stay just below the world records, at every distance', () => {
    // [metres, a little faster than the fastest ever, the world record or slower]
    for (const [distanceM, impossible, record] of [[200, 19, 19.19], [800, 76, 100], [1500, 199, 206], [5000, 715, 755], [10000, 1490, 1571], [42195, 6860, 7235], [100000, 20000, 21936]]) {
      assert.equal(isPossibleTime(distanceM, impossible), false, `${distanceM} in ${impossible}`)
      assert.equal(isPossibleTime(distanceM, record), true, `${distanceM} in ${record}`)
    }
    assert.equal(isPossibleTime(1500, 200), true)
  })
  test('are left out, whole or by their kilometres', () => {
    const usable = (fields) => usableRuns([makeRun(fields)], nowMs).length === 1
    const splits = (fast, slow, sec = 124) => ({ distanceM: (fast + slow) * 1000, splits: [...Array(fast).fill({ sec }), ...Array(slow).fill({ sec: 300 })] })
    assert.deepEqual([usable({ distanceM: 199 }), usable({ distanceM: 200 })], [false, true])
    assert.equal(usable({ timerSec: 600 }), false)
    assert.equal(usable({ timerSec: null, elapsedSec: null }), true)
    assert.deepEqual([usable(splits(1, 9)), usable(splits(1, 10)), usable(splits(1, 4, 125)), usable({ splits: [{ sec: null }, null] })], [false, true, true, true])
    assert.deepEqual([usable({ startAt: null }), usable({ distanceM: null }), usable({ startAt: ago(-0.01) }), usable({ startAt: NOW })], [false, false, false, true])
  })
})

describe('recordings that do not look like this runner', () => {
  const usual = (count, fields = {}) => Array.from({ length: count }, (_, i) => makeRun({ id: `u${i}`, startAt: ago(20 + i), ...fields }))
  const leftOut = (runs) => ids(credibleRuns(runs, nowMs).leftOut)
  const ride = (fields = {}) => makeRun({ id: 'ride', startAt: ago(1), distanceM: 20000, pace: 190, ...fields })

  test('much quicker than usual over 3 km or more is a ride, once we know what is usual', () => {
    assert.deepEqual(leftOut([...usual(4), ride()]), ['ride'])
    assert.deepEqual(leftOut([...usual(6), ride({ pace: 198 })]), [])
    assert.deepEqual(leftOut([...usual(6), ride({ pace: 197.9 })]), ['ride'])
    assert.deepEqual(leftOut([...usual(6), ride({ distanceM: 2999 })]), [])
    assert.deepEqual(leftOut([...usual(6), ride({ distanceM: 3000 })]), ['ride'])
    assert.deepEqual(leftOut([...usual(6), ride({ timerSec: null, elapsedSec: null })]), [])
  })
  test('with fewer than 5 runs nothing is usual yet, so a very fast recording is held back, and is not called a ride', () => {
    const held = (runs) => credibleRuns(runs, nowMs).leftOut.filter((r) => r.isUnsure).map((r) => r.run.id)
    const one = (distanceM, timerSec, more = {}) => makeRun({ id: 'ride', startAt: ago(1), distanceM, timerSec, ...more })
    // Far quicker than the quickest of the few other runs: 20 km at 3:45 a kilometre beside three runs at 6:30.
    assert.deepEqual(held([...usual(3), ride()]), ['ride'])
    assert.deepEqual(held([...usual(3, { pace: 390 }), ride({ pace: 225 })]), ['ride'])
    assert.deepEqual(held([...usual(2, { pace: 390 }), ...usual(1, { pace: 370 }), ride({ pace: 225 })]), [])
    assert.deepEqual(held([...usual(1), ride({ pace: 250, distanceM: 4000 })]), [])
    assert.deepEqual(held([...usual(1, { pace: 420 }), ride({ pace: 250, distanceM: 4000 })]), ['ride'])
    // A first recording that was a walk does not make an ordinary run doubtful: 5:30 a kilometre is nobody's bike ride.
    assert.deepEqual(held([...usual(1, { pace: 600 }), ride({ pace: 330, distanceM: 5000 })]), [])
    // Nothing to compare with: 10 km in 30:18 is a bike at 20 km/h far more often than a runner. The line is 1.4 times the
    // fastest a human could run: 34:52 for 10 km, 16:43 for 5 km.
    assert.deepEqual(held([one(10000, 1818)]), ['ride'])
    assert.deepEqual([held([one(10000, 2091)]), held([one(10000, 2092)])], [['ride'], []])
    assert.deepEqual([held([one(5000, 1003)]), held([one(5000, 1004)])], [['ride'], []])
    // Fast runners are not turned away: a 36-minute 10 km, a short fast run, a race, and anyone with 5 runs of their own.
    assert.deepEqual(held([one(10000, 2160)]), [])
    assert.deepEqual(held([one(2900, 500)]), [])
    assert.deepEqual(held([one(10000, 1818, { isRace: true })]), [])
    assert.deepEqual(held([...usual(4, { pace: 200 }), one(10000, 1818)]), [])
    assert.deepEqual(leftOut([...usual(4, { pace: 200 }), one(10000, 1818)]), [])
    // The slow runs beside it stay.
    assert.deepEqual(ids(credibleRuns([...usual(3), ride()], nowMs).usable), ['u2', 'u1', 'u0'])
  })

  test('a recording that is held back gives no record, no race range and no limit, and each answer says so', () => {
    const fast = makeRun({ id: 'ride', startAt: ago(1), distanceM: 10000, timerSec: 1818, efforts: [effort(5000, 905), effort(10000, 1818)] })
    const why = 'we have too few of your runs to tell whether one this fast was on foot'
    assert.deepEqual(honestRecords({ runs: [fast], nowIso: NOW }), {
      records: [],
      heldBack: `We left out your 10.0 km recording from 29 Jun: ${why}. If it was a race, open it and choose “This was a race”.`,
    })
    const range = raceRange({ runs: [fast], profile: {}, distanceM: 10000, nowIso: NOW })
    assert.equal(range.status, 'needs_input')
    assert.match(range.detail, new RegExp(` We left out your 10\\.0 km recording from 29 Jun: ${why}\\.`))
    const safe = safeDistance({ runs: [fast], profile: {}, checkIns: [], nowIso: NOW })
    assert.equal(safe.limitKm, null)
    assert.match(safe.detail, new RegExp(` We left out your 10\\.0 km recording from 29 Jun, because ${why}\\. If it was a race, open it and choose “This was a race”\\.$`))
    // With slower runs beside it the other answers come from those, and still say what was left out.
    const slow = usual(3, { efforts: [effort(5000, 1650)] })
    const records = honestRecords({ runs: [...slow, fast], nowIso: NOW })
    assert.deepEqual([records.records.map((r) => r.nonstop.sec), records.heldBack.slice(0, 40)], [[1650], 'We left out your 10.0 km recording from '])
    assert.match(raceRange({ runs: [...slow, fast], profile: {}, distanceM: 5000, nowIso: NOW }).detail, /without stopping, 27:30 on .* We left out your 10\.0 km recording/)
    // Marked as a race it counts, and nothing is said.
    const raced = honestRecords({ runs: [{ ...fast, isRace: true }], nowIso: NOW })
    assert.deepEqual([raced.records.length, raced.heldBack], [2, undefined])
  })

  test('a race may be that quick, and each kind of run has its own usual pace', () => {
    assert.deepEqual(leftOut([...usual(6), ride({ isRace: true })]), [])
    assert.deepEqual(leftOut([...usual(6, { sport: 'trail', pace: 600 }), ride({ pace: 330 })]), [])
    assert.deepEqual(leftOut([...usual(6, { sport: 'trail', pace: 600 }), ...usual(6), ride({ sport: 'trail', pace: 330 })]), ['ride'])
  })
  test('over 50 km must be within six times the longest ordinary run, once there are a few, unless it was a race', () => {
    const long = (distanceM, more = {}) => makeRun({ id: 'long', startAt: ago(1), distanceM, pace: 400, ...more })
    const history = usual(4, { distanceM: 13000 })
    assert.deepEqual([leftOut([...history, long(78000)]), leftOut([...history, long(78100)])], [[], ['long']])
    assert.deepEqual(leftOut([...history.slice(1), long(78100)]), [])
    assert.deepEqual(leftOut([...history, long(78100, { isRace: true })]), [])
    assert.deepEqual(leftOut([...usual(4), long(50000)]), [])
    assert.deepEqual(leftOut([...usual(4), long(50100)]), ['long'])
  })
  test('false starts are dropped without a word', () => {
    const { usable, leftOut: dropped } = credibleRuns([...usual(2), makeRun({ distanceM: 199 }), makeRun({ id: 'gps', distanceM: 200, timerSec: 10 })], nowMs)
    assert.deepEqual([ids(usable), ids(dropped)], [['u1', 'u0'], ['gps']])
  })
})

describe('longest runs, jumps and breaks', () => {
  const at = (days, distanceM = 5000, more = {}) => makeRun({ id: `d${days}`, startAt: ago(days), distanceM, ...more })
  const usable = (...runs) => usableRuns(runs, nowMs)

  test('the edges of a period, and the first of equal runs', () => {
    const runs = usable(at(5), at(3), at(1))
    const longest = (from, until, inclusive) => longestBetween(runs, nowMs - from * DAY, nowMs - until * DAY, inclusive)?.run.id
    assert.deepEqual([longest(5, 1), longest(4.9, 1), longest(3, 3), longest(3, 3, false), longest(3, 1, false)], ['d5', 'd3', 'd3', undefined, 'd3'])
  })
  test('a jump is more than 10% past the 30 days before it', () => {
    const jumps = (...runs) => recentJumps({ usable: usable(...runs), nowMs, days: 7 }).map((jump) => [jump.run.id, jump.longestBeforeM, jump.jumpPct])
    assert.deepEqual(jumps(at(20), at(3, 5500)), [])
    assert.deepEqual(jumps(at(20), at(3, 5510)), [['d3', 5000, 11]])
    assert.deepEqual(jumps(at(37), at(7, 9000)), [['d7', 5000, 80]])
    assert.deepEqual(jumps(at(37.1), at(7, 9000)), [])
    assert.deepEqual(jumps(at(20), at(7.1, 9000)), [])
    assert.deepEqual(jumps(at(3, 5000), at(3, 9000)), [])
    assert.deepEqual(jumps(at(20), at(5, 6000), at(3, 7000)).map(([id]) => id), ['d5', 'd3'])
  })
  test('a break is more than 30 days, and matters for 3 weeks', () => {
    const gap = (...runs) => {
      const found = recentBreak(usable(...runs), nowMs)
      return found && [found.back.run.id, found.days, found.usualBeforeM]
    }
    assert.deepEqual(gap(at(60, 8000), at(21)), ['d21', 39, 8000])
    assert.equal(gap(at(60), at(21.1)), null)
    assert.equal(gap(at(40), at(10)), null)
    assert.deepEqual(gap(at(40.5), at(10), at(5), at(2)), ['d10', 30, 5000])
    assert.deepEqual(gap(at(200, 40000), at(199, 40000), ...Array.from({ length: 10 }, (_, i) => at(80 + i, 6000 + i * 100)), at(3)), ['d3', 77, 6450])
    assert.equal(gap(at(3)), null)
  })
})

describe('one run from two brands', () => {
  const start = Date.parse(ago(2))
  const copy = (sec, provider, fields = {}) => makeRun({ id: `${provider}-${sec}`, startAt: new Date(start + sec * 1000).toISOString(), provider, ...fields })
  const kept = (...runs) => mergeRuns(runs).map((run) => run.id)

  test('starts within 3 minutes and lengths within 5%', () => {
    assert.deepEqual(kept(copy(0, 'coros'), copy(180, 'polar')), ['coros-0'])
    assert.deepEqual(kept(copy(0, 'coros'), copy(181, 'polar')), ['coros-0', 'polar-181'])
    assert.deepEqual(kept(copy(0, 'coros', { distanceM: 10000 }), copy(0, 'polar', { distanceM: 9500 })), ['coros-0'])
    assert.deepEqual(kept(copy(0, 'coros', { distanceM: 9500 }), copy(0, 'polar', { distanceM: 10000 })), ['coros-0'])
    assert.deepEqual(kept(copy(0, 'coros', { distanceM: 10000 }), copy(0, 'polar', { distanceM: 9490 })), ['coros-0', 'polar-0'])
  })
  test('two runs of one brand stay two, unless they share an id', () => {
    assert.deepEqual(kept(copy(0, 'coros'), copy(60, 'coros')), ['coros-0', 'coros-60'])
    assert.deepEqual(kept(copy(0, 'coros', { providerRunId: 'x' }), copy(60, 'coros', { providerRunId: 'x' })), ['coros-0'])
    assert.deepEqual(kept(copy(0, 'coros'), copy(10, 'polar'), copy(100, 'coros'), copy(110, 'polar')), ['coros-0', 'coros-100'])
    assert.deepEqual(kept(copy(0, null), copy(60, null)), ['null-0'])
  })
  test('the copy with more detail stays, wherever it stood in the list', () => {
    const poor = copy(0, 'coros')
    for (const more of [{ detail: 'splits' }, { avgHr: 150 }, { efforts: [effort(1000, 300)] }]) {
      const rich = copy(30, 'polar', more)
      assert.deepEqual(kept(poor, rich, copy(4000, 'fitbit')), ['polar-30', 'fitbit-4000'])
      assert.deepEqual(kept(copy(4000, 'fitbit'), rich, poor), ['fitbit-4000', 'polar-30'])
    }
    assert.deepEqual(kept(copy(0, 'coros', { detail: 'splits' }), copy(0, 'polar', { efforts: Array(6).fill(effort(1000, 300)), avgHr: 1, elevationGainM: 1 })), ['coros-0'])
    assert.deepEqual(kept(copy(0, 'coros', { efforts: [effort(1000, 300)] }), copy(0, 'polar', { avgHr: 150, elevationGainM: 5, pausedSec: 0 })), ['coros-0'])
  })
  test('a third copy is held against the one that stayed', () => {
    const rich = { detail: 'samples' }
    assert.deepEqual(kept(copy(0, 'coros'), copy(10, 'polar'), copy(100, 'polar')), ['coros-0', 'polar-100'])
    assert.deepEqual(kept(copy(0, 'coros', { distanceM: 10000 }), copy(1, 'polar', { distanceM: 9600, ...rich }), copy(2, 'fitbit', { distanceM: 9150 })), ['polar-1'])
    assert.deepEqual(kept(copy(0, 'coros', { distanceM: 10000, ...rich }), copy(1, 'polar', { distanceM: 9600 }), copy(2, 'fitbit', { distanceM: 9150 })), ['coros-0', 'fitbit-2'])
    assert.deepEqual(kept(copy(30, 'polar'), copy(4000, 'fitbit'), copy(0, 'coros')), ['coros-0', 'fitbit-4000'])
  })
  test('what we added to the dropped copy is kept, never over what is there', () => {
    const extra = { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500, weather: { tempC: 5 }, sleepMin: 400 }
    const rich = { detail: 'samples' }
    const pick = ([run]) => [run.isRace, run.raceDistanceM, run.officialTimeSec, run.weather?.tempC ?? null, run.sleepMin]
    assert.deepEqual(pick(mergeRuns([copy(0, 'coros', extra), copy(0, 'polar', rich)])), [true, 5000, 1500, 5, 400])
    const own = { ...rich, isRace: true, raceDistanceM: 5100, officialTimeSec: null, weather: { tempC: 9 }, sleepMin: 300 }
    assert.deepEqual(pick(mergeRuns([copy(0, 'coros', extra), copy(0, 'polar', own)])), [true, 5100, null, 9, 300])
    assert.deepEqual(pick(mergeRuns([copy(0, 'coros', { isRace: true, raceDistanceM: undefined, officialTimeSec: undefined }), copy(0, 'polar', rich)])), [true, null, null, null, null])
  })
  test('runs without a date or distance are left alone, in place', () => {
    assert.deepEqual(kept(copy(0, 'coros', { id: 'x', startAt: null }), copy(0, 'polar'), copy(0, 'fitbit', { id: 'y', distanceM: null })), ['x', 'polar-0', 'y'])
  })
})
