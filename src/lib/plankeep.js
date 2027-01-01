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
const weekAnswer = ({ how, typed, file, first, runs, unit }) => ({
  how: oneOf(how, 'done', 'other', 'none'),
  typed: typeof typed === 'string' ? typed : '',
  ...(how === 'other' && areRuns(runs, 0, 6) && isDay(first, 0, runs[0][0]) && { ...(file === true && { file }), first, runs, unit: oneOf(unit, 'km', 'mi') }),
})
const lineEdit = ({ dist, ...edit }) => (typeof dist === 'string' ? { ...edit, dist } : edit)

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
      noRecent: kept.noRecent === true,
      edits: maps(kept.edits, lineEdit),
      start: typeof kept.start === 'string' ? kept.start : '',
      startBy: oneOf(kept.startBy, 'own', 'file') ?? (kept.start ? 'own' : null),
      startRuns: areRuns(kept.startRuns, -30, -1) ? kept.startRuns : null,
      startUnit: oneOf(kept.startUnit, 'km', 'mi'),
      started: typeof kept.started === 'string' && /^\d{4}-\d\d-\d\d$/.test(kept.started) ? kept.started : '',
      from: Number.isInteger(kept.from) ? kept.from : null,
      past: maps(kept.past, weekAnswer),
    }
  } catch {
    return null
  }
}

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
