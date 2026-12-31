// One formatter for the whole product: the engine's strings and the screens must never disagree.
export { formatClock, formatDuration, formatKm, formatKmExact, formatPace } from '../../shared/engine/format.js'

const show = (date, options, timeZone = 'UTC') =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(date)

// The day and time where the run happened, not where the phone is now.
function localDate(run) {
  return new Date(Date.parse(run.startAt) + (run.utcOffsetMin ?? 0) * 60_000)
}

export const formatRunDay = (run) =>
  show(localDate(run), { weekday: 'long', day: 'numeric', month: 'long' })

export const formatRunDayShort = (run) =>
  show(localDate(run), { weekday: 'short', day: 'numeric', month: 'short' })

export const formatRunMonth = (run) => show(localDate(run), { month: 'long', year: 'numeric' })

export const formatRunTime = (run) => show(localDate(run), { hour: '2-digit', minute: '2-digit' })

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** A plain day ('2026-05-31') is that day everywhere. A moment in time is shown as the day it was here. */
export function formatDay(iso, options = { day: 'numeric', month: 'long', year: 'numeric' }, timeZone = HERE) {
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
