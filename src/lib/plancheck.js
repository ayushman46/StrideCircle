// The words of the plan check. Every sentence on the page, in the list for a screen reader and in the copied text is
// made here from one result, so the three cannot give different figures.
import { formatKmExact } from '../../shared/engine/format.js'
import { jumpWords } from '../../shared/engine/jumps.js'
import { checkPlan, needsAgo } from '../../shared/engine/plan-check.js'
import { DAY_NAMES, distanceIn, KM_PER_MILE, readPlan, WHY } from '../../shared/engine/plan-read.js'
import { BEYOND, CANNOT_JUDGE } from '../../shared/engine/safe.js'
import { wholePct } from '../../shared/engine/util.js'
import { readCalendar } from './planfile.js'
import { OWN_LIMITS } from './own.js'
import { placeEdits } from './planedits.js'
import { asksOneRun, parseDist } from './format.js'

export { parseDist }

/**
 * How long before the plan the longest run was. Each answer is taken at its oldest day, so an old run never counts for
 * longer than 30 days. The value is that day.
 */
export const WHEN = [
  { value: '7', label: 'Up to 7 days before' },
  { value: '14', label: '8 to 14 days before' },
  { value: '21', label: '15 to 21 days before' },
  { value: '30', label: 'Longer before' },
]
export const WHEN_HINT = 'Count back from the first day of the plan. If you are not sure, take the longer time.'
/** The days of an answer. Without one the run is taken as old as it can be. */
export const agoOf = (when) => Number(when ?? 30)
/** The answer where both days are known, as day numbers. Null when one is not, or when the run was not before the plan. */
export const whenBefore = (day, begin) =>
  day === null || begin === null || day >= begin ? null : (WHEN.find(({ value }) => begin - day <= Number(value)) ?? WHEN.at(-1)).value

export const UNIT_NAMES = { km: 'kilometres', mi: 'miles' }

/** '18.0 km', '11.5 mi': rounded down like every distance a sum is shown with. */
export const showDist = (dist, unit) => formatKmExact(dist * 1000).replace('km', unit)

/** A runner's own longest run, which we hold in kilometres, in the unit of the plan. Never rounded up. */
export const fromKm = (km, unit) => (unit === 'mi' ? Math.floor((km / KM_PER_MILE) * 100) / 100 : km)

export const whenOf = (row) =>
  `Week ${row.week}${row.when ? `, ${row.when}` : row.pos !== null && row.pos !== undefined ? `, ${DAY_NAMES[row.pos]}` : ''}`

// "29% more", "2.5 times as far"
const more = (pct) => jumpWords(pct).replace('longer than', 'more').replace('long as', 'far')
const before = (run, unit) => `Your longest in the 30 days before it: ${showDist(run.before, unit)}.`
/** The distance past the guide. Under 10 metres there is no figure to show. */
const overWords = ({ over }, unit) => (over < 0.01 ? 'just past' : `${showDist(over, unit)} past`)

/** How large the jump is. A run that is past by the last digit of the guide says so, and not a percentage that sounds like more. */
export const sizeLine = (run, unit) =>
  run.old ? `Your longest run, ${showDist(run.before, unit)}, may be more than 30 days old by then. This is ${more(run.pct)} all the same. We give no distance: begin with a short, easy run.`
    : run.near
      ? `${before(run, unit)} The guide is ${showDist(run.guide, unit)}, so this is ${overWords(run, unit)} it.`
      : `${before(run, unit)} That is ${more(run.pct)}.`

export const flagLine = (run, unit) => `${whenOf(run)}: ${showDist(run.dist, unit)}. ${sizeLine(run, unit)}`

export const raceLine = (run, unit) =>
  run.kind === 'race'
    ? `${whenOf(run)} is the race: ${showDist(run.dist, unit)}. ${sizeLine(run, unit)} It is not a mistake in the plan, but it is a jump you should know about.`
    : `${whenOf(run)} is the last run of this plan: ${showDist(run.dist, unit)}. ${sizeLine(run, unit)} If it is your race, that is not a mistake in the plan, but it is a jump you should know about.${run.old ? '' : ` If it is a training run, ${showDist(run.guide, unit)} would fit the guide.`}`

export const beyondLine = (run, unit) => `${whenOf(run)}: ${showDist(run.dist, unit)}. ${CANNOT_JUDGE}`

export const unguidedLine = (run, unit) =>
  `${whenOf(run)}: ${showDist(run.dist, unit)}. There is no run in the 30 days before it, so the guide has nothing to compare it with.`

export const changeLine = (run, unit) => `${whenOf(run)}: ${showDist(run.fit, unit)} in place of ${showDist(run.dist, unit)}.`

/** One week of the drawing, in words. */
export function weekLine({ week, run }, unit) {
  if (!run) return `Week ${week}: no run that we could check.`
  const longest = `Week ${week}: longest run ${showDist(run.dist, unit)}`
  if (run.state === 'none') return `${longest}. Nothing in the 30 days before it to compare with.`
  if (run.state === 'beyond') return `${longest}, past a marathon. Not judged.`
  if (run.old) return `${longest}, further than your longest run, which may no longer count by then.`
  const guide = `guide ${showDist(run.guide, unit)}`
  if (run.state === 'within') return `${longest}, ${guide}.`
  return `${longest}, ${guide}. Past the guide${run.near ? ` by ${run.over < 0.01 ? 'very little' : showDist(run.over, unit)}` : ''}${run.kind === 'race' ? ', and it is the race' : run.kind === 'last' ? ', and it is the last run' : ''}.`
}

export const WEEKLY =
  'Weekly totals are not checked: in the study of 5,205 runners behind this guide, jumps in the weekly total showed no such link.'
/** What "the guide" is, beside every answer that uses the word. */
export const GUIDE_IS = 'The guide for a run is the longest run of the 30 days before it, plus 10%.'
export const GUIDE =
  'This is a guide from one large study of other runners. It found a link, not a cause, and your body may respond differently.'
export const NOT_CHECKED = 'Not checked: heat, speed work, hills, rest days, past injuries and pain.'
export const AFTER_BREAK = 'After a break, begin with a short, easy run and build from there. How you feel matters more than any number here.'
export const KNOCK_ON = 'A smaller run lowers the guide for the runs after it, so more runs change here than were flagged.'
export const FIT_NOTE =
  'This is the smallest change that fits the guide, not a new plan. No run is made longer and none is added. Whoever wrote the plan may have reasons this page cannot see.'

/** Where the next sentence starts from "Week 2, Sunday": "week 2, Sunday, 9.0 km". */
const inWords = (run, unit) => `${whenOf(run).replace(/^W/, 'w')}, ${showDist(run.dist, unit)}`
const ratio = (run) => run.dist / run.before

/** The bands are the study's own (`planLevel`), the largest first. The last group is the part of the lowest band that `near` marks. */
const BANDS = [
  { key: 'double', title: 'More than twice as far' },
  { key: 'far_over', title: 'Over 30% more, up to twice as far' },
  { key: 'over', title: 'Over 10% more, up to 30%' },
  { key: 'near', title: 'Past the guide by 0.1 or less', note: 'We round the guide down to 0.1, so this is the smallest step past it that we count. This group is ours, not the study’s.' },
]
export const BANDS_ARE =
  'The groups from 10% up are the study’s own. The order is by size. It does not say how likely an injury is.'

/** The run to look at first: the first one in time that is past the guide by more than its last digit, or else the first one. */
export const leadOf = ({ flags }) => flags.find((run) => !run.near) ?? flags[0] ?? null

/**
 * The runs past the guide as one answer and a list: `{ lead, line, also, groups }`. `also` is what the runner has to know
 * beside the first run: a smaller one before it that is a hair past the guide, the largest jump when that is another run, and how
 * many there are and why this one leads, with the race beside them: it is shaded in the drawing too. `groups` holds every other run once, by size, and `about` says where they come from. Null when no run is
 * past the guide.
 */
export function verdictOf({ flags, races = [], unguided = [], unit }) {
  const lead = leadOf({ flags })
  if (!lead) return null
  const others = flags.filter((run) => run !== lead).sort((a, b) => ratio(b) - ratio(a))
  const [early] = flags
  const also = []
  if (early !== lead) also.push(`Before it comes a smaller jump: ${inWords(early, unit)}. That is ${overWords(early, unit)} the guide.`)
  if (others.length && ratio(others[0]) > ratio(lead)) also.push(`The largest jump comes later: ${inWords(others[0], unit)}. That is ${more(others[0].pct)}.`)
  const end = races[0] && (races[0].kind === 'race' ? 'the race' : 'the last run of the plan')
  if (others.length) also.push(`In all, ${flags.length} ${end ? 'training runs' : 'runs'} are past the guide${end ? `, and so is ${end}` : ''}. This is the first of them in the plan${early === lead ? '' : ` that is past it by more than 0.1 ${unit}`}. ${others.length === 1 ? 'The other one is below.' : 'The others are below, by size.'}`)
  else if (end) also.push(`${end.replace('t', 'T')} is past the guide too. It is below.`)
  if (unguided.length) also.push(`${unguided.length === 1 ? '1 run has' : `${unguided.length} runs have`} nothing to compare with: ${unguided.length === 1 ? '' : 'the first is '}${inWords(unguided[0], unit)}.`)
  const groups = BANDS.map(({ key, title, note }) => {
    const runs = others.filter((run) => (run.near ? 'near' : run.level) === key)
    return { key, title: title.replace('0.1', `0.1 ${unit}`), note: note?.replace('0.1', `0.1 ${unit}`) ?? null, lines: runs.map((run) => flagLine(run, unit)) }
  }).filter((group) => group.lines.length)
  return { lead, line: sizeLine(lead, unit), also, groups, about: groups.some(({ key }) => key !== 'near') ? BANDS_ARE : null }
}

/** Whose number the answer starts from. A plan for many runners is not wrong because one of them starts lower. It stands in sight, under the jump. */
export const OWN_NUMBER = 'It starts from your own number. It does not mean that the plan is wrong.'
const LONGER = 'With a longer run behind you, the same plan can give another answer.'
export const startsFrom = (longest, unit) =>
  `This starts from your own number: ${longest ? showDist(longest, unit) : 'no run in the past 30 days'}. ${LONGER}`

/** The sentence at the top. With lines we could not read it speaks only of the runs we could: a jump may be in the rest. */
export function headlineOf(result, skipped = 0) {
  const none = skipped ? 'No run that we could read' : 'No run'
  const count = result.flags.length
  const far = result.beyond.length
  const open = result.unguided
  if (count) return `${count === 1 ? 'One run to look at' : 'Look at this run first'}: ${inWords(leadOf(result), result.unit)}.`
  // Nothing to compare with is not a good answer, so it comes before every "no run".
  if (open.length) {
    const race = result.races.length ? ` ${result.races.some((run) => run.kind === 'race') ? 'The race' : 'The last run'} jumps past the guide.` : ''
    return open.length === 1
      ? `We cannot judge ${inWords(open[0], result.unit)}. There is no run in the 30 days before it.${race}`
      : `We cannot judge ${open.length} runs. There is no run in the 30 days before them. The first is ${inWords(open[0], result.unit)}.${race}`
  }
  // Not "no run": some of them the guide could not judge at all.
  if (!result.races.length && far) {
    return `${none} in this plan jumps past the guide. But ${far} ${far === 1 ? 'run is' : 'runs are'} past a marathon, where it cannot judge.`
  }
  if (result.races.some((run) => run.kind === 'race')) return `${none} before the race jumps past the guide. The race itself does.`
  if (result.races.length) return `${none} before the last one jumps past the guide. The last run does.`
  return `${none} in this plan jumps past the guide.`
}

/** What was checked, against what: the sentence under the headline. */
export function basisOf(result, { longest, skipped, ago = null }) {
  const weeks = result.weeks.length
  const runs = result.runs.length
  const parts = [
    `We checked ${runs} ${runs === 1 ? 'run' : 'runs'} over ${weeks} ${weeks === 1 ? 'week' : 'weeks'}.`,
    longest
      ? `Your longest run in the 30 days before the plan: ${showDist(longest, result.unit)}.${ago ? ` We count it as ${ago} days before the plan.` : ''}`
      : 'No run in the 30 days before the plan.',
  ]
  if (result.beyond.length) {
    parts.push(BEYOND)
  }
  if (skipped) parts.push(`${skipped} ${skipped === 1 ? 'line was' : 'lines were'} not checked.`)
  return parts.join(' ')
}

/** A race past the guide by no more than this part of it is said as a plain number. Our own choice of words: the flag and the rule do not change. */
const SMALL_STEP = 0.05

/**
 * What the changed plan costs, said before the plan itself: `{ open, past, title, lines, choices }`. `past` is true when the race,
 * or a last run that may be one, is past the guide after the changes, and `open` when that is by more than a small step. Then they are
 * no solution, and `choices` is what a runner can do about it. Null when nothing changes.
 */
export function costOf(result) {
  const { unit, fit, runs } = result
  const count = fit.changes.length
  if (!count) return null
  const end = fit.race?.run ?? runs.findLast((run) => run.kind === 'race') ?? null
  const name = end?.kind === 'race' ? 'the race' : 'the last run'
  const Name = name.replace('t', 'T')
  const training = runs.filter((run) => run.kind === 'run' && (!end || run.day < end.day))
  const [from, to] = ['dist', 'fit'].map((key) => Math.max(0, ...training.map((run) => run[key])))
  const which = end ? `longest run before ${name}` : 'longest training run'
  const lines = []
  if (to < from) lines.push(`Your ${which} goes from ${showDist(from, unit)} to ${showDist(to, unit)}.`)
  else if (from) lines.push(`Your ${which} stays ${showDist(from, unit)}.`)
  const title = `The same plan, with ${count === 1 ? '1 run' : `${count} runs`} brought down to the guide`
  if (!fit.race) {
    if (end?.fitState === 'within') lines.push(`${Name} stays ${showDist(end.dist, unit)}. The guide on that day would be ${showDist(end.fitGuide, unit)}, so it still fits.`)
    if (end?.fitState === 'beyond') lines.push(`${Name} stays ${showDist(end.dist, unit)}. ${CANNOT_JUDGE}`)
    return { open: false, past: false, title, lines, choices: null }
  }
  const trained = end.kind === 'race' ? '' : ` If it is a training run, ${showDist(fit.race.guide, unit)} would fit the guide.`
  if (fit.race.over <= fit.race.guide * SMALL_STEP) {
    lines.push(`${Name} would be ${overWords(fit.race, unit)} the guide.${trained}`)
    return { open: false, past: true, title, lines, choices: null }
  }
  const written = end.state === 'past' || end.state === 'within' ? ` In the plan as written it is ${end.pct > 0 ? more(end.pct) : 'no more than that run'}.` : ''
  lines.push(
    `${Name} stays ${showDist(end.dist, unit)}. That is then ${more(wholePct(end.dist / end.fitBefore))} than your longest run in the 30 days before it.`.replace(/(as far) than/, '$1 as') + written,
    `The guide on that day would be ${showDist(fit.race.guide, unit)}. ${Name} would be ${overWords(fit.race, unit)} it.`,
  )
  return {
    open: true,
    past: true,
    title: `Smaller runs alone do not make ${name} fit.`,
    lines,
    choices: {
      title: end.kind === 'race' ? 'What you can do' : 'If the last run is your race, what you can do',
      lines: [
        'Talk to whoever made the plan. Show them this check.',
        'Choose a later race, with more weeks to build up.',
        'Choose a shorter race.',
      ],
      note: `We cannot say which of these is right for you.${trained}`,
    },
  }
}

/** What the fitted plan costs, for a plan that is under way (planrest.js). */
export function fitWords(result) {
  const { unit, fit } = result
  const end = result.runs.some((run) => run.kind === 'race') ? 'the race' : fit.race ? 'the last one' : null
  const out = []
  if (fit.changes.length > result.flags.length) out.push(KNOCK_ON)
  if (fit.longest) {
    const cut = Math.round((fit.longest.from - fit.longest.to) * 100) / 100
    const which = end ? `The longest run before ${end}` : 'The longest run'
    out.push(`${which} would then be ${showDist(fit.longest.to, unit)}, not ${showDist(fit.longest.from, unit)}: ${showDist(cut, unit)} shorter.`)
  }
  if (fit.race) {
    const what = fit.race.run.kind === 'race' ? 'The race' : 'The last run'
    out.push(
      `${what} stays ${showDist(fit.race.run.dist, unit)}. The guide on that day would then be ${showDist(fit.race.guide, unit)}, so it would be ${showDist(fit.race.over, unit)} past the guide.`,
    )
  }
  return out
}

/**
 * Everything the page shows, from what is in its boxes. `edits` are the runner's corrections, by row id:
 * `{ off, week, pos, dist, race }`, where `dist` is as typed. `left` is how many lines a shared link left out of `text`: they were
 * not checked either. `lead` is how many days before the plan's first day the longest run was said (`leadDays`): it is from the 30 days before that day, so it is
 * older than it was by as much. `weekday` is the day on which its weeks begin, 0 for Monday,
 * `oneRun` are long distances, in kilometres, that the runner said were one run (`asksOneRun`): without that `asksOne` is the distance to ask about.
 * And `moved` is how many days later it starts now than when `when` was said (all three: `daysOf`). Nothing here is stored or sent.
 */
export function buildCheck({ text: given, unit: asked = null, dateOrder = null, beside = null, m = null, longest: typed = '', when = null, noRecent = false, edits = {}, left = 0, lead = 0, weekday = 0, moved = 0, oneRun = [] }) {
  const text = readCalendar(given)?.text ?? given
  const read = readPlan(text, { unit: asked, dateOrder, beside, m })
  const unit = read.unit
  const { edits: placed, lost } = placeEdits(edits, read)
  // A line that needed no word, such as "Mon: strength", is there again when the runner gave it a distance.
  const shown = read.quiet.some((row) => placed[row.id]) ? [...read.rows, ...read.quiet.filter((row) => placed[row.id])].sort((a, b) => a.order - b.order) : read.rows
  const rows = shown.map((row) => {
    const edit = placed[row.id] ?? {}
    const changed = edit.dist !== undefined && edit.dist !== ''
    const dist = changed ? parseDist(edit.dist, { min: 0.1, max: 500 }, unit) : row.dist === null ? null : distanceIn(row, unit)
    const pos = edit.pos !== undefined ? edit.pos : row.pos
    return {
      ...row,
      week: edit.week ?? row.week,
      pos,
      when: edit.pos !== undefined || edit.week !== undefined ? null : row.when,
      dist,
      written: row.dist,
      race: edit.race ?? Boolean(row.race),
      off: Boolean(edit.off),
      edit,
      edited: Object.keys(edit).length > 0,
      badEdit: changed && dist === null,
      label: null,
    }
  })
  for (const row of rows) row.label = whenOf(row)
  const runs = rows.filter((row) => row.dist !== null && !row.off)
  // "07/02 City race" with no distance after the last run that we could read: then that run is not the race.
  const end = rows.indexOf(runs.at(-1))
  if (end >= 0 && rows.slice(end + 1).some((row) => row.dist === null && !row.off && (row.why === WHY.none || row.why === WHY.raceName) && (row.pos !== null || /\d[/.-]\d|(?<!\p{L})(?:race|marathon)(?!\p{L})/iu.test(row.text)))) runs.at(-1).training = true
  const skipped = rows.filter((row) => row.dist === null && !row.off).length + left
  const said = noRecent ? null : parseDist(typed, OWN_LIMITS, unit)
  // A week's total in this box would allow every run of the plan. So it counts for nothing until the runner says that it was one run.
  const isOpen = asksOneRun(said, unit, oneRun)
  const longest = isOpen ? null : said
  const placedByHand = rows.some((row) => row.edited)
  // By the time the plan starts, the run is at least as old as what was said of it. An answer that is younger than that is not taken.
  const least = Math.max(1, lead)
  const most = lead > 0 ? lead + agoOf(null) : agoOf(null)
  const ago = agoOf(when) + moved < least || agoOf(when) === agoOf(null) ? most : agoOf(when) + moved
  const waits =
    (!text.trim() && 'text') ||
    (read.needsM && 'm') ||
    (!runs.length && (read.beside === 'total' ? 'totals' : (read.missing ?? 'runs'))) ||
    (read.needsUnit && 'unit') ||
    (read.needsDateOrder && 'dates') ||
    (read.needsBeside && 'beside') ||
    (read.needsWeeks && !placedByHand && 'weeks') ||
    (longest === null && !noRecent && 'longest') ||
    null
  const real = weekday ? { weekday } : null
  const needsWhen = waits === null && needsAgo({ runs, longest, unit, least, most, real })
  const waitsFor = waits ?? (needsWhen && when === null ? 'when' : null)
  const result = waitsFor ? null : checkPlan({ runs, longest, ago, least, unit, real })
  const byId = new Map((result?.runs ?? []).map((run) => [run.id, run]))
  return {
    read,
    unit,
    rows: rows.map((row) => ({ ...row, checked: byId.get(row.id) ?? null })),
    skipped,
    lost,
    longest,
    asksOne: isOpen ? said : null,
    ago,
    least,
    most,
    real,
    when,
    needsWhen,
    waitsFor,
    result,
    headline: result ? headlineOf(result, skipped) : null,
    basis: result ? basisOf(result, { longest, skipped, ago: needsWhen ? ago : null }) : null,
    twice: read.twice,
    weeksNote: result ? weeksNote(read) : null,
    placed: Boolean(result?.runs.some((run) => run.placed)),
  }
}

/** A new distance as the runner wrote the old one: "14 miles" stays in miles, "12" under "Km" stays a bare number. */
function sayLike(old, dist, unit, was, wrote) {
  // A bare number in a plan that mixes units: a column of the table says that it is miles.
  if (wrote && wrote !== unit && /^[\d.,]+$/.test(old)) return sayLike(old, Math.floor(distanceIn({ dist, unit }, wrote) * 10) / 10, wrote, was)
  const said = showDist(dist, unit)
  const number = said.replace(/ .*/, '').replace(/\.0$/, '')
  const [, figure, tail] = /^(\d+(?:[.,]\d+)?)(\D*)$/.exec(old) ?? []
  if (figure === undefined) return `${number} ${unit}`
  const value = Number(figure.replace(',', '.'))
  // A column in metres.
  if (!tail && unit === 'km' && value === Math.round(was * 1000)) return String(Math.round(Number(number) * 1000))
  if (value !== was || (wrote && wrote !== unit)) return `${number} ${unit}`
  // "6,12" could be two runs, so two decimals get a point.
  return `${old.includes(',') && !/\.\d\d/.test(number) ? number.replace('.', ',') : number}${tail}`
}

/**
 * The runner's own text, as it was pasted, with only the distances changed that have to change: the paces, the rest
 * days, the pictures and the coach's remarks stay as they are. Pasted back in, it has nothing past the guide but the
 * race. With `from` and `ran`, the weeks before `from` are left as they are (`rest` of planrest.js). What only the page knows (a week, a day or a race the runner put right there) is not in the text.
 */
export function planWithChanges(check, { from = null, ran = {}, first = null, unread = [], real = check.real, longest = check.longest, ago = check.ago, least = check.least, near = 1, later = [], result = check.result } = {}) {
  const { read, rows, unit } = check
  if (!result) return ''
  const placeOf = new Map(rows.filter((row) => row.at).map((row) => [row.id, row.at.join(':')]))
  // "Mon, Wed, Fri: 8 km" is one distance for three runs: the shortest of them fits all three. That lowers the guide
  // for the runs after it, so the sums are done again until nothing changes.
  const whole = from ? rows.filter((row) => row.dist !== null && !row.off) : result.runs
  let runs = whole
  for (let round = 0; round < 40; round++) {
    const { runs: checked, fit } = round ? checkPlan({ runs, longest, ago, least, near, unit, from, ran, first, unread, real, later }) : result
    if (round && !fit.changes.length) break
    const shortest = new Map()
    for (const run of checked) {
      const place = placeOf.get(run.id)
      if (place) shortest.set(place, Math.min(run.fit, shortest.get(place) ?? Infinity))
    }
    const now = new Map(checked.map((run) => [run.id, shortest.get(placeOf.get(run.id)) ?? run.fit]))
    runs = whole.map((run) => ({ ...run, dist: now.get(run.id) ?? run.dist }))
  }
  const last = new Map(runs.map((run) => [run.id, run.dist]))
  const changes = new Map()
  for (const row of rows) {
    const dist = last.get(row.id)
    if (dist === undefined || !row.at || (dist === row.dist && !row.edited)) continue
    // One distance in the text can stand for several runs: the shortest of them fits all.
    const place = placeOf.get(row.id)
    if (dist < (changes.get(place)?.dist ?? Infinity)) changes.set(place, { at: row.at, dist, was: row.written, wrote: row.unit })
  }
  let text = read.text
  for (const { at: [from, to], dist, was, wrote } of [...changes.values()].sort((a, b) => b.at[0] - a.at[0])) {
    text = text.slice(0, from) + sayLike(text.slice(from, to), dist, unit, was, wrote) + text.slice(to)
  }
  return text
}

/** How the weeks were counted, when that is not as the plan writes them. */
export function weeksNote({ countdown, restarts }) {
  if (countdown) return `This plan counts its weeks down. Its week ${countdown} comes first, so it is week 1 here.`
  if (restarts) return 'This plan starts again at week 1 along the way. Here the weeks count on.'
  return null
}

const list = (title, lines) => (lines.length ? ['', title, ...lines.map((line) => `- ${line}`)] : [])

/** A short summary in plain text, to send to a coach. The same sentences as on the page. `address` is where Plan check is. */
export function copyText(check, address = null) {
  const { result, unit } = check
  if (!result) return ''
  const verdict = verdictOf(result)
  const cost = costOf(result)
  return [
    'Plan check, from Stride Circle',
    '',
    check.headline,
    ...(verdict ? [verdict.line] : []),
    GUIDE_IS,
    ...(verdict ? [...verdict.also, `${OWN_NUMBER} ${LONGER}`] : []),
    check.basis,
    ...(verdict?.groups ?? []).flatMap((group) => [...list(`${group.title}:`, group.lines), ...(group.note ? [group.note] : [])]),
    ...(verdict?.about ? ['', verdict.about] : []),
    ...list(result.races.some((run) => run.kind === 'race') ? 'The race:' : 'The last run:', result.races.map((run) => raceLine(run, unit))),
    ...list('Past a marathon, not judged:', result.beyond.map((run) => beyondLine(run, unit))),
    ...list('Nothing to compare with:', result.unguided.map((run) => unguidedLine(run, unit))),
    ...(cost ? ['', 'If the runs past the guide come down to it:', cost.title, ...cost.lines] : []),
    ...(cost?.choices ? [...list(`${cost.choices.title}:`, cost.choices.lines), cost.choices.note] : []),
    ...list('The runs that would change:', result.fit.changes.map((run) => changeLine(run, unit))),
    ...(cost && result.fit.changes.length > result.flags.length ? [KNOCK_ON] : []),
    '',
    GUIDE,
    NOT_CHECKED,
    WEEKLY,
    ...(address ? ['', `Check a plan: ${address}`] : []),
  ].join('\n')
}

// An invented plan, for the button that shows what the page does. Nobody's real plan, and from no book or app. Two runs are past the
// guide, and with both brought down to it the race still fits: a first look shows something a runner can put right.
export const EXAMPLE_LONGEST = '11'
export const EXAMPLE_WHEN = '7'
export const EXAMPLE_PLAN = `An invented plan: 10 weeks to a half marathon
Week 1: Tue 5 km easy, Thu 6 km, Sun 12 km long
Week 2: Tue 5 km easy, Thu 6 x 400 m, Sun 13 km long
Week 3: Tue 6 km easy, Thu 7 km, Sun 14 km long
Week 4: Tue 5 km easy, Thu 40 min easy, Sun 10 km
Week 5: Tue 6 km easy, Thu 8 km, Sun 15 km long
Week 6: Tue 6 km easy, Thu 8 km, Sun 18 km long
Week 7: Tue 6 km easy, Thu 8-10 km, Sun 18 km long
Week 8: Tue 6 km easy, Thu 8 km, Sun 21 km long
Week 9: Tue 5 km easy, Thu 6 km, Sun 12 km
Week 10: Tue 5 km easy, Thu rest, Sun half marathon race`
