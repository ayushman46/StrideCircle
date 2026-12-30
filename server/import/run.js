import { buildRunFacts } from '../../shared/engine/index.js'
import { positive } from './limits.js'

// Brands often put a place in the activity name ("Bengaluru Running"), so we use our own names.
const NAMES = { run: 'Run', trail: 'Trail run', treadmill: 'Treadmill run' }

const whole = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)

const DAY_MIN = 24 * 60
const MAX_OFFSET_MIN = 14 * 60

/**
 * Used only when neither the brand nor the file gives the local time. Longitude gives a rough hour, which
 * is wrong for places such as India (+5:30). `fallbackMin` is the runner's usual offset: it wins when it is
 * less than 90 minutes from the rough hour, and loses when the run was clearly somewhere else.
 */
export function guessOffsetMin(startLon, fallbackMin = null) {
  const usual = Number.isInteger(fallbackMin) && Math.abs(fallbackMin) <= MAX_OFFSET_MIN ? fallbackMin : null
  if (typeof startLon !== 'number') return usual ?? 0
  const rough = Math.round(startLon / 15) * 60 + 0 // + 0 turns -0 into 0
  if (usual === null) return rough
  // Measured around the clock: near the date line +13:00 and -12:00 are neighbours.
  const apart = Math.abs(usual - rough) % DAY_MIN
  return Math.min(apart, DAY_MIN - apart) < 90 ? usual : rough
}

/**
 * Builds the contract Run from a parsed file. `known` holds values the brand states directly
 * (startAt, utcOffsetMin, sport), which win over the file. Returns null when it is not a run
 * or has no distance. `detail` is 'samples', 'splits' or 'summary'. `fallbackOffsetMin` is the runner's
 * usual UTC offset, see guessOffsetMin.
 */
export function toRun({ provider, providerRunId, parsed, known = {}, detail = 'samples', fallbackOffsetMin = null }) {
  const sport = known.sport ?? parsed.sport
  if (!sport || !NAMES[sport]) return null
  const { summary } = parsed
  const run = {
    provider,
    providerRunId: String(providerRunId),
    startAt: known.startAt ?? parsed.startAt,
    utcOffsetMin: known.utcOffsetMin ?? parsed.utcOffsetMin ?? guessOffsetMin(summary.startLon, fallbackOffsetMin),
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
