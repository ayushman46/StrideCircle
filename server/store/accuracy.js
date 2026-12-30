import { scorePredictions } from '../../shared/engine/index.js'

const MAX_RACES_EACH = 3

/**
 * Adds up races and hits over many runners. Only predictions that were saved before the race
 * count: a figure worked out afterwards is not evidence that the advice was right.
 * Each runner counts with their latest few races, so nobody can make the public figure alone.
 */
export const countAccuracy = (runners) => {
  const total = { races: 0, inside: 0, runners: 0 }
  for (const { races, predictions } of runners) {
    if (!races.length || !predictions.length) continue
    const items = scorePredictions({ predictions, races })
      .items.filter((item) => !item.reconstructed && typeof item.inside === 'boolean')
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.raceRunId < b.raceRunId ? -1 : 1))
      .slice(0, MAX_RACES_EACH)
    total.races += items.length
    total.inside += items.filter((item) => item.inside).length
    if (items.length) total.runners += 1
  }
  return total
}
