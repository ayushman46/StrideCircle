// Which runs the answers about today look at. The server asks its store for these (server/lib/runner.js), and the page
// for a runner's own files (src/lib/myruns.js) picks the same ones, so that the same runs give the same answer.
// docs/ARCHITECTURE.md, "What a page reads", gives the reason for each number.
const DAY_MS = 24 * 60 * 60 * 1000

/** A run is compared with the 120 days before it, and the latest run can itself be four weeks old. */
export const HISTORY_DAYS = 150
const BACK_DAYS = 21 // a return from a break counts for three weeks
const RUNS_BEFORE = 30 // the 12 starts and 10 distances a break is judged by, in up to three brands' copies

const daysBefore = (nowIso, days) => new Date(Date.parse(nowIso) - days * DAY_MS).toISOString()

export const windowStart = (nowIso) => daysBefore(nowIso, HISTORY_DAYS)

/** How many runs from before the window are still needed, beside `recent`, those that are in it. None when 0 or less. */
export function olderNeeded(recent, nowIso) {
  const backFrom = daysBefore(nowIso, BACK_DAYS)
  return RUNS_BEFORE - recent.filter((run) => run.startAt < backFrom).length
}

/** The same choice from a list that is there as a whole. `runs` is newest first, with `startAt` as toISOString writes it. */
export function runsInWindow(runs, nowIso) {
  const since = windowStart(nowIso)
  const recent = runs.filter((run) => run.startAt >= since)
  return [...recent, ...runs.filter((run) => run.startAt < since).slice(0, Math.max(0, olderNeeded(recent, nowIso)))]
}
