import { isPossibleTime } from '../../shared/engine/util.js'
import { readCursor } from '../../shared/runs-page.js'
import { badRequest } from './http.js'
import { DAY_MS } from './time.js'

export const AREAS = [
  'foot', 'ankle', 'achilles', 'calf', 'shin', 'knee', 'it_band', 'hamstring', 'quad', 'hip', 'glute', 'groin', 'back', 'other',
]
export const SIDES = ['left', 'right', 'both']
/**
 * A check-in can also say "chest", which stands for chest pain, trouble breathing or feeling faint and stops all
 * running advice. It is not a past injury, and nothing about a runner's health is kept in the profile.
 */
export const CHEST = 'chest'

const PROFILE_FIELDS = [
  'declaredLongestKm', 'declaredLongestAt', 'declaredRace', 'pastInjuries', 'goalDistanceM', 'planWanted', 'utcOffsetMin',
]
const STANDARD_DISTANCES = [1000, 1609.34, 5000, 10000, 21097.5, 42195]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/

export const isUuid = (value) => typeof value === 'string' && UUID.test(value)
export const emptyProfile = () => ({
  declaredLongestKm: null,
  declaredLongestAt: null,
  declaredRace: null,
  pastInjuries: [],
  goalDistanceM: null,
  planWanted: false,
})

/** The sign-up questions count as done once they were saved, even if every answer was skipped. */
// The time zone and the support code are put there by us, not answered by the runner.
export const isOnboarded = (profile) => Object.keys(profile ?? {}).some((field) => field !== 'utcOffsetMin' && field !== 'supportCode')

export const isUtcOffset = (value) => Number.isInteger(value) && value >= -720 && value <= 840

/** Text Postgres will accept: it refuses a NUL character and half of an emoji. */
const storable = (text) => text.replaceAll('\u0000', '').toWellFormed()

/** The same for what a person or a brand wrote. Empty becomes null. */
export const cleanText = (value) => (typeof value === 'string' ? storable(value).trim() || null : null)

/** The same for every text and name inside JSON a brand sent, or one of them would make Postgres refuse the whole row. */
export const cleanJson = (value) => {
  if (typeof value === 'string') return storable(value)
  if (Array.isArray(value)) return value.map(cleanJson)
  if (!value || typeof value !== 'object') return value ?? null
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [storable(name), cleanJson(item)]))
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)

const numberIn = (value, min, max, message) => {
  if (!isNumber(value) || value < min || value > max) throw badRequest(message)
  return value
}

const wholeIn = (value, min, max, message) => {
  if (!Number.isInteger(value) || value < min || value > max) throw badRequest(message)
  return value
}

/** Accepts YYYY-MM-DD or a full ISO time. Allows a day ahead of UTC for runners in the far east. */
const pastDate = (value, nowIso, maxAgeDays, label) => {
  const ms = typeof value === 'string' && ISO_DATE.test(value) ? Date.parse(value) : NaN
  const day = typeof value === 'string' ? value.slice(0, 10) : ''
  if (Number.isNaN(ms) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    throw badRequest(`${label} needs a real date, like 2026-05-31.`)
  }
  const now = Date.parse(nowIso)
  if (ms > now + DAY_MS) throw badRequest(`${label} cannot be in the future.`)
  if (ms < now - maxAgeDays * DAY_MS) throw badRequest(`${label} is too long ago.`)
  return value
}

// The same test the race estimate uses. A time it would leave out is refused here, where the runner can still correct it.
const assertPlausibleTime = (distanceM, timeSec) => {
  if (!isPossibleTime(distanceM, timeSec)) {
    throw badRequest('That time is faster than anyone has run. Check the distance and the time.')
  }
}

const distance = (value) => numberIn(value, 1000, 100_000, 'Distance must be between 1 and 100 km.')

const declaredRace = (value, nowIso) => {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw badRequest('A race needs a distance, a time and a date.')
  const distanceM = distance(value.distanceM)
  const timeSec = wholeIn(value.timeSec, 60, 172_800, 'Race time must be between 1 minute and 48 hours.')
  assertPlausibleTime(distanceM, timeSec)
  return { distanceM, timeSec, date: pastDate(value.date, nowIso, 730, 'Race date') }
}

export const parseProfilePatch = (body, nowIso) => {
  const unknown = Object.keys(body).find((key) => !PROFILE_FIELDS.includes(key))
  if (unknown) throw badRequest('That request has a field we do not know.')
  const patch = {}
  if (body.declaredLongestKm !== undefined) {
    patch.declaredLongestKm =
      body.declaredLongestKm === null
        ? null
        : numberIn(body.declaredLongestKm, 0.5, 250, 'Longest run must be between 0.5 and 250 km.')
    if (patch.declaredLongestKm === null) patch.declaredLongestAt = null
    else if (body.declaredLongestAt === undefined) patch.declaredLongestAt = nowIso.slice(0, 10)
  }
  if (body.declaredLongestAt !== undefined && patch.declaredLongestKm !== null) {
    patch.declaredLongestAt =
      body.declaredLongestAt === null ? null : pastDate(body.declaredLongestAt, nowIso, 730, 'Longest run date')
  }
  if (body.declaredRace !== undefined) patch.declaredRace = declaredRace(body.declaredRace, nowIso)
  if (body.pastInjuries !== undefined) {
    if (!Array.isArray(body.pastInjuries) || body.pastInjuries.some((area) => !AREAS.includes(area))) {
      throw badRequest('Pick past injuries from the list.')
    }
    patch.pastInjuries = [...new Set(body.pastInjuries)]
  }
  if (body.goalDistanceM !== undefined) {
    patch.goalDistanceM = body.goalDistanceM === null ? null : distance(body.goalDistanceM)
  }
  if (body.planWanted !== undefined) {
    if (typeof body.planWanted !== 'boolean') throw badRequest('Plan choice must be yes or no.')
    patch.planWanted = body.planWanted
  }
  if (body.utcOffsetMin !== undefined) {
    if (!isUtcOffset(body.utcOffsetMin)) throw badRequest('Time zone offset must be whole minutes from -720 to 840.')
    patch.utcOffsetMin = body.utcOffsetMin
  }
  return patch
}

export const parseCheckIn = (body, nowIso) => {
  if (body.unwell != null && typeof body.unwell !== 'boolean') throw badRequest('Answer the first question with yes or no.')
  // Yes to chest pain, trouble breathing or feeling faint. It is kept as the place "chest", as older check-ins have it,
  // with any pain score or none: the answer is the same.
  const unwell = body.unwell === true || body.area === CHEST
  const pain = wholeIn(unwell ? (body.pain ?? 0) : body.pain, 0, 3, 'Pain must be a number from 0 to 3.')
  if (body.area != null && body.area !== CHEST && !AREAS.includes(body.area)) throw badRequest('Pick the sore area from the list.')
  if (body.side != null && !SIDES.includes(body.side)) throw badRequest('Side must be left, right or both.')
  if (body.runId != null && !isUuid(body.runId)) throw badRequest('We could not find that run.')
  const effort = body.effort == null ? null : wholeIn(body.effort, 1, 10, 'Effort must be a number from 1 to 10.')
  if (body.note != null && (typeof body.note !== 'string' || body.note.length > 500)) {
    throw badRequest('Keep the note under 500 characters.')
  }
  const at = body.at == null ? nowIso : new Date(Date.parse(pastDate(body.at, nowIso, 365, 'Check-in time'))).toISOString()
  return {
    // In small letters, as every id is stored: the database reads capitals as the same id, the other stores do not.
    runId: body.runId == null ? null : body.runId.toLowerCase(),
    // A phone clock a few minutes fast must not put a check-in in the future.
    at: at > nowIso ? nowIso : at,
    pain,
    area: unwell ? CHEST : pain > 0 ? (body.area ?? null) : null,
    side: !unwell && pain > 0 && body.area ? (body.side ?? null) : null,
    effort,
    note: cleanText(body.note),
  }
}

/** Merges the race fields into what the run already has and checks they make sense together. */
export const parseRaceFields = (body, run) => {
  const isRace = body.isRace === undefined ? run.isRace : body.isRace
  if (typeof isRace !== 'boolean') throw badRequest('Say whether this run was a race.')
  if (!isRace) return { isRace: false, raceDistanceM: null, officialTimeSec: null }

  let raceDistanceM = body.raceDistanceM === undefined ? run.raceDistanceM : body.raceDistanceM
  if (raceDistanceM == null) {
    raceDistanceM = STANDARD_DISTANCES.find((metres) => Math.abs(run.distanceM - metres) / metres <= 0.05) ?? null
    if (raceDistanceM === null) throw badRequest('Tell us the race distance.')
  }
  raceDistanceM = distance(raceDistanceM)
  const officialTimeSec = body.officialTimeSec === undefined ? run.officialTimeSec : body.officialTimeSec
  if (officialTimeSec == null) return { isRace, raceDistanceM, officialTimeSec: null }
  wholeIn(officialTimeSec, 60, 172_800, 'Race time must be between 1 minute and 48 hours.')
  assertPlausibleTime(raceDistanceM, officialTimeSec)
  return { isRace, raceDistanceM, officialTimeSec }
}

const queryNumber = (query, name) => {
  const raw = query.get(name)
  if (raw === null || raw.trim() === '') return null
  return Number(raw)
}

export const parsePlannedKm = (query) => {
  const value = queryNumber(query, 'plannedKm')
  return value === null ? null : numberIn(value, 0.1, 300, 'Planned distance must be between 0.1 and 300 km.')
}

export const parseLimit = (query) => {
  const value = queryNumber(query, 'limit')
  return value === null ? 50 : wholeIn(value, 1, 500, 'Limit must be between 1 and 500.')
}

const LAST_MARK_MS = Date.UTC(9999, 11, 31)

/** Where the page before ended, or null for the first page. Only a mark we could have handed out is taken. */
export const parseCursor = (query) => {
  const raw = query.get('cursor') ?? ''
  if (raw === '') return null
  const mark = query.getAll('cursor').length === 1 ? readCursor(raw) : null
  // Reading starts a few minutes above the mark, and Postgres reads no date after the year 9999.
  const inRange = mark && Date.parse(mark.startAt) <= LAST_MARK_MS
  if (!inRange || !isUuid(mark.id)) throw badRequest('We could not read where the list of runs should go on.')
  // In small letters, as every id is stored.
  return { ...mark, id: mark.id.toLowerCase() }
}

/** The device's UTC offset from the connect link. It only helps, so anything invalid is ignored. */
export const readUtcOffset = (query) => {
  const raw = query.get('utcOffsetMin') ?? ''
  return /^-?\d{1,3}$/.test(raw) && isUtcOffset(Number(raw)) ? Number(raw) : null
}

export const parseRaceDistance = (query, fallback) => {
  const value = queryNumber(query, 'distanceM')
  return value === null ? fallback : distance(value)
}
