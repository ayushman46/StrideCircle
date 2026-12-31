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

/**
 * Whether two answers for the same day say the same about it, whatever distance each was asked for. The answer at the
 * top and the answer for the typed distance come one after the other. After a check-in one can still be from before
 * the pain: its limit must not stand beside the other's verdict.
 */
const OF_THE_DAY = ['status', 'limitKm', 'shortKm', 'longestKm', 'rest', 'beyond']
export const agree = (a, b) => OF_THE_DAY.every((field) => (a[field] ?? null) === (b[field] ?? null))
