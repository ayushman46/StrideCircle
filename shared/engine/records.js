import { DISTANCES, list, num, positive, runId, usableRuns } from './util.js'

/**
 * Best times per distance, two ways: without stopping, and what the watch claims once pauses are hidden.
 * Only distances with at least one time are returned.
 */
export function honestRecords({ runs } = {}) {
  const usable = usableRuns(runs)
  const records = []
  for (const { distanceM, label } of DISTANCES) {
    let nonstop = null
    let watch = null
    for (const { run } of usable) {
      for (const effort of list(run.efforts)) {
        if (Math.abs((num(effort.distanceM) ?? 0) - distanceM) > 1) continue
        const nonstopSec = positive(effort.nonstopSec)
        const watchSec = positive(effort.watchSec)
        if (nonstopSec !== null && (!nonstop || nonstopSec < nonstop.sec)) {
          nonstop = { sec: nonstopSec, runId: runId(run), startAt: run.startAt }
        }
        if (watchSec !== null && (!watch || watchSec < watch.sec)) {
          watch = {
            sec: watchSec,
            pausedSec: num(effort.watchPausedSec) ?? 0,
            runId: runId(run),
            startAt: run.startAt,
          }
        }
      }
    }
    if (!nonstop && !watch) continue
    records.push({ distanceM, label, nonstop, watch, differs: watch !== null && watch.sec !== nonstop?.sec })
  }
  return { records }
}
