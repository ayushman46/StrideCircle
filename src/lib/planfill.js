// Fills in how the past weeks of a plan went from run files that the runner chose (runfiles.js). Every sentence about
// those files is made here. Nothing is stored here and nothing is sent.
//
// A file says what was run, and never that nothing was: the files may not be all of them. So a week with no run in them
// gets no answer, and the runner is asked. An answer the runner gave stands, whatever the files say.
import { KM_PER_MILE } from '../../shared/engine/plan-read.js'
import { localDay } from './dates.js'
import { formatDay } from './format.js'
import { OWN_LIMITS } from './own.js'
import { showDist } from './plancheck.js'
import { countsStart, spanOf, weeksAsked } from './planrest.js'
import { withoutDoubles } from './runfiles/doubles.js'

const DAY_MS = 86_400_000
const DAYS_BEFORE = 30

/** '2026-12-13' as a whole number of days, so that no clock change can move a week. Null for a day that does not exist. */
export function dayNumber(iso) {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso) ?? []
  const ms = Date.UTC(year, month - 1, day)
  return ms >= Date.UTC(2000, 0, 1) && new Date(ms).toISOString().startsWith(iso) ? ms / DAY_MS : null
}
/** The weekday of a day, 0 for Monday, as in a plan. 0 when there is no day. */
export const weekdayOf = (iso) => ((dayNumber(iso) ?? -3) + 3) % 7
const isoOf = (number) => new Date(number * DAY_MS).toISOString().slice(0, 10)
const dayWords = (number) => formatDay(isoOf(number), { weekday: 'long', day: 'numeric', month: 'long' })

/** The day a run began on the runner's own clock: by the file when it says so, or else by the clock of this device. */
export function dayOfRun({ startAt, utcOffsetMin }) {
  const ms = Date.parse(startAt)
  return dayNumber(utcOffsetMin === null ? localDay(new Date(ms)) : new Date(ms + utcOffsetMin * 60_000).toISOString().slice(0, 10))
}

/** Metres in the unit of the plan, to two digits and never rounded up. */
export const inUnit = (metres, unit) => Math.floor(metres / (unit === 'mi' ? KM_PER_MILE * 10 : 10) + 1e-6) / 100

/** The day the plan itself says its first week began, or ''. With no year written it is the last time that day came by. */
export function planStart(check, today) {
  const { starts } = check.read
  if (!starts) return ''
  const inYear = (year) => dayNumber(`${year}-${String(starts.m).padStart(2, '0')}-${String(starts.d).padStart(2, '0')}`)
  const year = Number(today.slice(0, 4))
  const day = inYear(starts.y ?? (inYear(year) > dayNumber(today) ? year - 1 : year))
  return day === null ? '' : isoOf(day + (spanOf(check).first - starts.week) * 7)
}

/** Why the day cannot be right, or null. An empty one is not wrong yet. */
export const startProblem = (started, today) =>
  started === '' ? null
    : dayNumber(started) === null ? 'Choose the day, with its year.'
    : started > today ? 'That day is still to come. Choose the day you started.'
    : null

/** What was read from files, added to what was read before. The same run is there once. */
export function addRead(before, read) {
  const skipped = new Map([...(before?.skipped ?? []), ...read.skipped].map((item) => [`${item.name}\n${item.why}`, item]))
  return { runs: withoutDoubles([...(before?.runs ?? []), ...read.runs]), skipped: [...skipped.values()] }
}

/**
 * fillFromRuns({ runs, check, from, started, today }) -> null without a day to count from, or
 *   { weeks, before, past, start, total, used, short, noZone }
 *
 * `weeks[week]` is `{ begins, ends, runs, dist, day, since, until, today }` for each week that is asked about, its days as numbers, `dist`
 * (the longest single run) null when the files have none. `before` is the same for the 30 days before the plan, or null
 * when they no longer count. `since` and `until` are the days of the first and last run there. `past`, `start` and `startDay` are the answers
 * that follow, with those days counted from the start of the week, or of the plan. `short` counts runs too short or too long
 * for an answer, and `noZone` the used runs whose day was read from the clock of this device.
 */
export function fillFromRuns({ runs, check, from, started, today }) {
  const begin = dayNumber(started)
  if (begin === null || from === null || startProblem(started, today)) return null
  const { unit } = check
  const now = dayNumber(today)
  const { first } = spanOf(check)
  const span = (begins, days) => ({ begins, ends: begins + days - 1, today: now, runs: 0, dist: null, day: null, since: null, until: null })
  const weeks = Object.fromEntries(weeksAsked(check, from).map((week) => [week, span(begin + (week - first) * 7, 7)]))
  const before = countsStart(check, from) ? span(begin - DAYS_BEFORE, DAYS_BEFORE) : null
  const spans = [...Object.values(weeks), ...(before ? [before] : [])]
  let [used, short, noZone] = [0, 0, 0]
  for (const run of runs) {
    const day = dayOfRun(run)
    const place = day > now ? null : spans.find(({ begins, ends }) => day >= begins && day <= ends)
    if (!place) continue
    const dist = inUnit(run.distanceM, unit)
    if (dist < OWN_LIMITS.min || dist > OWN_LIMITS.max) {
      short++
      continue
    }
    used++
    if (run.utcOffsetMin === null) noZone++
    place.runs++
    place.since = Math.min(day, place.since ?? day)
    place.until = Math.max(day, place.until ?? day)
    if (place.dist === null || dist > place.dist) Object.assign(place, { dist, day })
  }
  const past = Object.fromEntries(Object.entries(weeks).filter(([, { dist }]) => dist !== null).map(([week, { dist, begins, since, until }]) => [week, { how: 'other', typed: String(dist), file: true, days: [since - begins, until - begins] }]))
  return { weeks, before, past, start: before?.dist != null ? String(before.dist) : null, startDay: before?.dist != null ? before.until - begin : null, total: runs.length, used, short, noZone }
}

/** The answers as they stand: the runner's own first, then what the files say now, then what files said when it was kept. */
export function withFiles({ past, start, startBy, startDay = null }, found) {
  if (!found) return { past, start, startBy, startDay }
  const own = Object.fromEntries(Object.entries(past).filter(([, answer]) => !answer.file))
  const fills = startBy !== 'own' && found.start !== null
  return { past: { ...past, ...found.past, ...own }, start: fills ? found.start : start, startBy: fills ? 'file' : startBy, startDay: fills ? found.startDay : startDay }
}

/** The runner's own answers alone. */
export const withoutFiles = ({ past, start, startBy }) => ({
  past: Object.fromEntries(Object.entries(past).filter(([, answer]) => !answer.file)),
  start: startBy === 'file' ? '' : start,
  startBy: startBy === 'file' ? null : startBy,
  startDay: null,
})

const KEPT = 'Filled in from your files.'

/** What stands under one answer: where it came from, or what the files say beside the runner's own. Null for nothing. */
export function weekWords(found, { file, how }, unit) {
  if (!found) return file ? KEPT : null
  const { begins, ends, runs, dist, day, today } = found
  if (begins > today) return `By the day you gave, this week begins on ${dayWords(begins)}. Check that day, or the week you chose.`
  const open = ends >= today ? ` This week runs until ${dayWords(ends)}, so it may not be complete.` : ''
  if (dist !== null) return `${foundWords({ runs, dist, day }, file, unit)}${open}`
  if (file) return KEPT
  return `No run in your files from ${dayWords(begins)} to ${dayWords(ends)}.${how ? '' : ' They may not hold every run, so we ask you.'}${open}`
}

export function startWords(found, file, answered, unit) {
  if (!found) return file ? KEPT : null
  if (found.dist !== null) return foundWords(found, file, unit)
  if (file) return KEPT
  return `No run in your files from these days.${answered ? '' : ' They may not hold every run, so we ask you.'}`
}

const foundWords = ({ runs, dist, day }, file, unit) =>
  file
    ? `From your files: ${runs === 1 ? 'one run' : `the longest of ${runs} runs`}, on ${dayWords(day)}. Change it if a longer one is missing.`
    : `Your files say ${showDist(dist, unit)}, on ${dayWords(day)}. Your own answer counts.`

const count = (number, one, more) => (number === 1 ? `1 ${one}` : `${number} ${more}`)

/** What became of the runs: `{ bad, lines }`. `bad` when none of them gave an answer. */
export function readWords({ runs }, found, first) {
  if (!runs.length) return { bad: true, lines: ['We found no run in these files.'] }
  const read = `${count(runs.length, 'run', 'runs')} read.`
  if (!found) return { bad: false, lines: [`${read} Give the day week ${first} started, and we put each run in its week.`] }
  const where = `the weeks below${found.before ? ` or the 30 days before week ${first}` : ''}`
  const { total, used, short, noZone } = found
  const rest = total - used - short
  const odd = short ? [`${count(short, 'run was', 'runs were')} left out, too short or too long to count.`] : []
  if (!used) return { bad: true, lines: [read, ...(rest ? [`None of them that could count is from ${where}. Check the day week ${first} started.`] : []), ...odd] }
  return {
    bad: false,
    lines: [
      `${read} ${used === total ? (total === 1 ? 'It is' : 'All are') : used === 1 ? '1 is' : `${used} are`} from ${where}.${rest ? ` ${count(rest, 'is from another day and was', 'are from other days and were')} not used.` : ''}`,
      ...odd,
      ...(noZone ? [`${noZone === 1 ? '1 run has' : `${noZone} runs have`} no time zone in the file, so we took the day from the clock of this device.`] : []),
    ],
  }
}

const NAMES = 3

/** The files that were left out, in whole or in part, one line for each reason. */
export function skippedLines(skipped) {
  const byWhy = new Map()
  for (const { name, why } of skipped) byWhy.set(why, [...(byWhy.get(why) ?? []), name])
  return [...byWhy].map(([why, names]) => ({ why, names: `${names.slice(0, NAMES).join(', ')}${names.length > NAMES ? ` and ${names.length - NAMES} more` : ''}` }))
}
