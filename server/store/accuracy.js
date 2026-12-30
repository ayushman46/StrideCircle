import { scorePredictions } from '../../shared/engine/index.js'

/**
 * Adds up races and hits over many runners. Only predictions that were saved before the race
 * count: a figure worked out afterwards is not evidence that the advice was right.
 */
export const countAccuracy = (runners) => {
  const total = { races: 0, inside: 0 }
  for (const { races, predictions } of runners) {
    if (!races.length || !predictions.length) continue
    for (const item of scorePredictions({ predictions, races }).items) {
      if (item.reconstructed || typeof item.inside !== 'boolean') continue
      total.races += 1
      if (item.inside) total.inside += 1
    }
  }
  return total
}
