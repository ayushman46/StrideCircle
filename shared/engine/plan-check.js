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
 */
export function judge(dist, before, marathon) {
  if (before === null) return { state: 'none', before: null, guide: null, pct: null }
  const shownTens = tensOfMetres(before * 1000)
  const guide = limitFrom(shownTens)
  const pct = wholePct((dist * 1000) / (shownTens * 10))
  const shown = shownTens / 100
  if (guide > marathon && dist > marathon) return { state: 'beyond', before: shown, guide, pct }
  return { state: planLevel(dist * 1000, shownTens * 10) === 'within' ? 'within' : 'past', before: shown, guide, pct }
}

function longestBefore(done, day) {
  let best = null
  for (const run of done) if (run.day >= day - WINDOW_DAYS && run.day < day && (best === null || run.dist > best)) best = run.dist
  return best
}

/**
 * The runs of the plan on the days they really fall on, when `real` says what day it is. In a week that began on a
 * Wednesday, its Tuesday is the last day. What is ahead is never before today: with whole weeks gone by, week `from`
 * starts this week and all after it move along, and a day of this week that has passed becomes today.
 */
function onRealDays(runs, { from, first, real }) {
  if (!real) return runs
  const { weekday = 0, today = null } = real
  const late = today === null ? 0 : Math.max(0, Math.floor((today - (from - first) * 7) / 7)) * 7
  return runs.map((run) => {
    const isWeekday = weekday && run.pos !== null && run.pos !== undefined && !run.when && !/\bday ?#?\d/i.test(run.text ?? '')
    const day = isWeekday ? (run.week - first) * 7 + ((run.pos - weekday + 7) % 7) : run.day
    return { ...run, day: run.week < from ? day : Math.max(day + late, today ?? -Infinity) }
  }).sort((a, b) => a.day - b.day)
}

/**
 * What was really run before week `from`: `[{ day, dist }]`. `ran[week]` is the longest run of that week as the runner
 * says it: a distance, or 0 for a week with no run. A week that is not in `ran` was run as planned. The longest
 * run of a changed week stands on the day the plan had its longest.
 *
 * Runs from before a break of 14 days or more are left out. The study does not say so; it is our own caution: without it,
 * 20 km from before two weeks in bed would still allow 22 km on the first day back. The break can also be the one up to
 * the next run, which is never before today.
 *
 * `real` is what is known about the days, or null: `{ weeks, before, weekday, today }`. `weeks[week]` is `{ first, runs }` from run
 * files, and then these runs count and not one for the whole week: `runs` are `[day of the week, distance]`, and `first` is the
 * day of the first run. `before` are the same runs from before the plan, days counted back from -1, with no break between them.
 * `weekday` is the weekday the plan's weeks began on, 0 for Monday, and `today` is counted from the plan's first day.
 */
function whatWasRun({ placed, longest, from, first, ran, unread, real }) {
  const block = (runs, since = runs[0].day) => ({ runs, since, until: runs.at(-1).day })
  const all = []
  if (longest > 0) all.push(block(real?.before?.length ? real.before.map(([day, dist]) => ({ day, dist })) : [{ day: -1, dist: longest }]))
  for (let week = first; week < from; week++) {
    const list = placed.filter((run) => run.week === week)
    const begins = (week - first) * 7
    const known = real?.weeks?.[week]
    if (ran[week] === undefined) all.push(...list.map(({ day, dist }) => block([{ day, dist }])))
    else if (ran[week] > 0 && known) all.push(block(known.runs.map(([day, dist]) => ({ day: begins + day, dist })), begins + known.first))
    else if (ran[week] > 0) {
      const top = list.reduce((best, run) => (!best || run.dist > best.dist ? run : best), null)
      all.push(block([{ day: top?.day ?? begins + 6, dist: ran[week] }]))
    }
  }
  all.sort((a, b) => a.since - b.since)
  // The break ends with the first run ahead, in whatever week that is. A run we could not read ends it too, on its day.
  const start = Math.min(...[...placed, ...unread].filter((run) => run.week >= from).map((run) => run.day))
  const lastBreak = all.findLastIndex((one, i) => (all[i + 1]?.since ?? start) - one.until >= BREAK_DAYS)
  return all.slice(lastBreak + 1).flatMap((one) => one.runs)
}

/**
 * checkPlan({ runs: [{ id, week, pos, dist, race }], longest, unit, from, ran, first, unread, real })
 *   -> { unit, back, runs, flags, races, beyond, unguided, weeks, fit }
 *
 * With `from` and `ran` only the weeks from `from` on are checked, against what was really run before them
 * (`whatWasRun`). `first` is the plan's first week when that has no run we could read, and `unread` holds `{ week, pos }` of runs with no distance. Then `back` is true when that leaves nothing to compare with, and no run is judged. In that case the
 * fitted plan also climbs by no more than one step a week: once a run of a week is brought down, no later training run of
 * that week goes past it. Otherwise three short runs in a row could each add 10%. In the week after one with no run that holds from its
 * first run on, also when each run alone is within the guide.
 *
 * `longest` is the longest run of the 30 days before the plan. It counts as done the day before the plan starts, so
 * it drops out after 30 days like any other run. The runs of the plan count as done as written.
 *
 * Every run comes back with `day`, `state`, `before`, `guide`, `pct`, and `kind`: 'run', 'race' (marked as one) or
 * 'last' (the last run of the plan, which may well be the race). A race or last run past the guide is not called a
 * mistake: it is in `races`, never in `flags`.
 *
 * `fit` is the same plan with each flagged run brought down to the guide, worked out in order, because a smaller run
 * lowers the guide for the runs after it. Each run carries `fit` (its distance there) and `fitGuide`. No run is made
 * longer, none is added, and a race keeps its distance. `fit.longest` says what became of the longest run that is
 * not a race, and `fit.race` how far the race then is past the guide of its day (null when it is not).
 */
export function checkPlan({ runs = [], longest = null, unit = 'km', from = null, ran = {}, first = null, unread = [], real = null } = {}) {
  const marathon = marathonIn(unit)
  const written = placeRuns(runs.filter((run) => run.dist > 0), first ?? Infinity)
  const final = written.at(-1)?.id
  const origin = Math.min(first ?? Infinity, ...written.map((run) => run.week))
  const onDays = (list) => (from ? onRealDays(list, { from, first: origin, real }) : list)
  const placed = onDays(written)
  const start = from && placed.length ? whatWasRun({ placed, longest, from, first: origin, ran, real, unread: onDays(unread.map((run) => ({ ...run, day: (run.week - origin) * 7 + (run.pos ?? 6) }))) }) : longest > 0 ? [{ day: -1, dist: longest }] : []
  const back = Boolean(from) && !start.length
  const ahead = back ? [] : from ? placed.filter((run) => run.week >= from) : placed
  const stepOf = new Map()
  const done = [...start]
  const fitted = [...start]
  const out = ahead.map((run) => {
    const kind = run.race ? 'race' : run.id === final ? 'last' : 'run'
    const verdict = judge(run.dist, longestBefore(done, run.day), marathon)
    const inFit = judge(run.dist, longestBefore(fitted, run.day), marathon)
    let fit = inFit.state === 'past' && kind === 'run' ? inFit.guide : run.dist
    // After a week with no run the limit is held for a week, as Today holds it: one step, and not one with every run.
    if (from && run.week === from && ran[from - 1] === 0 && inFit.guide !== null && !stepOf.has(from)) stepOf.set(from, inFit.guide)
    if (from && kind === 'run') {
      fit = Math.min(fit, stepOf.get(run.week) ?? Infinity)
      if (fit < run.dist) stepOf.set(run.week, fit)
    }
    done.push({ day: run.day, dist: run.dist })
    fitted.push({ day: run.day, dist: fit })
    return { ...run, kind, ...verdict, fit, fitBefore: inFit.before, fitGuide: inFit.guide, fitState: inFit.state }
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
