import { DISTANCES, list, num } from './util.js'

const LONG_PAUSE_SEC = 10
const PAUSE_SPEED = 0.5 // m/s: slower than this for 10 s or more is a stop
const SPIKE_SPEED = 8 // m/s: faster than this is a GPS error, not running
const MAX_PAUSE_DRIFT_M = 20 // more movement than this while paused is a GPS jump
const EPS = 1e-6

/**
 * Turns one recording into the numbers we keep. Linear in the number of points.
 *
 * Two clocks matter. The wall clock never stops. The timer clock is what the watch shows, and hides pauses.
 */
export function buildRunFacts(track) {
  const points = cleanPoints(track?.points)
  const facts = {
    distanceM: 0,
    elapsedSec: 0,
    timerSec: 0,
    pausedSec: 0,
    pauseCount: 0,
    efforts: [],
    splits: [],
    elevationGainM: null,
    avgHr: null,
    maxHr: null,
    detail: 'samples',
  }
  if (!points.length) return facts

  const endSec = points[points.length - 1].t
  const explicit = Array.isArray(track.pauses)
  const path = cleanPath(points)
  const pauses = explicit ? cleanPauses(track.pauses, endSec) : inferPauses(path)
  const canSeePauses = explicit || path.length > 1

  facts.elapsedSec = Math.round(endSec)
  const pausedExact = pauses.reduce((sum, p) => sum + p.endSec - p.startSec, 0)
  facts.pausedSec = canSeePauses ? Math.round(pausedExact) : null
  facts.pauseCount = canSeePauses ? pauses.length : null
  facts.timerSec = facts.elapsedSec - (facts.pausedSec ?? 0)
  facts.elevationGainM = elevationGain(points)

  const heart = heartRate(points, pauses)
  facts.avgHr = heart.avg
  facts.maxHr = heart.max

  if (path.length > 1) {
    const nodes = buildNodes(path, pauses)
    facts.distanceM = Math.round(path[path.length - 1].d * 10) / 10
    facts.efforts = bestEfforts(nodes)
    facts.splits = kmSplits(nodes, heart.segments)
  } else if (path.length === 1) {
    facts.distanceM = Math.round(path[0].d * 10) / 10
  }
  return facts
}

// ---- cleaning ----

/** Sorted by time, one point per timestamp. Never touches the caller's objects. */
function cleanPoints(raw) {
  const points = []
  let sorted = true
  for (const p of list(raw)) {
    const t = num(p.t)
    if (t === null || t < 0) continue
    if (points.length && t < points[points.length - 1].t) sorted = false
    const d = num(p.d)
    const hr = num(p.hr)
    points.push({
      t,
      d: d !== null && d >= 0 ? d : null,
      alt: num(p.alt),
      hr: hr !== null && hr >= 30 && hr <= 240 ? hr : null,
    })
  }
  if (!sorted) points.sort((a, b) => a.t - b.t)

  const out = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && last.t === p.t) {
      last.d = p.d === null ? last.d : Math.max(last.d ?? 0, p.d)
      last.alt = p.alt ?? last.alt
      last.hr = p.hr ?? last.hr
    } else {
      out.push(p)
    }
  }
  return out
}

/**
 * The points that have a distance, with distance never going backwards. A wrong reading is dropped by keeping the
 * longest non-decreasing run of readings, so one bad high value cannot flatten everything after it.
 */
function cleanPath(points) {
  const withDistance = points.filter((p) => p.d !== null)
  const path = longestNonDecreasing(withDistance).map((p) => ({ t: p.t, d: p.d }))
  const first = path[0]
  // The clock starts at 0 even if the first reading comes a little later.
  if (first && first.t > 0 && first.d / first.t <= SPIKE_SPEED) path.unshift({ t: 0, d: 0 })
  return path
}

function longestNonDecreasing(points) {
  let ordered = true
  for (let i = 1; i < points.length && ordered; i++) ordered = points[i].d >= points[i - 1].d
  if (ordered) return points

  const before = chainLengths(points.map((p) => p.d))
  const after = chainLengths(points.map((p) => -p.d).reverse()).reverse()
  const longest = before.reduce((a, b) => Math.max(a, b), 0)
  // When two readings disagree, keep the earlier one: trusting a late low reading would make the next stretch look fast.
  const out = []
  points.forEach((p, i) => {
    const last = out[out.length - 1]
    const fits = before[i] === out.length + 1 && before[i] + after[i] - 1 === longest
    if (fits && (!last || p.d >= last.d)) out.push(p)
  })
  return out
}

/** For each value, the length of the longest non-decreasing chain that ends there. */
function chainLengths(values) {
  const tails = [] // tails[k]: the smallest value that ends a chain of length k + 1
  return values.map((value) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (tails[mid] <= value) lo = mid + 1
      else hi = mid
    }
    tails[lo] = value
    return lo + 1
  })
}

// ---- pauses ----

function cleanPauses(raw, endSec) {
  const pauses = list(raw)
    .map((p) => ({
      startSec: Math.max(0, num(p.startSec) ?? NaN),
      endSec: Math.min(endSec, num(p.endSec) ?? endSec), // never resumed: paused until the end
    }))
    .filter((p) => p.endSec > p.startSec)
    .sort((a, b) => a.startSec - b.startSec)
  const merged = []
  for (const p of pauses) {
    const last = merged[merged.length - 1]
    if (last && p.startSec <= last.endSec) last.endSec = Math.max(last.endSec, p.endSec)
    else merged.push(p)
  }
  return merged
}

/** Any stretch of 10 s or more spent below 0.5 m/s, whether or not the watch kept recording points. */
function inferPauses(path) {
  const slow = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    if ((b.d - a.d) / (b.t - a.t) >= PAUSE_SPEED) continue
    const last = slow[slow.length - 1]
    // A blip of a few seconds and metres is GPS noise while standing, not running.
    if (last && a.t - last.endSec <= 3 && a.d - last.endD <= 3) {
      last.endSec = b.t
      last.endD = b.d
    } else {
      slow.push({ startSec: a.t, endSec: b.t, endD: b.d })
    }
  }
  return slow
    .filter((p) => p.endSec - p.startSec >= LONG_PAUSE_SEC)
    .map(({ startSec, endSec }) => ({ startSec, endSec }))
}

// ---- nodes: the path with pause edges added and both clocks attached ----

/**
 * Each node: wall time, timer time, raw distance (what the watch counted) and effort distance (GPS errors removed).
 * `breakAfter` marks a node where a pause of 10 s or longer starts.
 */
function buildNodes(path, pauses) {
  const nodes = [{ wall: path[0].t, timer: 0, raw: path[0].d, dist: 0, breakAfter: false }]
  let pauseIndex = 0
  let pauseDrift = 0
  let flatTimer = 0 // timer seconds since the distance last changed, for watches that update distance in steps

  // Pauses before the first distance reading leave a gap on the timer clock.
  let hidden = 0
  while (pauseIndex < pauses.length && pauses[pauseIndex].endSec <= path[0].t) {
    hidden += pauses[pauseIndex].endSec - pauses[pauseIndex].startSec
    pauseIndex++
  }
  nodes[0].timer = path[0].t - hidden

  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]

    // Cut this step at every pause edge inside it.
    const parts = []
    let at = a.t
    while (pauseIndex < pauses.length && pauses[pauseIndex].startSec < b.t) {
      const pause = pauses[pauseIndex]
      if (pause.startSec > at) {
        parts.push({ until: pause.startSec, paused: false })
        at = pause.startSec
      }
      const until = Math.min(pause.endSec, b.t)
      if (until > at) {
        const starts = pause.startSec >= a.t
        parts.push({ until, paused: true, starts, long: pause.endSec - pause.startSec >= LONG_PAUSE_SEC })
        at = until
      }
      if (pause.endSec > b.t) break
      pauseIndex++
    }
    if (b.t > at) parts.push({ until: b.t, paused: false })

    let active = 0
    let from = a.t
    for (const part of parts) {
      part.sec = part.until - from
      if (!part.paused) active += part.sec
      from = part.until
    }

    // Distance belongs to the moving time. Only a step that is all pause can carry distance through a pause.
    const metres = b.d - a.d
    const isSpike = active > 0 && metres / (active + Math.min(flatTimer, LONG_PAUSE_SEC)) > SPIKE_SPEED
    for (const part of parts) {
      const last = nodes[nodes.length - 1]
      const share = active > 0 ? (part.paused ? 0 : metres * (part.sec / active)) : metres * (part.sec / (b.t - a.t))
      let counted = isSpike ? 0 : share
      if (part.paused) {
        if (part.starts) pauseDrift = 0
        if (part.starts && part.long) last.breakAfter = true
        pauseDrift += share
        if (pauseDrift > MAX_PAUSE_DRIFT_M) counted = 0
        flatTimer = 0
      } else {
        flatTimer = metres > 0 ? 0 : flatTimer + part.sec
      }
      nodes.push({
        wall: part.until,
        timer: last.timer + (part.paused ? 0 : part.sec),
        raw: last.raw + share,
        dist: last.dist + counted,
        breakAfter: false,
        inLongPause: part.paused && part.long,
      })
    }
    nodes[nodes.length - 1].raw = b.d
  }
  return nodes
}

// ---- best efforts ----

function bestEfforts(nodes) {
  const n = nodes.length
  const dist = new Float64Array(n)
  const wall = new Float64Array(n)
  const timer = new Float64Array(n)
  const blocks = [] // stretches with no long pause: [first node, last node]
  let first = 0
  for (let i = 0; i < n; i++) {
    dist[i] = nodes[i].dist
    wall[i] = nodes[i].wall
    timer[i] = nodes[i].timer
    if (nodes[i].breakAfter) {
      if (i > first) blocks.push([first, i])
      first = i + 1
    } else if (nodes[i].inLongPause) {
      first = i // still paused, or this is the moment the pause ends
    }
  }
  if (n - 1 > first) blocks.push([first, n - 1])

  // Without pauses the two clocks tell the same time, so one search answers both.
  const sameClock = blocks.length === 1 && blocks[0][0] === 0 && blocks[0][1] === n - 1 && wall[n - 1] - wall[0] === timer[n - 1] - timer[0]

  const efforts = []
  for (const { distanceM } of DISTANCES) {
    let nonstop = null
    for (const [from, to] of blocks) {
      const found = fastestWindow(dist, wall, wall, distanceM, from, to)
      if (found && (!nonstop || found.sec < nonstop.sec)) nonstop = found
    }
    const watch = sameClock ? nonstop : fastestWindow(dist, timer, wall, distanceM, 0, n - 1)
    if (!nonstop && !watch) continue
    const gainedNothing = nonstop !== null && Math.round(nonstop.sec) <= Math.round(watch.sec)
    efforts.push({
      distanceM,
      nonstopSec: nonstop ? Math.round(nonstop.sec) : null,
      watchSec: watch ? Math.round(watch.sec) : null,
      // When stopping gained nothing, point at the unbroken window: there is nothing hidden to report.
      watchPausedSec: gainedNothing ? 0 : watch ? Math.round(watch.wallSec - watch.sec) : null,
    })
  }
  return efforts
}

/**
 * Fastest window of `length` metres between two nodes, by `clock`. `dist` must never decrease.
 *
 * Time is a straight line between nodes, so the best window always has a node at its start or at its end. Two passes,
 * each with one pointer that only moves forward, cover both cases.
 */
export function fastestWindow(dist, clock, wall, length, from, to) {
  if (dist[to] - dist[from] < length - EPS) return null
  // Plain numbers rather than objects: this runs for every point of every recording, several times over.
  let bestSec = Infinity
  let bestWall = Infinity

  // Window starts at a node: find the earliest moment the distance is reached.
  let j = from
  for (let i = from; i <= to; i++) {
    const target = dist[i] + length
    if (j < i) j = i
    while (j <= to && dist[j] < target - EPS) j++
    if (j > to) break
    const step = dist[j] - dist[j - 1]
    const f = Math.min(1, (target - dist[j - 1]) / step)
    const sec = clock[j - 1] + f * (clock[j] - clock[j - 1]) - clock[i]
    if (sec <= 0 || sec > bestSec + EPS) continue
    const wallSec = wall[j - 1] + f * (wall[j] - wall[j - 1]) - wall[i]
    if (sec < bestSec - EPS || wallSec < bestWall) {
      bestSec = sec
      bestWall = wallSec
    }
  }

  // Window ends at a node: find the latest moment it could have started.
  let i = from
  for (let end = from; end <= to; end++) {
    const target = dist[end] - length
    if (target < dist[from] - EPS) continue
    while (i + 1 <= end && dist[i + 1] <= target + EPS) i++
    const step = i + 1 <= end ? dist[i + 1] - dist[i] : 0
    const f = step > 0 ? Math.max(0, (target - dist[i]) / step) : 0
    const next = Math.min(i + 1, end)
    const sec = clock[end] - (clock[i] + f * (clock[next] - clock[i]))
    if (sec <= 0 || sec > bestSec + EPS) continue
    const wallSec = wall[end] - (wall[i] + f * (wall[next] - wall[i]))
    if (sec < bestSec - EPS || wallSec < bestWall) {
      bestSec = sec
      bestWall = wallSec
    }
  }
  return bestSec === Infinity ? null : { sec: bestSec, wallSec: bestWall }
}

// ---- splits, climb, heart rate ----

function kmSplits(nodes, heartSegments) {
  const splits = []
  const last = nodes[nodes.length - 1]
  let timerFrom = nodes[0].timer
  let wallFrom = nodes[0].wall
  let h = 0
  let j = 1
  for (let km = Math.floor(nodes[0].raw / 1000) + 1; km * 1000 <= last.raw + EPS; km++) {
    const target = km * 1000
    while (nodes[j].raw < target - EPS && j < nodes.length - 1) j++
    const a = nodes[j - 1]
    const b = nodes[j]
    const f = b.raw > a.raw ? Math.min(1, Math.max(0, (target - a.raw) / (b.raw - a.raw))) : 1
    const timer = a.timer + f * (b.timer - a.timer)
    const wall = a.wall + f * (b.wall - a.wall)

    let beats = 0
    let weight = 0
    while (h < heartSegments.length && heartSegments[h].mid <= wall) {
      beats += heartSegments[h].hr * heartSegments[h].sec
      weight += heartSegments[h].sec
      h++
    }
    splits.push({
      km,
      sec: Math.round(timer - timerFrom),
      pausedSec: Math.round(Math.max(0, wall - wallFrom - (timer - timerFrom))),
      avgHr: weight > 0 ? Math.round(beats / weight) : null,
    })
    timerFrom = timer
    wallFrom = wall
  }
  return splits
}

/** Total climb. Heights are smoothed, then a change only counts once it reaches 2 m. */
function elevationGain(points) {
  const raw = points.filter((p) => p.alt !== null)
  if (raw.length < 2) return null

  // A middle-of-three filter removes single bad readings.
  const alt = raw.map((p, i) => {
    if (i === 0 || i === raw.length - 1) return p.alt
    const [a, b, c] = [raw[i - 1].alt, p.alt, raw[i + 1].alt]
    return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))
  })

  // Then an average over 5 s either side.
  const smooth = []
  let lo = 0
  let hi = 0
  let sum = 0
  for (let i = 0; i < raw.length; i++) {
    while (hi < raw.length && raw[hi].t <= raw[i].t + 5) sum += alt[hi++]
    while (raw[lo].t < raw[i].t - 5) sum -= alt[lo++]
    smooth.push(sum / (hi - lo))
  }

  let gain = 0
  let low = smooth[0]
  let high = smooth[0]
  for (const a of smooth) {
    if (a > high) high = a
    if (high - low < 2) {
      // Not a climb yet: follow the ground down.
      if (a < low) {
        low = a
        high = a
      }
    } else if (high - a >= 2) {
      gain += high - low
      low = a
      high = a
    }
  }
  if (high - low >= 2) gain += high - low
  return Math.round(gain)
}

function heartRate(points, pauses) {
  const beats = points.filter((p) => p.hr !== null)
  if (!beats.length) return { avg: null, max: null, segments: [] }
  let max = 0
  let total = 0
  let weight = 0
  let k = 0
  const segments = []
  for (let i = 0; i < beats.length; i++) {
    max = Math.max(max, beats[i].hr)
    if (!i) continue
    const from = beats[i - 1].t
    const until = beats[i].t
    while (k < pauses.length && pauses[k].endSec <= from) k++
    const mid = (from + until) / 2
    if (k < pauses.length && pauses[k].startSec < until && (pauses[k].startSec <= mid || until - from > 30)) continue
    const segment = { mid, hr: (beats[i - 1].hr + beats[i].hr) / 2, sec: Math.min(until - from, 30) }
    segments.push(segment)
    total += segment.hr * segment.sec
    weight += segment.sec
  }
  const avg = weight > 0 ? total / weight : beats.reduce((s, p) => s + p.hr, 0) / beats.length
  return { avg: Math.round(avg), max: Math.round(max), segments }
}
