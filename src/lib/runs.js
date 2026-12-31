// The Runs list is read a page at a time, back to the first run there is.
export const RUNS_PAGE = 50

const MONTH_MS = 30 * 86_400_000

/**
 * The pages read so far as one list, newest first, each run once. A run can stand on two pages when its brand
 * corrected its start between the reading of one and the next.
 */
export function listOf(pages) {
  const seen = new Set()
  return pages.flatMap((page) => page.runs).filter((run) => !seen.has(run.id) && seen.add(run.id))
}

/**
 * How often the runner ran in the 30 days before `now`, among the runs read so far. `orMore` is true only while that
 * cannot be the whole count: older pages are still unread, and every run read so far is inside the 30 days.
 */
export function pastMonth(runs, hasMore, now) {
  const count = runs.filter((run) => now - Date.parse(run.startAt) <= MONTH_MS).length
  return { count, orMore: hasMore && count > 0 && count === runs.length }
}
