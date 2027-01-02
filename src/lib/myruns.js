// A runner's own runs, read from files in this browser (src/pages/MyRuns.jsx). Every answer is the engine's own, asked the
// way the server asks it for a linked runner. Nothing here sends anything. What is kept, and only when the runner asks for
// it, are facts about runs: a day, a distance and times. No file, name, route, heart rate, climb or health answer.
import { raceRange, WINDOW_DAYS } from '../../shared/engine/race.js'
import { honestRecords } from '../../shared/engine/records.js'
import { safeDistance } from '../../shared/engine/safe.js'
import { FASTEST_KM_SEC, SHORTEST_RUN_M } from '../../shared/engine/util.js'
import { runsInWindow } from '../../shared/runs-window.js'
import { engineRuns, heldOut, idOf } from './counted.js'
import { formatRunDate } from './format.js'
import { withoutDoubles } from './runfiles/doubles.js'

export { engineRuns, heldOut }

const DAY_MS = 86_400_000
/** The name under which this browser keeps them. */
export const KEPT_RUNS = 'stride-runs'
/** Written there for a moment by "Remove", for the other tabs. */
export const REMOVED = 'removed'
const MOST_RUNS = 20_000

/** How far today, for these runs. No check-ins: the page asks how the runner is before it shows any of this. */
export const todayOf = (all, nowIso, plannedKm = null) =>
  safeDistance({ runs: runsInWindow(all, nowIso), profile: {}, checkIns: [], nowIso, plannedKm })

export const recordsOf = (all, nowIso) => honestRecords({ runs: all, nowIso })

export const raceOf = (all, nowIso, distanceM) =>
  raceRange({ runs: runsInWindow(all, nowIso), profile: {}, checkIns: [], distanceM, nowIso })

/** Whether any run says how long a distance took without a stop. Without one there are no records and no race range. */
export const hasTimes = (all) => all.some((run) => run.efforts.length > 0)

/**
 * Whether the race range would rest on a run that this browser kept. Those have no heart rate and no climb, and the range
 * needs both, so it would be another range than the one the files gave. Then the page asks for the files instead.
 */
export const lacksEffort = (runs, nowIso) =>
  runs.some((run) => run.kept && Date.parse(run.startAt) >= Date.parse(nowIso) - WINDOW_DAYS * DAY_MS)

const IS_SHORT = ['returning', 'needs_input']
/** The answer of `todayOf` in words that fit files. The engine speaks of what the runner did, and files only know of themselves. */
export const saidOfFiles = (safe) => ({
  ...safe,
  ...(IS_SHORT.includes(safe.status) && { headline: 'We found no run from the last 30 days in your files that we can count.' }),
  ...(safe.status === 'returning' && { detail: `${safe.detail} If you ran in the last 30 days, choose those files too.` }),
})

const count = (number, one, more) => (number === 1 ? `1 ${one}` : `${number} ${more}`)
const dayOf = (run) => formatRunDate({ startAt: run.startAt, utcOffsetMin: run.utcOffsetMin ?? run.facts.utcOffsetMin })

/** What became of the files, in sentences with no distance in them. `runs` is the earliest first. */
export function readLines(runs, nowIso) {
  if (!runs.length) return ['We found no run in these files.']
  const [from, to] = [dayOf(runs[0]), dayOf(runs.at(-1))]
  const later = runs.filter((run) => run.startAt > nowIso).length
  const noZone = runs.filter((run) => run.utcOffsetMin === null).length
  const points = runs.filter((run) => run.fromPoints).length
  const short = runs.filter((run) => run.distanceM < SHORTEST_RUN_M).length
  return [
    `${count(runs.length, 'run', 'runs')}, ${from === to ? `on ${from}` : `from ${from} to ${to}`}.`,
    ...(later ? [`${count(later, 'run is', 'runs are')} dated later than now, so no answer uses ${later === 1 ? 'it' : 'them'}.`] : []),
    ...(short ? [`${count(short, 'recording is', 'recordings are')} shorter than 200 m, so no answer counts ${short === 1 ? 'it' : 'them'}.`] : []),
    ...(noZone ? [noZone === 1 ? '1 run has no time zone in its file, so its day could be one off.' : `${noZone} runs have no time zone in their files, so their days could be one off.`] : []),
    ...(points ? [`${count(points, 'distance was', 'distances were')} worked out from the points of a GPX file, which are never exact. We took the careful figure.`] : []),
  ]
}

// ---- kept on this device

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isOffset = (value) => Number.isInteger(value) && Math.abs(value) <= 840
const isTime = (value) => value === null || (Number.isFinite(value) && value >= 0)
const isAbove = (value) => Number.isFinite(value) && value > 0
const SPORTS = ['run', 'trail', 'treadmill']

const packed = ({ startAt, utcOffsetMin, distanceM, fromPoints, facts }, isRace) => ({
  at: startAt,
  offset: facts.utcOffsetMin,
  ...(utcOffsetMin === null && { guessed: true }),
  ...(fromPoints && { points: true }),
  ...(isRace && { race: true }),
  sport: facts.sport,
  m: distanceM,
  whole: facts.elapsedSec,
  moving: facts.timerSec,
  paused: facts.pausedSec,
  // The fastest stretch of each distance: how far, without stopping, by the watch, and how long the watch was paused in it.
  best: facts.efforts.map((effort) => [effort.distanceM, effort.nonstopSec, effort.watchSec, effort.watchPausedSec]),
  // Kilometres too quick for anybody on foot. They say that a recording was a ride, and the others say nothing we use.
  quick: facts.splits.map((split) => split.sec).filter((sec) => typeof sec === 'number' && sec < FASTEST_KM_SEC),
})

/** One kept run as the reader gives it, or null when it is not as we wrote it. */
function unpacked(row) {
  if (!isMap(row) || typeof row.at !== 'string' || Number.isNaN(Date.parse(row.at)) || new Date(row.at).toISOString() !== row.at) return null
  const lists = Array.isArray(row.best) && Array.isArray(row.quick)
  if (!isOffset(row.offset) || !SPORTS.includes(row.sport) || !isAbove(row.m) || ![row.whole, row.moving, row.paused].every(isTime) || !lists) return null
  if (!row.best.every((best) => Array.isArray(best) && best.length === 4 && isAbove(best[0]) && best.slice(1).every(isTime)) || !row.quick.every(isAbove)) return null
  return {
    startAt: row.at,
    utcOffsetMin: row.guessed === true ? null : row.offset,
    distanceM: row.m,
    movingSec: row.moving,
    source: '',
    ...(row.points === true && { fromPoints: true }),
    kept: true,
    facts: {
      startAt: row.at, utcOffsetMin: row.offset, sport: row.sport, distanceM: row.m, elapsedSec: row.whole, timerSec: row.moving,
      pausedSec: row.paused, pauseCount: null, elevationGainM: null, avgHr: null, maxHr: null,
      efforts: row.best.map(([distanceM, nonstopSec, watchSec, watchPausedSec]) => ({ distanceM, nonstopSec, watchSec, watchPausedSec })),
      splits: row.quick.map((sec) => ({ sec })), detail: 'summary', isRace: row.race === true,
    },
  }
}

/** What is kept in these words: `{ runs, inPart }`, or null. When one of them is not as we wrote it, none is used: a list with a hole in it could hide the longest run. */
export function readStored(text) {
  try {
    const kept = JSON.parse(text)
    if (!isMap(kept) || kept.v !== 1 || !Array.isArray(kept.runs) || !kept.runs.length || kept.runs.length > MOST_RUNS) return null
    const runs = kept.runs.map(unpacked)
    return runs.includes(null) ? null : { runs, inPart: kept.part === true }
  } catch {
    return null
  }
}

/** What this browser kept, or null. */
export function readKept() {
  try {
    return readStored(localStorage.getItem(KEPT_RUNS))
  } catch {
    return null
  }
}
export const readKeptRuns = () => readKept()?.runs ?? null

/**
 * False when the browser does not allow it or has no room. Then nothing is kept, not an older list either. `inPart` says that
 * some files were not read.
 */
export function keepRuns(runs, races = [], inPart = false) {
  try {
    const list = runs.map((run) => packed(run, run.facts.isRace === true || races.includes(idOf(run))))
    localStorage.setItem(KEPT_RUNS, JSON.stringify({ v: 1, ...(inPart && { part: true }), runs: list }))
    return true
  } catch {
    forgetRuns()
    return false
  }
}

export function forgetRuns() {
  try {
    localStorage.removeItem(KEPT_RUNS)
  } catch {
    // Nothing could be kept there either.
  }
}

/** "Remove" in one tab takes the runs out of every other one. Taking only the tick away does not say this. */
export function removeRuns() {
  try {
    localStorage.setItem(KEPT_RUNS, REMOVED)
  } catch {
    // No room, or not allowed: then no other tab kept them either.
  }
  forgetRuns()
}

/**
 * `{ files, races }` with the runs that this browser kept: another tab may have added to them. `theirs` is true when that tab
 * wrote last, and then its word about which run was a race counts.
 */
export function joinKept(files, races, kept, theirs = false) {
  const raced = kept.runs.filter((run) => run.facts.isRace).map(idOf)
  const ids = new Set((theirs ? kept.runs : files.runs).map(idOf))
  const plain = kept.runs.map((run) => ({ ...run, facts: { ...run.facts, isRace: false } }))
  return {
    files: { ...files, runs: withoutDoubles([...files.runs, ...plain]), inPart: files.inPart === true || kept.inPart },
    races: theirs ? [...races.filter((id) => !ids.has(id)), ...raced] : [...races, ...raced.filter((id) => !ids.has(id))],
  }
}
