// Lays a plan that is under way out again when the runner knows that something ahead will change: weeks with no running, or a
// race on a later or an earlier day. It moves, repeats or drops whole weeks of the runner's own plan, and then checks every run that
// is left with the site's one rule (`checkPlan`). It writes no training: a run that is not in the plan is never in the answer.
//
// Which weeks to repeat or drop is our own convention and not a finding of any study. The page says so.
//
// - Away: the weeks keep their places, and the runs of the weeks away are gone. The weeks after them are checked as if the runner had
//   answered "No runs" for the weeks away, so 14 days or more with no run give no distance at all.
// - Race later: a block of weeks, as many as the race moved, is done twice. The block keeps its own order of harder and lighter
//   weeks, which one week done four times would not, and the weeks from the longest run on keep their distance to the race.
// - Race earlier: the last weeks before the taper are dropped. The weeks before them stay in order, so no step of the build is
//   skipped, and the weeks after the longest run still lead into the race.
import { checkPlan } from './plan-check.js'

export const MOST_AWAY = 3
export const MOST_MOVED = 4
/** Weeks after the longest run that are kept as the way into the race. A plan with its longest run early on has no longer taper than this. */
const TAPER_WEEKS = 3
/** Places for the weeks that are done twice. Ten weeks on, a later one is no nearer to what the runner did last. */
const MOST_PLACES = 10

const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
const isRace = (run) => Boolean(run.race)

/**
 * The week of the race: of the last run marked as one, or else the last week of the plan. `peak` is the last week before it that
 * holds the longest training run, null without one.
 */
export function raceWeekOf(runs, last) {
  const race = Math.max(...runs.filter(isRace).map((run) => run.week), -Infinity)
  const week = race > 0 ? race : last
  const training = runs.filter((run) => run.week < week && !isRace(run))
  const most = Math.max(...training.map((run) => run.dist))
  return { week, marked: race > 0, peak: training.length ? Math.max(...training.filter((run) => run.dist === most).map((run) => run.week)) : null }
}

/** The weeks that a runner can say they will be away from: from the next one to the week before the race. */
export const weeksToMiss = (runs, { from, last }) => range(from, raceWeekOf(runs, last).week - 1)

/** What is worse about a layout, the most serious first. The first of two equal ones is the sooner one. */
const costOf = ({ runs, fit }) => [
  runs.filter((run) => run.state === 'none').length,
  Math.round(fit.changes.reduce((sum, run) => sum + run.dist - run.fit, 0) * 100),
  Math.round((fit.race?.over ?? 0) * 100),
]
const isLess = (one, two) => {
  const at = one.findIndex((value, i) => value !== two[i])
  return at >= 0 && one[at] < two[at]
}

/**
 * changeAhead({ runs, longest, unit, from, ran, first, last, unread, real }, change) -> an answer
 *
 * The first argument is what `checkPlan` got for the rest of the plan, and `last`, the last week of the plan. `isGap`: the runner has said that
 * the time since the last run is under 14 days, where the plan alone does not tell (`openGap`). `hard` are the ids of the hard sessions: in the week after
 * one with no run they are left for later, and do not count. `change` is
 * `{ kind: 'away', week, weeks }`, `{ kind: 'later', weeks }` or `{ kind: 'earlier', weeks }`.
 *
 * In the new order the next week can be one with no run. Then that word says nothing, and the days decide. `isOpen(laid)` says whether the time up to
 * the next run of that order may be two weeks, which counts as a break here: nobody can be asked about it.
 *
 * When the change does not fit: `{ fits: false, why }`, and nothing is laid out. `why`: 'behind' (the race is in the weeks behind),
 * 'others' (another race stands between, and its day does not move), 'short' (not enough weeks left before the race), 'few' (not enough
 * weeks in the plan to do twice), 'gap' (14 days with no run that we could read would stand before the next one), 'gone' (the race
 * day would be before today), 'range'.
 *
 * Else `{ fits: true, order, lost, twice, runs, back, result, late }`:
 * - `order`: `[{ week, was, again, away }]` from week `from` on: the plan's own week `was` is now week `week`.
 * - `lost`: the plan's weeks whose runs are gone. `twice`: the weeks done a second time.
 * - `runs`: every run ahead on its new day as `checkPlan` gives it, `fit` being the distance that is inside the guide. `was` is its own week and
 *   `source` its id in the plan. With `back` they end before the weeks away: after them there is nothing to compare with.
 * - `result`: what `checkPlan` said of the last part, its weeks counted with `late`: whole weeks that have gone by already, see `onRealDays`.
 */
export function changeAhead(plan, change, { isOpen = () => false } = {}) {
  const { runs, longest = null, ago, near, unit = 'km', from, ran = {}, first, last, unread = [], real = null, isGap = false, hard = [] } = plan
  const { kind, weeks } = change
  const most = kind === 'away' ? MOST_AWAY : MOST_MOVED
  if (!['away', 'later', 'earlier'].includes(kind) || !Number.isInteger(weeks) || weeks < 1 || weeks > most) return { fits: false, why: 'range' }
  const race = raceWeekOf(runs, last)
  if (from > race.week) return { fits: false, why: 'behind' }

  // `checkPlan` moves what is ahead along when whole weeks have gone by. Here these are weeks with no run, so that the weeks
  // after a change stand on the same days as before it.
  const today = real?.today ?? null
  const late = today === null ? 0 : Math.max(0, Math.floor((today - (from - first) * 7) / 7))
  const careful = [...(ran[from - 1] === 0 ? [from] : []), ...(kind === 'away' ? [change.week + weeks] : [])]
  const check = (order) => {
    const at = (list) => [
      ...list.filter((one) => one.week < from).map((one) => ({ ...one, was: one.week, source: one.id })),
      ...order.flatMap(({ week, was, again, away }) =>
        away ? [] : list.filter((one) => one.week === was).map((one) => ({ ...one, id: again ? `${one.id} again` : one.id, source: one.id, was, week: week + late }))),
    ]
    const later = [...at(runs), ...at(unread)].filter((one) => careful.includes(one.week - late) && hard.includes(one.source)).map((one) => one.id)
    return { runs: at(runs), later, longest, ago, near, unit, from: from + late, ran: { ...ran, ...Object.fromEntries(range(from, from + late - 1).map((week) => [week, 0])) }, first, unread: [...at(unread), ...(isGap && [...at(runs), ...at(unread)].some((one) => one.week === from + late) ? [{ week: from + late, pos: 0, ...(today === null && { when: true }), isSaid: true }] : [])], real }
  }
  const inPlanWeeks = ({ runs: laid, result }) => ({ runs: laid.map((run) => ({ ...run, week: run.week - late })), back: result.back, result })
  const asPlanned = (list) => list.map((was, i) => ({ week: from + i, was, again: false, away: false }))
  const answer = (order, more) => {
    const laid = check(order)
    const result = checkPlan(laid)
    const isBack = result.back || (!laid.unread.some((one) => one.isSaid) && isOpen(laid))
    return { fits: true, order, lost: [], twice: [], late, ...inPlanWeeks({ runs: result.runs, result }), back: isBack, ...more }
  }

  if (kind === 'away') {
    const until = change.week + weeks - 1
    if (!Number.isInteger(change.week) || change.week < from || until >= race.week) return { fits: false, why: 'short' }
    const order = asPlanned(range(from, last)).map((one) => ({ ...one, away: one.week >= change.week && one.week <= until }))
    return { fits: true, order, lost: range(change.week, until), twice: [], late, ...inPlanWeeks(away(check(order), change.week + late, until + late)) }
  }

  // Another race has its own day, which does not move with this one.
  if (runs.some((run) => isRace(run) && run.week >= from && run.week < race.week)) return { fits: false, why: 'others' }

  if (kind === 'earlier') {
    const left = race.week - from - weeks
    const isPastPeak = race.peak === null || from > race.peak
    if (left < 0 || (left === 0 && !isPastPeak)) return { fits: false, why: 'short' }
    const taper = Math.min(left, TAPER_WEEKS, race.peak === null ? 0 : race.week - 1 - race.peak)
    const lost = range(race.week - taper - weeks, race.week - taper - 1)
    const found = answer(asPlanned(range(from, last).filter((week) => !lost.includes(week))), { lost })
    if (found.back) return { fits: false, why: 'gap' }
    // With the day known, the race day can lie in the part of this week that has gone by. `checkPlan` would put it on today.
    const day = checkPlan(check(asPlanned(range(from, last)))).runs.at(-1)?.day - weeks * 7
    return today !== null && found.runs.at(-1)?.day > day ? { fits: false, why: 'gone' } : found
  }

  // The block can end with the week just behind the runner, or further on, up to the week of the longest run. We take the place where
  // the fewest kilometres have to go, and of two equal ones the sooner.
  const soonest = Math.max(from - 1, first + weeks - 1)
  if (soonest >= race.week) return { fits: false, why: 'few' }
  let best = null
  let why = 'few'
  for (const end of range(soonest, Math.min(Math.max(soonest, race.peak ?? 0), soonest + MOST_PLACES - 1))) {
    const twice = range(end - weeks + 1, end)
    if (runs.some((run) => isRace(run) && twice.includes(run.week))) {
      why = 'others'
      continue
    }
    const order = asPlanned([...range(from, end), ...twice, ...range(end + 1, last)])
    for (const one of order) one.again = one.week > end && one.week <= end + weeks
    const found = answer(order, { twice })
    // Weeks with no run that we could read, done twice, can leave nothing to compare with.
    if (found.back) {
      why = 'gap'
      continue
    }
    const cost = costOf(found.result)
    if (!best || isLess(cost, best.cost)) best = { found, cost }
  }
  return best?.found ?? { fits: false, why }
}

/**
 * The weeks up to the last one before going, as they are checked now, and the weeks after, checked against those and no run in between.
 * `gone` and `until` are the weeks away.
 */
function away(given, gone, until) {
  const before = checkPlan(given).runs.filter((run) => run.week < gone)
  const fitOf = new Map(before.map((run) => [run.id, run.fit]))
  const ran = { ...given.ran }
  const weeks = { ...given.real?.weeks }
  for (const week of range(given.from, until)) {
    const planned = before.filter((run) => run.week === week)
    const list = planned.filter((run) => !run.left)
    // With the day known, a run of this week that is late is run today. So it counts on that day.
    if (given.real && list.length) {
      const day = (run) => run.day - (week - given.first) * 7
      weeks[week] = { first: day(list[0]), runs: list.map((run) => [day(run), run.fit]) }
      ran[week] = Math.max(...list.map((run) => run.fit))
    } else if (week >= gone || (planned.length && !list.length)) ran[week] = 0
  }
  const result = checkPlan({
    ...given,
    runs: given.runs.map((run) => ({ ...run, dist: fitOf.get(run.id) ?? run.dist })),
    from: until + 1,
    skip: before.filter((run) => run.left).map((run) => run.id),
    ran,
    real: given.real && { ...given.real, weeks },
  })
  return { runs: [...before, ...result.runs], result }
}
