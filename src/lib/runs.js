import { newestFirst } from '../../shared/runs-page.js'

// The Runs list is read a page at a time, back to the first run there is.
export const RUNS_PAGE = 50

const MONTH_MS = 30 * 86_400_000

/**
 * The pages read so far as one list, in the order of the list, each run once. A page read later is newer, so its
 * row replaces an earlier row of the same run: one with the same id (its brand corrected the start in between), or
 * one that is a copy of it, which `copyIds` names (a second watch's recording arrived in between).
 */
export function listOf(pages) {
  const rows = new Map()
  const rowOf = new Map() // the id of a run or of one of its copies -> the id of the row that shows it
  for (const run of pages.flatMap((page) => page.runs)) {
    const ids = [run.id, ...(run.copyIds ?? [])]
    for (const id of ids) rows.delete(rowOf.get(id))
    rows.set(run.id, run)
    for (const id of ids) rowOf.set(id, run.id)
  }
  return [...rows.values()].sort(newestFirst)
}

/**
 * What the page has to say about its last request: 'more' when the next page of runs did not arrive, 'refresh' when
 * a newer copy of the list did not and the one on screen may be old, null when nothing is wrong or nothing is shown.
 */
export function listTrouble(query) {
  if (!query.isError || !query.data) return null
  return query.isFetchNextPageError ? 'more' : 'refresh'
}

/**
 * How often the runner ran in the 30 days before `now`, among the runs read so far. `orMore` is true only while that
 * cannot be the whole count: older pages are still unread, and every run read so far is inside the 30 days.
 */
export function pastMonth(runs, hasMore, now) {
  const count = runs.filter((run) => now - Date.parse(run.startAt) <= MONTH_MS).length
  return { count, orMore: hasMore && count > 0 && count === runs.length }
}
