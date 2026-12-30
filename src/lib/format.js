// One formatter for the whole product: the engine's strings and the screens must never disagree.
export { formatClock, formatDuration, formatKm, formatPace } from '../../shared/engine/format.js'

const show = (date, options) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(date)

// The day and time where the run happened, not where the phone is now.
function localDate(run) {
  return new Date(Date.parse(run.startAt) + (run.utcOffsetMin ?? 0) * 60_000)
}

export const formatRunDay = (run) =>
  show(localDate(run), { weekday: 'long', day: 'numeric', month: 'long' })

export const formatRunDayShort = (run) =>
  show(localDate(run), { weekday: 'short', day: 'numeric', month: 'short' })

export const formatRunTime = (run) => show(localDate(run), { hour: '2-digit', minute: '2-digit' })

export function formatDay(iso, options = { day: 'numeric', month: 'long', year: 'numeric' }) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : show(date, options)
}

export function formatAgo(iso, nowMs) {
  const minutes = Math.round((nowMs - Date.parse(iso)) / 60_000)
  if (minutes < 2) return 'just now'
  if (minutes < 60) return `${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export function parseKm(text) {
  const value = Number(String(text).trim().replace(',', '.'))
  return Number.isFinite(value) && value >= 0.1 && value <= 300 ? Math.round(value * 100) / 100 : null
}
