// The rest of a plan that is already under way: the weeks ahead, checked against what was really run. Every sentence of
// that part of the page is made here. Nothing is stored here (see plankeep.js) and nothing is sent.
import { BREAK_DAYS, checkPlan, placeRuns, WEEKS_BACK } from '../../shared/engine/plan-check.js'
import { DAY_NAMES, KM_PER_MILE, WHY } from '../../shared/engine/plan-read.js'
import { CANNOT_JUDGE, planLevel } from '../../shared/engine/safe.js'
import { formatDay } from './format.js'
import { OWN_LIMITS } from './own.js'
import { AFTER_BREAK, changeLine, fitWords, GUIDE, KNOCK_ON, NOT_CHECKED, parseDist, planWithChanges, showDist, unguidedLine, whenOf } from './plancheck.js'

export const FEELINGS = [
  { value: 'fine', label: 'Well, and nothing hurts' },
  { value: 'well', label: 'Well again, after being ill' },
  { value: 'bad', label: 'Still ill, or something hurts' },
]
export const HOW = [
  { value: 'done', label: 'As planned' },
  { value: 'other', label: 'Different' },
  { value: 'none', label: 'No runs' },
]

export const NO_MAKING_UP = 'Do not add the runs you missed to the weeks ahead. They are gone, and that is fine.'
export const AFTER_WEEK_OFF = 'You had a week with no run. Begin with a short, easy run, and stay well under these distances in the first week.'
export const AFTER_ILLNESS = 'After being ill, begin with a short, easy run. If you feel worse during or after it, stop and rest. Ask a doctor if you are not sure.'
export const BREAK_RULE =
  'We do not count runs from before two weeks with no run. That is our own caution, not a finding of the study.'
export const MAYBE_BREAK =
  'You may have had two weeks with no run, so we do not count the runs before them. That is our own caution, not a finding of the study.'
export const STEP_BACK = 'After a week with no run, one step is enough for the week: no run of it goes past the first guide. That is our own caution.'
export const ONE_STEP = 'Once a run is brought down, no later training run of that week goes past it. That is our own caution.'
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
function noteOf(run, unit) {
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
const unreadRuns = (check) =>
  check.rows.some((row) => row.when) ? [] : check.rows.filter((row) => row.dist === null && !row.off && (UNREAD_RUNS.has(row.why) || (row.why === WHY.none && /\b(?:run|jog|easy|long|tempo)\b/i.test(row.text))))

const HARD = /\b(?:tempo|threshold|interval\w*|fartlek|speed\w*|hills?|repeat\w*|reps?|strides|sprint\w*|track|race pace|(?:[mh]m?|10k|5k|goal|marathon) pace|progress\w+|cruise|vo2\s?max)\b|\d\s*[x×]\s*\d/i
/** The words of the plan about this run alone: several can stand on one line. */
function partOf({ text, span, pos }) {
  const ends = [...text.matchAll(/[,;|\t]/g)].map(({ index }) => index)
  if (span) return text.slice((ends.findLast((at) => at < span[0]) ?? -1) + 1, ends.find((at) => at >= span[1]))
  const parts = text.split(/[,;|\t]/)
  return parts.length === 1 ? text : parts.find((part) => pos !== null && new RegExp(`\\b${DAY_NAMES[pos].slice(0, 3)}`, 'i').test(part)) ?? text
}
const isHard = (row) => HARD.test(partOf(row))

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
 * runner may have put it right: then it keeps its day, and none of the others is longer.
 */
export function runsWith(runs, dist, unit) {
  const most = Math.max(...runs.map(([, metres]) => metres))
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

/** The days on which the runs of one week can begin or end, `[earliest, latest]`. One day when the plan names it. */
function edgeOf(list, start, isEnd) {
  const named = list.filter((run) => run.pos !== null && run.pos !== undefined).map((run) => start + run.pos)
  const others = list.length - 1
  if (named.length) return Array(2).fill(isEnd ? Math.max(...named) : Math.min(...named))
  return isEnd ? [start + others, start + 6] : [start, start + 6 - others]
}

/**
 * The time from the last run to the next one, where nobody can tell from the answers whether it is a break. In a plan with no days, one
 * week with no run is anything from 8 to 20 days. `{ week, known }`: the week of the last run, null for before the plan, and the
 * day of it when run files know that. Null when there is nothing to ask.
 */
function openGap({ runs, unread, first, from, ran, longest, asked, real }) {
  const startOf = (week) => (week - first) * 7
  const week = asked.findLast((one) => ran[one.week] !== 0)?.week ?? null
  if (week === null && longest === null) return null
  const files = week === null ? real?.before : real?.weeks[week]?.runs
  const known = files?.length ? files.at(-1)[0] + (week === null ? 0 : startOf(week)) : null
  const then = runs.filter((run) => run.week === week)
  const top = then.reduce((best, run) => (!best || run.dist > best.dist ? run : best), { pos: null, dist: 0 })
  const last = known !== null ? [known, known] : week === null ? [-30, -1] : edgeOf(ran[week] === undefined ? then : [top], startOf(week), true)
  const ahead = [...runs, ...unread].filter((run) => run.week >= from)
  const nextWeek = Math.min(...ahead.map((run) => run.week))
  const today = real?.today ?? null
  const late = today === null ? 0 : Math.max(0, Math.floor((today - startOf(from)) / 7)) * 7
  const next = edgeOf(ahead.filter((run) => run.week === nextWeek), startOf(nextWeek), false).map((day) => Math.max(day + late, today ?? -Infinity))
  return next[0] - last[1] < BREAK_DAYS && next[1] - last[0] >= BREAK_DAYS ? { week, known } : null
}

const many = (count) => (count === 1 ? '1 run ahead is' : `${count} runs ahead are`)

/** One run of the next two weeks: what to run, and what the plan said when that is not the same. */
export const nextLine = (run, unit) =>
  run.fit < run.dist ? `${whenOf(run)}: ${showDist(run.fit, unit)}, not ${showDist(run.dist, unit)}` : `${whenOf(run)}: ${showDist(run.dist, unit)}, ${run.fitState === 'within' ? 'as planned' : run.fitState === 'past' ? 'past the guide' : 'not judged'}`

/**
 * buildRest(check, { from, past, feeling, start }) -> { asked, waitsFor, state, headline, basis, next, later, notes, words, changed, copied }
 *
 * `from` is the first week that was not started. `past[week]` is `{ how: 'done' | 'other' | 'none', typed, file }`, `file` when it came from run files
 * (planfill.js). An answer that files know the days of also has `first` and `runs`, and `startRuns` are those of the days before
 * the plan. `weekday` and `today` (counted from the plan's first day, null when that day is not known) say what day it is. Answers from files wait for that day (`waitsFor: 'start'`). Only the weeks
 * that can still count are asked about (`asked`), and none is taken as done without an answer. `start`, as typed, is the
 * longest run of the 30 days before the plan, asked for only while it can count (`asksStart`); 0 is none. It is not the
 * number at the top of the page: that one is about the past 30 days, which here lie inside the plan.
 * `lastRun` is the day of the last run as '2026-12-27', or 'unsure'. It is asked for (`asksLast`, `waitsFor: 'last'`) only where the plan
 * cannot tell whether the time up to the next run is a break (`openGap`), and `date` is today, to count it from. Not sure means no distance.
 * `state`: 'bad' (ill or in pain: no distance at all), 'back' (after a break: none either), 'done', 'same', 'notes' (nothing to change, but a
 * run the guide cannot put right) or 'changed'.
 */
export function buildRest(check, { from, past = {}, feeling = null, start = '', startRuns = null, weekday = 0, today = null, lastRun = '', date = null }) {
  const none = { asked: [], asksStart: false, startBad: false, asksLast: false, lastBad: null, waitsFor: null, state: null, headline: null, basis: null, next: [], later: [], notes: [], words: [], changed: '', copied: '' }
  if (feeling === 'bad') return { ...none, state: 'bad', headline: NOT_NOW.headline }
  if ((!check.result && check.waitsFor !== 'longest') || from === null) return { ...none, waitsFor: 'week' }
  const { unit } = check
  const runs = runsOf(check)
  const { first, last } = spanOf(check)
  const asksStart = countsStart(check, from)
  const noStart = /^0(?:[.,]0*)?$/.test(start.trim())
  const longest = asksStart && !noStart ? parseDist(start, OWN_LIMITS, unit) : null
  const startOpen = asksStart && !noStart && longest === null
  const startBad = startOpen && start.trim() !== ''
  const asked = []
  const ran = {}
  const weeks = {}
  for (const week of weeksAsked(check, from)) {
    const planned = Math.max(0, ...runs.filter((run) => run.week === week).map((run) => run.dist))
    const { how = null, typed = '', file = false, first: firstDay, runs: known = null } = past[week] ?? {}
    const dist = how === 'other' ? parseDist(typed, OWN_LIMITS, unit) : null
    if (how === 'none') ran[week] = 0
    else if (dist !== null) {
      ran[week] = dist
      if (known?.length) weeks[week] = { first: firstDay, runs: runsWith(known, dist, unit) }
    }
    asked.push({ week, planned: planned || null, how, typed, file, bad: how === 'other' && typed.trim() !== '' && dist === null, open: !how || (how === 'other' && dist === null) || (how === 'done' && !planned) })
  }
  Object.assign(none, { asked, asksStart, startBad })
  if (today !== null && today < (from - 1 - first) * 7) return { ...none, waitsFor: 'day' }
  if (startOpen || asked.some((week) => week.open)) return { ...none, waitsFor: 'weeks' }
  // Runs from files stand on real days. Without the day the plan started, nobody can say how long ago they were.
  const before = longest !== null && startRuns?.length ? runsWith(startRuns, longest, unit) : null
  if (today === null && (before || Object.keys(weeks).length)) return { ...none, waitsFor: 'start' }
  const isOver = !runs.some((run) => run.week >= from)
  const unread = unreadRuns(check)
  const real = today !== null ? { weeks, before, weekday, today } : null
  const gap = isOver ? null : openGap({ runs, unread, first, from, ran, longest, asked, real })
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
      if (day !== null && gap.week === null) real.before = [[day, longest]]
      else if (day !== null) {
        // A week run as planned is one run on that day now: its longest.
        ran[gap.week] ??= asked.find(({ week }) => week === gap.week).planned
        weeks[gap.week] = { first: day, runs: [[day, ran[gap.week]]] }
      }
    }
  }
  if (!feeling) return { ...none, waitsFor: 'feeling' }
  if (from > last) return { ...none, state: 'done', ...DONE }

  if (isOver) return { ...none, state: 'done', headline: 'We could not read a distance in the weeks ahead.', basis: 'Add a distance to their lines on this page, and we check them.' }
  const isIll = feeling === 'well'
  const backWords = [BREAK_RULE, ...(isIll ? [AFTER_ILLNESS] : []), raceAhead(check, from)]
  if (gap && off === null) return { ...none, state: 'back', ...MAYBE_BACK, words: backWords }
  if (gap && off >= BREAK_DAYS) return { ...none, state: 'back', ...BACK, words: backWords }
  // Under two weeks so far, but the plan does not say when the next run is: the answer holds up to this day.
  const runAgain = gap && later(date, BREAK_DAYS - off)
  // Well again after an illness: the week of coming back is for short, easy runs, so its runs have no distance here. They still
  // end the break, and nothing later is measured against them.
  const held = isIll ? placeRuns(runs, first).filter((run) => run.week === from).map((run) => ({ ...run, pos: run.day - (from - first) * 7, when: run.when ?? (run.placed ? 'placed' : null) })) : []
  const judged = isIll ? runs.filter((run) => run.week !== from) : runs
  const hasLater = judged.some((run) => run.week >= from)
  const ending = [...unread, ...held, ...(gap ? [{ week: from, pos: 0 }] : [])]
  // With nothing after that week the runs are only looked at for a break.
  const whole = checkPlan({ runs: hasLater ? judged : runs, longest, unit, from, ran, first, unread: ending, real })
  if (whole.back) return { ...none, state: 'back', ...BACK, words: backWords }
  const result = hasLater ? whole : { ...whole, runs: [], flags: [], races: [], fit: { changes: [], longest: null, race: null } }
  const { changes } = result.fit
  const notes = result.runs.map((run) => noteOf(run, unit)).filter(Boolean)
  const open = result.runs.find((run) => notes.some((note) => note.open && note.id === run.id))
  const state = changes.length ? 'changed' : open ? 'notes' : 'same'
  const headline = isIll ? 'Start with a short, easy week.' : changes.length
    ? `${many(changes.length)} too far now. The first is in week ${changes[0].week}.`
    : open
      ? `No training run ahead has to change, but look at week ${open.week}.`
    : check.skipped
      ? 'Carry on with your plan. No run ahead that we could read is too far.'
      : 'Carry on with your plan as it is.'
  const missed = asked.some(({ week, planned }) => ran[week] !== undefined && ran[week] < (planned ?? 0))
  // A longer run of the last 29 days that does not count is from before a break. Without the reason the distances look wrong.
  const next = result.runs[0]
  const cut = Boolean(next) && asked.some(({ week, planned }) => (ran[week] ?? planned) > (next.fitBefore ?? 0) && next.day - (week - first) * 7 < 30)
  const words = [
    ...(runAgain ? [`This counts on a run before ${runAgain}. With none until then, you have had two weeks with no run: begin again with a short, easy run.`] : []),
    ...(cut ? [runs.every((run) => run.week >= from || run.pos !== null || weeks[run.week]) ? BREAK_RULE : MAYBE_BREAK] : []),
    ...(feeling === 'well' ? [AFTER_ILLNESS] : []),
    ...(ran[from - 1] === 0 && !isIll ? [AFTER_WEEK_OFF] : []),
    ...(missed ? [NO_MAKING_UP] : []),
    ...fitWords(result).filter((line) => line !== KNOCK_ON && !/^The (?:race|last run) stays/.test(line)),
    ...(changes.some((run) => run.week === from && run.fitState === 'within' && ran[from - 1] === 0) ? [STEP_BACK] : []),
    ...(changes.length ? [ONE_STEP] : []),
  ]
  const shown = (run) => run.week <= from + 1
  const isCareful = (run) => run.week === from && ran[from - 1] === 0
  const near = [
    ...result.runs.filter(shown).map((run) => ({ run, changed: run.fit < run.dist, text: isCareful(run) && run.kind === 'run' && isHard(run) ? `${whenOf(run)}: a hard session in your plan. Leave it for later.` : nextLine(run, unit) })),
    // A session with no distance is in the plan too.
    ...unread.filter((run) => run.week >= from + (isIll ? 1 : 0) && shown(run)).map((run) => ({ run, changed: false, text: `${whenOf(run)}: ${isCareful(run) && isHard(run) ? 'a hard session in your plan. Leave it for later.' : 'no distance in your plan, so not checked.'}` })),
  ].sort((a, b) => a.run.week - b.run.week || (a.run.pos ?? 6) - (b.run.pos ?? 6))
  const easy = isIll ? [
    { id: 'easy', changed: true, text: `Week ${from}: short, easy runs only. The long run and every hard session of the plan can wait.` },
    ...held.filter((run) => run.race).map((run) => ({ id: run.id, changed: true, text: `Week ${from}: the race. Ask a doctor before you run it. ${RACE_CHOICES}` })),
  ] : []
  const out = {
    ...none,
    state,
    headline,
    basis: !isIll ? `Weeks ${from} to ${last}, checked against the runs you told us about.`
      : `Week ${from} is for short, easy runs, whatever the plan says.${hasLater ? ` Then tell us how it went. The weeks after it are checked against the runs you told us about${changes.length ? `: ${many(changes.length)} too far now` : ''}.` : ''}`,
    next: [...easy, ...near.map(({ run, text, changed }) => ({ id: run.id, text, changed }))],
    later: changes.filter((run) => !shown(run)).map((run) => changeLine(run, unit)),
    notes,
    words,
    result,
    // The text of the plan would still have the distances of the week of coming back in it.
    changed: changes.length && !isIll ? planWithChanges(check, { from, ran, first, unread: ending, real, longest, result }) : '',
    edits: editsAfter(check, changes),
  }
  return { ...out, copied: restText(out, check, from) }
}

/**
 * The runner's corrections once the changed text is in the box. A distance that stands in the text is in there now. One
 * for a line that had none is only in the corrections, so that is where its change goes.
 */
function editsAfter({ rows }, changes) {
  const fitOf = new Map(changes.map((run) => [run.id, run.fit]))
  return Object.fromEntries(rows.filter((row) => row.edited).map((row) => {
    const { dist: typed, unit, early, ...edit } = row.edit
    if (row.badEdit) return [row.id, row.edit]
    return [row.id, row.at || typed === undefined ? edit : { ...edit, ...(unit && { unit, early }), dist: String(fitOf.get(row.id) ?? typed) }]
  }))
}

/** The same in plain text, for a coach. */
function restText(rest, { unit }) {
  const { headline, next, later, notes, asked } = rest
  const words = restMore(rest)
  const list = (title, lines) => (lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [])
  const went = asked.map(({ week, how, typed, planned }) =>
    `Week ${week}: ${how === 'none' ? 'no runs' : how === 'other' ? `longest run ${showDist(parseDist(typed, OWN_LIMITS, unit), unit)}` : planned ? `as planned, longest ${showDist(planned, unit)}` : 'as planned'}`)
  return [
    'The rest of my plan, from Stride Circle', '', headline, ...restLines(rest),
    ...list('How the last weeks went:', went),
    ...list('The next two weeks:', next.map((run) => run.text)),
    ...list('Later changes:', later),
    ...notes.flatMap((note) => ['', note.title, ...note.lines]),
    ...(words.length ? ['', ...words] : []), '', GUIDE, NOT_CHECKED,
  ].join('\n')
}
