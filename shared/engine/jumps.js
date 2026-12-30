import { DAY_MS, longestBetween, median, wholePct } from './util.js'

/** "Recent" means the last 30 days, by exact time. */
export const WINDOW_MS = 30 * DAY_MS

/** Recent runs that went more than 10% past the longest run of the 30 days before them, oldest first. */
export function recentJumps({ usable, nowMs, days }) {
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

const BREAK_MS = 14 * DAY_MS

/**
 * A break of two weeks or more: one that is still going on (`back` is null), or one that ended lately. After a month off the
 * return counts as recent for 3 weeks, after a shorter one for 10 days. The first run back has nothing recent to be compared
 * with, so it never shows up as a jump. For someone who always runs this seldom it is not a break. Null when there is none.
 */
export function recentBreak(usable, nowMs) {
  const starts = usable.map((r) => r.startMs)
  const usualGapMs = median(starts.slice(-12).map((ms, i, all) => (i ? ms - all[i - 1] : null)).filter((ms) => ms !== null)) ?? 0
  const isBreak = (gapMs) => gapMs > WINDOW_MS || (gapMs >= BREAK_MS && gapMs >= usualGapMs * 2.5)
  const describe = (count, gapMs, back) => ({
    back,
    days: Math.floor(gapMs / DAY_MS),
    usualBeforeM: median(usable.slice(0, count).slice(-10).map((r) => r.distanceM)),
  })
  const last = starts.length - 1
  if (last >= 0 && isBreak(nowMs - starts[last])) return describe(starts.length, nowMs - starts[last], null)
  for (let i = last; i > 0; i--) {
    if (starts[i] < nowMs - 21 * DAY_MS) return null
    const gapMs = starts[i] - starts[i - 1]
    if (isBreak(gapMs) && (gapMs > WINDOW_MS || starts[i] >= nowMs - 10 * DAY_MS)) return describe(i, gapMs, usable[i])
  }
  return null
}

/** 60 -> '60% longer than', 300 -> '4 times as long as' */
export function jumpWords(jumpPct) {
  return jumpPct <= 100 ? `${jumpPct}% longer than` : `${Math.round(jumpPct / 10 + 10) / 10} times as long as`
}
