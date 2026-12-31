import { heldBackText } from './safe.js'
import { credibleRuns, DISTANCES, isPossibleTime, list, num, offsetOf, positive, runId, toMs } from './util.js'

/**
 * Best times per distance, two ways: without stopping, and what the watch claims once pauses are hidden.
 * Only distances with at least one time are returned. Times no human could run are GPS errors, not records.
 * `sure` says in one sentence how far to trust them, as every other answer does.
 * `heldBack` names a recording that was too fast to place, and so gave no record.
 */
export function honestRecords({ runs, nowIso } = {}) {
  const { usable, leftOut } = credibleRuns(runs, toMs(nowIso) ?? Infinity) // with `nowIso`, a run dated after it is no record
  const time = (sec, distanceM) => {
    const value = positive(sec)
    return value !== null && isPossibleTime(distanceM, value) ? value : null
  }
  const records = []
  const measured = new Set() // runs that gave at least one believable time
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
        if (nonstopSec !== null || watchSec !== null) measured.add(run)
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
  // A recording we could not place may hold a faster time. `heldBack` says so, and is only there when one was held back.
  const heldBack = heldBackText(leftOut.filter((r) => list(r.run.efforts).length))
  // With no record there is nothing to be sure about, and the answer is the empty list alone.
  return { records, ...(records.length ? howSure(measured.size) : {}), ...(heldBack ? { heldBack } : {}) }
}

/**
 * A record is only the best of the runs we could measure. With few of them, a faster run may well exist that the
 * watch sent without detail, or never sent at all.
 */
function howSure(count) {
  if (count >= 10) {
    return { confidence: 'high', sure: `We are fairly sure, because these are the fastest of ${count} runs your watch sent in detail.` }
  }
  if (count >= 3) {
    return { confidence: 'medium', sure: `We are moderately sure, because only ${count} runs came in enough detail to measure.` }
  }
  return {
    confidence: 'low',
    sure: `We are not very sure this is your best, because only ${count === 1 ? 'one run' : 'two runs'} came in enough detail to measure.`,
  }
}
