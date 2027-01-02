// Which of the recordings in a runner's files count as their runs. The page for a runner's own files and Plan check both ask
// here, so a recording that one of them leaves out never turns up in the other.
import { credibleRuns } from '../../shared/engine/util.js'
import { runsInWindow } from '../../shared/runs-window.js'

/** The same run keeps its id when more files are read. */
export const idOf = (run) => `${run.startAt} ${Math.round(run.distanceM)}`

/** What the engine needs of a run that came without `facts`: a day, a distance and a time. */
const bareFacts = ({ startAt, utcOffsetMin, distanceM, movingSec }) => ({
  startAt, utcOffsetMin, sport: 'run', distanceM, elapsedSec: null, timerSec: movingSec, pausedSec: null, efforts: [], splits: [], detail: 'summary', isRace: false,
})

/** What the engine gets: the newest first. `races` holds the ids of the recordings that the runner said were a race. */
export function engineRuns(runs, races = []) {
  return runs
    .map((run) => {
      const id = idOf(run)
      const facts = run.facts ?? bareFacts(run)
      return { ...facts, id, utcOffsetMin: run.utcOffsetMin ?? facts.utcOffsetMin, isRace: facts.isRace === true || races.includes(id) }
    })
    .sort((a, b) => (a.startAt < b.startAt ? 1 : a.startAt > b.startAt ? -1 : 0))
}

/**
 * The recordings that the answers leave out, the newest first, and why: 'unsure' (too fast to place), 'walk' or 'odd'. One that
 * the runner called a race stays in the list, so that it can be taken back.
 */
export function heldOut(all, races, nowIso) {
  const nowMs = Date.parse(nowIso)
  const found = new Map()
  for (const list of [all, runsInWindow(all, nowIso)]) {
    for (const { run, isWalk, isUnsure } of credibleRuns(list, nowMs).leftOut) found.set(run.id, { run, why: isUnsure ? 'unsure' : isWalk ? 'walk' : 'odd' })
  }
  for (const run of all) if (races.includes(run.id) && !found.has(run.id)) found.set(run.id, { run, why: 'race' })
  return [...found.values()].sort((a, b) => Date.parse(b.run.startAt) - Date.parse(a.run.startAt))
}

/**
 * `{ counted, leftOut }`: the runs that an answer may use, and the list of `heldOut`. A run that another page sent here was
 * judged there (`isCounted`), beside all of the others.
 */
export function countedRuns(runs, races, nowIso) {
  const judged = new Set(runs.filter((run) => run.isCounted).map(idOf))
  const leftOut = heldOut(engineRuns(runs, races), races, nowIso).filter(({ run }) => !judged.has(run.id))
  const out = new Set(leftOut.filter(({ why }) => why !== 'race').map(({ run }) => run.id))
  return { counted: runs.filter((run) => !out.has(idOf(run))), leftOut }
}
