// Small helpers shared by the engine modules. Nothing here reads the clock.

export const DAY_MS = 86400000

export const DISTANCES = [
  { distanceM: 1000, label: '1 km' },
  { distanceM: 1609.34, label: '1 mile' },
  { distanceM: 5000, label: '5 km' },
  { distanceM: 10000, label: '10 km' },
  { distanceM: 21097.5, label: 'Half marathon' },
  { distanceM: 42195, label: 'Marathon' },
]

/** A finite number, or null. Null, undefined, '', NaN and booleans are all "unknown". */
export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

export function positive(value) {
  const n = num(value)
  return n !== null && n > 0 ? n : null
}

/** Milliseconds for an ISO string (or number / Date), or null. */
export function toMs(value) {
  if (value === null || value === undefined || value === '') return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export function list(value) {
  return Array.isArray(value) ? value.filter((item) => item !== null && typeof item === 'object') : []
}

export function median(values) {
  const sorted = values.filter((v) => num(v) !== null).sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function round1(value) {
  const rounded = Math.round(value * 10) / 10
  return rounded === 0 ? 0 : rounded
}

/** Rounds DOWN to 0.1 without being caught out by values such as 8.799999999. */
export function floor1(value) {
  return Math.floor(value * 10 + 1e-6) / 10
}

const FURTHEST_WEST_MIN = -720
const FURTHEST_EAST_MIN = 840

/**
 * How far a clock was ahead of UTC, in whole minutes. Anything else than a number from -12:00 to +14:00 counts as
 * missing, and missing is 0: the same UTC the server stores for a run when neither the brand, the watch file nor the
 * runner's own time zone says where it was. Every day and time of a run goes through here.
 */
export function offsetOf(value) {
  const minutes = Math.round(num(value) ?? 0)
  return minutes >= FURTHEST_WEST_MIN && minutes <= FURTHEST_EAST_MIN ? minutes + 0 : 0
}

/** The runner's calendar day, 'YYYY-MM-DD'. */
export function localDay(ms, offsetMin = 0) {
  return new Date(ms + offsetOf(offsetMin) * 60000).toISOString().slice(0, 10)
}

export function runId(run) {
  return run?.id ?? run?.providerRunId ?? null
}

/**
 * A difference in whole percent, for display. Rounding never moves it to the other side of the 10% guide, of 30% (where
 * "a bit far" becomes "a big jump") or of double: 10.04 shows as 11, not 10.
 */
export function wholePct(ratio) {
  const exact = (ratio - 1) * 100
  const rounded = Math.round(exact)
  for (const edge of [10, 30, 100]) if (exact > edge + 1e-7 && rounded <= edge) return edge + 1
  return rounded === 0 ? 0 : rounded
}

/** Less than any world record needs for this distance, so quicker than this is a recording error. */
function fastestPossibleSec(distanceM) {
  if (distanceM < 1000) return distanceM / 10.5
  if (distanceM <= 42195) return 200 * (distanceM / 1500) ** 1.06
  return 200 * (42195 / 1500) ** 1.06 * (distanceM / 42195) ** 1.25
}

export function isPossibleTime(distanceM, sec) {
  return sec >= fastestPossibleSec(distanceM)
}

export const SHORTEST_RUN_M = 200 // less than this is a watch started by accident
export const FASTEST_KM_SEC = 125

/** False when the recording cannot be a run: the speed is impossible overall, or in a tenth or more of its kilometres. */
function isPossibleRun(run, distanceM) {
  if (distanceM < SHORTEST_RUN_M) return false
  const sec = timerSeconds(run)
  if (sec !== null && !isPossibleTime(distanceM, sec)) return false
  const impossibleKm = list(run.splits).filter((s) => num(s.sec) !== null && s.sec < FASTEST_KM_SEC).length
  return impossibleKm * 10000 < distanceM || impossibleKm === 0
}

function datedRuns(runs, nowMs) {
  return list(runs)
    .map((run) => ({ run, startMs: toMs(run.startAt), distanceM: positive(run.distanceM) }))
    .filter((r) => r.startMs !== null && r.distanceM !== null && r.startMs <= nowMs)
    .sort((a, b) => a.startMs - b.startMs)
}

/** Runs with a usable start, distance and speed that began at or before `nowMs`, oldest first. */
export function usableRuns(runs, nowMs = Infinity) {
  return datedRuns(runs, nowMs).filter((r) => isPossibleRun(r.run, r.distanceM))
}

const ENOUGH_RUNS = 4
const WALK_KM_SEC = 570 // slower than 9:30 per km, and half as slow again as usual: a walk, for this runner
const RIDE_M = 3000 // a short run can be very fast. From here on, the pace of the whole recording is judged
const RIDE_PACE = 0.6 // of the usual pace: quicker than this is a ride
const NEAR_BEST = 1.4 // times the fastest a human could run: 10 km in 34:52, about 17 km/h. Few runners, many bike rides
const QUICK = 2 // times the same: 10 km in 49:48. Nothing slower is held back for being unlike the other runs

/** A walk saved as a run by someone who normally runs. Races, trail runs and ultras have walking in them, so they stay. */
export function looksLikeWalk(run, usualPace) {
  const pace = paceOf(run)
  if (!usualPace || pace === null || run.isRace === true || run.sport === 'trail' || run.distanceM > 42500) return false
  return pace >= WALK_KM_SEC && pace >= usualPace * 1.5
}

/**
 * A recording we cannot place, while fewer than 5 runs say what is usual for this runner. It is 3 km or more, not marked
 * as a race, and either
 * - quick enough to win most local races, whatever else there is, or
 * - quicker than 5:00 a kilometre or so, and far quicker than the quickest of the runner's other runs.
 * A bike ride looks the same to a watch that counts no steps, and a runner that fast is rare. So it is held back, not
 * called a ride, until more runs or the runner say which it was. `others` are the paces of the other runs of this kind.
 */
function isTooFastToPlace(r, others) {
  if (r.run.isRace === true || r.distanceM < RIDE_M) return false
  const pace = paceOf(r.run)
  const best = fastestPossibleSec(r.distanceM) / (r.distanceM / 1000)
  return pace < best * NEAR_BEST || (pace < best * QUICK && others.length > 0 && pace < Math.min(...others) * RIDE_PACE)
}

/**
 * Usable runs that also look like this runner's own: not a bike or car ride, not a walk, and not a watch left on for a day.
 * `leftOut` holds the recordings that were dropped, so an answer can say so. `isUnsure` marks those we could not place.
 */
export function credibleRuns(runs, nowMs = Infinity) {
  const all = datedRuns(runs, nowMs)
  const possible = all.filter((r) => isPossibleRun(r.run, r.distanceM))

  const usualPace = new Map()
  for (const sport of new Set(possible.map((r) => r.run.sport))) {
    const paces = possible.filter((r) => r.run.sport === sport).map((r) => paceOf(r.run)).filter((p) => p !== null)
    if (paces.length > ENOUGH_RUNS) usualPace.set(sport, median(paces))
  }
  const ordinary = possible.filter((r) => r.distanceM <= 50000)
  const longestOrdinaryM = ordinary.reduce((m, r) => Math.max(m, r.distanceM), 0)

  // Only for a kind of run with too few to say what is usual, so there are never more than 4 to compare.
  const few = possible.filter((r) => !usualPace.has(r.run.sport) && paceOf(r.run) !== null)
  const unsure = new Set(
    few.filter((r) => isTooFastToPlace(r, few.filter((o) => o !== r && o.run.sport === r.run.sport).map((o) => paceOf(o.run)))),
  )
  const isCredible = (r) => {
    const pace = paceOf(r.run)
    const usual = usualPace.get(r.run.sport)
    if (unsure.has(r)) return false
    if (usual && pace !== null && r.run.isRace !== true && r.distanceM >= RIDE_M && pace < usual * RIDE_PACE) return false
    if (looksLikeWalk(r.run, usual)) return false
    return r.distanceM <= 50000 || r.run.isRace === true || ordinary.length < ENOUGH_RUNS || r.distanceM <= longestOrdinaryM * 6
  }
  const usable = possible.filter(isCredible)
  const kept = new Set(usable)
  const leftOut = all
    .filter((r) => !kept.has(r) && r.distanceM >= SHORTEST_RUN_M)
    .map((r) => ({ ...r, isWalk: looksLikeWalk(r.run, usualPace.get(r.run.sport)), isUnsure: unsure.has(r) }))
  return { usable, leftOut }
}

/** The longest run that started in [fromMs, toMs) or [fromMs, toMs] when `inclusive`. */
export function longestBetween(usable, fromMs, untilMs, inclusive = true) {
  let best = null
  for (const r of usable) {
    if (r.startMs < fromMs || r.startMs > untilMs || (!inclusive && r.startMs === untilMs)) continue
    if (!best || r.distanceM > best.distanceM) best = r
  }
  return best
}

/** Time zone offset of the most recent run, or of the runner's device before there is one: whose day it is. */
export function latestOffset(usable, profile) {
  return offsetOf(num(usable[usable.length - 1]?.run.utcOffsetMin) ?? profile?.utcOffsetMin)
}

/** Seconds on the watch, pauses left out. */
export function timerSeconds(run) {
  const timer = positive(run?.timerSec)
  if (timer !== null) return timer
  const elapsed = positive(run?.elapsedSec)
  return elapsed === null ? null : positive(elapsed - (num(run.pausedSec) ?? 0))
}

export function paceOf(run) {
  const sec = timerSeconds(run)
  const distanceM = positive(run?.distanceM)
  return sec === null || distanceM === null ? null : sec / (distanceM / 1000)
}

export function distanceLabel(distanceM) {
  const known = DISTANCES.find((d) => Math.abs(d.distanceM - distanceM) <= 1)
  if (known) return known.label
  const km = Math.round(distanceM / 100) / 10
  return `${km} km`
}
