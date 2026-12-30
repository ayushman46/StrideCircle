import { mergeRuns } from '../../shared/engine/index.js'
import { emptyProfile } from './validate.js'

const SAME_START_MS = 180_000 // the window mergeRuns uses

/** Which kept run each dropped duplicate went into: droppedId -> keptId. mergeRuns itself does not say. */
const findKept = (stored, runs) => {
  const keptIds = new Set(runs.map((run) => run.id))
  const kept = new Map()
  for (const run of stored) {
    if (keptIds.has(run.id)) continue
    const apart = (other) => Math.abs(Date.parse(other.startAt) - Date.parse(run.startAt))
    const near = runs
      .filter((other) => other.provider !== run.provider && apart(other) <= SAME_START_MS)
      .sort((a, b) => apart(a) - apart(b))
    // With three copies the kept one can differ a little more from this one, so the nearest is the fallback.
    const match = near.find((other) => mergeRuns([other, run]).length === 1) ?? near[0]
    if (match) kept.set(run.id, match.id)
  }
  return kept
}

/**
 * What engine calls need. Runs from two brands that are the same run are merged first, and check-ins on
 * the dropped copy point to the kept one. `keptId` gives the run that stands for any stored run id.
 */
export const loadRunner = async (store, user) => {
  const [stored, checkIns] = await Promise.all([store.listRuns(user.id), store.listCheckIns(user.id)])
  const runs = mergeRuns(stored)
  const kept = findKept(stored, runs)
  const keptId = (id) => kept.get(id) ?? id
  return {
    stored,
    runs,
    keptId,
    checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })),
    profile: { ...emptyProfile(), ...user.profile },
  }
}
