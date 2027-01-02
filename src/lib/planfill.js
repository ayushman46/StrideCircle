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
import { countsStart, inUnit, NEAR, spanOf, weeksAsked } from './planrest.js'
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
/** What buildCheck needs of the day the plan starts: `lead`, how many days before it the longest run was said (0 when a day is not known, or it was after), `weekday`, and
 * `moved`, how many days the start has gone on since the runner said how long before it that run was (`whenFor`, the start as it was then). */
export function daysOf(started, saidOn, whenFor) {
  const [start, said, then] = [started, saidOn, whenFor].map((iso) => dayNumber(iso ?? ''))
  return { lead: start === null || said === null ? 0 : Math.max(0, start - said), weekday: weekdayOf(started ?? ''), moved: start === null || then === null ? 0 : start - then }
}
/**
 * `whenFor`: "8 to 14 days before" was said of one first day, the first one it can be true of. When the plan moves after that, the run stays where it was.
 * Undefined while there is no such day.
 */
export function whenForOf({ when, whenFor, longestOn }, started) {
  if (!when || whenFor) return (when && whenFor) || undefined
  return dayNumber(started ?? '') !== null && daysOf(started, longestOn).lead <= Number(when) ? started : undefined
}
export const isoOf = (number) => new Date(number * DAY_MS).toISOString().slice(0, 10)
const dayWords = (number) => formatDay(isoOf(number), { weekday: 'long', day: 'numeric', month: 'long' })

/** The day a run began on the runner's own clock: by the file when it says so, or else by the clock of this device. */
export function dayOfRun({ startAt, utcOffsetMin }) {
  const ms = Date.parse(startAt)
  return dayNumber(utcOffsetMin === null ? localDay(new Date(ms)) : new Date(ms + utcOffsetMin * 60_000).toISOString().slice(0, 10))
}

const STALE_DAYS = 28
/** No plan starts further ahead than this: then the year is wrong. */
export const FAR = 731

/** The day the plan's first week begins when its own day is in `year`, as a number. Null when there is no such day, or it may be the last day of its week, or is another weekday than the plan says. */
export function beginsIn(check, year) {
  const { starts } = check.read
  const day = dayNumber(`${year}-${String(starts.m).padStart(2, '0')}-${String(starts.d).padStart(2, '0')}`)
  if (day === null) return null
  if (starts.dow !== undefined && (day + 3) % 7 !== starts.dow) return null
  const isWeekend = (day + 3) % 7 > 4
  if (starts.is === 'end' ? !isWeekend : starts.is === 'bare' && isWeekend) return null
  return day - (starts.is === 'end' ? 6 : 0) + (spanOf(check).first - starts.week) * 7
}

/**
 * The day the plan itself says its first week began, or ''. With no year written it is the last time that day came by. When such a
 * plan would have ended over four weeks ago, that is a guess and no answer. So is a date that may be the last day of its week: a
 * Saturday or a Sunday with nothing beside it that says which.
 */
export function planStart(check, today) {
  const { starts } = check.read
  if (!starts) return ''
  const inYear = (year) => dayNumber(`${year}-${String(starts.m).padStart(2, '0')}-${String(starts.d).padStart(2, '0')}`)
  const year = Number(today.slice(0, 4))
  const begin = beginsIn(check, starts.y ?? (inYear(year) > dayNumber(today) ? year - 1 : year))
  if (begin === null) return ''
  const { first, last } = spanOf(check)
  return starts.y === null && dayNumber(today) - (begin + (last - first + 1) * 7) > STALE_DAYS ? '' : isoOf(begin)
}

/**
 * The day the plan begins by its own dates, or '' when it has none. With no year written it is the first year in which the plan is not
 * over yet: a calendar is for what is still to come. (`planStart` looks back: it is about a plan under way.)
 */
export function firstDay(check, today) {
  const { starts } = check.read
  if (!starts) return ''
  const { first, last } = spanOf(check)
  const days = (last - first + 1) * 7
  const now = Number(today.slice(0, 4))
  // Up to eight years on: a plan may begin on 29 February.
  const years = starts.y !== null ? [starts.y] : Array.from({ length: 10 }, (_, i) => now - 1 + i)
  // That year is found without the weekday the plan gives. When it is another one there, the plan is wrong or of another year.
  const anyDay = { ...check, read: { ...check.read, starts: { ...starts, dow: undefined } } }
  const year = years.find((one) => {
    const day = beginsIn(anyDay, one)
    return day !== null && (starts.y !== null || day + days > dayNumber(today))
  })
  const begin = year === undefined ? null : beginsIn(check, year)
  return begin === null ? '' : isoOf(begin)
}

/**
 * The day the plan says: `{ says, day }`. With no year in the plan the day is worked out from the clock, and the clock goes on. So the day
 * that was used stays for as long as the plan says the same date. Before the runner says that the plan is under way it may be a day to come.
 */
export function heldDay(check, today, held, from) {
  const { starts } = check.read
  // The weekday stands last, and only where there is one: a plan that was kept before it was read says the same as then.
  const says = starts ? JSON.stringify([starts.week, starts.y, starts.m, starts.d, starts.is, spanOf(check).first, ...(starts.dow === undefined ? [] : [starts.dow])]) : ''
  // Under way, a day that is still to come was last year's.
  if (held?.day && held.says === says && (from === null || held.day <= today || starts.y !== null)) return held
  const day = (from === null && firstDay(check, today)) || planStart(check, today)
  return held?.says === says && held.day === day ? held : { says, day }
}

/** The first day of each week as '2026-12-07', by the day the plan started, or null when that is not known: `{ plan, week(number) }`. */
export function calendarOf(check, started, today) {
  const begin = dayNumber(started)
  if (begin === null || startProblem(started, today)) return null
  const { first } = spanOf(check)
  return { plan: isoOf(begin), week: (week) => isoOf(begin + (Number(week) - first) * 7) }
}

/** Why the day cannot be right, or null. An empty one is not wrong yet. */
export const startProblem = (started, today) =>
  started === '' ? null
    : dayNumber(started) === null ? 'Choose the day, with its year.'
    : started > today ? 'That day is still to come. Choose the day you started.'
    : null

/** The week of the plan on that day, by the day it started: one past the last when it is over, and null when that day is not known or still to come. */
export function weekOn(check, started, today) {
  if (!calendarOf(check, started, today)) return null
  const { first, last } = spanOf(check)
  return Math.min(last + 1, first + Math.floor((dayNumber(today) - dayNumber(started)) / 7))
}

/** Why the day given for the start of a kept plan cannot be right, or null. It may be a day to come, as long as no week is behind the runner (`from`). */
export function dayProblem(check, { started, from, today }) {
  const begin = dayNumber(started)
  if (begin === null) return 'Choose the day, with its year.'
  const { first, last } = spanOf(check)
  if (from !== null) return startProblem(started, today) ?? (dayNumber(today) < begin + (from - 1 - first) * 7 ? dayNotice({ check, from, started, today }) : null)
  if (begin > dayNumber(today) + FAR) return 'That is more than two years away. Check the year.'
  const end = begin + (last - first + 1) * 7 - 1
  return dayNumber(today) - end > STALE_DAYS ? `By that day your plan ended on ${formatDay(isoOf(end), { day: 'numeric', month: 'long', year: 'numeric' })}. Check the year.` : null
}

/** What was read from files, added to what was read before. The same run is there once. */
export function addRead(before, read) {
  const skipped = new Map([...(before?.skipped ?? []), ...read.skipped].map((item) => [`${item.name}\n${item.why}`, item]))
  const asks = [...(before?.asks ?? []), ...(read.asks ?? [])].map((ask, i) => ({ ...ask, id: i }))
  return { runs: withoutDoubles([...(before?.runs ?? []), ...read.runs]), skipped: [...skipped.values()], ...(asks.length && { asks }) }
}

/** The files once the runner has answered what one of them did not say: `answer` is a key of `ask.answers` (see runfiles.js). */
export function answered(files, asks, answer) {
  const left = files.asks.filter((ask) => !asks.includes(ask))
  return asks.reduce((all, { name, answers }) => {
    const { runs, whys } = answers[answer]
    return addRead(all, { runs, skipped: whys.map((why) => ({ name, why })) })
  }, { ...files, asks: left })
}

const NO_RUN = /^This is not a run\.$|(?:is not a run|are not runs)\.$|^There (?:is no run file|are no activities) in this/
/** Whether a run may be missing: a file was not read, or waits for the runner's word. */
export const isInPart = (files) => Boolean(files && (files.inPart || files.asks?.length || files.skipped.some(({ why }) => !NO_RUN.test(why))))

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
const fromFiles = ({ day, first, runs }, unit) => ({ how: 'other', typed: String(inUnit(longestOf(runs), unit)), file: true, day, first, runs, unit })

/**
 * fillFromRuns({ runs, check, from, started, today }) -> null without a day to count from, or
 *   { weeks, before, past, startRuns, startDay, total, used, short, noZone, later, running, ahead }
 *
 * `weeks[week]` is `{ begins, ends, runs, dist, day, today }` for each week that is asked about, its days as numbers, `dist`
 * (the longest single run) null when the files have none. `before` is the same for the 30 days before the plan, or null
 * when they no longer count; runs from before a break are not in it, and `lost` is the longest of those when it is longer. `past` and
 * `startRuns` are the answers that follow: `[day, metres]`, the day counted from the start of the week or of the plan. `short` counts runs too short or too long
 * for an answer, `noZone` the used runs whose day was read from the clock of this device, and `later` the runs of weeks that by
 * the runner's word have not started. `running` is the week they are from when it is only not over yet, and `ahead` the first and last
 * of those weeks that are over by the calendar: then the chosen week and the files do not fit together.
 */
export function fillFromRuns({ runs, check, from, started, today }) {
  const calendar = calendarOf(check, started, today)
  if (!calendar || from === null) return null
  const begin = dayNumber(started)
  const { unit } = check
  const now = dayNumber(today)
  const { first } = spanOf(check)
  const span = (begins, days) => ({ begins, ends: begins + days - 1, today: now, list: [] })
  const weeks = Object.fromEntries(weeksAsked(check, from).map((week) => [week, span(begin + (week - first) * 7, 7)]))
  const before = countsStart(check, from) ? span(begin - DAYS_BEFORE, DAYS_BEFORE) : null
  const spans = [...Object.values(weeks), ...(before ? [before] : [])]
  const thisWeek = weekOn(check, started, today)
  const ahead = []
  let [used, short, noZone, later, points] = [0, 0, 0, 0, 0]
  for (const run of runs) {
    const day = dayOfRun(run)
    if (day <= now && day >= begin + (from - first) * 7) {
      later++
      const week = first + Math.floor((day - begin) / 7)
      if (week < thisWeek) ahead.push(week)
    }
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
    if (list.length) past[week] = fromFiles({ day: calendar.week(week), first: Math.min(...list.map(([day]) => day)) - begins, runs: few(list).map(([day, metres]) => [day - begins, metres]) }, unit)
    weeks[week] = sum(weeks[week])
  }
  const counted = before ? sinceBreak(before.list) : []
  const lost = before?.list.filter((run) => !counted.includes(run) && run[1] > longestOf(counted)).sort((a, b) => b[1] - a[1])[0]
  return {
    weeks,
    before: before && { ...sum(before, counted), lost: lost ? { dist: inUnit(lost[1], unit), day: lost[0] } : null },
    past,
    startDay: calendar.plan,
    startRuns: counted.length ? few(counted).map(([day, metres]) => [day - begin, metres]) : null,
    total: runs.length, used, short, noZone, later, points,
    running: from === thisWeek ? from : null,
    ahead: ahead.length ? { first: Math.min(...ahead), last: Math.max(...ahead) } : null,
  }
}

/** What is typed, once the plan turns out to be in the other unit. */
const inOther = (typed, was, unit) => {
  const dist = was && was !== unit ? parseDist(typed, OWN_LIMITS, was) : null
  return dist === null ? typed : String(inUnit(dist * (was === 'mi' ? KM_PER_MILE * 1000 : 1000), unit))
}

/**
 * A distance the runner typed, `{ dist, unit, early }`, as it reads in `unit`, the unit of the plan, null while that is not known.
 * Typed beside a unit, it is that distance, and it is converted when the unit changes. Typed `early`, before any unit was known, it is
 * the first choice that says what it meant; when that choice is changed, the shorter of the two readings stands. One with a unit
 * written in it ("9 mi") is left alone: `parseDist` reads it in any plan.
 */
export function typedIn({ dist, unit: was, early = false }, unit, limits = OWN_LIMITS) {
  const number = was && unit && was !== unit && /^[\d.,\s]+$/.test(dist) ? parseDist(dist, limits, was) : null
  if (number === null) return dist
  const converted = inUnit(number * (was === 'mi' ? KM_PER_MILE * 1000 : 1000), unit)
  return early && converted > number ? dist : String(converted)
}

/** What was typed before a unit was known, now that it is: the same object when there is nothing to say. */
export const unitSaid = (entry, unit) => (unit && entry.dist && !entry.unit ? { ...entry, unit, early: true } : entry)

const EDIT_LIMITS = { min: 0.1, max: 500 }
const eachEdit = (edits, change) => {
  const next = Object.entries(edits).map(([id, edit]) => [id, edit.dist ? change(edit) : edit])
  return next.some(([id, edit]) => edit !== edits[id]) ? Object.fromEntries(next) : edits
}
/** The same two for the distances put right by hand in the lines of the plan. */
export const editsSaid = (edits, unit) => eachEdit(edits, (edit) => unitSaid(edit, unit))
export const editsIn = (edits, unit) =>
  eachEdit(edits, (edit) => (!unit || !edit.unit || edit.unit === unit ? edit : { ...edit, dist: typedIn(edit, unit, EDIT_LIMITS), unit, early: false }))

/** The corrections as typed, with one line changed in what `editsIn` made of them: a distance nobody touched stays as it was typed. */
export function editsWith(typed, shown, id, edit, unit) {
  const before = typed[id]
  const sameDist = before?.dist !== undefined && edit.dist === shown[id]?.dist
  const next = sameDist ? { ...edit, dist: before.dist, unit: before.unit, early: before.early } : edit.dist === undefined ? edit : { ...edit, unit, early: false }
  return { ...typed, [id]: next }
}

/** One week: what the runner said or the page kept, and what the files say now. */
function weekWith(given, found, unit) {
  // The runner's own number stands. The files still know the days.
  const own = given && !given.file ? { ...given, typed: inOther(given.typed, given.unit, unit), unit } : null
  if ((own && own.how !== 'other') || (!given?.runs && !found)) return own ?? given
  const both = { day: found?.day ?? given.day, first: Math.min(given?.first ?? 6, found?.first ?? 6), runs: few([...(given?.runs ?? []), ...(found?.runs ?? [])]) }
  return own ? { ...own, ...both } : fromFiles(both, unit)
}

/**
 * The answers as they stand, in the unit of the plan: `{ past, start, startBy, startRuns, startUnit, startDay }`. The runner's own word
 * comes first. What files said before and what they say now is put together, so a file that is added later takes nothing away.
 */
export function withFiles({ past, start, startBy, startRuns = null, startUnit = null, startDay = null, startLost = false }, found, unit) {
  const weeks = new Set([...Object.keys(past), ...Object.keys(found?.past ?? {})])
  const own = startBy === 'own'
  const out = {
    past: Object.fromEntries([...weeks].map((week) => [week, weekWith(past[week], found?.past[week], unit)])),
    start: own ? inOther(start, startUnit, unit) : start, startBy, startRuns, startUnit: own ? unit : startUnit, startDay,
  }
  const both = joined(startRuns, found?.startRuns)
  if (!both.length) return own && startLost ? { ...out, startLost } : out
  // The runner's own number can be a run that the files have before two weeks with no run. Then it does not count, whoever says it.
  const dist = own ? parseDist(out.start, OWN_LIMITS, unit) : null
  const lost = found?.before?.lost
  const isLost = dist > inUnit(longestOf(both), unit) + NEAR && (startLost || (Boolean(lost) && Math.abs(lost.dist - dist) <= lost.dist * 0.03))
  return { ...out, ...(isLost && { startLost: true }), start: own ? out.start : String(inUnit(longestOf(both), unit)), startBy: own ? 'own' : 'file', startRuns: both, startUnit: unit, startDay: found?.startDay ?? startDay }
}

/**
 * The one rule for an answer: it holds only for what it was given for. Each has the unit it was typed in, and `day`, the first day of
 * its week (or of the plan) as it was then, when that was known. In another unit it is turned into that (`withFiles`). When its week
 * now begins on another day it is about other runs, and it is gone: the files are read into the new weeks, or the runner is asked.
 */
export function standing(given, calendar) {
  if (!calendar) return given
  const past = Object.fromEntries(Object.entries(given.past).filter(([week, { day }]) => !day || day === calendar.week(week)))
  const startStands = !given.startDay || given.startDay === calendar.plan
  return { ...given, past, ...(!startStands && NO_START) }
}
const NO_START = { start: '', startBy: null, startRuns: null, startUnit: null, startDay: null }
export const NOTHING_GIVEN = { past: {}, ...NO_START }

/**
 * Everything the page knows of a plan under way, worked out anew each time from what was given: `{ started, calendar, found, answers, cleared,
 * weekday, today }`. `started` is the day as typed, or null for the day the plan gives (`held`). `weekday` and `today` are for buildRest, and
 * `cleared` says that answers are gone because their weeks begin on other days now.
 */
export function planNow({ check, files, from, given, started, held, today }) {
  const day = started ?? held?.day ?? ''
  const calendar = calendarOf(check, day, today)
  const found = files && calendar ? fillFromRuns({ runs: files.runs, check, from, started: day, today }) : null
  const still = standing(given, calendar)
  const answers = withFiles(still, found, check.unit)
  const cleared = from !== null && calendar !== null && (
    weeksAsked(check, from).some((week) => given.past[week] && !answers.past[week]) || (countsStart(check, from) && given.start !== '' && answers.start === '' && still.start !== given.start))
  return { started: day, calendar, found, answers, cleared, weekday: calendar ? weekdayOf(day) : 0, today: calendar ? dayNumber(today) - dayNumber(day) : null }
}

/** Answers that an older version of this page kept had no unit of their own: theirs is the unit the plan had then. */
export const inUnitOf = (given, unit) => ({
  ...given,
  past: Object.fromEntries(Object.entries(given.past).map(([week, answer]) => [week, { ...answer, unit: answer.unit ?? unit }])),
  startUnit: given.startUnit ?? unit,
})

/** An answer as the runner changes it: with another distance, the files still know the days. */
export const changedBy = (before, answer, unit, day = null) =>
  ({ ...answer, unit, day: day ?? before?.day ?? null, ...(before?.runs && { first: before.first, runs: before.runs }) })

/** The same for the longest run before the plan. */
export const startChangedBy = (answers, start, unit, day = null) => ({ ...answers, start, startBy: 'own', startUnit: unit, startDay: day ?? answers.startDay, startLost: false })

/** The answers without what files gave. A distance that the runner put right goes too: without the day of its run it would stand on another. */
export const withoutFiles = (given) => ({
  ...given,
  past: Object.fromEntries(Object.entries(given.past).filter(([, { how, runs }]) => !runs || how !== 'other').map(([week, { how, typed, unit, day, runs }]) => [week, { how, typed: runs ? '' : typed, unit, day }])),
  ...(given.startRuns && NO_START),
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

/** What the files say against the week that the runner chose, or null: then there is no answer before one of the two is changed. */
export function filesNotice({ found, check, from, started, today }) {
  if (!found?.ahead) return null
  const { first, last } = found.ahead
  const week = weekOn(check, started, today)
  const isOver = week > spanOf(check).last
  return {
    week,
    text: `Your files have runs from ${first === last ? `week ${first}` : `weeks ${first} to ${last}`}, and you chose week ${from} as the next one. So we give no answer yet. If ${first === last ? 'that week is' : 'those weeks are'} behind you, ${isOver ? 'the plan is over' : `week ${week} is next`}. If not, change the day week ${spanOf(check).first} started.`,
    label: isOver ? 'The plan is over' : `Week ${week} is next`,
  }
}

/** Said when `cleared`. */
export const CLEARED = 'Your plan starts on another day now, so its weeks are other days. We cleared the answers that were about the old ones. Choose your run files again, or answer below.'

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
  // A longer run of the runner's own is none of these, so it has a day of its own.
  if (!file && found.dist !== null && parseDist(typed, OWN_LIMITS, unit) > found.dist + NEAR) {
    return `Your files say ${showDist(found.dist, unit)}, on ${dayWords(found.day)}.${lost || ' Your own longer run counts from the day you gave for it, and not once two weeks with no run came after it.'}`
  }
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
export function readWords({ runs, counted = runs, asks }, found, first) {
  if (!runs.length && asks?.length) return { bad: false, lines: ['One more answer below, and we can count what was read.'] }
  if (!runs.length) return { bad: true, lines: ['We found no run in these files.'] }
  const out = runs.length - counted.length
  const read = `${count(runs.length, 'run', 'runs')} read.${out ? ` ${count(out, 'does', 'do')} not look like yours and ${out === 1 ? 'was' : 'were'} left out.` : ''}`
  if (!found) return { bad: false, lines: [`${read} Give the day week ${first} started, and we put each run in its week.`] }
  const where = `the weeks below${found.before ? ` or the 30 days before week ${first}` : ''}`
  const { total, used, short, noZone, later, points, running } = found
  const rest = total - used - short
  const odd = short ? [`${count(short, 'run was', 'runs were')} left out, too short or too long to count.`] : []
  const ahead = later && running ? [`${count(later, 'run is', 'runs are')} from week ${running}, which is not over yet. We ask how that week went when it is.`] : later ? [`${count(later, 'run is', 'runs are')} from a week that you say has not started. If you have started it, choose a later week.`] : []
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
  for (const { name, why } of skipped) {
    const names = byWhy.get(why)
    if (names) names.push(name) // one zip can hold 65,000 names
    else byWhy.set(why, [name])
  }
  return [...byWhy].map(([why, names]) => ({ why, names: `${names.slice(0, NAMES).join(', ')}${names.length > NAMES ? ` and ${names.length - NAMES} more` : ''}` }))
}
