import { num, offsetOf, toMs } from './util.js'

const UNKNOWN = 'unknown'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n) => String(n).padStart(2, '0')

/** 1428 -> '23:48', 6723 -> '1:52:03' */
export function formatClock(sec) {
  const value = num(sec)
  if (value === null || value < 0) return UNKNOWN
  const total = Math.round(value)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** 312 -> '5:12 /km' */
export function formatPace(secPerKm) {
  const value = num(secPerKm)
  return value === null || value <= 0 ? UNKNOWN : `${formatClock(value)} /km`
}

/** 8200 -> '8.2 km' */
export function formatKm(metres) {
  const value = num(metres)
  return value === null || value < 0 ? UNKNOWN : `${(Math.round(value / 100) / 10).toFixed(1)} km`
}

/**
 * A distance the runner is shown a sum with: 8050 -> '8.05 km', 8000 -> '8.0 km', 7996 -> '7.99 km'. Rounded down to
 * 10 m, never up, so it cannot say more than was run, and with the second digit only when it is not a nought.
 */
export function formatKmExact(metres) {
  const value = num(metres)
  if (value === null || value < 0) return UNKNOWN
  const tens = tensOfMetres(value)
  return `${(tens / 100).toFixed(tens % 10 ? 2 : 1)} km`
}

/** Whole tens of metres, rounded down. 8.05 km held as 8049.999999999999 m is still 805. */
export function tensOfMetres(metres) {
  return Math.floor(metres / 10 + 1e-6)
}

/** 412 -> '6 min 52 s'. Seconds are left out from one hour up. */
export function formatDuration(sec) {
  const value = num(sec)
  if (value === null || value < 0) return UNKNOWN
  let total = Math.round(value)
  if (total >= 3600) {
    const minutes = Math.round(total / 60)
    const h = Math.floor(minutes / 60)
    const m = minutes % 60
    return m ? `${h} h ${m} min` : `${h} h`
  }
  const m = Math.floor(total / 60)
  total %= 60
  if (!m) return `${total} s`
  return total ? `${m} min ${total} s` : `${m} min`
}

/**
 * What the runner's own clock showed when a run began: ('2026-03-11T19:00:00Z', 330) -> '2026-03-12T00:30'.
 * The one place where a start and its offset are put together, for the engine's sentences, the pages and the
 * download alike. Null without a start. A plain day, which has no clock, comes back as that day.
 */
export function runClock(startAt, utcOffsetMin) {
  const date = new Date((toMs(startAt) ?? NaN) + offsetOf(utcOffsetMin) * 60000)
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 16)
}

/** The day of a run on the runner's own clock: ('2026-03-11T19:00:00Z', 330) -> '2026-03-12'. */
export function runDay(startAt, utcOffsetMin) {
  return runClock(startAt, utcOffsetMin)?.slice(0, 10) ?? null
}

/** '2026-03-12T06:30:00Z' -> '12 Mar', in the runner's own time zone. */
export function formatDay(iso, offsetMin = 0) {
  const day = runDay(iso, offsetMin)
  return day === null ? UNKNOWN : `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`
}
