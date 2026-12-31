const WEEK_MS = 7 * 86_400_000

/**
 * The run a check-in on its own page is about: the runner's last run, while it is under a week old and has no
 * check-in yet. Nobody remembers how a run from last month felt. Null when there is none, and the page then asks
 * about pain only.
 */
export function runToCheckIn(lastRun, nowMs) {
  const startMs = Date.parse(lastRun?.run?.startAt)
  if (!lastRun?.run?.id || lastRun.checkedIn || Number.isNaN(startMs)) return null
  return nowMs - startMs < WEEK_MS && startMs <= nowMs ? lastRun.run : null
}
