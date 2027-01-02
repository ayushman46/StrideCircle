// The words for a change further ahead: weeks away, or a race on another day (shared/engine/plan-ahead.js). Every sentence of that
// part of the page is made here. Nothing is stored here and nothing is sent.
import { BREAK_DAYS } from '../../shared/engine/plan-check.js'
import { changeAhead, MOST_AWAY, MOST_MOVED, raceWeekOf, weeksToMiss } from '../../shared/engine/plan-ahead.js'
import { DAY_NAMES, readPlan } from '../../shared/engine/plan-read.js'
import { formatDay } from './format.js'
import { AFTER_BREAK, buildCheck, GUIDE, NOT_CHECKED, showDist } from './plancheck.js'
import { dayNumber, isoOf } from './planfill.js'
import { AFTER_WEEK_OFF, beganOn, isHard, isLess, NO_MAKING_UP, noteOf, ONE_STEP, openGap, STEP_BACK, WEEKDAYS } from './planrest.js'

export const KINDS = [
  { value: 'away', label: 'I will be away and not run' },
  { value: 'later', label: 'My race is later now' },
  { value: 'earlier', label: 'My race is sooner now' },
]
const counted = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
/** How many weeks can be chosen, for each kind. */
export const weekOptions = (kind) => Array.from({ length: kind === 'away' ? MOST_AWAY : MOST_MOVED }, (_, i) => ({ value: i + 1, label: counted(i + 1, 'week') }))

export const OUR_RULE = {
  away: 'Leaving the missed runs out, and not moving them, is our own simple choice, not a finding. A coach may choose better.',
  later: 'Which weeks to do twice is our own simple choice, not a finding. A coach may choose better.',
  earlier: 'Which weeks to leave out is our own simple choice, not a finding. A coach may choose better.',
}
const WHY_TWICE = 'Done again in their own order, they keep their harder and lighter weeks. We chose the place where the least has to be shortened, and the sooner of two equal ones.'
const WHY_DROPPED = 'They are the last ones before the easier weeks that lead into the race. So no week of the build is jumped over, and the way into the race stays as it was.'
const NO_FIT = {
  start: ['We need the day your plan started.', 'Without it we cannot tell how long ago your runs were. Give it above, under “Fill in from run files”.'],
  behind: ['The race is in the weeks behind you.', 'So there is nothing left to move.'],
  others: ['We cannot move these weeks.', 'There is another race in them, and its day does not move with this one. Ask whoever wrote the plan, or look for a plan made for the new day.'],
  short: ['This is too big a change for this plan.', 'Not enough weeks would be left before the race. We do not make up training. Look for a plan made for the new day, or ask a coach.'],
  gone: ['That race day has gone by already.', 'So says the day you gave for the start of your plan. Check that day, or the number of weeks.'],
  gap: ['We cannot check this change.', 'Two weeks or more with no run that we could read would stand before your next one, so there is nothing to compare it with. Ask a coach.'],
  few: ['This is too big a change for this plan.', 'The plan has too few weeks to fill the time with. We do not make up training. Look for a plan made for the new day, or ask a coach.'],
}
const BACK = `Between your last run before and the first one after there would be ${BREAK_DAYS} days or more. So we cannot give a fair distance for the weeks after. When you are back, run short and easy for a week. Then tell us on this page how it went, and we check the rest against it.`
const MAYBE = `We do not know the day of every run, so there can be ${BREAK_DAYS} days or more with no run. So we give no distances for the weeks after. When you are back, tell us on this page on which day you last ran, and we check the rest against it.`
const WEEK_BACK = 'In the first week back, begin with a short, easy run, and stay well under these distances.'
const LATER = 'a hard session in your plan. Leave it for later.'

const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
const weeksSaid = (weeks) => (weeks.length === 1 ? `Week ${weeks[0]}` : `Weeks ${listed(weeks)}`)
const dayWords = (number, options = { day: 'numeric', month: 'long' }) => formatDay(isoOf(number), options)
const FULL = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }

/** Why this part is not there yet, for a runner who is coming back. Null while it is there, or has nothing to do with them. */
export const WAITS = 'Away for a while, or a new race day? You can ask that here after your first week back. We give no distances until you tell us how that week went.'
const WAITS_PAIN = 'Away for a while, or a new race day? You can ask that here once Today no longer holds your limit down.'
export const waitsWords = ({ state, given, pain }) => (given || [null, 'bad', 'done'].includes(state) ? null : pain ? WAITS_PAIN : WAITS)

/** The weeks that can be chosen as the first one away. */
export const missable = ({ given }) => (given ? weeksToMiss(given.runs, given) : [])

const WEEK_NAME = /^\s*(?:week|wk|w) ?\d{1,2}\s*[:.)-]?\s*/i
/** What a line with no distance says of its own day: "Thu 6 x 400 m" out of a line with three runs. Null when that is not certain. */
function bitOf(row) {
  const line = row.text.replace(WEEK_NAME, '')
  const isIt = (text) => {
    const { rows } = readPlan(text)
    return rows.length === 1 && rows[0].dist === null && rows[0].why === row.why
  }
  if (isIt(line)) return line.trim()
  const bits = line.split(/[,;|\t]/).filter(isIt)
  return bits.length === 1 ? bits[0].trim() : null
}

const FOR_LATER = 'hard session for later'
const NO_TEXT = { text: '', isWhole: true }
/** '8', '8.5', '4.97': a distance as it can be typed, never rounded up. */
const figure = (dist) => String(Math.floor(dist * 100 + 1e-6) / 100)

/**
 * The whole plan as text, in the new order and with the distances that fit: a line for each week, or for each day of a plan with dates. Empty when
 * Plan check would not read the very same runs back from it. A hard session left for later (`isLeft`) is named with no distance: with one it would
 * come back as an ordinary run. `isWhole`: the lines with no distance are in it too.
 */
function textOf({ given, answer, begin, unread, isLeft }) {
  if (answer.back) return NO_TEXT
  const { from, unit } = given
  const behind = given.runs.filter((run) => run.week < from).map((run) => ({ ...run, fit: run.dist }))
  const all = [...behind, ...answer.runs.map((run) => ({ ...run, ...(run.placed && { pos: null }) }))]
  const isDated = given.runs.every((run) => run.when)
  // With whole weeks gone by, the dates of the plan and its weeks no longer agree.
  if (isDated && (begin === null || answer.late)) return NO_TEXT
  const said = (run) => `${run.race ? 'race ' : ''}${figure(run.fit)} ${unit}`
  const first = Math.min(given.first, ...all.map((run) => run.week))
  const weeks = [...Array.from({ length: from - first }, (_, i) => ({ week: first + i, was: first + i })), ...answer.order]
  const inPlanOrder = (week) => {
    const at = new Map(given.runs.map((run, i) => [run.id, i]))
    return all.filter((run) => run.week === week).sort((a, b) => at.get(a.source ?? a.id) - at.get(b.source ?? b.id))
  }
  // What stands above the first run, such as the name of the plan, stays above it.
  const titles = unread.filter((row) => row.isTitle).map((row) => row.bit)
  const write = (withUnread) => isDated
    ? weeks.flatMap(({ week }) => inPlanOrder(week).filter((run) => !isLeft(run)).map((run) => `${dayWords(begin + (week - first) * 7 + run.pos, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}: ${said(run)}`))
    : [...(withUnread ? titles : []), ...weeks.map(({ week, was, away }) => {
      const runs = inPlanOrder(week).map((run) => `${run.pos === null || run.pos === undefined ? '' : `${DAY_NAMES[run.pos].slice(0, 3)} `}${isLeft(run) ? FOR_LATER : said(run)}`)
      const bits = withUnread && !away ? unread.filter((row) => row.week === was && row.bit && !titles.includes(row.bit)).map((row) => row.bit) : []
      return `Week ${week}: ${[...runs, ...bits].join(', ') || (away ? 'away' : 'no distance')}`
    })]
  const key = (runs) => JSON.stringify(runs.map((run) => [run.week, run.pos ?? null, figure(run.fit ?? run.dist), Boolean(run.race)]))
  const wanted = key(weeks.flatMap(({ week }) => inPlanOrder(week).filter((run) => !isLeft(run))))
  for (const withUnread of [true, false]) {
    const text = write(withUnread).join('\n')
    const back = buildCheck({ text, longest: '5', when: '7' })
    if (back.result && back.unit === unit && key(back.rows.filter((row) => row.dist !== null)) === wanted) {
      return { text, isWhole: withUnread && !isDated && unread.every((row) => row.bit) }
    }
  }
  return NO_TEXT
}
/** Whether the time up to the next run of a new order may be a break (`openGap`). `laid` is what checkPlan takes. */
const isOpen = (laid) => openGap({ ...laid, asked: Array.from({ length: laid.from - laid.first }, (_, i) => ({ week: laid.first + i })), skip: laid.later }) !== null

/** With no days in the plan, or after a typed distance, a week away can be a break or not (`openGap`). Nobody can know that before, so it counts as one. */
function orBreak(given, answer, until) {
  const { first, runs, unread } = given
  const ran = { ...given.ran }
  for (let week = given.from; week <= until; week++) if (answer.lost.includes(week) || ![...runs, ...unread].some((run) => run.week === week)) ran[week] = 0
  const asked = Array.from({ length: until - first + 1 }, (_, i) => ({ week: first + i }))
  // A hard session left for later ends no break.
  const skip = given.hard.filter((id) => [...runs, ...unread].some((run) => run.id === id && !run.race && (run.week === until + 1 || (run.week === given.from && given.ran[run.week - 1] === 0))))
  if (!openGap({ ...given, from: until + 1, ran, asked, skip })) return answer
  if (answer.back) return { ...answer, isMaybe: true }
  return { ...answer, back: true, isMaybe: true, runs: answer.runs.filter((run) => run.week <= until), result: { ...answer.result, runs: [] } }
}

/**
 * buildAhead(check, rest, change, { started }) -> null while something is not chosen, or { fits, headline, lines, changes, weeks, notes, words, text, copied, canUse }
 *
 * `rest` is what buildRest made of the answers; with no distances there (ill, in pain, after a break, or the plan is over) there is none here
 * either. `started` is the day the plan's first week began, or ''. `changes` says every week that moved, is done twice or is gone;
 * `weeks` is the plan from the next week on, `{ week, title, runs: [{ id, text, changed }], other }`.
 */
export function buildAhead(check, rest, { kind, weeks: count, week: gone }, { started = '' } = {}) {
  const { given } = rest
  if (!given || !kind || !count || (kind === 'away' && !gone)) return null
  const lay = (plan) => {
    const found = changeAhead(plan, { kind, weeks: count, week: gone }, { isOpen })
    return found.fits && kind === 'away' ? orBreak(plan, found, gone + count - 1) : found
  }
  let answer = lay(given)
  // As in buildRest: a change that gives less when the weeks began on another weekday waits for the day the plan began.
  const isElse = (weekday) => {
    const other = lay({ ...given, real: beganOn(given.real, weekday) })
    return !other.fits || isLess(other, answer)
  }
  if (answer.fits && (given.real?.today ?? null) === null && WEEKDAYS.some(isElse)) answer = { fits: false, why: 'start' }
  const none = { lines: [], changes: [], weeks: [], notes: [], words: [], text: '', copied: '', canUse: false }
  if (!answer.fits) {
    const [headline, why] = NO_FIT[answer.why] ?? NO_FIT.short
    return { ...none, fits: false, headline, lines: [why] }
  }

  const { unit, from, first, runs } = given
  const isDated = runs.every((run) => run.when)
  const begin = started && given.real ? dayNumber(started) : null
  const begins = (week) => (begin === null ? null : begin + (week - first + answer.late) * 7)
  const dist = (value) => showDist(value, unit)
  const top = check.rows.findIndex((row) => row.dist !== null)
  const unread = check.rows.flatMap((row, at) => {
    if (row.dist !== null || row.off) return []
    const bit = bitOf(row)
    return [{ ...row, bit, isTitle: bit !== null && at < top && !WEEK_NAME.test(row.text) }]
  })
  // In a plan with dates nobody knows the week of a line that we could not read.
  const unreadIn = (was, week = null) => (isDated ? [] : unread.filter((row) => row.week === was).map((row) => `Not checked: ${row.bit ?? row.text}${week !== null && week === careful && isHard(row) ? '. A hard session. Leave it for later.' : ''}`))
  const dayOf = (run) => {
    if (begin !== null && isDated) return dayWords(begin + run.day, { weekday: 'long', day: 'numeric', month: 'long' })
    if (run.when) return answer.order.some((one) => one.week === run.week && one.week !== one.was) ? `Day ${run.pos + 1}` : run.when
    return run.pos === null || run.pos === undefined ? null : DAY_NAMES[run.pos]
  }
  // The first week after one with no run.
  const careful = kind === 'away' ? gone + count : given.ran[from - 1] === 0 ? from : null
  const isLeft = (run) => run.week === careful && run.kind === 'run' && isHard(run)
  const runText = (run) => {
    const day = dayOf(run)
    if (isLeft(run)) return `${day ? `${day}: ` : ''}${LATER}`
    const verdict = run.fit < run.dist ? `, not ${dist(run.dist)}` : run.fitState === 'past' ? ', past the guide' : run.fitState === 'within' ? '' : ', not judged'
    return `${day ? `${day}: ` : ''}${dist(run.fit)}${run.race ? ', the race' : ''}${verdict}`
  }

  const weeks = answer.order.filter((one) => !one.away && !(answer.back && one.week >= gone)).map(({ week, was, again }) => {
    const day = begins(week)
    const from = day === null ? '' : `, from ${dayWords(day)}`
    return {
      week,
      title: `Week ${week}${from}${again ? `. Your plan’s week ${was} again` : was !== week ? `. Your plan’s week ${was}` : ''}`,
      runs: answer.runs.filter((run) => run.week === week).map((run) => ({ id: run.id, text: runText(run), changed: run.fit < run.dist })),
      other: unreadIn(was, week),
    }
  })

  const race = raceWeekOf(runs, given.last)
  const lostWeek = (week) => {
    const said = runs.filter((run) => run.week === week).map((run) => `${dist(run.dist)}${run.race ? ' (a race)' : ''}`)
    return `Week ${week}, left out: ${[...said, ...unreadIn(week).map((line) => line.replace('Not checked: ', ''))].join(', ') || 'no distance that we could read'}.`
  }
  const shorter = answer.runs.filter((run) => run.fit < run.dist && !isLeft(run))
  const changes = [
    ...answer.lost.map(lostWeek),
    ...(answer.twice.length ? [`${weeksSaid(answer.twice)} of your plan ${answer.twice.length === 1 ? 'is' : 'are'} done twice.`] : []),
    ...answer.runs.filter(isLeft).map((run) => `Week ${run.week}${dayOf(run) ? `, ${dayOf(run)}` : ''}: ${LATER}`),
    ...shorter.map((run) => `Week ${run.week}${dayOf(run) ? `, ${dayOf(run)}` : ''}: ${dist(run.fit)} in place of ${dist(run.dist)}.`),
  ]
  const training = (list) => Math.max(0, ...list.filter((run) => run.kind !== 'last' && !run.race && run.week >= from && run.week < race.week + (kind === 'later' ? count : 0)).map((run) => run.fit ?? run.dist))
  const [now, then] = [training(rest.result.runs), training(answer.runs)]
  if (!answer.back && then < now) changes.push(`The longest training run ahead is then ${dist(then)}. Without this change it is ${dist(now)}.`)

  const day = answer.result.runs.findLast((run) => run.kind !== 'run')
  const raceDay = begin === null || answer.back || !day ? null : dayWords(begin + day.day, FULL)
  const notes = answer.back ? [] : answer.result.runs.map((run) => noteOf({ ...run, week: run.week - answer.late, when: run.when && dayOf({ ...run, week: run.week - answer.late }) }, unit)).filter(Boolean)
  const far = notes.find((note) => note.far)
  const left = race.week - gone - count
  const headline = answer.back
    ? `No distances for the weeks after ${counted(count, 'week')} away.`
    : far && !rest.notes.some((note) => note.far)
      ? 'With this change, the plan no longer builds up to the race.'
      : kind === 'away'
        ? `Carry on with week ${gone + count} when you are back.`
        : kind === 'later'
          ? `${counted(count, 'more week')} before the race.`
          : `${counted(count, 'fewer week')} before the race.`
  const lines = {
    away: [
      `${weeksSaid(answer.lost)} ${count === 1 ? 'counts' : 'count'} as no running. The other weeks keep their places.`,
      ...(answer.back ? [answer.isMaybe ? MAYBE : BACK, `${left === 0 ? 'The race week comes right after that' : `Then ${counted(left, 'week')} ${left === 1 ? 'is' : 'are'} left before the race week`}. We cannot say whether that is enough.`] : []),
    ],
    later: [`${weeksSaid(answer.twice)} ${count === 1 ? 'is' : 'are'} done twice, and the plan goes on from there. ${WHY_TWICE}`],
    earlier: [`${weeksSaid(answer.lost)} ${count === 1 ? 'is' : 'are'} left out. ${count === 1 ? WHY_DROPPED.replace('They are the last ones', 'It is the last one') : WHY_DROPPED}`],
  }[kind]
  if (!answer.back) lines.push(`We checked every run ahead again, with the same guide. ${shorter.length ? `${counted(shorter.length, 'run')} ${shorter.length === 1 ? 'is' : 'are'} brought down to it.` : 'No training run has to be shorter for it.'}`)
  if (kind !== 'away') {
    lines.push(race.marked ? 'We move the race by whole weeks, so it stays on the same day of the week.' : `No run in your plan is marked as the race, so we took week ${race.week}, the last one, as the race week.`)
    if (raceDay) lines.push(`The ${race.marked ? 'race' : 'last run'} is then on ${raceDay}. If that is not right, do not use this.`)
  }

  const { text, isWhole } = textOf({ given, answer, begin, unread, isLeft })
  const words = [
    ...(answer.back ? [AFTER_BREAK] : []),
    ...(given.until ? [given.until] : []),
    ...(kind === 'away' ? [NO_MAKING_UP, ...(answer.back ? [] : [WEEK_BACK])] : careful !== null ? [AFTER_WEEK_OFF] : []),
    ...(shorter.some((run) => run.week === careful && run.fitState === 'within') ? [STEP_BACK] : []),
    ...(shorter.length ? [ONE_STEP] : []),
    ...(isDated && unread.length ? [`${counted(unread.length, 'line')} of your plan ${unread.length === 1 ? 'has' : 'have'} no distance, so we cannot say where ${unread.length === 1 ? 'it goes' : 'they go'}. Look for ${unread.length === 1 ? 'it' : 'them'} in your own plan.`] : []),
  ]
  const list = (title, items) => (items.length ? ['', title, ...items.map((item) => `- ${item}`)] : [])
  return {
    fits: true,
    back: answer.back,
    headline,
    lines,
    changes,
    weeks,
    notes,
    words,
    rule: OUR_RULE[kind],
    text,
    isWhole,
    // With whole weeks gone by, the dates of the plan and its weeks no longer agree.
    canUse: text !== '' && answer.late === 0,
    copied: [
      'A change ahead in my plan, from Stride Circle', '', headline, ...lines,
      ...list('What changes:', changes),
      ...weeks.flatMap(({ title, runs: own, other }) => list(title, [...own.map((run) => run.text), ...other])),
      ...notes.flatMap((note) => ['', note.title, ...note.lines]),
      '', ...words, OUR_RULE[kind], GUIDE, NOT_CHECKED,
    ].join('\n'),
  }
}
