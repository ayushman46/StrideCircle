// A plan kept in this browser, only when the runner asks for it. It never leaves the device. How the runner feels is
// not kept. Of run files only the runs that the check needs are kept, as a day of the plan and a distance (see `few` in
// planfill.js). A browser that allows no storage gives null or false, and the page works as before.
import { MAX_CHARS } from '../../shared/engine/plan-read.js'

const KEY = 'stride-plan'
const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const oneOf = (value, ...allowed) => (allowed.includes(value) ? value : null)

const isDay = (day, least, most) => Number.isInteger(day) && day >= least && day <= most
/** `[day, metres]` of runs, the earliest first. */
const areRuns = (runs, least, most) => Array.isArray(runs) && runs.length > 0 && runs.length <= most - least + 1 &&
  runs.every((run, i) => Array.isArray(run) && run.length === 2 && isDay(run[0], least, most) && run[1] > 0 && Number.isInteger(run[1]) && (!i || run[0] > runs[i - 1][0]))
const isoDay = (value) => (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? value : null)
/** An answer with runs whose day is not known is no answer: nobody could say when they were. */
const weekAnswer = ({ how, typed, file, first, runs, unit, day }) => {
  const known = areRuns(runs, 0, 6) && isDay(first, 0, runs[0][0]) && isoDay(day) !== null
  if ((runs || file) && !known) return { how: null, typed: '' }
  return {
    how: oneOf(how, 'done', 'other', 'none'),
    typed: typeof typed === 'string' ? typed : '',
    unit: oneOf(unit, 'km', 'mi'),
    day: isoDay(day),
    ...(known && { ...(file === true && { file }), first, runs }),
  }
}
function startAnswer({ start, startBy, startRuns, startUnit, startDay }) {
  const known = areRuns(startRuns, -30, -1) && isoDay(startDay) !== null
  if (typeof start !== 'string' || ((startRuns || startBy === 'file') && !known)) return NOTHING_GIVEN_START
  return { start, startBy: oneOf(startBy, 'own', 'file') ?? (start ? 'own' : null), startRuns: known ? startRuns : null, startUnit: oneOf(startUnit, 'km', 'mi'), startDay: isoDay(startDay) }
}
const NOTHING_GIVEN_START = { start: '', startBy: null, startRuns: null, startUnit: null, startDay: null }
const lineEdit = ({ dist, unit, early, ...edit }) => (typeof dist === 'string' ? { ...edit, dist, unit: oneOf(unit, 'km', 'mi'), early: early === true } : edit)

/** What was kept, or null. Anything that is not as we wrote it counts as nothing. */
export function readKept() {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY))
    if (!isMap(kept) || kept.v !== 1 || typeof kept.text !== 'string' || !kept.text.trim() || kept.text.length > MAX_CHARS) return null
    const maps = (value, read) => (isMap(value) && Object.values(value).every(isMap) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, read(one)])) : {})
    return {
      text: kept.text,
      unit: oneOf(kept.unit, 'km', 'mi'),
      dateOrder: oneOf(kept.dateOrder, 'dmy', 'mdy'),
      beside: oneOf(kept.beside, 'longest', 'total'),
      m: oneOf(kept.m, 'miles', 'minutes', 'metres'),
      longest: typeof kept.longest === 'string' ? kept.longest : '',
      longestUnit: oneOf(kept.longestUnit, 'km', 'mi'),
      longestEarly: kept.longestEarly === true,
      noRecent: kept.noRecent === true,
      edits: maps(kept.edits, lineEdit),
      ...startAnswer(kept),
      // '' when the runner emptied the day: then it is not taken from the plan again.
      started: kept.started === '' ? '' : isoDay(kept.started),
      // The day the plan gave, and what it said then (`heldDay` in planfill.js).
      held: isMap(kept.held) && typeof kept.held.says === 'string' && isoDay(kept.held.day) ? { says: kept.held.says, day: kept.held.day } : null,
      from: Number.isInteger(kept.from) ? kept.from : null,
      past: maps(kept.past, weekAnswer),
      // The day of the last run, or that the runner is not sure of it.
      ...((kept.lastRun === 'unsure' || isoDay(kept.lastRun)) && { lastRun: kept.lastRun }),
      // The name of the calendar reminder (planremind.js), once one was made.
      ...(/^[0-9a-f]{32}$/.test(kept.reminder) && { reminder: kept.reminder }),
    }
  } catch {
    return null
  }
}

// What stands in the page while the site is open, so that a look at another page does not lose it. Only in memory: it is gone
// when the page is closed or loaded again, and it is for the one who typed it (`who`, null for nobody signed in).
let open = null
export const keepOpen = (plan, who) => { open = plan?.text.trim() ? { plan, who } : null }
export const readOpen = (who) => (open && open.who === who ? open.plan : null)

/** Keeps the plan, or nothing once its text is gone. False when the browser does not allow it or has no room. */
export function keep(plan) {
  try {
    if (!plan.text.trim()) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ v: 1, ...plan }))
    return true
  } catch {
    return false
  }
}

export function forget() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Nothing could be kept there either.
  }
}

/** Whether `after` is still the same plan, with a word or a line changed: most of it stands at the start and the end as before. */
export function isSamePlan(before, after) {
  const least = Math.min(before.length, after.length)
  let head = 0
  while (head < least && before[head] === after[head]) head++
  let tail = 0
  while (tail < least - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return least > 0 && head + tail >= 0.6 * Math.max(before.length, after.length)
}
