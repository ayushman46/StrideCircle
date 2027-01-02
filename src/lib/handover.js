// A runner's own runs between two pages of this site: in the memory of the open page, and nowhere else. Gone when the tab is
// closed or loaded again.

import { localDay } from './dates.js'

let here = null
/** What the page for a runner's own files holds, so that a look at another page does not lose it. Without the health answer. */
export const held = () => here
export const hold = (state) => {
  here = state
}

let handed = null
/** What Plan check takes over: `{ files, longestKm, longestRun, isNew }`, where `longestRun` says when that run was. It stands until the runs are taken away, here or there. */
export const handedOver = () => handed
/** Plan check needs when, how far and how long. It gets no more than that, and only runs that count (`isCounted`, see counted.js). */
export const handOver = (runs, longestKm = null, longestRun = null) => {
  handed = runs && {
    files: {
      runs: runs.map(({ startAt, utcOffsetMin, distanceM, movingSec, source, fromPoints }) =>
        ({ startAt, utcOffsetMin, distanceM, movingSec, source, ...(fromPoints && { fromPoints }), isCounted: true })),
      skipped: [],
    },
    longestKm,
    longestRun: longestRun && { startAt: longestRun.startAt, utcOffsetMin: longestRun.utcOffsetMin },
    isNew: true,
  }
}
/** Plan check has them: what the runner types there from now on is the newer word. */
export const takeOver = () => {
  if (handed) handed = { ...handed, isNew: false }
}

let unwellOn = null
/**
 * The runner said they are ill or something hurts: every page with distances goes by it until they say something else, for the
 * rest of that day. In the memory of the open page alone, and never stored.
 */
export const sayUnwell = (isUnwell) => {
  unwellOn = isUnwell ? localDay(new Date()) : null
}
export const saidUnwell = () => unwellOn !== null && unwellOn === localDay(new Date())
