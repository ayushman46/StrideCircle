// The card at the top of the front page for a runner who keeps a plan in this browser. Which week it is, what is asked and every
// sentence of the card are worked out here. The answers are those of Plan check: buildCheck, planNow and buildRest, and no sum of its own.
import { buildCheck, showDist, WHEN, whenOf } from './plancheck.js'
import { changedBy, dayNumber, daysOf, editsIn, editsSaid, heldDay, inUnitOf, isoOf, planNow, startChangedBy, startProblem, typedIn, unitSaid, weekOn } from './planfill.js'
import { formatDay } from './format.js'
import { answersBefore, BREAK_RULE, buildRest, MAYBE_BREAK, nextLine, NO_MAKING_UP, restLines, restMore, spanOf, toldBy } from './planrest.js'

// Nobody knows the day the plan started: a week that the runner put next this many days ago may be over by now.
const LEAST_DAYS = 3
// As in the question of Plan check: "in the past 30 days".
const COUNTS_DAYS = 30

/** The plan as Plan check reads it from what was kept. */
export function keptCheck(kept) {
  const { text, unit, dateOrder, beside, m, noRecent } = kept
  const { read, rows, unit: found } = buildCheck({ text, unit, dateOrder, beside, m })
  const known = read.needsUnit || read.needsM || !rows.length ? null : found
  const longest = typedIn(unitSaid({ dist: kept.longest, unit: kept.longestUnit, early: kept.longestEarly }, known), known)
  return buildCheck({ text, unit, dateOrder, beside, m, longest, when: kept.when, noRecent, edits: editsIn(editsSaid(kept.edits, known), known), left: kept.left, oneRun: kept.oneRun, ...daysOf(kept.started ?? kept.held?.day, kept.longestOn, kept.whenFor) })
}

/** Plan check can look at the weeks ahead. Without it a question about the plan itself is open. */
export const canStart = (check) => check.result !== null || ['longest', 'when'].includes(check.waitsFor)

/**
 * What the first check of a plan knows, once the plan is under way: `{ start, startBy, startUnit, startRuns, startDay, startWhen, askWhen, startSaid, told }`, or nothing.
 * The longest run typed then is the one from before the plan, as long as it was in the 30 days before week 1. The day the plan began is
 * taken as late as it can have been. When that does not fit what was said of the run's age, its age is asked for again, and a run that is too old by then is not taken.
 * `told`: the runs that the check brought down.
 */
export function carried(kept, check, { next, today }) {
  if (kept.from !== null || next === null) return {}
  const { first } = spanOf(check)
  const changes = check.result?.fit.changes ?? []
  const fitted = (week) => Math.max(...check.result.runs.filter((run) => run.week === week).map((run) => run.fit))
  const out = changes.length ? { told: { ...kept.told, ...Object.fromEntries(changes.map(({ week }) => [week, { dist: fitted(week), unit: check.unit, on: null, next: false }])) } } : {}
  const on = kept.longestOn ? dayNumber(kept.longestOn) : null
  if (on === null || kept.start || !check.longest) return out
  const behind = (next - first) * 7
  const { started, calendar } = lookAt({ ...kept, from: next }, check, { today }).now
  const begun = calendar ? dayNumber(started) : null
  const isBefore = begun === null ? dayNumber(today) - on >= behind - 7 + LEAST_DAYS : begun >= on
  if (!isBefore && !kept.when) return out
  const since = Math.max(0, (begun ?? dayNumber(today) - behind) - on)
  const startSaid = { on: kept.longestOn, old: since > COUNTS_DAYS }
  if (startSaid.old) return { ...out, startSaid }
  const fits = kept.when && since <= Number(kept.when)
  return {
    ...out, startSaid, start: String(check.longest), startBy: 'own', startUnit: check.unit, startRuns: null, startDay: calendar?.plan ?? null,
    startWhen: fits ? (WHEN.find(({ value }) => check.ago <= Number(value)) ?? WHEN.at(-1)).value : null, askWhen: !fits && (since > 0 || Boolean(kept.when)),
  }
}

/** What stands under the longest run from before the plan when it was taken from the first check, or could not be. */
export function carriedWords({ startSaid, start }) {
  if (!startSaid) return null
  const day = formatDay(startSaid.on, { day: 'numeric', month: 'long' })
  // With the box emptied there is nothing left of what was said.
  if (!startSaid.old && !start.trim()) return null
  return startSaid.old
    ? start.trim() ? null : `What you told us on ${day} is now from more than 30 days before week 1, so it no longer counts. We ask again.`
    : `You told us this on ${day}. Change it if it is not right.`
}

/** What was kept, with another week next: the answers of weeks that are not behind go, as with "I have finished week 5". */
export const withWeek = (kept, from, { check, today } = {}) =>
  from === kept.from ? kept : { ...kept, ...(check && carried(kept, check, { next: from, today })), from, past: answersBefore(kept.past, kept.from ?? from, from), lastRun: undefined, still: undefined }

/** What planNow and buildRest make of it today, with `held` and `answers` as Plan check would keep them. */
export function lookAt(kept, check, { today, feeling = null, pain = null }) {
  const { from, started, past, start, startBy, startRuns, startUnit, startDay, startLost } = kept
  const held = heldDay(check, today, kept.held, from)
  const given = inUnitOf({ past, start, startBy, startRuns, startUnit, startDay, startLost }, check.unit)
  const now = planNow({ check, files: null, from, given, started, held, today })
  const rest = buildRest(check, { from, feeling, pain, ...now.answers, startWhen: kept.startWhen, startLast: kept.startLast ?? null, askWhen: kept.askWhen, told: kept.told, weekday: now.weekday, today: now.today, lastRun: kept.lastRun ?? '', date: today, oneRun: kept.oneRun })
  return { held, now, rest }
}

/**
 * The week the plan is in: `{ next, sure, starts }`. `next` is the first week that has not ended, null while that is the plan's first, and one past
 * the last when the plan is over. A week that the runner called not over yet stays for that day. `sure` when the day the plan started says so. Without that day it is counted from `since`, the day the runner last said
 * which week comes next, and the card offers a way to say that it is not so. `starts` is the first day of a plan that is still to come.
 */
export function weekNow(kept, check, { today, since }) {
  const { first, last } = spanOf(check)
  if (kept.still === today) return { next: kept.from, sure: true, starts: null }
  const { now } = lookAt(kept, check, { today })
  const week = weekOn(check, now.started, today)
  if (week !== null) {
    return { next: kept.from === null && week === first ? null : Math.max(kept.from ?? first, week), sure: true, starts: null }
  }
  const starts = startProblem(now.started, today) && dayNumber(now.started) !== null ? now.started : null
  if (kept.from === null || starts) return { next: kept.from, sure: starts !== null, starts }
  const days = since ? dayNumber(today) - dayNumber(since) : LEAST_DAYS
  const over = days < LEAST_DAYS ? 0 : Math.max(1, Math.floor(days / 7))
  return { next: Math.min(Math.max(last + 1, kept.from), kept.from + over), sure: over === 0, starts: null }
}

/** What was kept, as Plan check opens it: on the week that is next by the day the plan started, and not on the one that was chosen last. */
export function openedAt(kept, { today, since }) {
  const check = keptCheck(kept)
  if (!canStart(check)) return kept
  const { next, sure } = weekNow(kept, check, { today, since })
  return sure && next !== null ? withWeek(kept, next, { check, today }) : kept
}

/** Whether "I have finished week 6" can be true: that week has begun, as far as anybody knows. */
export const canFinish = (now, check, week) => now.today === null || now.today >= (week - spanOf(check).first) * 7

const withAnswers = (kept, { held, now }, answers) => ({ ...kept, held, ...now.answers, ...answers })
/** The runner's answer for one week, as Plan check would keep it. */
export const withPast = (kept, check, look, week, answer) =>
  withAnswers(kept, look, { past: { ...look.now.answers.past, [week]: changedBy(look.now.answers.past[week], answer, check.unit, look.now.calendar?.week(week)) } })
export const withStart = (kept, check, look, start) =>
  // Another distance is another run, on a day that nobody has said yet.
  ({ ...withAnswers(kept, look, startChangedBy(look.now.answers, start, check.unit, look.now.calendar?.plan)), startWhen: null, startLast: undefined, askWhen: undefined, startSaid: undefined })
/** What was kept, with what the answer on the card says of the weeks ahead. */
export const withTold = (kept, { rest }, check, today) => {
  const told = toldBy(kept.told ?? {}, rest, check, { from: kept.from, today })
  return told === kept.told ? kept : { ...kept, told }
}
/** "Use these changes in my plan". */
export const withChanges = (kept, look) => ({ ...withAnswers(kept, look), text: look.rest.changed, edits: look.rest.edits, isFitted: true })

/** What "Use these changes in my plan" does to the plan, run by run: `after` is the plan with them. */
export function namedChanges(before, after) {
  const was = new Map(before.rows.map((row) => [row.id, row.dist]))
  return after.rows.filter((row) => row.dist !== null && was.get(row.id) && was.get(row.id) !== row.dist)
    .map((row) => `${whenOf(row)}: ${showDist(row.dist, after.unit)}, not ${showDist(was.get(row.id), before.unit)}`)
}
export const changesDone = (lines) => (lines.length === 1 ? `Done. Your plan now says ${lines[0].replace(/^W/, 'w')}.` : `Done. ${lines.length} runs of your plan are shorter now.`)

const runsIn = (check, week) => check.rows.filter((row) => row.week === week && row.dist !== null && !row.off)

/** "Week 6 of 10", and how far its longest run is. */
export function weekTitle(check, next) {
  const { first, last } = spanOf(check)
  if (next > last) return 'Your plan is over'
  return first === 1 ? `Week ${next} of ${last}` : `Week ${next}`
}
export function plannedLine(check, week) {
  const runs = runsIn(check, week)
  return runs.length ? `Planned longest run: ${showDist(Math.max(...runs.map((run) => run.dist)), check.unit)}.` : `Your plan has no distance that we could read in week ${week}.`
}
/**
 * The same for a plan whose weeks nobody has run yet, by the first check: a run that is past the guide with the distance that fits, and no distance at all
 * where there is nothing to compare with.
 */
export function firstLines(check, week) {
  if (!check.result) return [`We have not checked week ${week} yet: we do not know enough of your longest run before the plan. Tell us in the whole plan.`]
  const runs = check.result.runs.filter((run) => run.week === week)
  if (runs.some((run) => run.fitState === 'none')) return [`We give no distance for week ${week}: no run that you told us of counts by then, so there is nothing to compare it with.`]
  const odd = runs.filter((run) => run.fit < run.dist || run.fitState === 'past')
  if (!odd.length) return [`Week ${week}. ${plannedLine(check, week)}`]
  return [...odd.map((run) => `${nextLine(run, check.unit)}.`), ...(check.longest ? [`The longest run we count is ${showDist(check.longest, check.unit)}, from before the plan.`] : [])]
}
/** `isByPlan`: the day is the plan's own, and not one the runner gave. */
export const startsLine = (starts, isByPlan = true) => `${isByPlan ? 'By its dates, your' : 'Your'} plan starts on ${formatDay(starts, { weekday: 'long', day: 'numeric', month: 'long' })}.`

/** Plan check says some things under its lists. These belong to a distance, so they stand with it here too. */
const WITH_DISTANCE = (line) => line === BREAK_RULE || line === MAYBE_BREAK || line === NO_MAKING_UP || line.startsWith('This counts on a run before')

/**
 * One answer about the week that comes next, out of the answer of Plan check: `{ headline, lines, runs, more, distances }`. `runs` are the runs of the week that are not
 * simply as planned, and `more` is what the weeks after it need. Null while something is not answered.
 */
export function weekAnswer(rest, check, week) {
  if (!rest.state) return null
  const only = { headline: rest.headline, lines: restLines(rest), runs: [], more: [], distances: false }
  // After an illness, a break, or with pain that holds the limit of Today down: all there is stands in the answer itself.
  if (!rest.result) return { ...only, runs: rest.next.filter(({ id }) => id !== 'easy').map(({ text }) => text), more: rest.pain ? restMore(rest) : [], distances: Boolean(rest.pain) }
  const weekOf = (id) => check.rows.find((row) => row.id === id).week
  const here = rest.next.filter(({ id }) => weekOf(id) === week)
  const later = rest.result.fit.changes.filter((run) => run.week !== week)
  const open = rest.notes.filter((note) => note.open)
  const [now, ahead] = [open.filter(({ id }) => weekOf(id) === week), open.filter(({ id }) => weekOf(id) !== week)]
  const more = [
    ...(later.length ? [`${later.length === 1 ? '1 later run is' : `${later.length} later runs are`} too far now. The first is in week ${later[0].week}.`] : []),
    ...(ahead.length ? [`Look at week ${weekOf(ahead[0].id)} too. ${ahead[0].title}`] : []),
  ]
  const words = rest.words.filter(WITH_DISTANCE)
  const changed = here.filter((run) => run.changed)
  const odd = here.filter((run) => !run.text.endsWith(', as planned'))
  const headline =
    changed.length === 1 ? `${changed[0].text}.`
    : changed.length ? `${changed.length} runs of week ${week} are too far now.`
    : now.length ? `Look at week ${week} before you run it.`
    : odd.some(({ text }) => text.endsWith('Leave it for later.')) ? `Week ${week} stays as planned, but for its hard sessions.`
    : odd.length ? `No run in week ${week} that we could read is too far.`
    : here.length ? `Week ${week} stays as planned.`
    : `There is no run to check in week ${week}.`
  return {
    headline,
    lines: [...restLines(rest), ...now.flatMap((note) => [note.title, ...note.lines]), ...words],
    runs: (changed.length === 1 ? odd.filter((run) => run !== changed[0]) : odd).map(({ text }) => text),
    more,
    distances: true,
  }
}

/** How many days ago a week of the plan began, at most: by the day the plan started, or by the week the runner put next (`said`). */
export const ageOf = (now, check, said, today) => (week) =>
  now.today !== null ? now.today - (week - spanOf(check).first) * 7
    : said.since && said.from !== null ? dayNumber(today) - dayNumber(said.since) - (week - said.from) * 7
    : Infinity

/** The day the plan was over, as far as `said` tells: for a card that is opened long after. */
export const endedOn = ({ from, since }, next, today) =>
  since && from !== null ? isoOf(Math.min(dayNumber(today), dayNumber(since) + (next - from) * 7)) : undefined

/**
 * The longest run of the past 30 days by the runner's own answers, once the plan is over: for the box of the next check. Null when that is not known:
 * a week without an answer, or no day to count from. Runs from before two weeks with no run do not count, as in buildRest (`counted`).
 */
export function longestKnown({ rest }, check, age) {
  const weeks = rest.asked.filter(({ week }) => age(week) <= COUNTS_DAYS)
  if (!weeks.length || weeks.some(({ open }) => open)) return null
  const { first } = spanOf(check)
  const ran = (rest.counted ?? []).filter(({ day }) => weeks.some(({ week }) => week === first + Math.floor(day / 7))).map(({ dist }) => dist)
  return ran.length ? Math.max(...ran) : null
}
