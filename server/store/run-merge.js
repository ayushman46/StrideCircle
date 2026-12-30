// One rule for both drivers: how a freshly imported run meets the copy already stored.

export const RUN_FIELDS = [
  'startAt', 'utcOffsetMin', 'name', 'sport', 'distanceM', 'elapsedSec', 'timerSec', 'pausedSec', 'pauseCount',
  'elevationGainM', 'avgHr', 'maxHr', 'startLat', 'startLon', 'efforts', 'splits', 'detail', 'weather', 'sleepMin',
]
export const RACE_FIELDS = ['isRace', 'raceDistanceM', 'officialTimeSec']

const RANK = { summary: 0, splits: 1, samples: 2 }
const rank = (run) => RANK[run.detail] ?? 0
const isEmpty = (value) => value === null || value === undefined || (Array.isArray(value) && value.length === 0)
// Postgres jsonb does not keep key order, so compare with sorted keys.
const canonical = (value) =>
  JSON.stringify(value ?? null, (key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )
const same = (a, b) => canonical(a) === canonical(b)

const DEFAULTS = { utcOffsetMin: 0, name: 'Run', sport: 'run', efforts: [], splits: [], detail: 'summary' }

/** The importable part of a run, with every field present. Race fields are never taken from an import. */
export const importableRun = (run) => ({
  ...Object.fromEntries(RUN_FIELDS.map((field) => [field, run[field] ?? DEFAULTS[field] ?? null])),
  startAt: new Date(run.startAt).toISOString(),
})

/**
 * Returns the fields to store, or null when nothing would change.
 * Richer or equal detail wins, poorer detail only fills gaps, and a known value is never replaced by nothing.
 */
export const mergeStoredRun = (existing, incoming) => {
  const fresh = importableRun(incoming)
  const poorer = rank(fresh) < rank(existing)
  const merged = {}
  for (const field of RUN_FIELDS) {
    const keep = isEmpty(fresh[field]) || (poorer && !isEmpty(existing[field]))
    merged[field] = keep ? existing[field] : fresh[field]
  }
  return RUN_FIELDS.every((field) => same(merged[field], existing[field])) ? null : merged
}

/** The last copy wins when one import lists the same run twice. */
export const uniqueByKey = (items, keyOf) => [...new Map(items.map((item) => [keyOf(item), item])).values()]
