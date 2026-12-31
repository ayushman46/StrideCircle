// The Runs list is read a page at a time. A page ends at a mark, the start and the id of its last run, and the next
// page is whatever stands behind that mark now. A run that arrives in between moves nothing, and two runs that began
// in the same millisecond are told apart by their ids. The server and the dev mock share this, so they cannot differ.

/** The order of the list: the latest start first, and the lower id first where two runs began together. */
export const newestFirst = (a, b) => (a.startAt < b.startAt ? 1 : a.startAt > b.startAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** The mark as it travels in an address: '1798524000000_<id>'. */
export const cursorOf = (run) => `${Date.parse(run.startAt)}_${run.id}`

/** The mark behind a cursor, `{ startAt, id }`, or null when the text is not one. */
export function readCursor(text) {
  const [, ms, id] = /^(\d{1,16})_(.+)$/s.exec(text ?? '') ?? []
  const start = new Date(Number(ms))
  return id && !Number.isNaN(start.getTime()) ? { startAt: start.toISOString(), id } : null
}

/** Of runs in the order of the list, those that stand behind the mark. Without a mark, all of them. */
export const runsAfter = (runs, mark) => (mark ? runs.filter((run) => newestFirst(mark, run) < 0) : runs)

/**
 * The first `limit` of those runs, and the cursor for the next page: null at the end of the list. `maybeMore` is for
 * a reader who has not seen the end: runs may follow the ones given here.
 */
export function pageOf(runs, limit, maybeMore = false) {
  const page = runs.slice(0, limit)
  return { runs: page, next: page.length > 0 && (maybeMore || runs.length > limit) ? cursorOf(page.at(-1)) : null }
}
