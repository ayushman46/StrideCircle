import { DAY_MS, longestBetween, round1, usableRuns } from './util.js'

/** "Recent" means the last 30 days, by exact time. */
export const WINDOW_MS = 30 * DAY_MS

/** Recent runs that went more than 10% past the longest run of the 30 days before them, oldest first. */
export function recentJumps({ runs, nowMs, days }) {
  const usable = usableRuns(runs, nowMs)
  return usable
    .filter((r) => r.startMs >= nowMs - days * DAY_MS)
    .map((r) => ({ ...r, ...jumpBefore(usable, r) }))
    .filter((r) => r.longestBeforeM !== null && r.distanceM / r.longestBeforeM > 1.1 + 1e-9)
}

/** How far a run went past the longest run in the 30 days before it. Null when there was nothing to compare with. */
export function jumpBefore(usable, r) {
  const before = longestBetween(usable, r.startMs - WINDOW_MS, r.startMs, false)
  return {
    longestBeforeM: before ? before.distanceM : null,
    jumpPct: before ? round1((r.distanceM / before.distanceM - 1) * 100) : null,
  }
}
