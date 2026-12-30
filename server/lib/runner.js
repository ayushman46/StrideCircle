import { mergeRuns } from '../../shared/engine/index.js'
import { emptyProfile } from './validate.js'

/** What engine calls need. Runs from two brands that are the same run are merged first. */
export const loadRunner = async (store, user) => {
  const [stored, checkIns] = await Promise.all([store.listRuns(user.id), store.listCheckIns(user.id)])
  return { stored, runs: mergeRuns(stored), checkIns, profile: { ...emptyProfile(), ...user.profile } }
}
