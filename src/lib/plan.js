import { parseKm } from './format.js'

/**
 * What to show under the plan box. `typed` is what is in the box now, `settled` is what was last sent off, and
 * `safe` may still be the answer for an earlier distance. An answer is used only for the distance in the box.
 */
export function readPlan({ typed, settled, safe }) {
  const km = parseKm(typed)
  const invalid = km === null && typed.trim() !== '' && settled.trim() !== '' && parseKm(settled) === null
  const answer = km !== null && safe?.planned?.km === km ? safe : null
  return { km, invalid, answer, waiting: km !== null && !answer }
}
