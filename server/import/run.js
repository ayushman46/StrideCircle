import { buildRunFacts } from '../../shared/engine/index.js'
import { MAX_DISTANCE_M, MAX_SEC, MAX_SPEED, positive } from './limits.js'

// Brands often put a place in the activity name ("Bengaluru Running"), so we use our own names.
const NAMES = { run: 'Run', trail: 'Trail run', treadmill: 'Treadmill run' }

const whole = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)
/** A heart rate a living runner can have, or null. The same limits as for the samples of a track. */
const beats = (value) => (whole(value) >= 30 && whole(value) <= 240 ? whole(value) : null)
/** Nobody climbs further than they go. */
const climb = (value, distanceM) => (whole(value) !== null && value >= 0 && value <= distanceM ? whole(value) : null)
const isOffset = (value) => Number.isInteger(value) && Math.abs(value) <= MAX_OFFSET_MIN

/** The highest of a run is never below its average. */
function heart(average, highest) {
  const avgHr = beats(average)
  const maxHr = beats(highest)
  return { avgHr, maxHr: maxHr !== null && avgHr !== null && maxHr < avgHr ? null : maxHr }
}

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

// A watch that never learned the date counts from 1989, and a damaged time can be a century ahead.
const EARLIEST_MS = Date.parse('2000-01-01T00:00:00Z')
const LATEST_MS = Date.parse('2100-01-01T00:00:00Z')

/**
 * False for numbers no run on foot can have, whatever the file says: showing nothing is better than showing them.
 * A run that is only unlikely passes, and is judged later against the runner's other runs.
 */
function canBeRun(run) {
  const startMs = Date.parse(run.startAt)
  return startMs >= EARLIEST_MS && startMs <= LATEST_MS && run.distanceM <= MAX_DISTANCE_M && run.elapsedSec <= MAX_SEC &&
    run.timerSec > 0 && run.distanceM / run.timerSec <= MAX_SPEED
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
    // An offset that is no time zone would put the run on the wrong day.
    utcOffsetMin: [known.utcOffsetMin, parsed.utcOffsetMin].find(isOffset) ?? guessOffsetMin(summary.startLon, fallbackOffsetMin),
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
    const tracked = {
      ...run,
      ...facts,
      elevationGainM: facts.elevationGainM ?? climb(summary.elevationGainM, facts.distanceM),
      ...heart(facts.avgHr ?? summary.avgHr, facts.maxHr ?? summary.maxHr),
      detail,
    }
    return canBeRun(tracked) ? tracked : null
  }

  const distanceM = positive(summary.distanceM)
  const elapsedSec = positive(summary.elapsedSec) ?? positive(summary.timerSec)
  if (!distanceM || !elapsedSec) return null
  const timerSec = Math.min(positive(summary.timerSec) ?? elapsedSec, elapsedSec)
  const summed = {
    ...run,
    distanceM: Math.round(distanceM * 10) / 10,
    elapsedSec: whole(elapsedSec),
    timerSec: whole(timerSec),
    // Only known when the source gave both clocks.
    pausedSec: positive(summary.timerSec) && positive(summary.elapsedSec) ? whole(elapsedSec) - whole(timerSec) : null,
    pauseCount: null,
    elevationGainM: climb(summary.elevationGainM, distanceM),
    ...heart(summary.avgHr, summary.maxHr),
    efforts: [],
    splits: [],
    detail: 'summary',
  }
  return canBeRun(summed) ? summed : null
}
