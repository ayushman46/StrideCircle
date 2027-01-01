import { DAY_MS, longestBetween, median, positive, toMs, wholePct } from './util.js'

/** "Recent" means the last 30 days, by exact time. */
export const WINDOW_MS = 30 * DAY_MS

/** The past 16 weeks: long enough to hold the long runs of a race build, and the weeks of easing off after them. */
export const BUILD_MS = 112 * DAY_MS

/** What the runner told us their longest run was, while it is still less than 30 days old. */
export function declaredLongest(profile, nowMs) {
  const km = positive(profile?.declaredLongestKm)
  const atMs = toMs(profile?.declaredLongestAt)
  if (km === null || atMs === null) return null
  // A plain date can look a few hours ahead of UTC for runners in the east.
  if (atMs < nowMs - WINDOW_MS || atMs > nowMs + DAY_MS) return null
  return { distanceM: km * 1000, at: profile.declaredLongestAt }
}

// A step only counts as a jump when it is also this much further. The study behind the 10% guide followed people who
// ran several kilometres at a time. For someone whose longest run is 2 km, 10% is 200 m: two minutes on their feet, and
// about what a watch gets wrong on a short run. Half a kilometre is the smallest step we are willing to call a step.
const MIN_STEP_M = 500

/** More than 10% past `longestBeforeM`, and by enough metres to mean something. */
export function isJump(distanceM, longestBeforeM) {
  return longestBeforeM !== null && distanceM / longestBeforeM > 1.1 + 1e-9 && distanceM - longestBeforeM >= MIN_STEP_M
}

/** Recent runs that were a jump from the longest run of the 30 days before them, oldest first. */
export function recentJumps({ usable, nowMs, days }) {
  return usable
    .filter((r) => r.startMs >= nowMs - days * DAY_MS)
    .map((r) => ({ ...r, ...jumpBefore(usable, r) }))
    .filter((r) => isJump(r.distanceM, r.longestBeforeM))
}

/** How far a run went past the longest run in the 30 days before it. Null when there was nothing to compare with. */
export function jumpBefore(usable, r) {
  const before = longestBetween(usable, r.startMs - WINDOW_MS, r.startMs, false)
  return {
    longestBeforeM: before ? before.distanceM : null,
    jumpPct: before ? wholePct(r.distanceM / before.distanceM) : null,
  }
}

export const BREAK_MS = 14 * DAY_MS

/**
 * A break of two weeks or more: one that is still going on (`back` is null), or one that ended lately. After a month off the
 * return counts as recent for 3 weeks, after a shorter one for 10 days. The first run back has nothing recent to be compared
 * with, so it never shows up as a jump. `shortDays` is how long the return from a shorter break counts: 10 days for the
 * distances, and 21 for hard efforts. For someone who always runs this seldom it is not a break. Null when there is none.
 */
export function recentBreak(usable, nowMs, shortDays = 10) {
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
    if (isBreak(gapMs) && (gapMs > WINDOW_MS || starts[i] >= nowMs - shortDays * DAY_MS)) return describe(i, gapMs, usable[i])
  }
  return null
}

/** 60 -> '60% longer than', 300 -> '4 times as long as' */
export function jumpWords(jumpPct) {
  return jumpPct <= 100 ? `${jumpPct}% longer than` : `${Math.round(jumpPct / 10 + 10) / 10} times as long as`
}
