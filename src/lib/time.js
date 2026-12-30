import { formatClock } from './format.js'

export const EMPTY_TIME = { h: '', m: '', s: '' }

export function toFields(sec) {
  if (!sec) return EMPTY_TIME
  const whole = Math.round(sec)
  return {
    h: String(Math.floor(whole / 3600) || ''),
    m: String(Math.floor((whole % 3600) / 60)),
    s: String(whole % 60),
  }
}

/** A pasted time. Two parts are minutes and seconds, three are hours, minutes and seconds. */
export function parseClock(text) {
  const match = /^(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:[.,]\d+)?$/.exec(String(text).trim())
  if (!match) return null
  const [, h = '', m, s] = match
  return Number(s) > 59 || (h && Number(m) > 59) ? null : { h, m, s }
}

export const isBlankTime = ({ h, m, s }) => !h && !m && !s

/** Whole seconds, or null. "90 minutes" with no hours is a normal way to say 1:30:00. */
export function toSeconds({ h, m, s }) {
  const [hours, minutes, seconds] = [h, m, s].map((part) => Number(part || 0))
  if (![hours, minutes, seconds].every(Number.isInteger)) return null
  if (seconds > 59 || (hours > 0 && minutes > 59)) return null
  return hours * 3600 + minutes * 60 + seconds || null
}

// Catches a slip such as 5 minutes for 10 km. Limits sit well outside any real result.
export function isPlausible(distanceM, sec) {
  const secPerKm = sec / (distanceM / 1000)
  return secPerKm >= 150 && secPerKm <= 1200
}

/** What is wrong with a typed finish time, in words that say how to fix it, or null. */
export function timeProblem(distanceM, fields) {
  if (isBlankTime(fields)) return 'Enter your finish time.'
  const sec = toSeconds(fields)
  if (sec === null) return 'Check the time. Minutes and seconds go from 0 to 59.'
  if (isPlausible(distanceM, sec)) return null
  return `We read that as ${formatClock(sec)}, which does not fit the distance. Check the hours, minutes and seconds.`
}
