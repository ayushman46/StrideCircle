// One formatter for the whole product: the engine's strings and the screens must never disagree.
import { runClock } from '../../shared/engine/format.js'
import { distanceIn } from '../../shared/engine/units.js'

export { formatClock, formatDuration, formatKm, formatKmExact, formatPace } from '../../shared/engine/format.js'

const show = (date, options, timeZone = 'UTC') =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(date)

const DATE = { day: 'numeric', month: 'long', year: 'numeric' }

/**
 * The day and time a run had on its runner's own clock, never where the phone reading it is now. `run` is anything
 * the API sends with the start of a run and its offset: a run, a record, a run before a pain. The clock is worked
 * out by the engine's own function, so a page and a sentence cannot name different days.
 */
function showRun({ startAt, utcOffsetMin }, options) {
  const clock = runClock(startAt, utcOffsetMin)
  return clock === null ? '' : show(new Date(`${clock}Z`), options)
}

export const formatRunDay = (run) => showRun(run, { weekday: 'long', day: 'numeric', month: 'long' })

export const formatRunDayShort = (run) => showRun(run, { weekday: 'short', day: 'numeric', month: 'short' })

export const formatRunDate = (run, options = DATE) => showRun(run, options)

export const formatRunMonth = (run) => showRun(run, { month: 'long', year: 'numeric' })

export const formatRunTime = (run) => showRun(run, { hour: '2-digit', minute: '2-digit' })

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * A plain day ('2026-05-31') is that day everywhere. A moment in time is shown as the day it was here: today, a
 * check-in, a notice. Never for the start of a run, which has a day of its own: see formatRunDate.
 */
export function formatDay(iso, options = DATE, timeZone = HERE) {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  return show(new Date(ms), options, /^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'UTC' : timeZone)
}

export function formatAgo(iso, nowMs) {
  const minutes = Math.round((nowMs - Date.parse(iso)) / 60_000)
  if (minutes < 2) return 'just now'
  if (minutes < 60) return `${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.round(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** Kilometres as people type them: '8', '8.5', '8,5', '8.5 km'. Anything else is null, never a guess. */
export function parseKm(text, { min = 0.1, max = 300 } = {}) {
  const match = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:km)?$/i.exec(String(text).trim())
  if (!match) return null
  const value = Math.round(Number(match[1].replace(',', '.')) * 100) / 100
  return value >= min && value <= max ? value : null
}

// The same limits as the server puts on a longest run.
export const OWN_LIMITS = { min: 0.5, max: 250 }

// Hardly anybody runs further than this at once, and a week's total is often more. Our own choice, and only for asking: see `asksOneRun`.
const ONE_RUN = { km: 60, mi: 40 }
export const kmOf = (dist, unit) => (unit === 'mi' ? distanceIn({ dist, unit: 'mi' }, 'km') : dist)
/** Whether to ask if a typed distance was one run. `sure` are the distances, in kilometres, of which the runner said so already. */
export const asksOneRun = (dist, unit, sure = []) => dist !== null && dist > ONE_RUN[unit] && !sure.some((km) => Math.abs(km - kmOf(dist, unit)) < 0.05)

/** A distance as people type it, in the unit of the plan: '14', '14,5', '9 mi'. '8 km' in a plan in miles is 4.97. Null when it cannot be read. */
export const parseDist = (typed, limits = OWN_LIMITS, unit = null) => {
  const [, figure, said] = /^(.*?) ?(km|k|mi|miles?)?$/i.exec(String(typed).trim()) ?? []
  const dist = parseKm(figure ?? '', limits)
  const own = said ? (/^k/i.test(said) ? 'km' : 'mi') : unit
  return dist === null || !unit || own === unit ? dist : distanceIn({ dist, unit: own }, unit)
}

const inMiles = (typed) => /\d\s*(mi|miles?)\s*$/i.test(typed)

/** A distance typed into a box for kilometres, which may say miles: `{ km, said }`, where `said` is the figure and unit to show. */
export function readTyped(typed, { min = 0.1, max = 300 } = {}) {
  const km = parseDist(typed, { min: 0, max: Infinity }, 'km')
  if (km === null || km < min || km > max) return { km: null, said: null }
  return { km, said: inMiles(typed) ? `${parseDist(typed, { min: 0, max: Infinity }, 'mi')} mi` : `${km} km` }
}
