// A last check on what a brand module hands over, right before it is stored.
// Unknown fields are dropped here, so raw GPS or samples can never reach the database by accident.

const SPORTS = ['run', 'trail', 'treadmill']
const DETAILS = ['samples', 'splits', 'summary']

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const whole = (value) => (finite(value) === null ? null : Math.round(value))
const coarse = (value) => (finite(value) === null ? null : Math.round(value * 10) / 10 + 0)
const list = (value, clean) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object').map(clean) : [])

/** Returns a storable run, or null when it is missing something we cannot do without. */
export const cleanRun = (run, provider) => {
  const start = Date.parse(run?.startAt)
  const distanceM = finite(run?.distanceM)
  if (Number.isNaN(start) || !run.providerRunId || distanceM === null || distanceM <= 0) return null
  const elapsedSec = whole(run.elapsedSec) ?? whole(run.timerSec)
  if (elapsedSec === null || elapsedSec <= 0) return null
  const placed = coarse(run.startLat) !== null && coarse(run.startLon) !== null
  return {
    provider,
    providerRunId: String(run.providerRunId),
    startAt: new Date(start).toISOString(),
    utcOffsetMin: whole(run.utcOffsetMin) ?? 0,
    name: String(run.name || 'Run').slice(0, 120),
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
    weather: run.weather ?? null,
    sleepMin: whole(run.sleepMin),
  }
}

export const cleanNights = (nights) =>
  (Array.isArray(nights) ? nights : [])
    .filter((night) => /^\d{4}-\d{2}-\d{2}$/.test(night?.date) && finite(night.minutes) > 0 && night.minutes <= 1440)
    .map(({ date, minutes }) => ({ date, minutes: Math.round(minutes) }))
