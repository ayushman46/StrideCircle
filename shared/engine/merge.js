import { list, num, positive, toMs } from './util.js'

const DETAIL_RANK = { samples: 3, splits: 2, summary: 1 }

/**
 * Removes the second copy when two brands recorded the same run. Keeps the copy with the most detail, and carries over
 * what the runner or we added to the other copy (race result, weather, sleep).
 */
export function mergeRuns(runs) {
  const kept = []
  const undated = []
  const entries = list(runs).map((run, order) => ({ run, order, ms: toMs(run.startAt), m: positive(run.distanceM) }))
  for (const e of entries) if (e.ms === null || e.m === null) undated.push(e)

  const dated = entries.filter((e) => e.ms !== null && e.m !== null).sort((a, b) => a.ms - b.ms || a.order - b.order)
  for (const entry of dated) {
    let match = -1
    for (let i = kept.length - 1; i >= 0 && entry.ms - kept[i].ms <= 180000; i--) {
      if (isSameRun(kept[i], entry)) {
        match = i
        break
      }
    }
    if (match < 0) {
      kept.push({ ...entry, providers: new Set([entry.run.provider]) })
      continue
    }
    const other = kept[match]
    const better = richness(entry.run) > richness(other.run)
    other.run = better ? combine(entry.run, other.run) : combine(other.run, entry.run)
    other.m = better ? entry.m : other.m
    other.order = Math.min(other.order, entry.order)
    other.providers.add(entry.run.provider)
  }
  return [...kept, ...undated].sort((a, b) => a.order - b.order).map((e) => e.run)
}

function isSameRun(a, b) {
  if (a.run.id != null && a.run.id === b.run.id) return true
  const provider = b.run.provider
  if (provider != null && a.providers.has(provider)) {
    // One brand never records two runs at once: two starts close together are short repeats, unless the id matches.
    return a.run.providerRunId != null && a.run.provider === provider && a.run.providerRunId === b.run.providerRunId
  }
  return Math.abs(a.m - b.m) <= 0.05 * Math.max(a.m, b.m) + 1e-9
}

function richness(run) {
  const extras = [run.avgHr, run.elevationGainM, run.pausedSec].filter((v) => num(v) !== null).length
  return (DETAIL_RANK[run.detail] ?? 0) * 100 + list(run.efforts).length * 4 + extras
}

function combine(best, other) {
  const merged = { ...best }
  if (!best.isRace && other.isRace) {
    merged.isRace = true
    merged.raceDistanceM = other.raceDistanceM ?? null
    merged.officialTimeSec = other.officialTimeSec ?? null
  }
  if (!best.weather && other.weather) merged.weather = other.weather
  if (num(best.sleepMin) === null && num(other.sleepMin) !== null) merged.sleepMin = other.sleepMin
  return merged
}
