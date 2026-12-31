// One rule for both drivers: how a freshly imported run meets the copy already stored.

import { FASTEST_KM_SEC } from '../../shared/engine/util.js'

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
export const same = (a, b) => canonical(a) === canonical(b)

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

/**
 * What the records page needs of every run a runner ever made: enough to tell copies of one run apart, to tell a
 * run from a bike ride, and the fastest stretches. `splits` holds only the kilometres no human could have run.
 */
export const OUTLINE_FIELDS = [
  'startAt', 'utcOffsetMin', 'sport', 'distanceM', 'elapsedSec', 'timerSec', 'pausedSec', 'elevationGainM', 'avgHr',
  'efforts', 'splits', 'detail', ...RACE_FIELDS,
]
export const fastSplits = (splits) => splits.filter((split) => typeof split?.sec === 'number' && split.sec < FASTEST_KM_SEC)

/**
 * Whether a race range is the one saved last, so it need not be saved again. With `slack`, a share of the middle
 * time, the three times may each have moved that far. The same rule as sc_save_prediction in the schema.
 */
export const sameRange = (last, fresh, slack = 0) =>
  same(last.confidence ?? null, fresh.confidence ?? null) &&
  same(last.basis ?? null, fresh.basis ?? null) &&
  ['lowSec', 'midSec', 'highSec'].every((field) => Math.abs(last[field] - fresh[field]) <= slack * last.midSec)

/**
 * The range a race is checked against: the last one saved before it started, for that distance give or take 1%.
 * A range without a fast or a slow end says nothing and is passed over, as the public figure passes over it.
 * Two ranges saved at the same moment: the one with the lower id, in every store.
 */
export const rangeBefore = (ranges, { startAt, distanceM }) =>
  ranges
    .filter((range) => Math.abs(range.distanceM / distanceM - 1) <= 0.01 && Date.parse(range.madeAt) < Date.parse(startAt))
    .filter((range) => range.lowSec > 0 && range.highSec > 0)
    .sort((a, b) => Date.parse(b.madeAt) - Date.parse(a.madeAt) || (a.id < b.id ? -1 : 1))[0] ?? null
