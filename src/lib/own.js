import { safeDistance } from '../../shared/engine/safe.js'
import { dayBefore } from './dates.js'
import { parseKm } from './format.js'

// The same limits as the server puts on a longest run.
export const OWN_LIMITS = { min: 0.5, max: 250 }

const DATE_ROW = 'Date of that run'
const LIMIT_ROW = 'Guide for today'
const MARATHON_KM = 42.2
const BEYOND = 'The study behind this guide was of ordinary training runs. It says nothing about distances past a marathon.'
const WITH_DATE = /^Your longest run in the last 30 days was (\S+ km) on [^.]*\./
const A_DATE = / on \d{1,2} [A-Z][a-z]{2,8}\b/g

/**
 * A visitor's own limit on the front page, from the one number they type: the engine's answer for a runner with no
 * recorded runs who told us their longest run of the past month. Worked out here, in the browser. Nothing is stored
 * or sent, and there is no account. Null until the distance can be read.
 *
 * The visitor is not asked for the day of that run, so none is shown. The engine needs one to know the run is
 * recent, and gets yesterday; its date is then taken out of the answer again, and its sentence says where the
 * distance came from instead.
 */
export function ownAnswer({ typed, plannedKm = null, now = new Date() }) {
  const km = parseKm(typed, OWN_LIMITS)
  if (km === null) return null
  const answer = safeDistance({
    runs: [],
    checkIns: [],
    profile: { declaredLongestKm: km, declaredLongestAt: dayBefore(1, now) },
    nowIso: now.toISOString(),
    plannedKm,
  })
  // Past a marathon the guide has nothing behind it: the study it comes from was of ordinary training runs. The sum
  // is still shown, as a sum, and is not called sensible.
  const beyond = answer.limitKm > MARATHON_KM
  const sum = `${answer.numbers.find((row) => row.label === LIMIT_ROW)?.value ?? ''}`
  return {
    ...answer,
    beyond,
    headline: beyond ? `Your longest run plus 10% is ${sum}. This guide cannot say if that is safe.` : answer.headline,
    planned: beyond && answer.planned ? { ...answer.planned, beyond: true } : answer.planned,
    caveat: beyond ? `${BEYOND} ${answer.caveat ?? ''}`.trim() : answer.caveat,
    detail: answer.detail.replace(WITH_DATE, 'The longest run you told us about was $1.').replace(A_DATE, ''),
    numbers: answer.numbers.filter((row) => row.label !== DATE_ROW),
    longestAt: null,
  }
}

/** Whether to say that the distance cannot be read. Not while a number under one is still being typed, such as "0." */
export const ownProblem = (typed) => !/^\s*0?[.,]?\s*$/.test(typed) && parseKm(typed, OWN_LIMITS) === null
