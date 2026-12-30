import { credibleRuns, DAY_MS, longestBetween, median, wholePct } from './util.js'

/** "Recent" means the last 30 days, by exact time. */
export const WINDOW_MS = 30 * DAY_MS

/** Recent runs that went more than 10% past the longest run of the 30 days before them, oldest first. */
export function recentJumps({ runs, nowMs, days }) {
  const { usable } = credibleRuns(runs, nowMs)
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
    jumpPct: before ? wholePct(r.distanceM / before.distanceM) : null,
  }
}

/**
 * The break a runner has just come back from: 30 days or more without a run, ended in the last 3 weeks. The first run
 * back has nothing recent to be compared with, so it never shows up as a jump. Null when there is no such break.
 */
export function recentBreak(usable, nowMs) {
  for (let i = usable.length - 1; i > 0; i--) {
    const backMs = usable[i].startMs
    if (backMs < nowMs - 21 * DAY_MS) return null
    const gapMs = backMs - usable[i - 1].startMs
    if (gapMs > WINDOW_MS) {
      return { back: usable[i], days: Math.floor(gapMs / DAY_MS), usualBeforeM: median(usable.slice(0, i).slice(-10).map((r) => r.distanceM)) }
    }
  }
  return null
}
