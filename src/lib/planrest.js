// The rest of a plan that is already under way: the weeks ahead, checked against what was really run. Every sentence of
// that part of the page is made here. Nothing is stored here (see plankeep.js) and nothing is sent.
import { checkPlan, WEEKS_BACK } from '../../shared/engine/plan-check.js'
import { KM_PER_MILE, WHY } from '../../shared/engine/plan-read.js'
import { CANNOT_JUDGE, planLevel } from '../../shared/engine/safe.js'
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
export const ONE_STEP = 'Once a run is brought down, no later training run of that week goes past it. That is our own caution.'
const RACE_CHOICES = 'A shorter race, a later one, or planned walk breaks are worth talking over with a coach.'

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
const DONE = { headline: 'That was the last week of this plan.', basis: 'There are no weeks left to check.' }

const runsOf = (check) => check.rows.filter((row) => row.dist !== null && !row.off)

const UNREAD_RUNS = new Set([WHY.time, WHY.interval, WHY.parts, WHY.metres, WHY.short, WHY.size, WHY.comma])
/** Lines that are a run with no distance we could read. In a plan with dates their week is not known, so they say nothing. "Cycling" is not one, and "Sun cinema" is not either. */
const unreadRuns = (check) =>
  check.rows.some((row) => row.when) ? [] : check.rows.filter((row) => row.dist === null && !row.off && (UNREAD_RUNS.has(row.why) || (row.why === WHY.none && /\b(?:run|jog|easy|long|tempo)\b/i.test(row.text))))

/** What stands in the weeks the runner has answered for. When it changes, the answers are about other weeks. */
export function weeksBehind(check, from) {
  const { first } = spanOf(check)
  return JSON.stringify([first, check.rows.filter((row) => row.week < from).map((row) => [row.week, row.pos, row.dist, row.why])])
}

/** The answers that still stand when the next week is `to` and was `from`: none for a week that was ahead in either. */
export const answersBefore = (past, from, to) =>
  Object.fromEntries(Object.entries(past).filter(([week]) => Number(week) < Math.min(from ?? 0, to ?? 0)))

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
 * `state`: 'bad' (ill or in pain: no distance at all), 'back' (after a break: none either), 'done', 'same', 'notes' (nothing to change, but a
 * run the guide cannot put right) or 'changed'.
 */
export function buildRest(check, { from, past = {}, feeling = null, start = '', startRuns = null, weekday = 0, today = null }) {
  const none = { asked: [], asksStart: false, startBad: false, waitsFor: null, state: null, headline: null, basis: null, next: [], later: [], notes: [], words: [], changed: '', copied: '' }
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
  if (!feeling) return { ...none, waitsFor: 'feeling' }
  if (from > last) return { ...none, state: 'done', ...DONE }

  if (!runs.some((run) => run.week >= from)) return { ...none, state: 'done', headline: 'We could not read a distance in the weeks ahead.', basis: 'Add a distance to their lines on this page, and we check them.' }
  const unread = unreadRuns(check)
  const real = today !== null ? { weeks, before, weekday, today } : null
  const result = checkPlan({ runs, longest, unit, from, ran, first, unread, real })
  if (result.back) return { ...none, state: 'back', ...BACK, words: [BREAK_RULE] }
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
  const missed = asked.some(({ week, planned }) => ran[week] !== undefined && ran[week] < (planned ?? 0))
  const words = [
    ...(feeling === 'well' ? [AFTER_ILLNESS] : []),
    ...(ran[from - 1] === 0 ? [AFTER_WEEK_OFF] : []),
    ...(missed ? [NO_MAKING_UP] : []),
    ...fitWords(result).filter((line) => line !== KNOCK_ON && !/^The (?:race|last run) stays/.test(line)),
    ...(changes.length ? [ONE_STEP] : []),
  ]
  const shown = (run) => run.week <= from + 1
  const out = {
    ...none,
    state,
    headline,
    basis: `Weeks ${from} to ${last}, checked against the runs you told us about.`,
    next: result.runs.filter(shown).map((run) => ({ id: run.id, text: nextLine(run, unit), changed: run.fit < run.dist })),
    later: changes.filter((run) => !shown(run)).map((run) => changeLine(run, unit)),
    notes,
    words,
    result,
    changed: changes.length ? planWithChanges(check, { from, ran, first, unread, real, longest, result }) : '',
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
function restText({ headline, basis, next, later, notes, words, asked }, { unit }) {
  const list = (title, lines) => (lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [])
  const went = asked.map(({ week, how, typed, planned }) =>
    `Week ${week}: ${how === 'none' ? 'no runs' : how === 'other' ? `longest run ${showDist(parseDist(typed, OWN_LIMITS, unit), unit)}` : planned ? `as planned, longest ${showDist(planned, unit)}` : 'as planned'}`)
  return [
    'The rest of my plan, from Stride Circle', '', headline, basis,
    ...list('How the last weeks went:', went),
    ...list('The next two weeks:', next.map((run) => run.text)),
    ...list('Later changes:', later),
    ...notes.flatMap((note) => ['', note.title, ...note.lines]),
    ...(words.length ? ['', ...words] : []), '', GUIDE, NOT_CHECKED,
  ].join('\n')
}
