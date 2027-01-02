// A plan kept in this browser, only when the runner asks for it. It never leaves the device. How the runner feels is
// not kept. Of run files only the runs that the check needs are kept, as a day of the plan and a distance (see `few` in
// planfill.js). A browser that allows no storage gives null or false, and the page works as before.
import { MAX_CHARS } from '../../shared/engine/plan-read.js'
import { localDay } from './dates.js'
import { WHEN } from './plancheck.js'
import { dayNumber, whenForOf } from './planfill.js'
import { saidOf } from './planrest.js'

// The front page looks for it under the same name: keptkey.js.
const KEY = 'stride-plan'
const WHEN_VALUES = WHEN.map(({ value }) => value)
const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const oneOf = (value, ...allowed) => (allowed.includes(value) ? value : null)

const isDay = (day, least, most) => Number.isInteger(day) && day >= least && day <= most
/** `[day, metres]` of runs, the earliest first. */
const areRuns = (runs, least, most) => Array.isArray(runs) && runs.length > 0 && runs.length <= most - least + 1 &&
  runs.every((run, i) => Array.isArray(run) && run.length === 2 && isDay(run[0], least, most) && isDay(run[1], 1, 1_000_000) && (!i || run[0] > runs[i - 1][0]))
const isoDay = (value) => (typeof value === 'string' && dayNumber(value) !== null ? value : null)
/** An answer with runs whose day is not known is no answer: nobody could say when they were. */
const weekAnswer = ({ how, typed, file, first, runs, unit, day }) => {
  const known = areRuns(runs, 0, 6) && isDay(first, 0, runs[0][0]) && isoDay(day) !== null
  if ((runs || file) && !known) return { how: null, typed: '' }
  return {
    how: oneOf(how, 'done', 'plan', 'other', 'none'),
    typed: typeof typed === 'string' ? typed : '',
    unit: oneOf(unit, 'km', 'mi'),
    day: isoDay(day),
    ...(known && { ...(file === true && { file }), first, runs }),
  }
}
function startAnswer({ start, startBy, startRuns, startUnit, startDay, startLost }) {
  const known = areRuns(startRuns, -30, -1) && isoDay(startDay) !== null
  if (typeof start !== 'string' || ((startRuns || startBy === 'file') && !known)) return NOTHING_GIVEN_START
  return { start, startBy: oneOf(startBy, 'own', 'file') ?? (start ? 'own' : null), startRuns: known ? startRuns : null, startUnit: oneOf(startUnit, 'km', 'mi'), startDay: isoDay(startDay), ...(startLost === true && { startLost }) }
}
const withDay = (name, value) => (isoDay(value) ? { [name]: value } : {})
const NOTHING_GIVEN_START = { start: '', startBy: null, startRuns: null, startUnit: null, startDay: null }
// A page that was changed by hand, or by another version, must not be able to stop this one: what is out of range is left out.
const MOST_WEEKS = 1000
const lineEdit = ({ dist, unit, early, week, weekTyped, pos, race, off }) => ({
  ...(isDay(week, 1, 99) && { week }),
  ...(typeof weekTyped === 'string' && weekTyped.length <= 2 && { weekTyped }),
  ...((pos === null || isDay(pos, 0, 6)) && { pos }),
  ...(typeof race === 'boolean' && { race }),
  ...(typeof off === 'boolean' && { off }),
  ...(typeof dist === 'string' && { dist, unit: oneOf(unit, 'km', 'mi'), early: early === true }),
})

/** What we said of the weeks (`toldBy` in planrest.js). */
const saidWeek = ({ dist, unit, on, next }) =>
  ({ dist: typeof dist === 'number' && dist > 0 && dist <= 500 ? dist : null, unit: oneOf(unit, 'km', 'mi'), on: isoDay(on), next: next === true })
function readTold({ told, past, from }) {
  if (isMap(told)) {
    const weeks = Object.entries(told).filter(([week, one]) => isDay(Number(week), 1, MOST_WEEKS) && isMap(one)).map(([week, one]) => [week, saidWeek(one)])
    const open = isMap(told.open) && isDay(told.open.from, 1, MOST_WEEKS) ? { from: told.open.from, on: isoDay(told.open.on) } : null
    return { ...Object.fromEntries(weeks), ...(open && { open }) }
  }
  // Kept by an older version, which did not write down what it said. So we ask for the runner's own distance, also for a week after an empty one:
  // then "As in the plan" was offered beside another answer.
  const after = Object.keys(past).filter((week) => past[week].how === 'done' && past[week - 1]?.how === 'none')
  return { ...Object.fromEntries(after.map((week) => [week, { dist: null, unit: null, on: null, next: false }])), open: { from, on: null } }
}
/**
 * The same as it is kept. A week ahead for which we gave no distance has no entry, like one that we said nothing of: how the runner feels is not kept, and it
 * cannot be read out of this.
 */
function toldToKeep(told, from, today) {
  if (from === null) return told
  const weeks = Object.entries(told).filter(([week, one]) => week !== 'open' && (Number(week) < from || one.dist !== null))
  for (let week = told.open?.from ?? from; week < from; week++) if (!told[week]) weeks.push([week, saidOf(told, week)])
  const now = saidOf(told, from)
  return { ...Object.fromEntries(weeks), open: { from, on: now ? now.on : today } }
}

/** What was kept, or null. Anything that is not as we wrote it counts as nothing. */
export function readKept() {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY))
    if (!isMap(kept) || kept.v !== 1 || typeof kept.text !== 'string' || !kept.text.trim() || kept.text.length > MAX_CHARS) return null
    const maps = (value, read) => (isMap(value) && Object.values(value).every(isMap) ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, read(one)])) : {})
    const from = isDay(kept.from, 1, MOST_WEEKS) ? kept.from : null
    const past = maps(kept.past, weekAnswer)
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
      when: oneOf(kept.when, ...WHEN_VALUES),
      // The first day of the plan when that was said: with another one the run is older or younger.
      ...withDay('whenFor', kept.whenFor),
      startWhen: oneOf(kept.startWhen, ...WHEN_VALUES),
      ...(WHEN_VALUES.includes(kept.startLast) && { startLast: kept.startLast }),
      edits: maps(kept.edits, lineEdit),
      ...startAnswer(kept),
      // '' when the runner emptied the day: then it is not taken from the plan again.
      started: kept.started === '' ? '' : isoDay(kept.started),
      // The day the plan gave, and what it said then (`heldDay` in planfill.js).
      held: isMap(kept.held) && typeof kept.held.says === 'string' && isoDay(kept.held.day) ? { says: kept.held.says, day: kept.held.day } : null,
      from,
      past,
      ...((from !== null || isMap(kept.told)) && { told: readTold({ told: kept.told, past, from: from ?? 1 }) }),
      // The day on which the longest run was typed. Before that was kept: the day the plan was, when it had not begun.
      ...withDay('longestOn', kept.longestOn ?? (from === null ? kept.since : null)),
      // The longest run from before the plan, when it was taken from that: the day it was said, and whether it was too old by then (`carried` in keptplan.js).
      ...(isMap(kept.startSaid) && isoDay(kept.startSaid.on) && { startSaid: { on: kept.startSaid.on, old: kept.startSaid.old === true } }),
      ...(kept.askWhen === true && { askWhen: true }),
      // The day on which the runner said that the week is not over yet.
      ...withDay('still', kept.still),
      ...(kept.isFitted === true && { isFitted: true }),
      // The day of the last run, or that the runner is not sure of it.
      ...((kept.lastRun === 'unsure' || isoDay(kept.lastRun)) && { lastRun: kept.lastRun }),
      // Long distances, in kilometres, that the runner said were one run (`asksOneRun`).
      ...(Array.isArray(kept.oneRun) && { oneRun: kept.oneRun.filter((km) => typeof km === 'number' && km > 0 && km <= 500).slice(-20) }),
      // How many lines a shared link left out (planshare.js).
      ...(Number.isInteger(kept.left) && kept.left > 0 && { left: kept.left }),
      // The name of the calendar reminder (planremind.js), once one was made.
      ...(/^[0-9a-f]{32}$/.test(kept.reminder) && { reminder: kept.reminder }),
      // The name of its runs in the calendar (plancalendar.js), once a file of them was made.
      ...(/^[0-9a-f]{32}$/.test(kept.runsId) && { runsId: kept.runsId }),
    }
  } catch {
    return null
  }
}

// What stands in the page while the site is open, so that a look at another page does not lose it. Only in memory: it is gone
// when the page is closed or loaded again, and it is for the one who typed it (`who`, null for nobody signed in).
let open = null
export const keepOpen = (plan, who, isNext = false) => { open = plan?.text.trim() ? { plan, who, isNext } : null }
export const readOpen = (who) => (open && open.who === who ? open.plan : null)
/** Takes out of it what came from the runner's own files. `strip` leaves the answers that did not. */
export const clearOpen = (strip) => {
  if (open) open = { ...open, plan: { ...strip(open.plan), ...(open.plan.isOwnFile && { longest: '', longestUnit: null, longestEarly: false, when: null, longestOn: null, isOwnFile: false }) } }
}

/** Whether Plan check is for the plan after the one that is kept. That one stays in this browser until the next is kept in its place. */
export const isForNext = (who) => Boolean(open && open.who === who && open.isNext)
/** The next time Plan check opens on this page, it is for the next plan: its box is empty but for this longest run, in the unit it was given in. */
export const openNext = (longest, unit, who) => {
  open = { who, isNext: true, plan: { text: '', longest, longestUnit: unit, past: {}, start: '', startBy: null, startRuns: null, startUnit: null, startDay: null } }
}

/** What is kept, letter for letter, or null: whoever writes compares it with what they read, so that an older tab never writes over a newer answer. */
export const revision = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
/** What a page says once another tab has changed what it showed. */
export const otherTab = (kept) => (kept ? 'Your plan was changed in another tab. You see it here as it is kept now.' : 'Your plan was deleted in another tab, so it is gone here too.')

const stored = () => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY))
    return isMap(kept) ? kept : null
  } catch {
    return null
  }
}
/** The day on which the runner last said which week comes next, or null. For a plan whose first day nobody knows, it is all that says how many weeks passed. */
export const keptSince = () => isoDay(stored()?.since)
const sinceOf = (plan) => {
  const before = stored()
  return before && (before.from ?? null) === (plan.from ?? null) ? before.since : localDay(new Date())
}

/** Keeps the plan, or nothing once its text is gone. `since` only where the runner says that weeks ended some time ago (keptplan.js). False when the browser does not allow it or has no room. */
export function keep(plan, since = sinceOf(plan)) {
  try {
    if (!plan.text.trim()) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ v: 1, ...plan, whenFor: whenForOf(plan, plan.started ?? plan.held?.day), ...(plan.told && { told: toldToKeep(plan.told, plan.from ?? null, localDay(new Date())) }), since }))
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
