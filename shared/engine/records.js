import { credibleRuns, DISTANCES, isPossibleTime, list, num, offsetOf, positive, runId } from './util.js'

/**
 * Best times per distance, two ways: without stopping, and what the watch claims once pauses are hidden.
 * Only distances with at least one time are returned. Times no human could run are GPS errors, not records.
 */
export function honestRecords({ runs } = {}) {
  const { usable } = credibleRuns(runs)
  const time = (sec, distanceM) => {
    const value = positive(sec)
    return value !== null && isPossibleTime(distanceM, value) ? value : null
  }
  const records = []
  for (const { distanceM, label } of DISTANCES) {
    let nonstop = null
    let watch = null
    for (const { run } of usable) {
      // The start goes out with its offset, so the page can show the day the runner had.
      const from = { runId: runId(run), startAt: run.startAt, utcOffsetMin: offsetOf(run.utcOffsetMin) }
      for (const effort of list(run.efforts)) {
        if (Math.abs((num(effort.distanceM) ?? 0) - distanceM) > 1) continue
        const nonstopSec = time(effort.nonstopSec, distanceM)
        const watchSec = time(effort.watchSec, distanceM)
        if (nonstopSec !== null && (!nonstop || nonstopSec < nonstop.sec)) {
          nonstop = { sec: nonstopSec, ...from }
        }
        if (watchSec !== null && (!watch || watchSec < watch.sec)) {
          watch = { sec: watchSec, pausedSec: num(effort.watchPausedSec) ?? 0, ...from }
        }
      }
    }
    if (!nonstop && !watch) continue
    records.push({ distanceM, label, nonstop, watch, differs: watch !== null && watch.sec !== nonstop?.sec })
  }
  return { records }
}
