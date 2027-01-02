// Checks a whole plan before it is run, by the one rule the rest of the site has: no run more than 10% longer than
// the longest single run of the 30 days before it. The sums are safe.js's own (`limitFrom`, `planLevel`), so a day of
// a plan gets the answer Today would give for the same history.
//
// Distances are plain numbers in the runner's own unit, kilometres or miles: 10 miles plus 10% is 11 miles, and no
// conversion may move a run across the line. Reading a pasted plan is plan-read.js's work, not this file's.
import { tensOfMetres } from './format.js'
import { BREAK_MS, WINDOW_MS } from './jumps.js'
import { KM_PER_MILE } from './plan-read.js'
import { limitFrom, MARATHON_KM, planLevel } from './safe.js'
import { DAY_MS, wholePct } from './util.js'

const WINDOW_DAYS = WINDOW_MS / DAY_MS
/** Days with no run that make a break. */
export const BREAK_DAYS = BREAK_MS / DAY_MS
/** How many weeks before a day can still hold a run that counts on it. */
export const WEEKS_BACK = Math.ceil(WINDOW_DAYS / 7)

/** A marathon in the unit of the plan. Past it the guide cannot judge. */
export const marathonIn = (unit) => (unit === 'mi' ? MARATHON_KM / KM_PER_MILE : MARATHON_KM)

/**
 * The day each run falls on, counted from the first day of the plan's first week. A week that names no days gets its
 * longest run on the last day and the others spread before it, in the order they were written (`placed: true`).
 */
export function placeRuns(runs, firstWeek = Infinity) {
  if (!runs.length) return []
  const first = Math.min(firstWeek, ...runs.map((run) => run.week))
  const weeks = new Map()
  for (const run of runs) weeks.set(run.week, [...(weeks.get(run.week) ?? []), run])
  const out = []
  for (const [week, list] of weeks) {
    const start = (week - first) * 7
    if (list.every((run) => run.pos === null || run.pos === undefined)) {
      const longest = list.reduce((best, run) => (run.dist > best.dist ? run : best), list[0])
      const others = list.filter((run) => run !== longest)
      for (const run of list) {
        const at = run === longest ? 6 : Math.floor((others.indexOf(run) * 6) / others.length)
        out.push({ ...run, pos: null, day: start + at, placed: true })
      }
    } else {
      let before = -1
      for (const run of list) {
        const at = run.pos ?? Math.min(6, before + 1)
        before = at
        out.push({ ...run, pos: run.pos ?? null, day: start + at, placed: run.pos === null || run.pos === undefined })
      }
    }
  }
  // Stable: two runs on one day stay in the order they were written.
  return out.map((run, i) => ({ run, i })).sort((a, b) => a.run.day - b.run.day || a.i - b.i).map(({ run }) => run)
}

/**
 * One run against the longest run of the 30 days before it.
 * `state`: 'within', 'past', 'beyond' (past a marathon, where the guide cannot judge) or 'none' (nothing to compare with).
 * A run that is past also says by how much: `over` is the distance past the guide, `level` the band of the study it is in
 * (`planLevel`), and `near` is true when `over` is no more than the 0.1 the guide itself is rounded to. `near` changes how
 * loudly a run is shown, never whether it is past.
 */
export function judge(dist, before, marathon) {
  if (before === null) return { state: 'none', before: null, guide: null, pct: null }
  const shownTens = tensOfMetres(before * 1000)
  const guide = limitFrom(shownTens)
  const pct = wholePct((dist * 1000) / (shownTens * 10))
  const shown = shownTens / 100
  if (guide > marathon && dist > marathon) return { state: 'beyond', before: shown, guide, pct }
  const level = planLevel(dist * 1000, shownTens * 10)
  if (level === 'within') return { state: 'within', before: shown, guide, pct }
  const over = Math.round((dist - guide) * 100) / 100
  return { state: 'past', before: shown, guide, pct, level, over, near: level === 'over' && over <= 0.1 }
}

/** What was run, as the longest run of each day: a plan can hold thousands of runs, and every one is checked against all before it. */
function addRun(done, { day, dist }) {
  if (!(done.get(day) >= dist)) done.set(day, dist)
}

function longestBefore(done, day) {
  let best = null
  for (const [on, dist] of done) {
    if (on < day - WINDOW_DAYS) done.delete(on) // the runs come in order, so no later one needs it either
    else if (on < day && (best === null || dist > best)) best = dist
  }
  return best
}

/** The day of a run as `placeRuns` gives it, in a plan whose weeks begin on `weekday` (0 for Monday): a run on a named weekday moves to that one. */
export function dayOnCalendar(run, first, weekday) {
  const isWeekday = weekday && run.pos !== null && run.pos !== undefined && !run.when && !/\bday ?#?\d/i.test(run.text ?? '')
  return isWeekday ? (run.week - first) * 7 + ((run.pos - weekday + 7) % 7) : run.day
}

/** The longest run from before the plan, `ago` days before its first day at most. `latest` is the last day it can have been on. */
const typedRun = (longest, ago, last) => ({ day: Math.min(-ago, last), latest: last, dist: longest })
const lastTyped = (least = 1, real = null) => Math.min(real?.last ?? -1, -least)

/**
 * One run of a plan that has not begun, against what was done before it. The typed run counts from the earliest day it can have been on. When
 * that leaves nothing to compare with, a run that is past the guide even from the latest day is still flagged, as `old`: it is further than the
 * runner's longest run whenever that was. But that run may no longer count, so there is no guide and no distance to give.
 */
function flagAfter(done, run, typed, marathon) {
  const verdict = judge(run.dist, longestBefore(done, run.day), marathon)
  if (verdict.state !== 'none' || !typed) return verdict
  const kind = judge(run.dist, longestBefore(new Map([[typed.latest, typed.dist]]), run.day), marathon)
  return kind.state === 'past' ? { ...kind, guide: null, near: false, old: true } : verdict
}

/**
 * The runs of the plan on the days they really fall on, when `real` says what day it is. In a week that began on a
 * Wednesday, its Tuesday is the last day. What is ahead is never before today: with whole weeks gone by, week `from`
 * starts this week and all after it move along, and a day of this week that has passed becomes today.
 */
function onRealDays(runs, { from, first, real }) {
  if (!real) return runs
  const { weekday = 0, today = null } = real
  // A plan that nobody has answered for yet: each run on its own day, also one gone by.
  if (!from) return runs.map((run) => ({ ...run, day: dayOnCalendar(run, first, weekday) })).sort((a, b) => a.day - b.day)
  const late = today === null ? 0 : Math.max(0, Math.floor((today - (from - first) * 7) / 7)) * 7
  return runs.map((run) => {
    const day = dayOnCalendar(run, first, weekday)
    return { ...run, day: run.week < from ? day : Math.max(day + late, today ?? -Infinity) }
  }).sort((a, b) => a.day - b.day)
}

/**
 * What was really run before week `from`: `[{ day, dist }]`. `ran[week]` is the longest run of that week as the runner
 * says it: a distance, or 0 for a week with no run. A week that is not in `ran` was run as planned. Nobody knows on which day
 * of a changed week its longest run was: for the 30 days and for a break after it that is its first day, for a break before it its last.
 *
 * Runs from before a break of 14 days or more are left out. The study does not say so; it is our own caution: without it,
 * 20 km from before two weeks in bed would still allow 22 km on the first day back. The break can also be the one up to
 * the next run, which is never before today. The run typed in for the time before the plan may be `ago` days old, but it makes no
 * break: it is the longest of those days, and there may have been others after it.
 *
 * `real` is what is known about the days, or null: `{ weeks, before, weekday, today }`. `weeks[week]` is `{ first, runs }` from run
 * files, and then these runs count and not one for the whole week: `runs` are `[day of the week, distance]`, and `first` is the
 * day of the first run. `last` is the day of the last one, where that is known and not the day of any of `runs`. `before` are the same runs from before the plan, days counted back from -1, with no break between them.
 * A typed run that is longer than all of those is none of them: it stands on its own day, and a break between it and them ends it like any other.
 * `last` is the day of the last run before the plan when only that is known: a break is counted from it, and the typed run was no later.
 * `weekday` is the weekday the plan's weeks began on, 0 for Monday, and `today` is counted from the plan's first day.
 */
function whatWasRun({ placed, ending = null, longest, ago, least, near = 1, from, first, ran, unread, real }) {
  const block = (runs, since = runs[0].day, until = runs.at(-1).latest ?? runs.at(-1).day) => ({ runs, since, until })
  const all = []
  if (longest > 0) {
    const files = real?.before?.length ? real.before.map(([day, dist]) => ({ day, dist })) : null
    if (!files) all.push(block([typedRun(longest, ago, lastTyped(least, real))], real?.last ?? -1, Math.min(lastTyped(least, real), -Math.min(near, ago))))
    else {
      all.push(block(files))
      if (longest > Math.max(...files.map(({ dist }) => dist))) all.push(block([{ day: -ago, dist: longest }]))
    }
  }
  for (let week = first; week < from; week++) {
    const list = placed.filter((run) => run.week === week)
    const begins = (week - first) * 7
    const known = real?.weeks?.[week]
    if (ran[week] === undefined) all.push(...list.map(({ day, dist }) => block([{ day, dist }])))
    else if (ran[week] > 0 && known) all.push(block(known.runs.map(([day, dist]) => ({ day: begins + day, dist })), begins + known.first, begins + (known.last ?? known.runs.at(-1)[0])))
    else if (ran[week] > 0) all.push(block([{ day: begins, dist: ran[week] }], begins + 6, begins))
  }
  all.sort((a, b) => a.since - b.since)
  // The break ends with the first run ahead, in whatever week that is. A run we could not read ends it too, on its day.
  const start = Math.min(...(ending ?? [...placed, ...unread]).filter((run) => run.week >= from).map((run) => run.day))
  const lastBreak = all.findLastIndex((one, i) => (all[i + 1]?.since ?? start) - one.until >= BREAK_DAYS)
  return all.slice(lastBreak + 1).flatMap((one) => one.runs)
}

/** The days on which a run comes after a break, among the runs ahead. */
const breaksIn = (runs) => runs.map((run) => run.day).sort((a, b) => a - b).filter((day, i, days) => i > 0 && day - days[i - 1] >= BREAK_DAYS)

/** The same for a plan that is over, counted up to the first day of week `from`, or today. Takes what checkPlan takes. */
export function whatCounts({ runs, longest = null, ago = 1, from, ran = {}, first, real = null }) {
  const ends = [{ week: from, day: (from - first) * 7 }]
  const on = (list) => onRealDays(list, { from, first, real })
  return whatWasRun({ placed: on(placeRuns(runs, first)), longest, ago, from, first, ran, real, unread: on(ends) })
}

/**
 * checkPlan({ runs: [{ id, week, pos, dist, race }], longest, unit, from, ran, first, unread, real })
 *   -> { unit, back, runs, flags, races, beyond, unguided, weeks, fit }
 *
 * With `from` and `ran` only the weeks from `from` on are checked, against what was really run before them
 * (`whatWasRun`). `first` is the plan's first week when that has no run we could read, and `unread` holds `{ week, pos }` of runs with no distance. Then `back` is true when that leaves nothing to compare the next run with, and no run is judged. In that case the
 * fitted plan also climbs by no more than one step a week: once a run of a week is brought down, no later training run of
 * that week goes past it. Otherwise three short runs in a row could each add 10%. In the week after one with no run that holds from its
 * first run on, also when each run alone is within the guide.
 *
 * `longest` is the longest run of the 30 days before the plan, and `ago` how many days before the plan's first day it was, at most
 * (more than 30 when it was said long before the start: then it counts for no run). It drops out 30 days after that day like any other run.
 * When it counts no longer on the day of the plan's first run, nothing is left to build a distance on: no run is brought down, and every `fitState` is 'none'. Nobody knows `ago` from the distance alone: a page has to ask, see
 * `needsAgo`. `least` is how many days before it was at least. The runs of the plan count as done as written.
 *
 * `near` is how many days before it the last run was, at most, when the runner was asked: with two weeks between that one and the first run of the plan, the longest does not count after them.
 *
 * `later` are the ids of hard sessions that the page leaves for later, and `skip` of runs that are not run or that nobody told us about, such as one on
 * a day gone by. They come back with `left: true`, raise no guide and end no break. A training run with a `cap` is no longer than that in `fit`.
 * With `real` and no `from`, a plan nobody has answered for, the runs stand on their real days, and a break counts from today or the day before the plan (not without a `today`: then only `weekday` is used).
 *
 * Every run comes back with what `judge` says of it, its `day`, and `kind`: 'run', 'race' (marked as one) or
 * 'last' (the last run of the plan, which may well be the race, unless it has `training`). A race or last run past the guide is not called a
 * mistake: it is in `races`, never in `flags`.
 *
 * `fit` is the same plan with each flagged run brought down to the guide, worked out in order, because a smaller run
 * lowers the guide for the runs after it. Each run carries `fit` (its distance there) and `fitGuide`. No run is made
 * longer, none is added, and a race keeps its distance. `fit.longest` says what became of the longest run that is
 * not a race, and `fit.race` how far the race then is past the guide of its day (null when it is not).
 */
export function checkPlan({ runs = [], longest = null, ago = 1, unit = 'km', from = null, ran = {}, first = null, unread = [], real = null, least = 1, near = 1, later = [], skip = [] } = {}) {
  const marathon = marathonIn(unit)
  const written = placeRuns(runs.filter((run) => run.dist > 0), first ?? Infinity)
  const final = written.at(-1)?.id
  const origin = Math.min(first ?? Infinity, ...written.map((run) => run.week))
  const onDays = (list) => (from || real ? onRealDays(list, { from, first: origin, real }) : list)
  const kindOf = (run) => (run.race ? 'race' : run.id === final && !run.training ? 'last' : 'run')
  const isLeft = (run) => skip.includes(run.id) || (later.includes(run.id) && kindOf(run) === 'run')
  const placed = onDays(written)
  const others = onDays(unread.map((run) => ({ ...run, day: (run.week - origin) * 7 + (run.pos ?? 6) })))
  const counted = [...placed, ...others].filter((run) => !isLeft(run))
  // With nothing else ahead, a run left for later is still the next one.
  const ending = counted.some((run) => !from || run.week >= from) ? counted : [...placed, ...others]
  const start = from && placed.length ? whatWasRun({ placed: placed.filter((run) => run.week >= from || !isLeft(run)), longest, ago, least, near, from, first: origin, ran, real, unread: others, ending }) : longest > 0 ? [typedRun(longest, ago, lastTyped(least))] : []
  const nextUp = from ? placed.find((run) => run.week >= from && !isLeft(run)) : null
  const back = Boolean(from) && (!start.length || (Boolean(nextUp) && !start.some(({ day }) => day < nextUp.day && day >= nextUp.day - WINDOW_DAYS)))
  const ahead = back ? [] : from ? placed.filter((run) => run.week >= from) : placed
  const stepOf = new Map()
  let typed = from ? undefined : start.find((run) => run.latest !== undefined)
  let isOld = false
  const done = new Map()
  const fitted = new Map()
  for (const run of start) for (const list of [done, fitted]) addRun(list, run)
  const breaks = from ? breaksIn(counted.filter((run) => run.week >= from)) : real && real.today !== undefined ? breaksIn([{ day: Math.max(-1, real.today ?? -1) }, ...counted]) : []
  const out = ahead.map((run) => {
    // Two weeks with no run that are still ahead are a break like one behind: nothing from before them counts after them.
    while (breaks[0] <= run.day) {
      breaks.shift()
      for (const list of [done, fitted]) list.clear()
      typed = undefined
    }
    const kind = kindOf(run)
    const left = isLeft(run)
    const verdict = flagAfter(done, run, typed, marathon)
    const before = longestBefore(fitted, run.day)
    if (before === null && typed) isOld = true
    const inFit = judge(run.dist, isOld ? null : before, marathon)
    let fit = inFit.state === 'past' && kind === 'run' ? inFit.guide : run.dist
    // After a week with no run the limit is held for a week, as Today holds it: one step, and not one with every run.
    if (kind === 'run') fit = Math.min(fit, run.cap ?? Infinity)
    if (from && run.week === from && ran[from - 1] === 0 && inFit.guide !== null && !stepOf.has(from)) stepOf.set(from, inFit.guide)
    if (from && kind === 'run') {
      fit = Math.min(fit, stepOf.get(run.week) ?? Infinity)
      if (fit < run.dist && !left) stepOf.set(run.week, fit)
    }
    if (!left) {
      addRun(done, run)
      addRun(fitted, { day: run.day, dist: fit })
    }
    return { ...run, kind, ...(left && { left }), ...verdict, fit, fitBefore: inFit.before, fitGuide: inFit.guide, fitState: inFit.state }
  })

  const weeks = []
  if (out.length) {
    const firstWeek = Math.min(...out.map((run) => run.week))
    const lastWeek = Math.max(...out.map((run) => run.week))
    for (let week = firstWeek; week <= lastWeek; week++) {
      const list = out.filter((run) => run.week === week)
      const past = list.filter((run) => run.state === 'past')
      // The bar is the run past the guide when the week has one, so a clay bar always shows the run it is clay for.
      const run = (past.length ? past : list).reduce((best, next) => (!best || next.dist > best.dist ? next : best), null)
      weeks.push({ week, run })
    }
  }

  const training = out.filter((run) => run.kind === 'run')
  const top = training.reduce((best, run) => (!best || run.dist > best.dist ? run : best), null)
  const fitTop = training.reduce((best, run) => (!best || run.fit > best.fit ? run : best), null)
  const race = out.findLast((run) => run.kind !== 'run' && run.fitState === 'past') ?? null
  return {
    unit,
    back,
    runs: out,
    flags: out.filter((run) => run.state === 'past' && run.kind === 'run'),
    races: out.filter((run) => run.state === 'past' && run.kind !== 'run'),
    beyond: out.filter((run) => run.state === 'beyond'),
    unguided: out.filter((run) => run.state === 'none'),
    weeks,
    fit: {
      changes: out.filter((run) => run.fit < run.dist),
      longest: top && fitTop.fit < top.dist ? { from: top.dist, to: fitTop.fit } : null,
      race: race ? { run: race, guide: race.fitGuide, over: Math.round((race.dist - race.fitGuide) * 100) / 100 } : null,
    },
  }
}

/** Whether the answer changes with the day of the typed longest run: `least` days before the plan, or `most`. Takes what checkPlan takes. */
export function needsAgo(plan) {
  if (!(plan.longest > 0)) return false
  const says = (ago) => JSON.stringify(checkPlan({ ...plan, ago }).runs.map((run) => [run.state, run.state === 'past' && run.before, run.fit, run.fitState, run.fitState === 'past' && run.fitBefore]))
  return says(plan.least ?? 1) !== says(plan.most ?? WINDOW_DAYS)
}
