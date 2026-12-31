// A last check on what a brand module hands over, right before it is stored.
// Unknown fields are dropped here, so raw GPS or samples can never reach the database by accident.

import { offsetOf } from '../../shared/engine/util.js'
import { cleanJson, cleanText } from './validate.js'

const SPORTS = ['run', 'trail', 'treadmill']
const DETAILS = ['samples', 'splits', 'summary']

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const MAX_INTEGER = 2_147_483_647 // One figure too large for its column would make Postgres refuse the whole batch.
const whole = (value) => (finite(value) === null || Math.abs(value) > MAX_INTEGER ? null : Math.round(value))
const coarse = (value) => (finite(value) === null ? null : Math.round(value * 10) / 10 + 0)
// Longer than any brand's run id. Postgres cannot index a much longer text, and every later sync would fail on it.
const MAX_ID_LENGTH = 200
// A run cannot start after now. A day is left for a watch whose clock or time zone is wrong.
const AHEAD_MS = 24 * 60 * 60 * 1000
const list = (value, clean) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object').map(clean) : [])

/**
 * Returns a storable run, or null when it is missing something we cannot do without, or starts more than a day
 * after `nowMs`: such a run would be the runner's "latest" for years.
 */
export const cleanRun = (run, provider, nowMs = Date.now()) => {
  const start = Date.parse(run?.startAt)
  if (start > nowMs + AHEAD_MS) return null
  const distanceM = finite(run?.distanceM)
  const providerRunId = cleanText(String(run?.providerRunId ?? ''))
  if (Number.isNaN(start) || !providerRunId || providerRunId.length > MAX_ID_LENGTH || distanceM === null || distanceM <= 0) return null
  const elapsedSec = whole(run.elapsedSec) ?? whole(run.timerSec)
  if (elapsedSec === null || elapsedSec <= 0) return null
  const placed = coarse(run.startLat) !== null && coarse(run.startLon) !== null
  return {
    provider,
    providerRunId,
    startAt: new Date(start).toISOString(),
    utcOffsetMin: offsetOf(run.utcOffsetMin),
    name: cleanText(String(run.name ?? '').slice(0, 120)) ?? 'Run',
    sport: SPORTS.includes(run.sport) ? run.sport : 'run',
    distanceM,
    elapsedSec,
    timerSec: whole(run.timerSec) ?? elapsedSec,
    pausedSec: whole(run.pausedSec),
    pauseCount: whole(run.pauseCount),
    elevationGainM: finite(run.elevationGainM),
    avgHr: whole(run.avgHr),
    maxHr: whole(run.maxHr),
    startLat: placed ? coarse(run.startLat) : null,
    startLon: placed ? coarse(run.startLon) : null,
    efforts: list(run.efforts, (item) => ({
      distanceM: finite(item.distanceM),
      nonstopSec: finite(item.nonstopSec),
      watchSec: finite(item.watchSec),
      watchPausedSec: finite(item.watchPausedSec),
    })),
    splits: list(run.splits, (item) => ({
      km: finite(item.km),
      sec: finite(item.sec),
      pausedSec: finite(item.pausedSec),
      avgHr: finite(item.avgHr),
    })),
    detail: DETAILS.includes(run.detail) ? run.detail : 'summary',
    weather: cleanJson(run.weather),
    sleepMin: whole(run.sleepMin),
  }
}

const isRealDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).getTime() > 0 &&
  new Date(`${date}T00:00:00Z`).toISOString().startsWith(date)

export const cleanNights = (nights) =>
  (Array.isArray(nights) ? nights : [])
    .filter((night) => isRealDate(night?.date) && finite(night.minutes) > 0 && night.minutes <= 1440)
    .map(({ date, minutes }) => ({ date, minutes: Math.round(minutes) }))
