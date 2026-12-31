import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildRunFacts, honestRecords, safeDistance } from '../../shared/engine/index.js'
import { fastestWindow } from '../../shared/engine/facts.js'
import { compareCost, deepFreeze, makePoints, makeRun, seeded } from './helpers.js'

const effortAt = (facts, distanceM) => facts.efforts.find((e) => e.distanceM === distanceM)

describe('buildRunFacts: a plain run', () => {
  const facts = buildRunFacts({ points: makePoints([{ sec: 2000, speed: 3 }]), pauses: null })

  test('totals', () => {
    assert.equal(facts.distanceM, 6000)
    assert.equal(facts.elapsedSec, 2000)
    assert.equal(facts.timerSec, 2000)
    assert.equal(facts.pausedSec, 0)
    assert.equal(facts.pauseCount, 0)
    assert.equal(facts.detail, 'samples')
  })

  test('efforts are interpolated and both clocks agree', () => {
    assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: 333, watchSec: 333, watchPausedSec: 0 })
    assert.deepEqual(effortAt(facts, 5000), { distanceM: 5000, nonstopSec: 1667, watchSec: 1667, watchPausedSec: 0 })
    assert.equal(effortAt(facts, 10000), undefined)
  })

  test('only full kilometres become splits', () => {
    assert.deepEqual(facts.splits.map((s) => s.km), [1, 2, 3, 4, 5, 6])
    assert.ok(facts.splits.every((s) => s.sec === 333 && s.pausedSec === 0 && s.avgHr === null))
  })

  test('unknown heart rate and height stay null', () => {
    assert.equal(facts.avgHr, null)
    assert.equal(facts.maxHr, null)
    assert.equal(facts.elevationGainM, null)
  })
})

describe('buildRunFacts: hidden pauses', () => {
  // Four fast chunks of 1,250 m at 5 m/s with 3, 4 and 5 minutes standing between them.
  const breaks = [180, 240, 300]
  function chunks({ keepPoints }) {
    const points = [{ t: 0, d: 0 }]
    const pauses = []
    let t = 0
    let d = 0
    for (let c = 0; c < 4; c++) {
      for (let s = 0; s < 250; s++) points.push({ t: ++t, d: (d += 5) })
      if (c === 3) break
      pauses.push({ startSec: t, endSec: t + breaks[c] })
      if (keepPoints) for (let s = 1; s < breaks[c]; s++) points.push({ t: t + s, d })
      t += breaks[c]
      points.push({ t, d })
    }
    return { points, pauses }
  }

  for (const [name, track] of [
    ['explicit pauses, no points kept', chunks({ keepPoints: false })],
    ['explicit pauses, points kept', chunks({ keepPoints: true })],
    ['inferred from a gap', { points: chunks({ keepPoints: false }).points, pauses: null }],
    ['inferred from standing still', { points: chunks({ keepPoints: true }).points, pauses: null }],
  ]) {
    test(name, () => {
      const facts = buildRunFacts(track)
      assert.equal(facts.elapsedSec, 1720)
      assert.equal(facts.timerSec, 1000)
      assert.equal(facts.pausedSec, 720)
      assert.equal(facts.pauseCount, 3)
      assert.deepEqual(effortAt(facts, 5000), {
        distanceM: 5000,
        nonstopSec: null,
        watchSec: 1000,
        watchPausedSec: 720,
      })
      assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: 200, watchSec: 200, watchPausedSec: 0 })
      assert.equal(facts.splits.reduce((s, k) => s + k.sec, 0), 1000)
      assert.equal(facts.splits.reduce((s, k) => s + k.pausedSec, 0), 720)
    })
  }

  test('the watch claims a record that an unbroken 5 km does not back up', () => {
    const steady = makeRun({
      id: 'steady',
      ...buildRunFacts({ points: makePoints([{ sec: 1500, speed: 3.5 }]), pauses: [] }),
    })
    const broken = makeRun({ id: 'broken', ...buildRunFacts(chunks({ keepPoints: false })) })
    // 5 km in 16:40 on the watch is only taken on trust beside enough ordinary runs to know this runner.
    const others = [makeRun(), makeRun(), makeRun()]
    const five = honestRecords({ runs: [broken, steady, ...others] }).records.find((r) => r.distanceM === 5000)
    assert.equal(five.nonstop.sec, 1429)
    assert.equal(five.nonstop.runId, 'steady')
    assert.equal(five.watch.sec, 1000)
    assert.equal(five.watch.runId, 'broken')
    assert.equal(five.watch.pausedSec, 720)
    assert.equal(five.differs, true)
  })

  test('one run can hold both: chunks first, then a steady 5 km', () => {
    const { points, pauses } = chunks({ keepPoints: false })
    let { t, d } = points[points.length - 1]
    pauses.push({ startSec: t, endSec: t + 60 })
    t += 60
    points.push({ t, d })
    for (let s = 0; s < 2000; s++) points.push({ t: ++t, d: (d += 2.5) })
    const five = effortAt(buildRunFacts({ points, pauses }), 5000)
    assert.deepEqual(five, { distanceM: 5000, nonstopSec: 2000, watchSec: 1000, watchPausedSec: 720 })
  })
})

describe('buildRunFacts: pause edges', () => {
  test('a pause exactly at the end of a window does not count against it', () => {
    const points = [
      ...makePoints([{ sec: 250, speed: 4 }]), // exactly 1,000 m
      { t: 310, d: 1000 },
      { t: 560, d: 1500 },
    ]
    const facts = buildRunFacts({ points, pauses: [{ startSec: 250, endSec: 310 }] })
    assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: 250, watchSec: 250, watchPausedSec: 0 })
  })

  test('a pause exactly at the start of a window does not count against it', () => {
    const points = [
      { t: 0, d: 0 },
      { t: 250, d: 500 },
      { t: 310, d: 500 },
      { t: 560, d: 1500 },
    ]
    const facts = buildRunFacts({ points, pauses: [{ startSec: 250, endSec: 310 }] })
    assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: 250, watchSec: 250, watchPausedSec: 0 })
  })

  test('a 10 s pause breaks a window, a 9 s pause does not but still costs time', () => {
    const track = (gap) => ({
      points: [
        { t: 0, d: 0 },
        { t: 150, d: 600 },
        { t: 150 + gap, d: 600 },
        { t: 250 + gap, d: 1000 },
      ],
      pauses: [{ startSec: 150, endSec: 150 + gap }],
    })
    assert.equal(effortAt(buildRunFacts(track(10)), 1000).nonstopSec, null)
    assert.deepEqual(effortAt(buildRunFacts(track(9)), 1000), {
      distanceM: 1000,
      nonstopSec: 259,
      watchSec: 250,
      watchPausedSec: 9,
    })
  })

  test('standing for exactly 10 s is inferred as a pause, 9 s is not', () => {
    const track = (gap) => ({
      points: makePoints([
        { sec: 100, speed: 3 },
        { sec: gap, speed: 0 },
        { sec: 300, speed: 3 },
      ]),
      pauses: null,
    })
    assert.equal(buildRunFacts(track(10)).pausedSec, 10)
    assert.equal(buildRunFacts(track(9)).pausedSec, 0)
  })

  test('slow walking is not a pause', () => {
    const facts = buildRunFacts({ points: makePoints([{ sec: 600, speed: 0.8 }]), pauses: null })
    assert.equal(facts.pauseCount, 0)
  })

  test('small position noise while standing stays one pause', () => {
    const points = makePoints([{ sec: 100, speed: 3 }])
    for (let s = 1; s <= 120; s++) points.push({ t: 100 + s, d: 300 + (s >= 60 ? 1 : 0) })
    for (let s = 1; s <= 100; s++) points.push({ t: 220 + s, d: 301 + 3 * s })
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.pauseCount, 1)
    assert.equal(facts.pausedSec, 120)
  })

  test('a pause inside a gap keeps the running distance on the moving side', () => {
    const points = [...makePoints([{ sec: 100, speed: 4 }]), { t: 202, d: 408 }]
    for (let s = 1; s <= 148; s++) points.push({ t: 202 + s, d: 408 + 4 * s })
    const facts = buildRunFacts({ points, pauses: [{ startSec: 101, endSec: 201 }] })
    assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: null, watchSec: 250, watchPausedSec: 100 })
  })

  test('overlapping, reversed, open-ended and broken pauses are cleaned up', () => {
    const facts = buildRunFacts({
      points: makePoints([{ sec: 1000, speed: 3 }]),
      pauses: [
        { startSec: 900, endSec: null },
        { startSec: 120, endSec: 150 },
        { startSec: 100, endSec: 130 },
        { startSec: 300, endSec: 200 },
        { startSec: NaN, endSec: 500 },
        null,
      ],
    })
    assert.equal(facts.pauseCount, 2)
    assert.equal(facts.pausedSec, 150)
    assert.equal(facts.timerSec, 850)
  })

  test('an empty list of pauses means the watch reported none', () => {
    const points = makePoints([
      { sec: 200, speed: 3 },
      { sec: 60, speed: 0 },
      { sec: 200, speed: 3 },
    ])
    assert.equal(buildRunFacts({ points, pauses: [] }).pausedSec, 0)
    assert.equal(buildRunFacts({ points, pauses: null }).pausedSec, 60)
  })
})

describe('buildRunFacts: messy recordings', () => {
  const clean = makePoints([{ sec: 2000, speed: 3 }])

  test('order does not matter', () => {
    const random = seeded(4)
    const shuffled = [...clean].sort(() => random() - 0.5)
    assert.deepEqual(buildRunFacts({ points: shuffled, pauses: null }), buildRunFacts({ points: clean, pauses: null }))
  })

  test('duplicate timestamps are merged', () => {
    const doubled = clean.flatMap((p) => [p, { ...p }])
    assert.deepEqual(buildRunFacts({ points: doubled, pauses: null }), buildRunFacts({ points: clean, pauses: null }))
  })

  test('points without distance are bridged and still count for heart rate', () => {
    const points = clean.map((p, i) => ({ ...p, d: i % 3 === 1 ? null : p.d, hr: 150 }))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.distanceM, 6000)
    assert.equal(effortAt(facts, 5000).nonstopSec, 1667)
    assert.equal(facts.avgHr, 150)
  })

  test('one reading far too high does not spoil the rest', () => {
    const points = clean.map((p, i) => (i === 500 ? { ...p, d: 90000 } : p))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.distanceM, 6000)
    assert.equal(effortAt(facts, 1000).nonstopSec, 333)
  })

  test('distance that slips backwards is ignored', () => {
    const points = clean.map((p, i) => (i % 50 === 25 ? { ...p, d: p.d - 5 } : p))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.distanceM, 6000)
    assert.equal(effortAt(facts, 5000).nonstopSec, 1667)
  })

  test('a GPS jump never makes an effort faster', () => {
    const points = clean.map((p) => (p.t >= 700 ? { ...p, d: p.d + 400 } : p))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(effortAt(facts, 1000).nonstopSec, 333)
    // True time 1,667 s. The second with the jump counts as time but no distance, so the answer is 1 s slower.
    assert.equal(effortAt(facts, 5000).nonstopSec, 1668)
    assert.equal(effortAt(facts, 5000).watchSec, 1668)
  })

  test('a jump during a pause never makes a watch effort faster', () => {
    const points = [...makePoints([{ sec: 300, speed: 3 }]), { t: 400, d: 1200 }]
    for (let s = 1; s <= 300; s++) points.push({ t: 400 + s, d: 1200 + 3 * s })
    const facts = buildRunFacts({ points, pauses: [{ startSec: 300, endSec: 400 }] })
    assert.equal(facts.distanceM, 1800) // the 300 m that appeared while the watch was paused were not run
    assert.deepEqual(effortAt(facts, 1000), { distanceM: 1000, nonstopSec: null, watchSec: 333, watchPausedSec: 100 })
  })

  test('a few metres of drift in pauses do not cost the runner a 5 km', () => {
    const points = [...makePoints([{ sec: 830, speed: 3 }]), { t: 900, d: 2495 }]
    for (let s = 1; s <= 835; s++) points.push({ t: 900 + s, d: 2495 + 3 * s })
    const facts = buildRunFacts({ points, pauses: [{ startSec: 830, endSec: 900 }] })
    assert.equal(facts.distanceM, 5000)
    assert.deepEqual(effortAt(facts, 5000), { distanceM: 5000, nonstopSec: null, watchSec: 1665, watchPausedSec: 70 })
  })

  test('a watch that updates distance every few seconds is not mistaken for GPS jumps', () => {
    const points = clean.map((p) => ({ ...p, d: Math.floor(p.t / 5) * 15 }))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.pauseCount, 0)
    assert.ok(Math.abs(effortAt(facts, 5000).nonstopSec - 1667) <= 6)
  })

  test('a drive home does not count as running', () => {
    const points = makePoints([
      { sec: 600, speed: 3 },
      { sec: 600, speed: 15 },
    ])
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(effortAt(facts, 1000).nonstopSec, 333)
    assert.equal(effortAt(facts, 5000), undefined)
  })

  test('nothing useful in, nothing invented out', () => {
    for (const track of [undefined, null, {}, { points: [] }, { points: [null, {}, { t: NaN, d: 3 }], pauses: null }]) {
      const facts = buildRunFacts(track)
      assert.equal(facts.distanceM, 0)
      assert.equal(facts.elapsedSec, 0)
      assert.deepEqual(facts.efforts, [])
      assert.deepEqual(facts.splits, [])
      assert.equal(facts.avgHr, null)
    }
  })

  test('no distance at all: time and heart rate only, pauses unknown', () => {
    const points = clean.map((p) => ({ t: p.t, hr: 140 }))
    const facts = buildRunFacts({ points, pauses: null })
    assert.equal(facts.distanceM, 0)
    assert.equal(facts.elapsedSec, 2000)
    assert.equal(facts.timerSec, 2000)
    assert.equal(facts.pausedSec, null)
    assert.equal(facts.pauseCount, null)
    assert.equal(facts.avgHr, 140)
  })

  test('does not change its input', () => {
    const track = deepFreeze({
      points: makePoints([{ sec: 400, speed: 3 }], { extra: () => ({ hr: 150, alt: 10 }) }).reverse(),
      pauses: [
        { startSec: 200, endSec: 260 },
        { startSec: 50, endSec: 70 },
      ],
    })
    assert.doesNotThrow(() => buildRunFacts(track))
  })
})

describe('buildRunFacts: a GPS jump is not distance, a gap in the signal is', () => {
  const steady = makePoints([{ sec: 8400, speed: 3 }]) // 25.2 km
  const jumped = steady.map((p) => (p.t >= 4000 ? { ...p, d: p.d + 2000 } : p))

  test('a 2 km jump in a 25 km run stays out of the distance and the kilometres', () => {
    for (const pauses of [null, []]) {
      const facts = buildRunFacts({ points: jumped, pauses })
      assert.equal(facts.distanceM, 25197) // the second of the jump itself counts as time, not as metres
      assert.equal(facts.splits.length, 25)
      assert.ok(facts.splits.every((s) => s.sec >= 333 && s.sec <= 334), 'no kilometre of 0 seconds')
    }
  })

  test('so the jump cannot raise the safe limit', () => {
    const run = makeRun({ ...buildRunFacts({ points: jumped, pauses: null }), startAt: '2026-06-25T06:00:00.000Z' })
    const safe = safeDistance({ runs: [run], profile: {}, checkIns: [], nowIso: '2026-06-30T12:00:00.000Z' })
    assert.equal(safe.longestKm, 25.19)
    assert.equal(safe.limitKm, 27.7) // it was 29.9, from a "longest run" of 27.2 km
  })

  // A tunnel: the watch repeats the last distance for 90 s, then writes all the metres at once.
  const tunnel = (sec, caughtUp = sec * 3) => [
    ...makePoints([{ sec: 600, speed: 3 }]),
    ...Array.from({ length: sec - 1 }, (_, i) => ({ t: 601 + i, d: 1800 })),
    ...makePoints([{ sec: 1200, speed: 3 }]).slice(1).map((p) => ({ t: p.t + 599 + sec, d: p.d + 1797 + caughtUp })),
  ]

  test('a catch-up after a gap counts when it fits the pace around the gap, however long the gap', () => {
    for (const pauses of [null, []]) {
      for (const sec of [30, 90, 300]) {
        const facts = buildRunFacts({ points: tunnel(sec), pauses })
        assert.equal(facts.distanceM, 5397 + sec * 3, `${sec} s`)
        assert.equal(facts.pausedSec, 0, 'running through a tunnel is not a stop')
        assert.deepEqual(effortAt(facts, 5000), { distanceM: 5000, nonstopSec: 1667, watchSec: 1667, watchPausedSec: 0 })
      }
    }
  })

  test('a catch-up that the pace around the gap cannot explain is a jump', () => {
    // 90 s without distance, then 2 km at once: 22 m/s. And 600 m at once: 6.7 m/s, by someone running 3 m/s.
    for (const metres of [2000, 600]) {
      const facts = buildRunFacts({ points: tunnel(90, metres), pauses: [] })
      assert.equal(facts.distanceM, 5397)
      assert.equal(effortAt(facts, 5000).nonstopSec, 1757) // the watch counted the 90 s, and no metres came with them
    }
  })

  test('standing still with nothing to catch up is still a stop', () => {
    const facts = buildRunFacts({ points: tunnel(90, 0), pauses: null })
    assert.deepEqual([facts.distanceM, facts.pausedSec, facts.pauseCount], [5397, 90, 1])
  })

  test('many small jumps in a long run are still jumps, however many seconds they add up to', () => {
    // A hundred jumps of 30 m, one every 80 s: 3 km that were never run.
    const noisy = steady.map((p) => ({ ...p, d: p.d + 30 * Math.min(100, Math.floor(p.t / 80)) }))
    const facts = buildRunFacts({ points: noisy, pauses: null })
    assert.ok(facts.distanceM <= 25200 && facts.distanceM > 24800, `${facts.distanceM} m`)
  })

  test('a minute or more at a speed nobody runs is a ride, and stays as the watch wrote it so that it is left out whole', () => {
    const facts = buildRunFacts({ points: makePoints([{ sec: 600, speed: 3 }, { sec: 600, speed: 15 }]), pauses: null })
    assert.equal(facts.distanceM, 10800)
    assert.equal(facts.splits.filter((s) => s.sec < 125).length, 8)
    const run = makeRun({ ...facts, startAt: '2026-06-25T06:00:00.000Z' })
    assert.equal(safeDistance({ runs: [run], profile: {}, checkIns: [], nowIso: '2026-06-30T12:00:00.000Z' }).limitKm, null)
  })

  test('an absurd distance gives a bounded list of kilometres', () => {
    const points = [{ t: 0, d: 0 }, ...Array.from({ length: 100 }, (_, i) => ({ t: 1 + i, d: 1e13 * (i + 1) }))]
    assert.ok(buildRunFacts({ points, pauses: null }).splits.length <= 1000)
  })
})

describe('buildRunFacts: heart rate, climb and splits', () => {
  test('heart rate ignores bad values and time spent paused', () => {
    const points = makePoints([{ sec: 400, speed: 3 }], { extra: () => ({ hr: 160 }) })
    points[50].hr = 0
    points[60].hr = 255
    for (let s = 1; s <= 300; s++) points.push({ t: 400 + s, d: 1200, hr: 90 })
    for (let s = 1; s <= 400; s++) points.push({ t: 700 + s, d: 1200 + 3 * s, hr: 160 })
    const facts = buildRunFacts({ points, pauses: [{ startSec: 400, endSec: 700 }] })
    assert.equal(facts.avgHr, 160)
    assert.equal(facts.maxHr, 160)
  })

  test('each split gets its own heart rate', () => {
    const points = makePoints([{ sec: 1000, speed: 2.5 }], { extra: (t) => ({ hr: t <= 400 ? 140 : 160 }) })
    const { splits } = buildRunFacts({ points, pauses: null })
    assert.deepEqual(splits, [
      { km: 1, sec: 400, pausedSec: 0, avgHr: 140 },
      { km: 2, sec: 400, pausedSec: 0, avgHr: 160 },
    ])
  })

  test('a stop shows in the kilometre it happened in', () => {
    const points = makePoints([
      { sec: 600, speed: 2.5 },
      { sec: 90, speed: 0 },
      { sec: 600, speed: 2.5 },
    ])
    const { splits } = buildRunFacts({ points, pauses: null })
    assert.deepEqual(splits.map((s) => [s.sec, s.pausedSec]), [[400, 0], [400, 90], [400, 0]])
  })

  const climb = (altitudeAt) =>
    buildRunFacts({
      points: makePoints([{ sec: 1200, speed: 3 }], { extra: (t) => ({ alt: altitudeAt(t) }) }),
      pauses: null,
    }).elevationGainM

  test('steady climb and descent', () => {
    assert.ok(Math.abs(climb((t) => (t <= 600 ? t / 10 : 120 - t / 10)) - 60) <= 1)
  })
  test('noise under 2 m is not a hill', () => {
    const random = seeded(9)
    assert.equal(climb(() => 100 + random() * 1.8), 0)
  })
  test('one bad height reading is not a hill', () => assert.equal(climb((t) => (t === 300 ? 900 : 50)), 0))
  test('a slow climb made of tiny steps still adds up', () => {
    assert.ok(Math.abs(climb((t) => t / 40) - 30) <= 1)
  })
  test('rolling hills', () => {
    const gain = climb((t) => 10 * Math.sin((t / 200) * Math.PI)) // three waves of 20 m
    assert.ok(gain >= 57 && gain <= 61, String(gain))
  })
})

describe('best effort finder against brute force', () => {
  /** Time at an exact distance: earliest or latest moment, straight lines between nodes. */
  function timeAt(dist, clock, target, latest) {
    if (latest) {
      for (let i = dist.length - 1; i >= 0; i--) {
        if (dist[i] <= target + 1e-9) {
          if (i === dist.length - 1 || Math.abs(dist[i] - target) <= 1e-9) return clock[i]
          return clock[i] + ((target - dist[i]) / (dist[i + 1] - dist[i])) * (clock[i + 1] - clock[i])
        }
      }
    }
    for (let i = 0; i < dist.length; i++) {
      if (dist[i] >= target - 1e-9) {
        if (i === 0 || Math.abs(dist[i] - target) <= 1e-9) return clock[i]
        return clock[i - 1] + ((target - dist[i - 1]) / (dist[i] - dist[i - 1])) * (clock[i] - clock[i - 1])
      }
    }
    return null
  }

  function brute(dist, clock, length) {
    let best = Infinity
    const starts = dist.flatMap((d) => [d, d - length])
    for (const s of starts) {
      if (s < dist[0] - 1e-9 || s + length > dist[dist.length - 1] + 1e-9) continue
      best = Math.min(best, timeAt(dist, clock, s + length, false) - timeAt(dist, clock, s, true))
    }
    return best === Infinity ? null : best
  }

  test('300 random tracks', () => {
    const random = seeded(77)
    let compared = 0
    for (let round = 0; round < 300; round++) {
      const dist = [0]
      const clock = [0]
      const size = 5 + Math.floor(random() * 60)
      for (let i = 1; i < size; i++) {
        clock.push(clock[i - 1] + 1 + Math.floor(random() * 6))
        dist.push(dist[i - 1] + (random() < 0.15 ? 0 : Math.round(random() * 40)))
      }
      const length = 10 + Math.floor(random() * 300)
      const fast = fastestWindow(dist, clock, clock, length, 0, size - 1)
      const slow = brute(dist, clock, length)
      if (slow === null) {
        assert.equal(fast, null)
      } else {
        compared++
        assert.ok(Math.abs(fast.sec - slow) < 1e-6, `round ${round}: ${fast.sec} against ${slow}`)
      }
    }
    assert.ok(compared > 150)
  })

  test('random tracks with pauses: invariants hold end to end', () => {
    const random = seeded(12)
    for (let round = 0; round < 60; round++) {
      const legs = []
      for (let i = 0; i < 8; i++) {
        legs.push({ sec: 60 + Math.floor(random() * 300), speed: 2 + random() * 3 })
        legs.push({ sec: Math.floor(random() * 40), speed: 0 })
      }
      const facts = buildRunFacts({ points: makePoints(legs), pauses: null })
      const standing = legs.filter((l) => l.speed === 0 && l.sec >= 10).reduce((s, l) => s + l.sec, 0)
      assert.equal(facts.pausedSec, standing)
      assert.equal(facts.timerSec + facts.pausedSec, facts.elapsedSec)
      for (const e of facts.efforts) {
        assert.ok(e.watchSec > 0)
        assert.ok(e.watchPausedSec >= 0 && e.watchPausedSec <= facts.pausedSec)
        if (e.nonstopSec !== null) assert.ok(e.watchSec <= e.nonstopSec)
      }
      const splitTime = facts.splits.reduce((s, k) => s + k.sec, 0)
      assert.ok(splitTime <= facts.timerSec + facts.splits.length)
    }
  })
})

test('the work grows in line with the length of the recording', () => {
  // Worst case: some readings slip backwards, so the cleaner has to do its full job.
  const recording = (hours) => {
    const random = seeded(3)
    const points = makePoints([{ sec: hours * 3600, speed: 3 }], {
      extra: (t) => ({ alt: 50 + 20 * Math.sin(t / 300) + random(), hr: 150 + Math.round(random() * 5) }),
    })
    for (let i = 100; i < points.length; i += 100) points[i].d -= 10
    return { points, pauses: null }
  }
  const short = recording(1)
  const long = recording(4)
  assert.equal(buildRunFacts(long).efforts.length, 6)

  // Four 1 hour recordings hold as many points as one of 4 hours. Linear work costs the same, quadratic work 4 times as much.
  const { ratio, bigMs } = compareCost({
    small: () => { for (let i = 0; i < 4; i++) buildRunFacts(short) },
    big: () => buildRunFacts(long),
  })
  assert.ok(ratio < 2.2, `4 hours cost ${ratio.toFixed(1)} times as much as 4 recordings of 1 hour`)
  assert.ok(bigMs < 500, `took ${bigMs.toFixed(0)} ms of processor time`)
})
