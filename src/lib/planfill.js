// Fills in how the past weeks of a plan went from run files that the runner chose (runfiles.js). Every sentence about
// those files is made here. Nothing is stored here and nothing is sent.
//
// A file says what was run, and never that nothing was: the files may not be all of them. So a week with no run in them
// gets no answer, and the runner is asked. An answer the runner gave stands, whatever the files say.
import { BREAK_DAYS } from '../../shared/engine/plan-check.js'
import { KM_PER_MILE } from '../../shared/engine/plan-read.js'
import { localDay } from './dates.js'
import { formatDay } from './format.js'
import { OWN_LIMITS } from './own.js'
import { parseDist, showDist } from './plancheck.js'
import { countsStart, inUnit, spanOf, weeksAsked } from './planrest.js'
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

const STALE_DAYS = 28

/**
 * The day the plan itself says its first week began, or ''. With no year written it is the last time that day came by. When such a
 * plan would have ended over four weeks ago, that is a guess and no answer.
 */
export function planStart(check, today) {
  const { starts } = check.read
  if (!starts) return ''
  const inYear = (year) => dayNumber(`${year}-${String(starts.m).padStart(2, '0')}-${String(starts.d).padStart(2, '0')}`)
  const year = Number(today.slice(0, 4))
  const day = inYear(starts.y ?? (inYear(year) > dayNumber(today) ? year - 1 : year))
  if (day === null) return ''
  const { first, last } = spanOf(check)
  const begin = day + (first - starts.week) * 7
  return starts.y === null && dayNumber(today) - (begin + (last - first + 1) * 7) > STALE_DAYS ? '' : isoOf(begin)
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
 * As few runs as the check needs, `[day, metres]`: those that no later one equals. An earlier, shorter run changes nothing:
 * whenever it counts, the longer one after it counts too.
 */
export function few(runs) {
  const out = []
  let longest = 0
  for (const run of runs.toSorted((a, b) => b[0] - a[0] || b[1] - a[1])) {
    if (run[1] <= longest) continue
    longest = run[1]
    out.unshift(run)
  }
  return out
}

/** The runs after the last break among them, the earliest first. */
function sinceBreak(runs) {
  const sorted = runs.toSorted((a, b) => a[0] - b[0])
  return sorted.slice(Math.max(0, sorted.findLastIndex(([day], i) => i > 0 && day - sorted[i - 1][0] >= BREAK_DAYS)))
}

/** Two lists with no break inside either, put together. With a break between them only the later one counts. */
function joined(one, two) {
  if (!one?.length || !two?.length) return few(one?.length ? one : (two ?? []))
  const [early, late] = [one, two].map((runs) => runs.toSorted((a, b) => a[0] - b[0])).sort((a, b) => a.at(-1)[0] - b.at(-1)[0])
  return few(late[0][0] - early.at(-1)[0] >= BREAK_DAYS ? late : [...early, ...late])
}

const longestOf = (runs) => Math.max(...runs.map(([, metres]) => metres))

/** An answer as files give it: `runs` are `[day, metres]`, and `typed` is the longest of them in the unit of the plan. */
const fromFiles = ({ first, runs }, unit) => ({ how: 'other', typed: String(inUnit(longestOf(runs), unit)), file: true, first, runs, unit })

/**
 * fillFromRuns({ runs, check, from, started, today }) -> null without a day to count from, or
 *   { weeks, before, past, startRuns, total, used, short, noZone, later }
 *
 * `weeks[week]` is `{ begins, ends, runs, dist, day, today }` for each week that is asked about, its days as numbers, `dist`
 * (the longest single run) null when the files have none. `before` is the same for the 30 days before the plan, or null
 * when they no longer count; runs from before a break are not in it, and `lost` is the longest of those when it is longer. `past` and
 * `startRuns` are the answers that follow: `[day, metres]`, the day counted from the start of the week or of the plan. `short` counts runs too short or too long
 * for an answer, `noZone` the used runs whose day was read from the clock of this device, and `later` the runs of weeks that by
 * the runner's word have not started.
 */
export function fillFromRuns({ runs, check, from, started, today }) {
  const begin = dayNumber(started)
  if (begin === null || from === null || startProblem(started, today)) return null
  const { unit } = check
  const now = dayNumber(today)
  const { first } = spanOf(check)
  const span = (begins, days) => ({ begins, ends: begins + days - 1, today: now, list: [] })
  const weeks = Object.fromEntries(weeksAsked(check, from).map((week) => [week, span(begin + (week - first) * 7, 7)]))
  const before = countsStart(check, from) ? span(begin - DAYS_BEFORE, DAYS_BEFORE) : null
  const spans = [...Object.values(weeks), ...(before ? [before] : [])]
  let [used, short, noZone, later, points] = [0, 0, 0, 0, 0]
  for (const run of runs) {
    const day = dayOfRun(run)
    if (day <= now && day >= begin + (from - first) * 7) later++
    const place = day > now ? null : spans.find(({ begins, ends }) => day >= begins && day <= ends)
    if (!place) continue
    const metres = Math.floor(run.distanceM + 1e-6)
    const dist = inUnit(metres, unit)
    if (dist < OWN_LIMITS.min || dist > OWN_LIMITS.max) {
      short++
      continue
    }
    used++
    if (run.utcOffsetMin === null) noZone++
    if (run.fromPoints) points++
    place.list.push([day, metres])
  }
  const sum = ({ list, ...place }, counted = list) => {
    const metres = counted.length ? longestOf(counted) : null
    return { ...place, runs: counted.length, dist: metres && inUnit(metres, unit), day: metres && counted.findLast((run) => run[1] === metres)[0] }
  }
  const past = {}
  for (const [week, { list, begins }] of Object.entries(weeks)) {
    if (list.length) past[week] = fromFiles({ first: Math.min(...list.map(([day]) => day)) - begins, runs: few(list).map(([day, metres]) => [day - begins, metres]) }, unit)
    weeks[week] = sum(weeks[week])
  }
  const counted = before ? sinceBreak(before.list) : []
  const lost = before?.list.filter((run) => !counted.includes(run) && run[1] > longestOf(counted)).sort((a, b) => b[1] - a[1])[0]
  return {
    weeks,
    before: before && { ...sum(before, counted), lost: lost ? { dist: inUnit(lost[1], unit), day: lost[0] } : null },
    past,
    startRuns: counted.length ? few(counted).map(([day, metres]) => [day - begin, metres]) : null,
    total: runs.length, used, short, noZone, later, points,
  }
}

/** What is typed, once the plan turns out to be in the other unit. */
const inOther = (typed, was, unit) => {
  const dist = was && was !== unit ? parseDist(typed, OWN_LIMITS, was) : null
  return dist === null ? typed : String(inUnit(dist * (was === 'mi' ? KM_PER_MILE * 1000 : 1000), unit))
}

/** One week: what the runner said or the page kept, and what the files say now. */
function weekWith(given, found, unit) {
  if (given && !given.file && given.how !== 'other') return given
  if (!given?.runs && !found) return given
  const both = { first: Math.min(given?.first ?? 6, found?.first ?? 6), runs: few([...(given?.runs ?? []), ...(found?.runs ?? [])]) }
  // The runner's own number stands. The files still know the days.
  return given && !given.file ? { ...given, typed: inOther(given.typed, given.unit, unit), ...both, unit } : fromFiles(both, unit)
}

/**
 * The answers as they stand, in the unit of the plan: `{ past, start, startBy, startRuns, startUnit }`. The runner's own word comes first.
 * What files said before and what they say now is put together, so a file that is added later takes nothing away.
 */
export function withFiles({ past, start, startBy, startRuns = null, startUnit = null }, found, unit) {
  const weeks = new Set([...Object.keys(past), ...Object.keys(found?.past ?? {})])
  const out = { past: Object.fromEntries([...weeks].map((week) => [week, weekWith(past[week], found?.past[week], unit)])), start, startBy, startRuns, startUnit }
  const both = joined(startRuns, found?.startRuns)
  if (!both.length) return out
  const own = startBy === 'own'
  return { ...out, start: own ? inOther(start, startUnit, unit) : String(inUnit(longestOf(both), unit)), startBy: own ? 'own' : 'file', startRuns: both, startUnit: unit }
}

/** An answer as the runner changes it: with another distance, the files still know the days. */
export const changedBy = (before, answer, unit) =>
  before?.runs ? { ...answer, first: before.first, runs: before.runs, unit } : answer

/** The runner's own answers alone. */
export const withoutFiles = ({ past, start, startBy }) => ({
  past: Object.fromEntries(Object.entries(past).filter(([, answer]) => !answer.file).map(([week, { how, typed }]) => [week, { how, typed }])),
  start: startBy === 'file' ? '' : start,
  startBy: startBy === 'file' ? null : startBy,
  startRuns: null,
  startUnit: null,
})

/** What the calendar says against the chosen week, or null. `begun` is false when the week before it has not begun: then nothing can be checked. */
export function dayNotice({ check, from, started, today }) {
  const begin = dayNumber(started)
  const { first, last } = spanOf(check)
  if (begin === null || from === null || from > last || startProblem(started, today)) return null
  const now = dayNumber(today)
  const starts = begin + (from - first) * 7
  if (now < starts - 7) {
    return `By the day week ${first} started, week ${from - 1} only begins on ${dayWords(starts - 7)}. So it cannot be behind you. Change that day, or choose an earlier week.`
  }
  if (now < starts + 7) return null
  return `By the day week ${first} started, week ${from} should have begun on ${dayWords(starts)}. We count as if you start it this week, and the days since then count as days off. If you ran in them, change that day or choose a later week.`
}

const KEPT = 'Filled in from your files.'

/** What stands under one answer: where it came from, or what the files say beside the runner's own. Null for nothing. */
export function weekWords(found, { file, how, typed }, unit) {
  if (!found) return file ? KEPT : null
  const { begins, ends, dist, today } = found
  if (begins > today) return `By the day you gave, this week begins on ${dayWords(begins)}. Check that day, or the week you chose.`
  const open = ends >= today ? ` This week runs until ${dayWords(ends)}, so it may not be complete.` : ''
  if (dist !== null) return `${foundWords(found, file, typed, unit)}${open}`
  if (file) return KEPT
  return `No run in your files from ${dayWords(begins)} to ${dayWords(ends)}.${how ? '' : ' They may not hold every run, so we ask you.'}${open}`
}

export function startWords(found, file, typed, unit) {
  if (!found) return file ? KEPT : null
  const lost = found.lost ? ` A longer one, ${showDist(found.lost.dist, unit)} on ${dayWords(found.lost.day)}, was before two weeks with no run in your files, so we do not count it.` : ''
  if (found.dist !== null) return `${foundWords(found, file, typed, unit)}${lost}`
  if (file) return KEPT
  return `No run in your files from these days.${typed.trim() ? '' : ' They may not hold every run, so we ask you.'}`
}

const foundWords = ({ runs, dist, day }, file, typed, unit) =>
  !file
    ? `Your files say ${showDist(dist, unit)}, on ${dayWords(day)}. Your own answer counts.`
    : typed !== undefined && Number(typed) > dist
      ? `From the files you chose before. These say ${showDist(dist, unit)}, on ${dayWords(day)}, and the longer run stays.`
      : `From your files: ${runs === 1 ? 'one run' : `the longest of ${runs} runs`}, on ${dayWords(day)}. Change it if a longer one is missing.`

const count = (number, one, more) => (number === 1 ? `1 ${one}` : `${number} ${more}`)

/** What became of the runs: `{ bad, lines }`. `bad` when none of them gave an answer. */
export function readWords({ runs }, found, first) {
  if (!runs.length) return { bad: true, lines: ['We found no run in these files.'] }
  const read = `${count(runs.length, 'run', 'runs')} read.`
  if (!found) return { bad: false, lines: [`${read} Give the day week ${first} started, and we put each run in its week.`] }
  const where = `the weeks below${found.before ? ` or the 30 days before week ${first}` : ''}`
  const { total, used, short, noZone, later, points } = found
  const rest = total - used - short
  const odd = short ? [`${count(short, 'run was', 'runs were')} left out, too short or too long to count.`] : []
  const ahead = later ? [`${count(later, 'run is', 'runs are')} from a week that you say has not started. If you have started it, choose a later week.`] : []
  if (!used) return { bad: true, lines: [read, ...(rest ? [`None of them that could count is from ${where}. Check the day week ${first} started.`] : []), ...odd, ...ahead] }
  return {
    bad: false,
    lines: [
      `${read} ${used === total ? (total === 1 ? 'It is' : 'All are') : used === 1 ? '1 is' : `${used} are`} from ${where}.${rest ? ` ${count(rest, 'is from another day and was', 'are from other days and were')} not used.` : ''}`,
      ...odd,
      ...ahead,
      ...(noZone ? [`${noZone === 1 ? '1 run has' : `${noZone} runs have`} no time zone in the file, so we took the day from the clock of this device.`] : []),
      ...(points ? [`${points === 1 ? '1 distance was' : `${points} distances were`} worked out from the points of a GPX file, which are never exact. We took the careful figure. If your watch says something else, type that.`] : []),
    ],
  }
}

/** The same for a screen reader, which does not read the list by itself. Null for none. */
export function skippedCount(skipped) {
  const files = new Set(skipped.map(({ name }) => name)).size
  return files ? `${count(files, 'file was', 'files were')} left out, or a part of ${files === 1 ? 'it' : 'them'}. The reasons are in the list below.` : null
}

const NAMES = 3

/** The files that were left out, in whole or in part, one line for each reason. */
export function skippedLines(skipped) {
  const byWhy = new Map()
  for (const { name, why } of skipped) byWhy.set(why, [...(byWhy.get(why) ?? []), name])
  return [...byWhy].map(([why, names]) => ({ why, names: `${names.slice(0, NAMES).join(', ')}${names.length > NAMES ? ` and ${names.length - NAMES} more` : ''}` }))
}
