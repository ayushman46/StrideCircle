import { buildRunFacts } from '../../shared/engine/index.js'
import { positive } from './limits.js'

// Brands often put a place in the activity name ("Bengaluru Running"), so we use our own names.
const NAMES = { run: 'Run', trail: 'Trail run', treadmill: 'Treadmill run' }

const whole = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)

/** Rough hour from longitude, used only when neither the brand nor the file gives the local time. */
export function guessOffsetMin(startLon) {
  return typeof startLon === 'number' ? Math.round(startLon / 15) * 60 : 0
}

/**
 * Builds the contract Run from a parsed file. `known` holds values the brand states directly
 * (startAt, utcOffsetMin, sport), which win over the file. Returns null when it is not a run
 * or has no distance. `detail` is 'samples', 'splits' or 'summary'.
 */
export function toRun({ provider, providerRunId, parsed, known = {}, detail = 'samples' }) {
  const sport = known.sport ?? parsed.sport
  if (!sport || !NAMES[sport]) return null
  const { summary } = parsed
  const run = {
    provider,
    providerRunId: String(providerRunId),
    startAt: known.startAt ?? parsed.startAt,
    utcOffsetMin: known.utcOffsetMin ?? parsed.utcOffsetMin ?? guessOffsetMin(summary.startLon),
    name: NAMES[sport],
    sport,
    startLat: summary.startLat ?? null,
    startLon: summary.startLon ?? null,
    isRace: false,
    raceDistanceM: null,
    officialTimeSec: null,
  }

  if (parsed.track) {
    const facts = buildRunFacts(parsed.track)
    if (!positive(facts.distanceM)) return null
    return {
      ...run,
      ...facts,
      elevationGainM: facts.elevationGainM ?? whole(summary.elevationGainM),
      avgHr: facts.avgHr ?? whole(summary.avgHr),
      maxHr: facts.maxHr ?? whole(summary.maxHr),
      detail,
    }
  }

  const distanceM = positive(summary.distanceM)
  const elapsedSec = positive(summary.elapsedSec) ?? positive(summary.timerSec)
  if (!distanceM || !elapsedSec) return null
  const timerSec = Math.min(positive(summary.timerSec) ?? elapsedSec, elapsedSec)
  return {
    ...run,
    distanceM: Math.round(distanceM * 10) / 10,
    elapsedSec: whole(elapsedSec),
    timerSec: whole(timerSec),
    // Only known when the source gave both clocks.
    pausedSec: positive(summary.timerSec) && positive(summary.elapsedSec) ? whole(elapsedSec) - whole(timerSec) : null,
    pauseCount: null,
    elevationGainM: whole(summary.elevationGainM),
    avgHr: whole(summary.avgHr),
    maxHr: whole(summary.maxHr),
    efforts: [],
    splits: [],
    detail: 'summary',
  }
}
