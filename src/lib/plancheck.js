// The words of the plan check. Every sentence on the page, in the list for a screen reader and in the copied text is
// made here from one result, so the three cannot give different figures.
import { formatKmExact } from '../../shared/engine/format.js'
import { jumpWords } from '../../shared/engine/jumps.js'
import { checkPlan } from '../../shared/engine/plan-check.js'
import { DAY_NAMES, distanceIn, KM_PER_MILE, readPlan } from '../../shared/engine/plan-read.js'
import { BEYOND, CANNOT_JUDGE } from '../../shared/engine/safe.js'
import { OWN_LIMITS } from './own.js'
import { parseKm } from './format.js'

export const UNIT_NAMES = { km: 'kilometres', mi: 'miles' }

/** '18.0 km', '11.5 mi': rounded down like every distance a sum is shown with. */
export const showDist = (dist, unit) => formatKmExact(dist * 1000).replace('km', unit)

/** A distance as people type it, in the unit of the plan: '14', '14,5', '9 mi'. '8 km' in a plan in miles is 4.97. Null when it cannot be read. */
export const parseDist = (typed, limits = OWN_LIMITS, unit = null) => {
  const [, figure, said] = /^(.*?) ?(km|k|mi|miles?)?$/i.exec(String(typed).trim()) ?? []
  const dist = parseKm(figure ?? '', limits)
  const own = said ? (/^k/i.test(said) ? 'km' : 'mi') : unit
  return dist === null || !unit || own === unit ? dist : distanceIn({ dist, unit: own }, unit)
}

/** A runner's own longest run, which we hold in kilometres, in the unit of the plan. Never rounded up. */
export const fromKm = (km, unit) => (unit === 'mi' ? Math.floor((km / KM_PER_MILE) * 100) / 100 : km)

export const whenOf = (row) =>
  `Week ${row.week}${row.when ? `, ${row.when}` : row.pos !== null && row.pos !== undefined ? `, ${DAY_NAMES[row.pos]}` : ''}`

// "29% longer", "2.5 times as long"
const further = (pct) => jumpWords(pct).replace(/ (?:than|as)$/, '')
const before = (run, unit) => `Your longest in the 30 days before it would be ${showDist(run.before, unit)}`

export const flagLine = (run, unit) =>
  `${whenOf(run)}: ${showDist(run.dist, unit)}. ${before(run, unit)}, so this is ${further(run.pct)}.`

export const raceLine = (run, unit) =>
  run.kind === 'race'
    ? `${whenOf(run)} is the race: ${showDist(run.dist, unit)}. ${before(run, unit)}, so the race is ${further(run.pct)}. That is not a mistake in the plan, but it is a jump you should know about.`
    : `${whenOf(run)} is the last run of this plan: ${showDist(run.dist, unit)}. ${before(run, unit)}, so it is ${further(run.pct)}. If it is your race, that is not a mistake in the plan, but it is a jump you should know about. If it is a training run, ${showDist(run.guide, unit)} would fit the guide.`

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
  const guide = `guide ${showDist(run.guide, unit)}`
  if (run.state === 'within') return `${longest}, ${guide}.`
  return `${longest}, ${guide}. Past the guide${run.kind === 'race' ? ', and it is the race' : run.kind === 'last' ? ', and it is the last run' : ''}.`
}

export const WEEKLY =
  'Weekly totals are not checked: in the study of 5,205 runners behind this guide, jumps in the weekly total showed no such link.'
/** What "the guide" is, beside every answer that uses the word. */
export const GUIDE_IS = 'The guide for a run is the longest run of the 30 days before it, plus 10%.'
export const GUIDE =
  'This is a guide from one large study of other runners. It found a link, not a cause, and your body may respond differently.'
export const NOT_CHECKED = 'Not checked: speed work, hills, rest days, past injuries and pain.'
export const AFTER_BREAK = 'After a break, begin with a short, easy run and build from there. How you feel matters more than any number here.'
export const KNOCK_ON = 'A smaller run lowers the guide for the runs after it, so more runs change here than were flagged.'
export const FIT_NOTE =
  'This is the smallest change that fits the guide, not a new plan. No run is made longer and none is added. Whoever wrote the plan may have reasons this page cannot see.'

/** The sentence at the top. With lines we could not read it speaks only of the runs we could: a jump may be in the rest. */
export function headlineOf(result, skipped = 0) {
  const none = skipped ? 'No run that we could read' : 'No run'
  const count = result.flags.length
  const far = result.beyond.length
  // Not "no run": some of them the guide could not judge at all.
  if (!count && !result.races.length && far) {
    return `${none} in this plan jumps past the guide. But ${far} ${far === 1 ? 'run is' : 'runs are'} past a marathon, where it cannot judge.`
  }
  if (count === 1) return `1 run in this plan jumps too far. It is in week ${result.flags[0].week}.`
  if (count) return `${count} runs in this plan jump too far. The first is in week ${result.flags[0].week}.`
  if (result.races.some((run) => run.kind === 'race')) return `${none} before the race jumps past the guide. The race itself does.`
  if (result.races.length) return `${none} before the last one jumps past the guide. The last run does.`
  return `${none} in this plan jumps past the guide.`
}

/** What was checked, against what: the sentence under the headline. */
export function basisOf(result, { longest, skipped }) {
  const weeks = result.weeks.length
  const runs = result.runs.length
  const parts = [
    `We checked ${runs} ${runs === 1 ? 'run' : 'runs'} over ${weeks} ${weeks === 1 ? 'week' : 'weeks'}.`,
    longest
      ? `Your longest run in the 30 days before the plan: ${showDist(longest, result.unit)}.`
      : 'No run in the 30 days before the plan.',
  ]
  if (result.beyond.length) {
    parts.push(BEYOND)
  }
  if (skipped) parts.push(`${skipped} ${skipped === 1 ? 'line was' : 'lines were'} not checked.`)
  return parts.join(' ')
}

/** What the fitted plan costs: the lines under the list of changes. */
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
 * `{ off, week, pos, dist, race }`, where `dist` is as typed. Nothing here is stored or sent.
 */
export function buildCheck({ text, unit: asked = null, dateOrder = null, beside = null, m = null, longest: typed = '', noRecent = false, edits = {} }) {
  const read = readPlan(text, { unit: asked, dateOrder, beside, m })
  const unit = read.unit
  const rows = read.rows.map((row) => {
    const edit = edits[row.id] ?? {}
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
  const skipped = rows.filter((row) => row.dist === null && !row.off).length
  const longest = noRecent ? null : parseDist(typed, OWN_LIMITS, unit)
  const placedByHand = rows.some((row) => row.edited)
  const waitsFor =
    (!text.trim() && 'text') ||
    (read.needsM && 'm') ||
    (!runs.length && (read.beside === 'total' ? 'totals' : 'runs')) ||
    (read.needsUnit && 'unit') ||
    (read.needsDateOrder && 'dates') ||
    (read.needsBeside && 'beside') ||
    (read.needsWeeks && !placedByHand && 'weeks') ||
    (longest === null && !noRecent && 'longest') ||
    null
  const result = waitsFor ? null : checkPlan({ runs, longest, unit })
  const byId = new Map((result?.runs ?? []).map((run) => [run.id, run]))
  return {
    read,
    unit,
    rows: rows.map((row) => ({ ...row, checked: byId.get(row.id) ?? null })),
    skipped,
    longest,
    waitsFor,
    result,
    headline: result ? headlineOf(result, skipped) : null,
    basis: result ? basisOf(result, { longest, skipped }) : null,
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
export function planWithChanges(check, { from = null, ran = {}, first = null, unread = [], real = null, longest = check.longest, result = check.result } = {}) {
  const { read, rows, unit } = check
  if (!result) return ''
  const placeOf = new Map(rows.filter((row) => row.at).map((row) => [row.id, row.at.join(':')]))
  // "Mon, Wed, Fri: 8 km" is one distance for three runs: the shortest of them fits all three. That lowers the guide
  // for the runs after it, so the sums are done again until nothing changes.
  const whole = from ? rows.filter((row) => row.dist !== null && !row.off) : result.runs
  let runs = whole
  for (let round = 0; round < 40; round++) {
    const { runs: checked, fit } = round ? checkPlan({ runs, longest, unit, from, ran, first, unread, real }) : result
    if (round && !fit.changes.length) break
    const least = new Map()
    for (const run of checked) {
      const place = placeOf.get(run.id)
      if (place) least.set(place, Math.min(run.fit, least.get(place) ?? Infinity))
    }
    const now = new Map(checked.map((run) => [run.id, least.get(placeOf.get(run.id)) ?? run.fit]))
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

/** A short summary in plain text, to send to a coach. The same sentences as on the page. */
export function copyText(check) {
  const { result, unit } = check
  if (!result) return ''
  return [
    'Plan check, from Stride Circle',
    '',
    check.headline,
    check.basis,
    ...list('Past the guide:', result.flags.map((run) => flagLine(run, unit))),
    ...list(result.races.some((run) => run.kind === 'race') ? 'The race:' : 'The last run:', result.races.map((run) => raceLine(run, unit))),
    ...list('Past a marathon, not judged:', result.beyond.map((run) => beyondLine(run, unit))),
    ...list('Nothing to compare with:', result.unguided.map((run) => unguidedLine(run, unit))),
    ...list('What would fit the guide:', [...result.fit.changes.map((run) => changeLine(run, unit)), ...fitWords(result)]),
    '',
    'The guide: no run more than 10% longer than the longest run of the 30 days before it.',
    GUIDE,
    NOT_CHECKED,
    WEEKLY,
  ].join('\n')
}

// An invented plan, for the button that shows what the page does. Nobody's real plan, and from no book or app.
export const EXAMPLE_LONGEST = '11'
export const EXAMPLE_PLAN = `An invented plan: 10 weeks to a half marathon
Week 1: Tue 5 km easy, Thu 6 km, Sun 12 km long
Week 2: Tue 5 km easy, Thu 6 x 400 m, Sun 13 km long
Week 3: Tue 6 km easy, Thu 7 km, Sun 14 km long
Week 4: Tue 5 km easy, Thu 40 min easy, Sun 10 km
Week 5: Tue 6 km easy, Thu 8 km, Sun 12 km
Week 6: Tue 6 km easy, Thu 8 km, Sun 16 km long
Week 7: Tue 6 km easy, Thu 8-10 km, Sun 17 km long
Week 8: Tue 6 km easy, Thu 8 km, Sun 20 km long
Week 9: Tue 5 km easy, Thu 6 km, Sun 12 km
Week 10: Tue 5 km easy, Thu rest, Sun half marathon race`
