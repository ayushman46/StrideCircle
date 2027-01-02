const SAME_START_MS = 3 * 60_000
const SAME_DISTANCE = 0.05
/** A distance worked out from points is less exact. */
const SAME_FROM_POINTS = 0.12

/**
 * With `facts` (see read.js), the copy that can give a time over a distance comes before every other, and of two such copies
 * the one that was just read comes before the one this browser kept, which has no heart rate.
 */
const known = (run) => (run.facts?.efforts.length ? 8 : 0) + (run.facts && !run.kept ? 0.5 : 0) + (run.fromPoints ? 0 : 4) + (run.utcOffsetMin !== null ? 2 : 0) + (run.movingSec !== null ? 1 : 0)

/**
 * The same run from two files: a start within 3 minutes and a distance within 5%, as in mergeRuns. Not when the later one
 * began after the earlier one had ended: those are short repeats, each saved by itself.
 */
function isSame(a, b) {
  const [first, second] = a.ms <= b.ms ? [a, b] : [b, a]
  const apart = second.ms - first.ms
  return apart <= SAME_START_MS && Math.abs(a.distanceM - b.distanceM) <= (a.fromPoints || b.fromPoints ? SAME_FROM_POINTS : SAME_DISTANCE) * Math.max(a.distanceM, b.distanceM) &&
    !(first.movingSec !== null && apart > 0 && apart >= first.movingSec * 1000)
}

/** Each run once, the earliest first. The copy that knows most is kept, and gets from the others what it does not know. */
export function withoutDoubles(runs) {
  const spans = new Map() // kept runs by their stretch of 3 minutes, so a long list stays quick
  const kept = []
  const all = runs.map((run) => ({ ...run, ms: Date.parse(run.startAt) })).sort((a, b) => known(b) - known(a) || a.ms - b.ms)
  for (const run of all) {
    const span = Math.floor(run.ms / SAME_START_MS)
    const same = [span - 1, span, span + 1].flatMap((key) => spans.get(key) ?? []).find((other) => isSame(other, run))
    if (same) {
      same.utcOffsetMin ??= run.utcOffsetMin
      same.movingSec ??= run.movingSec
      continue
    }
    kept.push(run)
    if (spans.has(span)) spans.get(span).push(run)
    else spans.set(span, [run])
  }
  return kept.sort((a, b) => a.ms - b.ms).map(({ startAt, utcOffsetMin, distanceM, movingSec, source, fromPoints, facts, kept: wasKept }) =>
    ({ startAt, utcOffsetMin, distanceM, movingSec, source, ...(fromPoints && { fromPoints }), ...(facts && { facts }), ...(wasKept && { kept: true }) }))
}
