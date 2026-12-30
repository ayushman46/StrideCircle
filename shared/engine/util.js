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

/** The runner's calendar day, 'YYYY-MM-DD'. */
export function localDay(ms, offsetMin = 0) {
  return new Date(ms + (num(offsetMin) ?? 0) * 60000).toISOString().slice(0, 10)
}

export function runId(run) {
  return run?.id ?? run?.providerRunId ?? null
}

/** Runs with a usable start and distance that began at or before `nowMs`, oldest first. */
export function usableRuns(runs, nowMs = Infinity) {
  return list(runs)
    .map((run) => ({ run, startMs: toMs(run.startAt), distanceM: positive(run.distanceM) }))
    .filter((r) => r.startMs !== null && r.distanceM !== null && r.startMs <= nowMs)
    .sort((a, b) => a.startMs - b.startMs)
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

/** Time zone offset of the most recent run, so days match the runner's own calendar. */
export function latestOffset(usable) {
  return num(usable[usable.length - 1]?.run.utcOffsetMin) ?? 0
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
