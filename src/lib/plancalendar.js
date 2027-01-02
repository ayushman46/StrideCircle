// The runs of a plan for the runner's own calendar: one all-day event for each run from today on, in a file made in the browser. The
// distances are the ones the page shows, or shorter. Every sentence about that file is made here. Nothing is stored here and nothing is sent.
import { BREAK_DAYS, checkPlan, dayOnCalendar, placeRuns } from '../../shared/engine/plan-check.js'
import { formatDay } from './format.js'
import { calendarFile, escaped, icsDay, versionLines } from './icsfile.js'
import { agoOf, showDist, whenOf } from './plancheck.js'
import { dayNumber, FAR, isoOf, weekdayOf } from './planfill.js'
import { beginsNow } from './planremind.js'
import { spanOf, unreadRuns } from './planrest.js'

export const fileName = (changed) => `plan-runs-${changed ? 'with-changes' : 'as-written'}.ics`

const fullDay = (iso) => formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const count = (number, one, more) => (number === 1 ? `1 ${one}` : `${number} ${more}`)
/** '14.3 km', and '18 km' for 18.0: as a plan is written. */
const plainDist = (dist, unit) => showDist(dist, unit).replace('.0 ', ' ')

/** Why the day typed for the first day of week `week` cannot be right, or null. Of a plan under way (`from`) that week is still to start, or started this week. */
export function beginProblem(typed, { today, from }) {
  if (typed === '') return null
  const day = dayNumber(typed)
  const now = dayNumber(today)
  if (day === null) return 'Choose the day, with its year.'
  if (from !== null && day > now + 7) return 'Choose a day up to a week from now. If you start later than that, come back then: a longer time off changes the answer.'
  if (day > now + FAR) return 'That is more than two years away. Check the year.'
  return from !== null && day < now - 6 ? 'That is over a week ago. Choose the day that week starts, or a later week above.' : null
}

/** A dated run on its own date. A plan with no year counts its days in a year that may have no 29 February. */
function onItsDate(run, day) {
  if (!run.when) return day
  return [day, day + 1, day - 1].find((one) => formatDay(isoOf(one), { day: 'numeric', month: 'long' }) === run.when) ?? day
}

/**
 * calendarRuns({ check, result, changed, given, leave, lastAt, from, started, today })
 *   -> { events, passed, moved, noDay, dropped, lower, unit, changed, from, isBreak }
 *
 * `result` is what the page shows: of the whole plan, or with `from` of the weeks ahead, and then `given` is what was checked for it
 * (buildRest). `started` is the first day of the plan's first week. With whole weeks lost the rest of the plan moves along, `moved` weeks.
 *
 * The file is checked on its own, on its own days (`checkPlan`), and is never longer than the page. A run on a day before today is not in it and is
 * counted in `passed`. Nobody told us about that run, so it raises no later distance and ends no break; nor does a session left for
 * later (`leave`). Before the start only the typed longest run counts, on the oldest day of the runner's answer. `lower` counts the runs that are shorter than on the page for that.
 *
 * The file ends before the first run that comes two weeks or more after the one before it, or that has nothing to be compared with: `dropped` counts that run
 * and the ones after it. `isBreak`: that is the next run already, and then there is no event at all.
 *
 * `changed` asks for the plan with its changes, and is true in the answer only when a run of the file is shorter than the plan says. Under way it always is that plan.
 * `noDay` counts the runs whose day we chose. Each event is `{ slot, day, dist, was, race, week, state }`. `slot` is the place of the run in the
 * plan: it stays the same when a distance changes or the plan starts on another day.
 */
export function calendarRuns({ check, result, changed, given = null, leave = [], lastAt = null, from = null, started, today }) {
  const { first } = spanOf(check)
  const begin = dayNumber(started)
  const now = dayNumber(today)
  const planned = begin + ((from ?? first) - first) * 7
  const late = from === null ? 0 : beginsNow(planned, now) - planned
  const weekday = weekdayOf(started)
  const places = new Map()
  const taken = new Map()
  const runs = check.rows.filter((row) => row.dist > 0 && !row.off)
  for (const run of placeRuns(runs, first)) {
    const place = `${run.week}-${run.day - (run.week - first) * 7 + 1}`
    taken.set(place, (taken.get(place) ?? 0) + 1)
    places.set(run.id, { slot: `${place}-${taken.get(place)}`, day: late + onItsDate(run, begin + dayOnCalendar(run, first, weekday)), placed: run.placed })
  }
  const unread = unreadRuns(check)
  const unreadDay = new Map(unread.map((run) => [run.id, begin + late + dayOnCalendar({ ...run, day: (run.week - first) * 7 + (run.pos ?? 6) }, first, weekday)]))
  const isAhead = (run) => from === null || run.week >= from
  const isGone = (run) => isAhead(run) && (places.get(run.id)?.day ?? unreadDay.get(run.id)) < now
  const gone = [...runs, ...unread].filter(isGone).map((run) => run.id)

  const fits = from !== null || changed
  const shown = new Map(result.runs.map((run) => [run.id, run.fit]))
  const base = given ?? { longest: check.longest, ago: check.ago, least: check.needsWhen ? check.ago : check.least, unit: check.unit, first, unread, later: leave }
  const plan = checkPlan({
    ...base,
    from,
    runs: fits ? runs.map((run) => ({ ...run, cap: shown.get(run.id) })) : runs,
    skip: gone,
    real: { weeks: {}, ...base.real, weekday, today: now - begin },
  })
  const coming = plan.runs.filter((run) => !run.left)
    .map((run) => ({
      id: run.id, ...places.get(run.id), dist: fits ? run.fit : run.dist, was: run.dist, race: run.race, last: run.kind === 'last', week: run.week,
      state: fits && run.fit < run.dist ? 'within' : fits ? run.fitState : run.state, none: run.fitState === 'none',
    }))
    .sort((a, b) => a.day - b.day)
  const end = coming.findIndex((run) => run.none)
  for (const run of coming) delete run.none
  // A session with no distance is a run too, on its day.
  const next = Math.min(...unread.filter((run) => isAhead(run) && !gone.includes(run.id) && !leave.includes(run.id)).map((run) => unreadDay.get(run.id)), ...coming.map(({ day }) => day))
  const isLate = plan.back || (lastAt !== null && next - begin - lastAt >= BREAK_DAYS)
  const events = (isLate ? [] : end < 0 ? coming : coming.slice(0, end)).map((run) => ({ ...run, day: isoOf(run.day) }))
  return {
    events,
    passed: runs.filter(isGone).length,
    moved: late / 7,
    noDay: events.filter((run) => run.placed).length,
    dropped: coming.length - events.length,
    lower: fits ? events.filter((run) => run.dist < (shown.get(run.id) ?? 0)).length : 0,
    unit: check.unit,
    changed: fits && events.some((run) => run.dist < run.was),
    from,
    isBreak: !events.length && (plan.back || coming.length > 0),
  }
}

/** Every line of the plan that is not in the file: one we could not read a distance in, and one the runner left out, and a hard session that is left for later. */
export function notInFile(check, from = null, leave = []) {
  // In a plan with dates, a line we could not read stands in the week of the run before it.
  const since = from === null ? -Infinity : check.rows.some((row) => row.when) ? from - 1 : from
  return check.rows
    .filter((row) => (row.dist === null || row.off || leave.includes(row.id)) && row.week >= since)
    .map((row) => ({ id: row.id, text: row.text, why: `${row.pos === null ? '' : `${whenOf(row)}: `}${row.off ? 'You left it out.' : leave.includes(row.id) ? 'A hard session, after a week with no run. Leave it for later.' : row.badEdit ? 'We could not read the distance you typed.' : row.why}` }))
}

export const notInWords = (lines) => `Not in the file: ${count(lines.length, 'part', 'parts')} of your plan`

/** What the file holds, in sentences. Only for a plan with a run ahead. */
export function calendarWords({ events, passed, moved, noDay, dropped = 0, lower = 0, changed, from }, { noYear = false } = {}) {
  const [one, last] = [events[0].day, events.at(-1).day]
  const shorter = events.filter((run) => run.dist < run.was).length
  const past = events.filter((run) => run.state === 'past').length
  const end = events.find((run) => run.state === 'past' && run.race) ? 'race' : events.find((run) => run.state === 'past' && run.last) ? 'last run' : null
  const unjudged = events.filter((run) => run.state === 'beyond' || run.state === 'none').length
  const those = `${events.length === 1 ? 'This is the run' : 'These are the runs'} of your plan`
  return [
    events.length === 1 ? `1 run, as an all-day event, on ${fullDay(one)}.` : `${events.length} runs, one all-day event each, from ${fullDay(one)} to ${fullDay(last)}.`,
    changed
      ? `${those} with the changes above${shorter ? `: ${count(shorter, 'is', 'are')} shorter than your plan says` : ''}.`
      : `${those} as written.`,
    lower ? `${count(lower, 'of them is', 'of them are')} shorter here than above. This file counts only the runs you told us about and the runs in it, on their own days.` : null,
    past ? `${count(past, 'of them goes', 'of them go')} past the guide${end ? past === 1 ? `: the ${end}` : `, the ${end} among them` : ''}.` : null,
    unjudged ? `${count(unjudged, 'of them is', 'of them are')} not judged by the guide.` : null,
    noYear ? 'Your plan gives no year, so check that these days are right.' : null,
    moved ? `Week ${from} should have begun ${moved === 1 ? 'a week' : `${moved} weeks`} ago. Here it begins this week, and every run after it moves along${events.some((run) => run.race) ? ', the race too. If your race keeps its day, move it back in your calendar' : ''}.` : null,
    passed ? `${count(passed, 'run on a day before today is', 'runs on days before today are')} not in it.` : null,
    dropped ? `${count(dropped, 'later run is', 'later runs are')} not in it: two weeks or more with no run come before, or no run of the 30 days before to compare with. Check the plan again then.` : null,
    noDay ? `Your plan names no day for ${noDay === events.length ? (noDay === 1 ? 'it' : 'them') : `${noDay} of them`}, so we chose one. When a week names none at all, its longest run comes last. Move them as you like.` : null,
  ].filter(Boolean)
}

/**
 * The distances count the longest run as at most `ago` days before the plan. With the first day known, that can be too short: the run was
 * before today, so it is further back than the plan is ahead. Null when the two agree, or nothing in the answer counts on it.
 */
export function longAgo(check, started, today) {
  const days = dayNumber(started) - dayNumber(today)
  if (check.longest === null) return null
  if (days > 30) return 'That start is more than 30 days away, so your longest run of now no longer counts by then. Check the plan again just before it starts, and make the file then.'
  return check.needsWhen && (days > check.ago || (days > agoOf(check.when) && check.ago > agoOf(null))) ? `That start is ${days} days away, and you said that your longest run was up to ${agoOf(check.when)} days before it. Change that answer above first.` : null
}

/** The answer for weeks away or a new race day changes nothing until the runner takes it. */
export const NOT_MOVED = 'Weeks away or a new race day are in this file only once the new plan is in the box above.'

export const SHARED = 'Each event shows its distance. If your calendar is shared, others can see it. This does not put workouts on a watch.'
// Looked up on 2 January 2027: the help pages of Google Calendar, Apple Calendar and Outlook.com say how to import a file, and not what a
// second one does to events that are there. Outlook calls an import a snapshot. Reports from people who tried it differ.
export const AGAIN =
  'Use a calendar made only for these runs, and delete it before you import a newer file: that file may update the old runs or add them a second time. Google, Apple and Outlook do not say which.'

/**
 * The file. `id` is a random name for this plan, so the same run has the same UID in every file made from it, and the later one has the
 * later SEQUENCE. An all-day event has no time zone: it is that day wherever the runner is. It ends on the day after, which RFC 5545
 * does not count. No alarm, and the day stays free. The words never hold a line of the plan: a coach may have written about an injury in it.
 */
export function runsFile({ events, unit, changed }, { id, now = new Date() }) {
  return calendarFile(events.map(({ slot, day, dist, was, race, week, state }) => [
    ...versionLines(`plan-run-${id}-${slot}`, now),
    `DTSTART;VALUE=DATE:${icsDay(day)}`,
    `DTEND;VALUE=DATE:${icsDay(isoOf(dayNumber(day) + 1))}`,
    `SUMMARY:${escaped(`${race ? 'Race' : 'Run'} ${plainDist(dist, unit)}`)}`,
    `DESCRIPTION:${escaped(`Week ${week} of your plan${changed ? `, with the changes from Plan check. ${dist < was ? `Your plan said ${plainDist(was, unit)}.` : 'This run is as in your plan.'}` : ', as written.'}${state === 'past' ? ` ${race ? 'The race' : 'This run'} goes past the guide of Plan check.` : ''}`)}`,
    'TRANSP:TRANSPARENT',
  ]))
}
