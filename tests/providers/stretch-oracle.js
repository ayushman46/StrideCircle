// The fastest stretch of a recording, worked out the slow way, to check the quick way against. Every recording is
// invented. It is laid out second by second, so the slow way needs no cleverness: it tries every second as the
// start of a stretch and every second as its end, and walks from there.
import { random } from './fuzz-lib.js'

const LONG_PAUSE_SEC = 10

/**
 * One invented recording. `seconds[k]` says what happened between second k and k + 1:
 * { metres, state } with state 'run', 'stand' (watch running), 'pause' (watch stopped) or 'jump' (a GPS error that
 * adds metres nobody ran). `watchKnowsPauses` false means a file without pause marks, as TCX is: then standing for
 * 10 s or more is the pause, and the watch never stops by itself.
 */
export function inventRecording(rng, { watchKnowsPauses = rng.chance(0.5), jumps = rng.chance(0.3) } = {}) {
  const seconds = []
  const add = (count, metres, state) => {
    for (let i = 0; i < count; i += 1) seconds.push({ metres, state })
  }
  // Speeds in quarter metres a second, so sums stay exact.
  const speed = () => rng.int(8, 26) / 4
  add(rng.int(20, 200), speed(), 'run')
  for (let part = rng.int(2, 9); part > 0; part -= 1) {
    const kind = rng.int(0, 5)
    if (kind === 0) add(rng.pick([3, 6, 9, 10, 11, 30, 90, 400]), 0, watchKnowsPauses ? 'pause' : 'stand')
    // A short halt. Without pause marks only halts clearly under or over 10 s are used, see the header.
    else if (kind === 1) add(watchKnowsPauses ? rng.pick([2, 9, 10, 15, 45]) : rng.pick([2, 5, 8, 12, 45]), 0, 'stand')
    else if (kind === 2 && jumps && seconds.at(-1).state === 'run') add(1, rng.pick([60, 150, 800, 2500]), 'jump')
    add(rng.int(20, 300), speed(), 'run')
  }
  return { seconds, watchKnowsPauses }
}

/** The recording as the three clocks the product talks about, one value per whole second. */
function clocks({ seconds, watchKnowsPauses }) {
  const n = seconds.length
  // A halt counts as a pause when the watch says so, or, without pause marks, when it lasts 10 s or more.
  const paused = seconds.map(({ state }) => state === 'pause')
  const long = new Array(n).fill(false)
  for (let from = 0; from < n; from += 1) {
    const halted = (k) => (watchKnowsPauses ? seconds[k].state === 'pause' : seconds[k].state === 'stand')
    if (!halted(from) || (from > 0 && halted(from - 1))) continue
    let to = from
    while (to < n && halted(to)) to += 1
    for (let k = from; k < to; k += 1) {
      if (!watchKnowsPauses) paused[k] = to - from >= LONG_PAUSE_SEC
      long[k] = to - from >= LONG_PAUSE_SEC
    }
  }
  const watched = [0] // metres the watch counted
  const ran = [0] // metres really run: without the jumps
  const timer = [0] // seconds on the watch: without the pauses
  seconds.forEach(({ metres, state }, k) => {
    watched.push(watched[k] + metres)
    ran.push(ran[k] + (state === 'jump' ? 0 : metres))
    timer.push(timer[k] + (paused[k] ? 0 : 1))
  })
  return { n, watched, ran, timer, long }
}

/**
 * The fastest `length` metres, the slow way. `clock[k]` is the time at second k. With `breaks`, a stretch may not
 * hold any second of a long pause. Returns { sec, wallSec } or null.
 */
function slowest(length, ran, clock, breaks) {
  const n = ran.length - 1
  if (ran[n] < length - 1e-9) return null // the whole recording is shorter than that
  let best = null
  const offer = (sec, wallSec) => {
    if (sec > 0 && (!best || sec < best.sec - 1e-9 || (Math.abs(sec - best.sec) <= 1e-9 && wallSec < best.wallSec))) best = { sec, wallSec }
  }
  // Starting on a whole second: walk on until the metres are done.
  for (let i = 0; i < n; i += 1) {
    for (let j = i; j < n; j += 1) {
      if (breaks?.[j]) break
      if (ran[j + 1] - ran[i] < length - 1e-9) continue
      const part = (ran[i] + length - ran[j]) / (ran[j + 1] - ran[j])
      offer(clock[j] + part * (clock[j + 1] - clock[j]) - clock[i], j + part - i)
      break
    }
  }
  // Ending on a whole second: walk back until the metres are done.
  for (let j = n; j > 0; j -= 1) {
    for (let i = j - 1; i >= 0; i -= 1) {
      if (breaks?.[i]) break
      if (ran[j] - ran[i] < length - 1e-9) continue
      const part = (ran[j] - length - ran[i]) / (ran[i + 1] - ran[i])
      offer(clock[j] - (clock[i] + part * (clock[i + 1] - clock[i])), j - (i + part))
      break
    }
  }
  return best
}

/**
 * The same question asked a third way, with no thought about where the best stretch begins: every start a tenth of
 * a second apart. Slower still, so it is only used on a few recordings, to check the slow way itself.
 */
export function slowestByTenths(length, recording, { nonstop }) {
  const { n, ran, timer, long } = clocks(recording)
  const wall = Array.from({ length: n + 1 }, (_, k) => k)
  const clock = nonstop ? wall : timer
  const at = (values, time) => {
    const k = Math.min(n - 1, Math.floor(time))
    return values[k] + (time - k) * (values[k + 1] - values[k])
  }
  let best = Infinity
  for (let tenth = 0; tenth < n * 10; tenth += 1) {
    const from = tenth / 10
    const target = at(ran, from) + length
    for (let j = Math.floor(from); j < n; j += 1) {
      if (nonstop && long[j]) break
      if (ran[j + 1] < target - 1e-9) continue
      const until = j + Math.max(0, (target - ran[j]) / (ran[j + 1] - ran[j]))
      if (until > from) best = Math.min(best, at(clock, until) - at(clock, from))
      break
    }
  }
  return best
}

/** What the product should say about one distance of this recording: the efforts entry, or null when there is none. */
export function expectedEffort(length, recording) {
  const { n, ran, timer, long } = clocks(recording)
  const wall = Array.from({ length: n + 1 }, (_, k) => k)
  const nonstop = slowest(length, ran, wall, long)
  const watch = slowest(length, ran, timer, null)
  if (!watch) return null
  const gainedNothing = nonstop !== null && Math.round(nonstop.sec) <= Math.round(watch.sec)
  return {
    nonstopSec: nonstop ? nonstop.sec : null,
    watchSec: watch.sec,
    watchPausedSec: gainedNothing ? 0 : watch.wallSec - watch.sec,
  }
}

/** The totals of the recording, by counting seconds. */
export function expectedTotals(recording) {
  const { n, watched, timer } = clocks(recording)
  return { distanceM: watched[n], elapsedSec: n, timerSec: timer[n], pausedSec: n - timer[n] }
}

/**
 * The recording as a watch would write it: { points, pauses }. `style` picks how:
 * 'every' one reading a second, 'gaps' nothing written while the watch is paused, 'smart' readings left out where
 * the pace does not change, 'wrong' one reading far too high or too low in the middle of a steady stretch.
 */
export function asTrack(recording, style, rng = random(1)) {
  const { seconds, watchKnowsPauses } = recording
  const n = seconds.length
  let metres = 0
  let points = [{ t: 0, d: 0 }]
  seconds.forEach((second, k) => {
    metres += second.metres
    points.push({ t: k + 1, d: metres })
  })
  const same = (k) => k > 0 && k < n && seconds[k - 1].state === seconds[k].state && seconds[k - 1].metres === seconds[k].metres
  if (style === 'gaps') points = points.filter(({ t }) => !(same(t) && seconds[t].state === 'pause'))
  if (style === 'smart') points = points.filter(({ t }) => !(same(t) && rng.chance(0.7)))
  if (style === 'wrong') {
    const steady = points.filter(({ t }) => same(t) && seconds[t].state === 'run' && same(t - 1) && same(t + 1))
    if (steady.length) {
      const point = rng.pick(steady)
      point.d = rng.chance(0.5) ? point.d + rng.pick([300, 5000]) : Math.max(0, point.d - rng.pick([40, 700]))
    }
  }
  const pauses = []
  for (let k = 0; k < n; k += 1) {
    if (seconds[k].state !== 'pause') continue
    if (pauses.at(-1)?.endSec === k) pauses.at(-1).endSec = k + 1
    else pauses.push({ startSec: k, endSec: k + 1 })
  }
  return { points, pauses: watchKnowsPauses ? pauses : null }
}
