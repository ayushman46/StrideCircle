// The rest of a plan that is already under way: the weeks ahead, checked against what was really run. Every sentence of
// that part of the page is made here. Nothing is stored here (see plankeep.js) and nothing is sent.
import { BREAK_DAYS, checkPlan, dayOnCalendar, needsAgo, placeRuns, WEEKS_BACK, whatCounts } from '../../shared/engine/plan-check.js'
import { DAY_NAMES, KM_PER_MILE, WHY } from '../../shared/engine/plan-read.js'
import { CANNOT_JUDGE, planLevel } from '../../shared/engine/safe.js'
import { asksOneRun, formatDay } from './format.js'
import { OWN_LIMITS } from './own.js'
import { painLine } from './words.js'
import { AFTER_BREAK, agoOf, changeLine, fitWords, GUIDE, KNOCK_ON, NOT_CHECKED, parseDist, planWithChanges, showDist, unguidedLine, whenOf } from './plancheck.js'

export const FEELINGS = [
  { value: 'fine', label: 'Well, and nothing hurts' },
  { value: 'well', label: 'Well again, after being ill or hurt' },
  { value: 'bad', label: 'Still ill, or something hurts' },
]
export const HOW = [
  { value: 'done', label: 'As in the plan' },
  { value: 'other', label: 'Something else' },
  { value: 'none', label: 'No runs' },
]

export const NO_MAKING_UP = 'Do not add the runs you missed to the weeks ahead. They are gone, and that is fine.'
export const AFTER_WEEK_OFF = 'You had a week with no run. Begin with a short, easy run, and stay well under these distances in the first week.'
export const AFTER_ILLNESS = 'After being ill or hurt, begin with a short, easy run. If you feel worse or something hurts, during or after it, stop and rest. Ask a doctor if you are not sure.'
export const BREAK_RULE =
  'We do not count runs from before two weeks with no run. That is our own caution, not a finding of the study.'
export const MAYBE_BREAK =
  'We do not know every day on which you ran. You may have had two weeks with no run, so we do not count the runs before them. That is our own caution, not a finding of the study.'
export const STEP_BACK = 'After a week with no run, one step is enough for the week: no run of it goes past the first guide. That is our own caution.'
export const ONE_STEP = 'Once a run is brought down, no later training run of that week goes past it. That is our own caution.'
const untilWords = (day) => `This counts on a run before ${day}. With none until then, you have had two weeks with no run: begin again with a short, easy run.`
const RACE_CHOICES = 'A shorter race, a later one, or planned walk breaks are worth talking over with a coach.'

const raceAhead = (check, from) => {
  const ahead = runsOf(check).filter((run) => run.week >= from)
  const race = ahead.find((run) => run.race)
  return ahead.length ? `${race ? `The race is in week ${race.week}.` : 'If this plan ends in a race:'} ${race ? RACE_CHOICES : `${RACE_CHOICES.charAt(0).toLowerCase()}${RACE_CHOICES.slice(1)}`}` : null
}

/**
 * What the changes cannot put right, one note for each run: a race or a last run past the guide (they keep their
 * distance), a run past a marathon, a run with nothing to compare with. A marked race inside the guide gets a note too.
 * Many plans end in a race a little past their longest run, so only one over 30% longer is called out of reach (`far`).
 */
export function noteOf(run, unit) {
  const when = `${whenOf(run)}: ${showDist(run.dist, unit)}`
  if (run.fitState === 'beyond') return { id: run.id, open: true, far: true, title: 'A run past a marathon', lines: [`${when}. ${CANNOT_JUDGE}`] }
  if (run.fitState === 'none') return { id: run.id, open: true, far: true, title: 'A run with nothing to compare with', lines: [unguidedLine(run, unit), AFTER_BREAK] }
  if (run.fitState === 'within') {
    if (run.kind !== 'race') return null
    return { id: run.id, title: 'The race is inside the guide.', lines: [`On that day the guide would be ${showDist(run.fitGuide, unit)}. The race is ${showDist(run.dist, unit)}.`] }
  }
  if (run.kind === 'run') return null
  const far = planLevel(run.dist, run.fitBefore) !== 'over'
  const over = `On that day the guide would be ${showDist(run.fitGuide, unit)}. ${when}, so it is ${showDist(Math.round((run.dist - run.fitGuide) * 100) / 100, unit)} past it.`
  const advice = far ? RACE_CHOICES : 'That is not a mistake in the plan, but it is a jump you should know about.'
  if (run.kind === 'race') return { id: run.id, open: true, far, title: far ? 'The weeks before it do not build up to the race.' : 'The race is a step past the guide.', lines: [over, advice] }
  return {
    id: run.id, open: true, far,
    title: 'The last run of this plan is past the guide.',
    lines: [over, `If it is a training run, ${showDist(run.fitGuide, unit)} would fit the guide. If it is your race: ${advice.charAt(0).toLowerCase()}${advice.slice(1)}`],
  }
}

export const NOT_NOW = {
  headline: 'No distances while you are ill or something hurts.',
  lines: [
    'If you have chest pain, trouble breathing or feel faint, stop running and get medical help now.',
    'For pain or an illness that stays, ask a physiotherapist or a doctor before you run again.',
    'Your plan can wait. Come back to this page when you are well.',
  ],
}
const BACK = {
  headline: 'Start again with a short, easy run.',
  basis: 'After two weeks or more with no run, we cannot give a fair distance. Run short and easy for a week. Then tell us how that week went, and we check the rest against it.',
}
/** The same when nobody knows how long it was: what the runner did not say is not said. */
const MAYBE_BACK = {
  headline: BACK.headline,
  basis: 'You may have gone two weeks with no run, so we give no distance. Run short and easy for a week. Then tell us how that week went, and we check the rest against it.',
}
/** The guide is worked out from distances to ten metres, so two that differ by less are the same. */
const ROUNDED = 0.011
const DONE = { headline: 'That was the last week of this plan.', basis: 'There are no weeks left to check.' }

/** What the answer itself says under its headline: `restWords` is all of it. The lists and notes under it are not in it. */
export const restLines = ({ state, basis, words }) =>
  state === 'bad' ? NOT_NOW.lines : state ? [basis, ...words.filter((line) => SAID_FIRST.has(line))] : []
/** How to begin stands above every distance, and not under them. */
const SAID_FIRST = new Set([AFTER_ILLNESS, AFTER_WEEK_OFF])
/** What is left to say under the lists. */
export const restMore = ({ words }) => words.filter((line) => !SAID_FIRST.has(line))
export const restWords = (rest) => (rest.headline ? [rest.headline, ...restLines(rest)] : [])

const runsOf = (check) => check.rows.filter((row) => row.dist !== null && !row.off)

const UNREAD_RUNS = new Set([WHY.time, WHY.interval, WHY.parts, WHY.metres, WHY.short, WHY.size, WHY.comma])
/** Lines that are a run with no distance we could read. In a plan with dates their week is not known, so they say nothing. "Cycling" is not one, and "Sun cinema" is not either. */
export const unreadRuns = (check) =>
  check.rows.some((row) => row.when) ? [] : check.rows.filter((row) => row.dist === null && !row.off && (UNREAD_RUNS.has(row.why) || (row.why === WHY.none && /\b(?:run|jog|easy|long|tempo)\b/i.test(row.text))))

const HARD = /\b(?:tempo|threshold|interval\w*|fartlek|speed\w*|hills?|repeat\w*|reps?|strides|sprint\w*|track|race pace|(?:[mh]m?|10k|5k|goal|marathon) pace|progress\w+|cruise|vo2\s?max)\b|\d\s*[x×]\s*\d/i
/** The words of the plan about this run alone: several can stand on one line. */
function partOf({ text, span, pos }) {
  const ends = [...text.matchAll(/[,;|\t]/g)].map(({ index }) => index)
  if (span) return text.slice((ends.findLast((at) => at < span[0]) ?? -1) + 1, ends.find((at) => at >= span[1]))
  const parts = text.split(/[,;|\t]/)
  return parts.length === 1 ? text : parts.find((part) => pos !== null && new RegExp(`\\b${DAY_NAMES[pos].slice(0, 3)}`, 'i').test(part)) ?? text
}
export const isHard = (row) => HARD.test(partOf(row))

/** What stands in the weeks the runner has answered for. When it changes, the answers are about other weeks. */
export function weeksBehind(check, from) {
  const { first } = spanOf(check)
  return JSON.stringify([first, check.rows.filter((row) => row.week < from).map((row) => [row.week, row.pos, row.dist, row.why])])
}

/** The answers that still stand when the next week is `to` and was `from`: none for a week that was ahead in either. */
export const answersBefore = (past, from, to) =>
  Object.fromEntries(Object.entries(past).filter(([week]) => Number(week) < Math.min(from ?? 0, to ?? 0)))

/**
 * The runner says that another week comes next: `{ past, aside }`. The answers of weeks that are ahead by that are put
 * aside, each still the answer for its own week, and come back when the week is behind again. They are about the same
 * plan, on the same day: once the lines of those weeks change, or on another day, they are gone and we ask again.
 */
export function moveWeek({ past, aside, from, to, check, today }) {
  const waiting = aside?.today === today && weeksBehind(check, aside.until) === aside.behind ? aside : null
  const all = { ...waiting?.past, ...answersBefore(past, from, from) }
  const until = Math.max(from ?? 0, waiting?.until ?? 0)
  const rest = Object.fromEntries(Object.entries(all).filter(([week]) => Number(week) >= (to ?? 0)))
  return {
    past: answersBefore(all, to, to),
    aside: Object.keys(rest).length ? { past: rest, until, behind: weeksBehind(check, until), today } : null,
  }
}

/**
 * The first and last week of the plan. A week with only lines that we could not read, or that the runner left out, is
 * a week too when it joins on to the others. A heading far from them is not.
 */
export function spanOf(check) {
  const weeks = runsOf(check).map((run) => run.week)
  const known = new Set(check.rows.map((row) => row.week))
  let [first, last] = [Math.min(...weeks), Math.max(...weeks)]
  while (known.has(first - 1)) first--
  while (known.has(last + 1)) last++
  return { first, last }
}

/** The weeks that can come next: every week of the plan but its first. */
export function weeksAhead(check) {
  const { first, last } = spanOf(check)
  return Array.from({ length: Math.max(0, last - first) }, (_, i) => first + 1 + i)
}

/** Metres in the unit of the plan, to two digits and never rounded up. */
export const inUnit = (metres, unit) => Math.floor(metres / (unit === 'mi' ? KM_PER_MILE * 10 : 10) + 1e-6) / 100

/**
 * Runs from files, `[day, metres]`, as `[day, distance]` with the answer that stands in the box as the longest of them. The
 * runner may have put it right: then it keeps its day, and none of the others is longer. An answer that is longer than every run of the files is a run that
 * they do not have: it is added on `day`, the earliest it can have been on, or left to whoever knows its day.
 */
export const NEAR = 0.02
export function runsWith(runs, dist, unit, day = null) {
  const most = Math.max(...runs.map(([, metres]) => metres))
  // Longer than every one of them by more than a last digit: another run, which the files do not have. It is not on the day of any of these.
  if (dist > inUnit(most, unit) + NEAR) return [...(day === null ? [] : [[day, dist]]), ...runs.map(([on, metres]) => [on, inUnit(metres, unit)])]
  const at = runs.findLastIndex(([, metres]) => metres === most)
  return runs.map(([day, metres], i) => [day, i === at ? dist : Math.min(dist, inUnit(metres, unit))])
}

/** The weeks we ask about: those behind the next one that can still hold a run that counts. */
export function weeksAsked(check, from) {
  const { first } = spanOf(check)
  const since = Math.max(first, from - WEEKS_BACK)
  return Array.from({ length: Math.max(0, from - since) }, (_, i) => since + i)
}

/** Whether a run from the 30 days before the plan can still count. */
export const countsStart = (check, from) => from - spanOf(check).first < WEEKS_BACK

const DAY_MS = 86_400_000
const daysFrom = (one, two) => Math.round((Date.parse(two) - Date.parse(one)) / DAY_MS)
const later = (iso, days) => formatDay(new Date(Date.parse(iso) + days * DAY_MS).toISOString().slice(0, 10), { weekday: 'long', day: 'numeric', month: 'long' })

/** The day of the last run in `{ runs, last }` from run files, or from the runner's own word. */
const lastOf = ({ runs, last }) => last ?? runs.at(-1)[0]
/** The runs without those left out (`skip`), unless nothing else is ahead. */
const without = (runs, unread, from, skip) => {
  const lists = [runs, unread].map((list) => list.filter((run) => !skip.includes(run.id)))
  return lists.flat().some((run) => run.week >= from) ? lists : [runs, unread]
}

/** The days on which the runs of one week can begin or end, `[earliest, latest]`. One day when the plan names it. */
function edgeOf(list, start, isEnd, weekday = 0) {
  // `start` is the first day of their week, and that can be any weekday.
  const named = list.filter((run) => run.pos !== null && run.pos !== undefined).map((run) => start + dayOnCalendar({ ...run, day: run.pos }, run.week, weekday))
  const others = list.length - 1
  if (named.length) return Array(2).fill(isEnd ? Math.max(...named) : Math.min(...named))
  return isEnd ? [start + others, start + 6] : [start, start + 6 - others]
}

/**
 * The time from the last run to the next one, where nobody can tell from the answers whether it is a break. In a plan with no days, one
 * week with no run is anything from 8 to 20 days, and so it is after a week with a typed distance: that run can have been on any day of it. `{ week, known }`: the week of the last run, null for before the plan, and the
 * day of it when run files know that. Null when there is nothing to ask.
 */
export function openGap({ runs: all, unread: allUnread, first, from, ran, longest, asked, real, skip = [] }) {
  // A hard session left for later is not run, so it ends no break.
  const [runs, unread] = without(all, allUnread, from, skip)
  const startOf = (week) => (week - first) * 7
  const week = asked.findLast((one) => ran[one.week] !== 0)?.week ?? null
  if (week === null && longest === null) return null
  const files = week === null ? { runs: real?.before } : real?.weeks[week]
  const known = files?.runs?.length ? lastOf(files) + (week === null ? 0 : startOf(week)) : null
  const then = runs.filter((run) => run.week === week)
  const last = known !== null ? [known, known] : week === null ? [-30, -1] : ran[week] === undefined ? edgeOf(then, startOf(week), true, real?.weekday) : [startOf(week), startOf(week) + 6]
  const ahead = [...runs, ...unread].filter((run) => run.week >= from)
  const nextWeek = Math.min(...ahead.map((run) => run.week))
  const today = real?.today ?? null
  const late = today === null ? 0 : Math.max(0, Math.floor((today - startOf(from)) / 7)) * 7
  const next = edgeOf(ahead.filter((run) => run.week === nextWeek), startOf(nextWeek), false, real?.weekday).map((day) => Math.max(day + late, today ?? -Infinity))
  return next[0] - last[1] < BREAK_DAYS && next[1] - last[0] >= BREAK_DAYS ? { week, known } : null
}

/**
 * Whether two weeks with no run are certain, and not only possible. Where only the longest run of a week is known, the runner may have run on any day of it,
 * so one empty week beside it proves nothing.
 */
function isSureBreak({ runs: all, unread: allUnread, first, from, ran, longest, real, skip = [] }) {
  const [runs, unread] = without(all, allUnread, from, skip)
  const startOf = (week) => (week - first) * 7
  const spans = longest > 0 ? [[-30, real?.before?.length ? real.before.at(-1)[0] : (real?.last ?? -1)]] : []
  for (let week = first; week < from; week++) {
    const start = startOf(week)
    const files = real?.weeks[week]
    const then = runs.filter((run) => run.week === week)
    if (ran[week] === 0) continue
    if (files) spans.push([start + files.first, start + lastOf(files)])
    else if (ran[week] === undefined && then.length && !real?.weekday) spans.push([edgeOf(then, start, false)[0], edgeOf(then, start, true)[1]])
    else spans.push([start, start + 6])
  }
  const today = real?.today ?? null
  const late = today === null ? 0 : Math.max(0, Math.floor((today - startOf(from)) / 7)) * 7
  const next = Math.min(...[...runs, ...unread].filter((run) => run.week >= from).map((run) => startOf(run.week) + (real?.weekday ? 0 : (run.pos ?? 0)) + late))
  spans.push([Math.max(next, today ?? -Infinity), Infinity])
  return spans.length === 1 || spans.some(([begins], i) => i > 0 && begins - spans[i - 1][1] >= BREAK_DAYS)
}

/**
 * What this page said of a week when it was still ahead, out of `told`: `{ dist, unit, on, next }`. `dist` is the longest run we gave for it, null where we gave
 * none. Undefined when nothing was said of it. `told.open`, `{ from, on }`, stands for every week from there on that has no entry of its own.
 */
export const saidOf = (told, week) =>
  told[week] ?? (told.open && week >= told.open.from ? { dist: null, unit: null, on: told.open.on, next: week === told.open.from } : undefined)

/** The distance that "As in the plan" can stand for: the planned one, a shorter one that we gave, or null where we gave none. */
function choiceOf(said, planned, unit) {
  if (!planned || said?.dist === null) return null
  if (!said) return planned
  const dist = said.unit === unit ? said.dist : inUnit(said.dist * (said.unit === 'mi' ? KM_PER_MILE * 1000 : 1000), unit)
  return dist + 0.005 >= planned ? planned : dist
}

/** The week before had no run, or has none in the plan (away, or a rest): then this one is to begin short and easy. */
const isAfterNone = ({ runs, unread, ran, from }, week) =>
  week === from ? ran[week - 1] === 0 : ![...runs, ...unread].some((run) => run.week === week - 1)

/**
 * `told` with the answer that stands now: for each week ahead the longest run it gives, null for none (ill, hurt, after a break, or the week after an empty one,
 * which is to stay well under its distances). On the same day a new answer takes the place of the old. What was said on another day of a week when it
 * came next can only get shorter: a week later the runner may look at that week once more before choosing the next.
 */
export function toldBy(told, rest, check, { from, today }) {
  if (from === null || !rest.state || rest.state === 'done') return told
  const { unit } = check
  const next = { ...told }
  for (let week = from; week <= spanOf(check).last; week++) {
    const list = rest.given && !isAfterNone(rest.given, week) ? rest.result.runs.filter((run) => run.week === week) : []
    const dist = list.length && list.every((run) => run.fitState !== 'none') ? Math.max(...list.map((run) => run.fit)) : null
    const before = saidOf(told, week)
    if (before?.next && before.on !== today) next[week] = { ...before, unit, dist: dist === null || before.dist === null ? null : Math.min(dist, choiceOf(before, Infinity, unit)) }
    else next[week] = { dist, unit, on: today, next: week === from }
  }
  return JSON.stringify(next) === JSON.stringify(told) ? told : next
}

/**
 * The day of the last run before week `from`, counted from the plan's first day, when the answers place it: the earliest it can be. Null
 * when no day is known. A file for a calendar leaves out the days gone by, so its first run may be later than the one the answer counts on.
 */
function lastDayOf({ runs, first, ran, asked, real }) {
  if (!real || real.today === null) return null
  const week = asked.findLast((one) => ran[one.week] !== 0)?.week ?? null
  if (week === null) return real.before?.at(-1)[0] ?? null
  const start = (week - first) * 7
  if (real.weeks[week]) return start + lastOf(real.weeks[week])
  if (ran[week] !== undefined) return start
  const then = runs.filter((run) => run.week === week)
  const named = then.filter((run) => run.pos !== null && run.pos !== undefined)
  if (named.length) return Math.max(...named.map((run) => dayOnCalendar({ ...run, day: start + run.pos }, first, real.weekday)))
  return start + then.length - 1
}

const LEFT = 'a hard session in your plan. Leave it for later.'
/** What stands over the list of `next`. */
export const nextTitle = ({ state }) => (state === 'easy' ? 'The week that comes next' : 'The next two weeks')

const many = (count) => (count === 1 ? '1 run ahead is' : `${count} runs ahead are`)

/** One run of the next two weeks: what to run, and what the plan said when that is not the same. */
export const nextLine = (run, unit) =>
  run.fit < run.dist ? `${whenOf(run)}: ${showDist(run.fit, unit)}, not ${showDist(run.dist, unit)}` : `${whenOf(run)}: ${showDist(run.dist, unit)}, ${run.fitState === 'within' ? 'as planned' : run.fitState === 'past' ? 'past the guide' : 'not judged'}`

/** Whether an answer of `checkPlan` gives less than another: a shorter training run, one with nothing to compare with, or no distance at all. With `week` only the runs of that week count. */
export function isLess(one, other, week = null) {
  if (one.back || other.back) return one.back && !other.back
  const was = new Map(other.runs.map((run) => [run.id, run]))
  return one.runs.some((run) => !run.left && (!week || run.week === week) && (!was.has(run.id) || run.fit < was.get(run.id).fit || (run.fitState === 'none' && was.get(run.id).fitState !== 'none')))
}
/** What is known of the days, had the weeks of the plan begun on that weekday: 1 to 6, as 0 is what is taken without the day. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6]
export const beganOn = (real, weekday) => ({ weeks: real?.weeks ?? {}, before: real?.before ?? null, weekday, today: null })

/**
 * buildRest(check, { from, past, feeling, start }) -> { asked, waitsFor, state, headline, basis, next, later, notes, words, changed, copied }
 *
 * `from` is the first week that was not started. `past[week]` is `{ how: 'done' | 'plan' | 'other' | 'none', typed, file }`, 'plan' for the plan's own distance where we had given a shorter one,, `file` when it came from run files
 * (planfill.js). An answer that files know the days of also has `first` and `runs`, and `startRuns` are those of the days before
 * the plan. `weekday` and `today` (counted from the plan's first day, null when that day is not known) say what day it is. Answers from files wait for that day (`waitsFor: 'start'`), and so does an answer that gives less when the weeks began on another weekday than Monday. Only the weeks
 * that can still count are asked about (`asked`), and none is taken as done without an answer. `start`, as typed, is the
 * longest run of the 30 days before the plan, asked for only while it can count (`asksStart`); 0 is none. It is not the
 * number at the top of the page: that one is about the past 30 days, which here lie inside the plan.
 * `lastRun` is the day of the last run as '2026-12-27', or 'unsure'. It is asked for (`asksLast`, `waitsFor: 'last'`) only where the plan
 * cannot tell whether the time up to the next run is a break (`openGap`), and `date` is today, to count it from. Not sure means no distance.
 * `leave` are the ids of the hard sessions that the answer leaves for later, and `lastAt` is the day of the last run (`lastDayOf`): for the calendar file.
 * `startWhen` says how long before the plan `start` was (`WHEN`), asked for (`asksWhen`) only when the answer changes with it, or with `askWhen`.
 * `startLast` says the same of the last run before the plan, asked for (`asksNear`) only where that may have been two weeks before the first run of the plan, and the answer changes with it.
 * `told` is what we said of the weeks before they were run (`toldBy`). `choice` of a week is the distance that "As in the plan" stands for: null where we gave another
 * answer than the plan and no distance, and then only the runner's own distance counts.
 * `counted`, once the plan is over: the runs since the last break, `{ day, dist }`.
 * `pain`, `{ km, said }` (`painOf`), is Today's own answer where pain holds its limit down: then only the week that comes next has distances, none past that limit.
 * `state`: 'bad' (ill or in pain: no distance at all), 'back' (after a break: none either), 'done', 'same', 'notes' (nothing to change, but a
 * run the guide cannot put right), 'changed', or 'easy' (the first week after an illness, or a week with that pain: nothing is said of the weeks after it).
 */
export function buildRest(check, { from, past = {}, feeling = null, start = '', startWhen = null, startLast = null, startRuns = null, startLost = false, weekday = 0, today = null, lastRun = '', date = null, told = {}, askWhen = false, pain = null, startBy = null, oneRun = [] }) {
  const none = { asked: [], asksStart: false, asksWhen: false, asksNear: false, startBad: false, startOne: null, asksLast: false, lastBad: null, waitsFor: null, state: null, headline: null, basis: null, next: [], later: [], notes: [], words: [], changed: '', copied: '' }
  if (feeling === 'bad') return { ...none, state: 'bad', headline: NOT_NOW.headline }
  if ((!check.result && !['longest', 'when'].includes(check.waitsFor)) || from === null) return { ...none, waitsFor: 'week' }
  const { unit } = check
  const runs = runsOf(check)
  const { first, last } = spanOf(check)
  const asksStart = countsStart(check, from)
  const noStart = /^0(?:[.,]0*)?$/.test(start.trim())
  const typedStart = asksStart && !noStart ? parseDist(start, OWN_LIMITS, unit) : null
  // A distance that is hardly one run counts once the runner says that it was. One from a run file is one run.
  const startOne = startBy !== 'file' && asksOneRun(typedStart, unit, oneRun) ? typedStart : null
  const said = startOne === null ? typedStart : null
  // The files have that run before two weeks with no run (`withFiles`): what counts is the longest after them.
  const longest = said !== null && startLost && startRuns?.length ? Math.min(said, inUnit(Math.max(...startRuns.map(([, metres]) => metres)), unit)) : said
  const startOpen = asksStart && !noStart && longest === null
  const startBad = startOpen && startOne === null && start.trim() !== ''
  const asked = []
  const ran = {}
  const weeks = {}
  for (const week of weeksAsked(check, from)) {
    const planned = Math.max(0, ...runs.filter((run) => run.week === week).map((run) => run.dist))
    const choice = choiceOf(saidOf(told, week), planned, unit)
    const { how: given = null, typed = '', file = false, first: firstDay, runs: known = null } = past[week] ?? {}
    // "As in the plan" is there where we gave a shorter distance, and only then. What the runner ran is theirs to say.
    const how = ['done', 'plan'].includes(given) ? (choice === null ? null : choice === planned ? 'done' : given) : given
    const typedDist = how === 'other' ? parseDist(typed, OWN_LIMITS, unit) : null
    const one = !file && asksOneRun(typedDist, unit, oneRun) ? typedDist : null
    const dist = one === null ? typedDist : null
    if (how === 'none') ran[week] = 0
    else if (how === 'done' && choice < planned) ran[week] = choice
    else if (dist !== null) {
      ran[week] = dist
      if (known?.length) weeks[week] = { first: firstDay, last: known.at(-1)[0], runs: runsWith(known, dist, unit, 0) }
    }
    asked.push({ week, planned: planned || null, choice, how, typed, file, one, bad: how === 'other' && typed.trim() !== '' && typedDist === null, open: !how || (how === 'other' && dist === null) })
  }
  Object.assign(none, { asked, asksStart, startBad, startOne })
  const isOver = !runs.some((run) => run.week >= from)
  if (isOver) none.counted = whatCounts({ runs, longest, from, ran, first, real: today === null ? null : { weeks, weekday, today } })
  if (today !== null && today < (from - 1 - first) * 7) return { ...none, waitsFor: 'day' }
  if (startOpen || asked.some((week) => week.open)) return { ...none, waitsFor: 'weeks' }
  // Runs from files stand on real days. Without the day the plan started, nobody can say how long ago they were.
  const before = longest !== null && startRuns?.length ? runsWith(startRuns, longest, unit) : null
  if (today === null && (before || Object.keys(weeks).length)) return { ...none, waitsFor: 'start' }
  const unread = unreadRuns(check)
  let real = today !== null ? { weeks, before, weekday, today } : null
  const hard = [...runs, ...unread].filter((run) => !run.race && isHard(run)).map((run) => run.id)
  const final = placeRuns(runs, first).at(-1)
  // After a week with no run, or with pain that holds the limit of Today down, the hard sessions are left for later: they raise no distance and end no break.
  const forLater = (ran[from - 1] === 0 || pain) ? [...runs, ...unread].filter((run) => run.week === from && hard.includes(run.id) && (run.id !== final?.id || final.training)).map((run) => run.id) : []
  const gap = isOver ? null : openGap({ runs, unread, first, from, ran, longest, asked, real, skip: forLater })
  // Days since the last run, once the gap is an open question: null while nobody knows.
  let off = (gap?.known ?? null) !== null ? today - gap.known : null
  if (gap && gap.known === null) {
    none.asksLast = true
    if (!lastRun) return { ...none, waitsFor: 'last' }
    if (lastRun !== 'unsure') {
      off = daysFrom(lastRun, date)
      // The same day as the files would give it: in its week, or counted back from the start of the plan.
      const day = today === null ? null : today - off - (gap.week === null ? 0 : (gap.week - first) * 7)
      const isElsewhere = day !== null && (gap.week === null ? day >= 0 : day < 0 || day > 6)
      if (off < 0) none.lastBad = 'That day is still to come.'
      else if (isElsewhere) none.lastBad = `By the day week ${first} started, that day is not ${gap.week === null ? 'before the plan' : `in week ${gap.week}`}, where your answers put your last run. Change one of them.`
      if (none.lastBad) return { ...none, waitsFor: 'last' }
      // The last run, not the day of the longest one: that is asked for on its own.
      if (day !== null && gap.week === null) real.last = day
      else if (gap.week !== null) {
        // Nobody asked for the day of the longest run: it can have been the first of its week. With no day for week 1, this week ended with the last run.
        const end = day ?? 6
        ran[gap.week] ??= asked.find(({ week }) => week === gap.week).planned
        weeks[gap.week] = { first: end, last: end, runs: [[0, ran[gap.week]]] }
        real ??= { weeks, before, weekday: 0, today: null }
      }
    }
  }
  const isIll = feeling === 'well'
  const ending = [...unread, ...(gap ? [{ week: from, pos: 0, ...(today === null && { when: true }) }] : [])]
  const ago = agoOf(startWhen)
  const near = Math.min(ago, startLast ? agoOf(startLast) : 1)
  const ahead = { runs, longest, unit, from, ran, first, unread: ending, real, ago, near, later: isIll ? [] : forLater }
  const isBreak = gap && (off === null || off >= BREAK_DAYS)
  // Run files know the day of the longest run before the plan. Without them, or for a longer one that they do not have, it is asked for, when the answer changes with it.
  none.asksWhen = !isOver && !isBreak && !isIll && ((askWhen && longest > 0 && !(before && longest <= Math.max(...before.map(([, dist]) => dist)))) || needsAgo({ ...ahead, near: 1 }))
  if (none.asksWhen && startWhen === null) return { ...none, waitsFor: 'when' }
  // That run may have been followed by two weeks with no run, which ended only in the plan's first week. Asked for where the days do not say and the answer changes with it.
  none.asksNear = !isOver && !isBreak && !isIll && !before && longest > 0 && gap?.week !== null && isLess(checkPlan({ ...ahead, near: ago }), checkPlan({ ...ahead, near: 1 }), pain && from)
  if (none.asksNear && startLast === null) return { ...none, waitsFor: 'near' }
  if (!feeling) return { ...none, waitsFor: 'feeling' }
  if (from > last) return { ...none, state: 'done', ...DONE }

  if (isOver) return { ...none, state: 'done', headline: 'We could not read a distance in the weeks ahead.', basis: 'Add a distance to their lines on this page, and we check them.' }
  const backWords = [BREAK_RULE, ...(isIll ? [AFTER_ILLNESS] : []), raceAhead(check, from)]
  if (gap && off === null) return { ...none, state: 'back', ...MAYBE_BACK, words: backWords }
  if (gap && off >= BREAK_DAYS) return { ...none, state: 'back', ...BACK, words: backWords }
  // Under two weeks so far, but the plan does not say when the next run is: the answer holds up to this day.
  const runAgain = gap && later(date, BREAK_DAYS - off)
  const result = checkPlan(ahead)
  // Nobody knows on which weekday the weeks began. Where another one gives less, the day is asked for, and where none does, it is not.
  if (!isIll && today === null && WEEKDAYS.some((day) => isLess(checkPlan({ ...ahead, near: startLast ? near : ago, real: beganOn(real, day) }), result, pain && from))) return { ...none, waitsFor: 'start' }
  const isSure = isSureBreak({ ...ahead, skip: ahead.later })
  if (result.back) return { ...none, state: 'back', ...(isSure ? BACK : MAYBE_BACK), words: backWords }
  const missed = asked.some(({ week, planned, choice }) => ran[week] !== undefined && ran[week] < (choice ?? planned ?? 0))
  const unreadLine = (run) => ({ run, changed: false, text: `${whenOf(run)}: ${forLater.includes(run.id) ? LEFT : 'no distance in your plan, so not checked.'}` })
  const inOrder = (list) => list.sort((a, b) => a.run.week - b.run.week || (a.run.pos ?? 6) - (b.run.pos ?? 6)).map(({ run, text, changed }) => ({ id: run.id, text, changed }))
  if (isIll || pain) {
    const here = result.runs.filter((run) => run.week === from)
    const raceLine = (run) => ({ id: run.id, changed: true, text: `Week ${from}: the race. Ask a doctor before you run it. ${RACE_CHOICES}` })
    const most = pain && inUnit(pain.km * 1000, unit)
    const opens = (until) => (runs.some((run) => run.week > from) ? ` ${until}` : '')
    const out = {
      ...none, state: 'easy', pain,
      ...(isIll ? {
        headline: 'Start with a short, easy week.',
        basis: `Week ${from} is for short, easy runs, whatever the plan says.${opens('Tell us how it went, and the weeks after it open.')}`,
        next: [{ id: 'easy', changed: true, text: `Week ${from}: short, easy runs only. The long run and every hard session of the plan can wait.` }, ...here.filter((run) => run.race).map(raceLine)],
      } : {
        headline: `Keep week ${from} easy, with no run over ${showDist(most, unit)}.`,
        basis: `That is the limit that Today gives you now.${opens('The weeks after it wait for your next check-in.')}`,
        next: [
          ...inOrder([
            ...here.filter((run) => !run.race).map((run) => {
              if (forLater.includes(run.id)) return { run, changed: true, text: `${whenOf(run)}: ${LEFT}` }
              return run.fit > most ? { run, changed: true, text: `${whenOf(run)}: ${showDist(most, unit)} or less, not ${showDist(run.dist, unit)}` } : { run, changed: run.fit < run.dist, text: nextLine(run, unit) }
            }),
            ...unread.filter((run) => run.week === from).map(unreadLine),
          ]),
          ...here.filter((run) => run.race).map(raceLine),
        ],
      }),
      words: [...(runAgain ? [untilWords(runAgain)] : []), ...(isIll ? [AFTER_ILLNESS] : ran[from - 1] === 0 ? [AFTER_WEEK_OFF] : []), ...(missed ? [NO_MAKING_UP] : [])],
    }
    return { ...out, copied: restText(out, check) }
  }
  const { changes } = result.fit
  const notes = result.runs.map((run) => noteOf(run, unit)).filter(Boolean)
  const open = result.runs.find((run) => notes.some((note) => note.open && note.id === run.id))
  const state = changes.length ? 'changed' : open ? 'notes' : 'same'
  const headline = changes.length
    ? `${many(changes.length)} too far now. The first is in week ${changes[0].week}.`
    : open
      ? `No training run ahead has to change, but look at week ${open.week}.`
    : check.skipped
      ? 'Carry on with your plan. No run ahead that we could read is too far.'
      : 'Carry on with your plan as it is.'
  // A longer run of the last 29 days that does not count is from before a break. Without the reason the distances look wrong.
  const next = result.runs[0]
  const cut = Boolean(next) && asked.some(({ week, planned }) => (ran[week] ?? planned) > (next.fitBefore ?? 0) + ROUNDED && next.day - (week - first) * 7 < 30)
  const cutStart = none.asksNear && isLess(result, checkPlan({ ...ahead, near: 1 }), pain && from)
  const basisRun = next?.fitBefore ? asked.findLast(({ week, planned }) => Math.abs((ran[week] ?? planned) - next.fitBefore) < ROUNDED) : null
  const counts = next?.fitBefore ? ` The longest run we count is ${showDist(next.fitBefore, unit)}, ${basisRun ? `in week ${basisRun.week}` : 'from before the plan'}.` : ''
  const words = [
    ...(runAgain ? [untilWords(runAgain)] : []),
    ...(cut || cutStart ? [isSure ? BREAK_RULE : MAYBE_BREAK] : []),
    ...(ran[from - 1] === 0 ? [AFTER_WEEK_OFF] : []),
    ...(missed ? [NO_MAKING_UP] : []),
    ...fitWords(result).filter((line) => line !== KNOCK_ON && !/^The (?:race|last run) stays/.test(line)),
    ...(changes.some((run) => run.week === from && run.fitState === 'within' && ran[from - 1] === 0) ? [STEP_BACK] : []),
    ...(changes.length ? [ONE_STEP] : []),
  ]
  const shown = (run) => run.week <= from + 1
  const soon = inOrder([
    ...result.runs.filter(shown).map((run) => ({ run, changed: run.fit < run.dist, text: forLater.includes(run.id) ? `${whenOf(run)}: ${LEFT}` : nextLine(run, unit) })),
    // A session with no distance is in the plan too.
    ...unread.filter((run) => run.week >= from && shown(run)).map(unreadLine),
  ])
  const out = {
    ...none,
    state,
    headline,
    basis: `Weeks ${from} to ${last}, checked against the runs you told us about.${counts}`,
    next: soon,
    later: changes.filter((run) => !shown(run)).map((run) => changeLine(run, unit)),
    notes,
    words,
    result,
    leave: forLater,
    lastAt: off === null || today === null ? lastDayOf({ runs, first, ran, asked, real }) : today - off,
    // What was checked, for a change further ahead (planahead.js). When nobody was asked how long before the plan the longest run was, because this
    // answer does not change with it, the changed plan may: it counts from the earliest day.
    given: { runs, hard, later: forLater, longest, ago, near, least: none.asksWhen ? ago : 1, unit, from, ran, first, last, unread, real, isGap: Boolean(gap), until: runAgain ? untilWords(runAgain) : null },
    changed: changes.length ? planWithChanges(check, { from, ran, first, unread: ending, real, longest, ago, near, later: forLater, result }) : '',
    edits: editsAfter(check, changes),
  }
  return { ...out, copied: restText(out, check) }
}

/**
 * The runner's corrections once the changed text is in the box. A distance that stands in the text is in there now. One
 * for a line that had none is only in the corrections, so that is where its change goes.
 */
function editsAfter({ rows, lost }, changes) {
  const fitOf = new Map(changes.map((run) => [run.id, run.fit]))
  return { ...lost, ...Object.fromEntries(rows.filter((row) => row.edited).map((row) => {
    const { dist: typed, unit, early, ...edit } = row.edit
    if (row.badEdit) return [row.id, row.edit]
    return [row.id, row.at || typed === undefined ? edit : { ...edit, ...(unit && { unit, early }), dist: String(fitOf.get(row.id) ?? typed) }]
  })) }
}

/** The same in plain text, for a coach. */
function restText(rest, { unit }) {
  const { headline, next, later, notes, asked, pain } = rest
  const words = restMore(rest)
  const list = (title, lines) => (lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [])
  const went = asked.map(({ week, how, typed, planned, choice }) =>
    `Week ${week}: ${how === 'none' ? 'no runs' : how === 'other' ? `longest run ${showDist(parseDist(typed, OWN_LIMITS, unit), unit)}` : how === 'done' && choice < planned ? `longest run ${showDist(choice, unit)}, as we said` : `as planned, longest ${showDist(planned, unit)}`}`)
  return [
    'The rest of my plan, from Stride Circle', '', ...(pain ? [painLine(pain), ''] : []), headline, ...restLines(rest),
    ...list('How the last weeks went:', went),
    ...list(`${nextTitle(rest)}:`, next.map((run) => run.text)),
    ...list('Later changes:', later),
    ...notes.flatMap((note) => ['', note.title, ...note.lines]),
    ...(words.length ? ['', ...words] : []), '', GUIDE, NOT_CHECKED,
  ].join('\n')
}
