// For a runner who opened a shared plan: the next long run, and nothing else, in a few lines. The sums are those of `checkPlan`, with
// one difference that makes them more careful: "Your guide" counts only runs the runner told us about. The whole check takes each run of
// the plan as done before the next one. Here somebody asks about one run, and nobody has said that the runs before it were run. All that
// buildCheck and buildRest say stays on the page, one tap further.
import { checkPlan, dayOnCalendar, placeRuns } from '../../shared/engine/plan-check.js'
import { DAY_NAMES } from '../../shared/engine/plan-read.js'
import { CANNOT_JUDGE } from '../../shared/engine/safe.js'
import { jumpWords } from '../../shared/engine/jumps.js'
import { formatDay } from './format.js'
import { AFTER_BREAK, buildCheck, OWN_NUMBER, showDist, whenOf } from './plancheck.js'
import { dayNumber, heldDay, isoOf, weekdayOf, weekOn } from './planfill.js'
import { beganOn, restLines, spanOf, unreadRuns, WEEKDAYS } from './planrest.js'

const low = (words) => words.charAt(0).toLowerCase() + words.slice(1)
const wordsOf = (day) => formatDay(isoOf(day), { weekday: 'long', day: 'numeric', month: 'long' })

/** The runs of the plan that are still to come on `today`, each on the day of the calendar (a number). */
function daysAhead(check, started, today) {
  const begin = dayNumber(started)
  const { first } = spanOf(check)
  const runs = check.rows.filter((row) => row.dist !== null && !row.off)
  return placeRuns(runs, first).map((run) => ({ id: run.id, week: run.week, on: begin + dayOnCalendar(run, first, weekdayOf(started)) })).filter(({ on }) => on >= dayNumber(today))
}

/**
 * The week of the next run of a shared plan by its own dates, when weeks are behind the runner by then: those have to be asked
 * about first. Null when the plan has no dates, is still to come, is in its first week, or is over.
 */
export function weekUnderWay(text, today) {
  const check = buildCheck({ text })
  if (check.waitsFor !== 'longest') return null
  const { day } = heldDay(check, today, null, null)
  const week = weekOn(check, day, today)
  const { first, last } = spanOf(check)
  if (week === null || week > last) return null
  const next = daysAhead(check, day, today).reduce((least, run) => Math.min(least, run.week), Infinity)
  return next > first && next <= last ? next : null
}

/** With no day for week 1 nobody knows how long ago "longer before" is by then: too long to count. */
const TOO_OLD = 60
const AGAINST = 'Your guide counts only runs you told us about.'

/**
 * One run against what the runner told us, and nothing else: no other run ahead counts as done, on a day gone by or still to come.
 * `{ state, guide, pct, before }`, the least of all when the day the plan began is not known. `ago` is how old the longest run is at the most.
 */
function against(run, { check, rest, from, hasDays, ago }) {
  const { first } = spanOf(check)
  const all = check.rows.filter((row) => row.dist !== null && !row.off)
  const skip = all.filter((one) => one.id !== run.id && (from === null || one.week >= from)).map(({ id }) => id)
  const plans = from === null
    ? [{ runs: all.map((one) => (one.id === run.id && !hasDays ? { ...one, pos: 6, when: null } : one)), longest: check.longest, ago, least: check.least, unit: check.unit, first, real: hasDays ? check.real : null }]
    : (rest.given.real?.today ?? null) !== null ? [rest.given] : [rest.given, ...WEEKDAYS.map((day) => ({ ...rest.given, real: beganOn(rest.given.real, day) }))]
  const answers = plans.map((plan) => {
    const one = checkPlan({ ...plan, from, unread: [], later: [], skip }).runs.find(({ id }) => id === run.id)
    if (!one || one.fitState === 'none') return { state: 'none', guide: 0 }
    if (one.fitState === 'beyond') return { state: 'beyond', guide: one.fitGuide }
    const guide = Math.min(one.fitGuide, one.kind === 'run' ? Math.max(one.fit, one.dist > one.fit ? 0 : one.fitGuide) : one.fitGuide)
    return { state: guide < one.dist ? 'past' : 'fits', guide, pct: one.pct, before: one.fitBefore }
  })
  return answers.reduce((least, one) => (one.guide < least.guide ? one : least))
}

/**
 * What must not be missed after this run, in the plan as it is written, or null: the biggest jump, when it is bigger than this one, and a run that the
 * guide cannot judge. `longest` is the runner's own run: one that is further than the run named is too old by then, and the line says so.
 */
function laterLine(result, after, pct, { unit, longest, least }) {
  const ahead = result.runs.slice(result.runs.findIndex((run) => run.id === after.id) + 1).filter((run) => !run.left)
  const past = ahead.filter((run) => run.state === 'past')
  const largest = past.reduce((most, run) => (!most || run.dist / run.before > most.dist / most.before ? run : most), null)
  const out = []
  const named = (run) => `${run.race ? 'the race, ' : ''}${low(whenOf(run))}, ${showDist(run.dist, unit)}`
  if (largest && (pct === null || largest.pct > pct)) {
    const size = jumpWords(largest.pct).replace('longer than', 'more').replace('long as', 'far')
    out.push(`A bigger jump comes later: ${named(largest)}. That is ${largest.near ? 'just past the guide' : size}.`)
    if (longest > largest.dist && longest > largest.before) {
      out.push(`By then your ${showDist(longest, unit)} ${largest.day + least > 30 ? 'is' : 'may be'} more than 30 days ago, and the longest run before it in the plan is ${showDist(largest.before, unit)}.`)
    }
  } else if (past.some((run) => run.race)) out.push(`Later, ${named(past.find((run) => run.race))}, is past the guide too.`)
  else if (past.length) out.push(`${past.length === 1 ? 'A later run is' : `${past.length} later runs are`} past the guide too.`)
  const open = ahead.filter((run) => run.state === 'none' || run.state === 'beyond')
  const unjudged = open.find((run) => run.race) ?? open[0]
  if (unjudged) out.push(`We cannot judge ${unjudged.race ? '' : 'a later run: '}${named(unjudged)}.`)
  return out.length ? out.join(' ') : null
}

/**
 * nextRun({ check, rest, from, started, today }) -> `{ state, headline, numbers, act, lines, later, assumed, asksWhen }` or null, when the page has to answer
 * as it does for everybody: no answer yet, one with no distance, or nothing ahead.
 *
 * It is the longest run of a week, and once its day is gone that of the next week. `started` is the day week 1 begins, '' when nobody knows.
 * `state`: 'fits', 'past', 'none' (nothing to compare with, so no distance), 'beyond' (past a marathon) or 'ask': the answer changes with how long before the plan
 * the longest run was, and nobody has said (`asksWhen`). `assumed` says why it is the first week when nothing tells which one it is.
 */
export function nextRun({ check, rest, from, started, today }) {
  const { unit } = check
  const isUnderWay = from !== null
  const result = isUnderWay ? rest.result : check.result
  if (!result?.runs.length) return null
  const { first, last } = spanOf(check)
  const begin = dayNumber(started)
  const now = weekOn(check, started, today)
  const isOver = !isUnderWay && begin !== null && now > last
  const hasDays = begin !== null && !isOver
  // By its dates weeks are behind the runner, and nobody was asked about them.
  if (!isUnderWay && hasDays && now > first) return null
  const ahead = hasDays ? new Map(daysAhead(check, started, today).map((run) => [run.id, run.on])) : null
  // Under way, a plan that waited moves along with the calendar, and its days with it.
  const isLate = isUnderWay && hasDays && now > from
  const isAhead = (run) => !ahead || isLate || ahead.has(run.id)
  const all = result.runs.filter((run) => !run.left && !rest.leave?.includes(run.id))
  const longs = [...new Set(all.map((run) => run.week))].map((week) => all.filter((run) => run.week === week).reduce((most, one) => (one.dist >= most.dist ? one : most)))
  const run = longs.find(isAhead)
  if (!run) return null

  const isNamed = run.pos !== null && run.pos !== undefined && !run.placed
  const on = hasDays && isNamed ? begin + run.day : null
  const day = on !== null ? wordsOf(on) : low(whenOf(run))
  const before = on !== null ? (on === dayNumber(today) ? 'you run it' : day) : isNamed && !run.when ? `that ${DAY_NAMES[run.pos]}` : 'you run it'
  const headline = `${run.kind === 'race' ? 'The race is next' : 'Your next long run'}: ${day}.`
  const tell = `Tell whoever shared the plan before ${before}.`
  const most = hasDays ? check.most : TOO_OLD
  const ago = !check.when || check.when === '30' ? most : check.ago
  const judge = (one, age = ago) => against(one, { check, rest, from, hasDays, ago: age })
  const shared = {
    headline,
    // How to begin after a week off, and up to which day this counts, stand above every distance.
    first: isUnderWay ? [...restLines(rest).slice(1), ...(rest.given?.until ? [rest.given.until] : [])] : [],
    // Under way this was asked and answered.
    ill: isUnderWay ? null : 'Ill, or something hurts? Then do not go by this page.',
    against: AGAINST,
    asksWhen: !isUnderWay && check.longest !== null && judge(run, check.least).guide !== judge(run, most).guide,
    assumed: isUnderWay || hasDays ? null : `${isOver ? 'By its dates this plan is over' : 'The plan does not say when it starts'}, so this is its first week, week ${first}.`,
  }
  const mine = judge(run)
  // In the whole check a run whose day is gone counts as done. What comes after this one is looked at without those: nobody said that they were run.
  const gone = result.runs.filter((one) => !isAhead(one)).map(({ id }) => id)
  const plan = isUnderWay ? { ...rest.given, from } : { runs: check.rows.filter((row) => row.dist !== null && !row.off), longest: check.longest, ago: check.ago, least: check.least, unit, real: check.real }
  const without = gone.length ? checkPlan({ ...plan, skip: gone }) : result
  const later = laterLine(without.back ? result : without, run, mine.state === 'past' ? mine.pct : null, { unit, longest: isUnderWay ? rest.given.longest : check.longest, least: isUnderWay ? (rest.given.least ?? 1) : check.least })
  if (shared.asksWhen && !check.when) return { ...shared, state: 'ask', numbers: null, act: 'One more answer first: how long before the plan was your longest run?', lines: [], later }
  // Only a line that may be a run, in the same week and before this one. What a link left out has no place, and the head of the page says how much that is.
  const order = new Map(check.rows.map((row, at) => [row.id, at]))
  const isUnread = unreadRuns(check).some((row) => row.week === run.week && order.get(row.id) < order.get(run.id))
  const unread = isUnread ? ['A line before it in that week could not be checked, and it may be a run too.'] : []
  if (mine.state === 'none') {
    return { ...shared, state: 'none', numbers: null, act: 'We give no distance. No run you told us about is recent enough to compare it with.', lines: [AFTER_BREAK, tell, ...unread], later }
  }
  const planned = `Plan: ${showDist(run.dist, unit)}.`
  const early = result.runs.slice(0, result.runs.findIndex(({ id }) => id === run.id)).filter((one) => all.some(({ id }) => id === one.id) && isAhead(one)).map((one) => ({ ...one, mine: judge(one) })).find((one) => one.mine.state === 'past')
  const earlyLine = early && `A run before it is past your guide${mine.state === 'past' ? ' too' : ''}: ${low(whenOf(early))}. Plan: ${showDist(early.dist, unit)}. Your guide: ${showDist(early.mine.guide, unit)}.`
  if (mine.state === 'beyond') return { ...shared, state: 'beyond', numbers: planned, act: CANNOT_JUDGE, lines: [...(earlyLine ? [earlyLine] : []), tell, ...unread], later }
  const numbers = `${planned} Your guide: ${showDist(mine.guide, unit)}.`
  if (mine.state === 'past') return { ...shared, state: 'past', numbers, act: `It is past your guide. ${tell}`, lines: [...(earlyLine ? [earlyLine] : []), OWN_NUMBER, ...unread], later }
  return { ...shared, state: 'fits', numbers, act: isUnderWay ? 'It fits.' : 'It fits, if you are well.', lines: [...(earlyLine ? [`${earlyLine} ${tell.replace(before, 'you run that one')}`] : []), ...unread], later }
}

/** All of it in one piece, for a screen reader. */
export const nextWords = (next) => [next.headline, ...next.first, next.numbers, next.ill, next.act, ...next.lines, next.later, next.assumed].filter(Boolean).join(' ')
