// A plan as a link. The link holds the plan itself, after the "#", and a browser never sends that part of an address
// to a server. Only what was read goes in: the weeks, the days or dates, the distances and the races. The pasted text
// does not, because a chat holds names and phone numbers, and neither does anything about the runner.
//
//   /plan-check#plan=1k w1 b5 d6 g12 w2 b5 g13.5 w3 g21.1r x2 z      (without the spaces)
//
// 1 is the version, k or m the unit. w1 is week 1, a to g are its days from Monday on and h is a run with no day, then
// its distance, and r for a race. Of the last run it also says whether the plan calls it training: l for a long run, t for
// another. x2: two lines could not be checked and are not in here. z is the end, so a link that was cut off is refused. A plan with dates has the day of
// its first run after the unit (s20270104, or s0104 when no year is written), and then a to g count from that day;
// e instead of s: its dates are the last days of weeks. A plan without dates may have the day its week 1 begins there instead
// (b20270104, or b0104a: no year is written, and that day is a Monday). No compression: the plan is small, and there is
// nothing to unpack that could grow. Letters, digits and points only, which no chat app turns into bold.
import { placeRuns } from '../../shared/engine/plan-check.js'
import { DAY_NAMES } from '../../shared/engine/plan-read.js'
import { buildCheck } from './plancheck.js'

const PATH = '/plan-check'
const MARK = '#plan='
/** The longest link we make or open. Longer ones are cut by some apps on the way. */
export const MAX_LINK = 2000
const NO_DAY = 7
const DAY_MS = 86_400_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WHOLE = /^1([km])(?:([se])(\d{4})?(\d\d)(\d\d)|b(\d{4})?(\d\d)(\d\d)([a-g])?)?((?:w\d{1,2}(?:[a-h]\d{1,3}(?:\.\d{1,3})?[rlt]?)+)+)(?:x([1-9]\d{0,3}))?z$/

export const SHARE_TEXT = 'Our training plan. Open it and type your longest run of the past 30 days. You see which run is a big jump for you. No account.'

// For a plan that names no year. Its days are counted, and no year is written.
const SOME_YEAR = 2027
const dayOf = ({ week, pos }) => (week - 1) * 7 + pos

const two = (number) => String(number).padStart(2, '0')

/** The day week 1 begins, when the plan says it in words. A date beside a week may be its last day, so that one stays out. */
function beginOf({ starts }) {
  if (!starts || starts.week !== 1 || starts.is) return null
  // With a year the weekday is known.
  return { y: starts.y, m: starts.m, d: starts.d, dow: starts.y === null ? (starts.dow ?? null) : null }
}

/** The same from a day that the sender gave, '2027-01-04', for the day week 1 begins. */
function beginOn(day) {
  const [y, m, d] = (day ?? '').split('-').map(Number)
  return d ? { y, m, d, dow: null } : null
}

/** Whether the one who opens the link could not know which week it is: the plan has no dates and no first day. */
export const needsDay = (check) => !beginOf(check.read) && !check.rows.some((row) => row.dist !== null && !row.off && row.when)

/** The last run of the plan, when its words say that it is training. The check must not take it for the race (`checkPlan`). */
function trainingEnd(list) {
  const last = placeRuns(list).at(-1)
  return last?.training && !last.race ? last : null
}

/**
 * What a link holds of a plan: `{ unit, start, begin, runs, left }`. `start` is the first day of a plan with dates, `begin` the day
 * that week 1 begins by the words of a plan without. `left` is how many lines could not be checked. Null when a link
 * cannot hold it: some runs have a date and others have none, or the plan does not begin with a run that could be read.
 */
function planOf({ rows, unit, read, skipped }, begin = null) {
  const list = rows.filter((row) => row.dist !== null && !row.off)
  const dated = list.filter((row) => row.when)
  if (!list.length || (dated.length && dated.length < list.length)) return null
  const end = trainingEnd(list)
  const runs = list.map((row) => ({
    week: row.week, pos: row.pos ?? null, dist: row.dist, race: row.race,
    training: row.id === end?.id ? (/(?<!\p{L})(?:long|lr|lsd)/iu.test(row.text) ? 'long' : 'steady') : null,
  })).sort((a, b) => a.week - b.week)
  if (!dated.length) return { unit, start: null, begin: beginOf(read) ?? beginOn(begin), runs, left: skipped }
  // Its days are counted from the first run, here and where the link is opened.
  if (dayOf(runs[0]) !== 0) return null
  const [day, month] = dated[0].when.split(' ')
  const ends = !read.starts
  // The line "Week ending" is in the text of the link as well, and is not checked there either.
  return { unit, start: { ends, y: read.starts?.y ?? null, m: MONTHS.indexOf(month) + 1, d: Number(day) }, runs, left: Math.max(0, skipped - (ends ? 1 : 0)) }
}

function pack({ unit, start, begin, runs, left }) {
  let out = `1${unit[0]}`
  if (begin) out += `b${begin.y ?? ''}${two(begin.m)}${two(begin.d)}${begin.dow === null ? '' : 'abcdefg'[begin.dow]}`
  if (start) out += `${start.ends ? 'e' : 's'}${start.y ?? ''}${two(start.m)}${two(start.d)}`
  let week = null
  for (const run of runs) {
    if (run.week !== week) out += `w${run.week}`
    week = run.week
    out += `${'abcdefgh'[run.pos ?? NO_DAY]}${run.dist}${run.race ? 'r' : run.training === 'long' ? 'l' : run.training ? 't' : ''}`
  }
  return `${out}${left ? `x${left}` : ''}z`
}

function unpack(data) {
  const [, unit, kind, y, m, d, by, bm, bd, dow, weeks, left] = WHOLE.exec(data) ?? []
  if (!unit) return null
  const runs = []
  let week = null
  for (const [, next, day, dist, kind] of weeks.matchAll(/w(\d+)|([a-h])([\d.]+)([rlt]?)/g)) {
    if (next) week = Number(next)
    else runs.push({ week, pos: day === 'h' ? null : 'abcdefg'.indexOf(day), dist: Number(dist), race: kind === 'r', training: { l: 'long', t: 'steady' }[kind] ?? null })
  }
  return { unit: unit === 'k' ? 'km' : 'mi', start: kind ? { ends: kind === 'e', y: y ? Number(y) : null, m: Number(m), d: Number(d) } : null, begin: bm ? { y: by ? Number(by) : null, m: Number(bm), d: Number(bd), dow: dow ? 'abcdefg'.indexOf(dow) : null } : null, runs, left: Number(left ?? 0) }
}

/** The plan in plain words, one line for each week, or for each date, and now and then for each run. Plan check must read it as the same runs. */
function write({ unit, start, begin, runs }) {
  const said = (run, name = '') => `${run.training ? `${run.training} run ` : name}${run.dist} ${unit}${run.race ? ' race' : ''}`
  if (start) {
    const first = Date.UTC(start.y ?? SOME_YEAR, start.m - 1, start.d)
    const lines = runs.map((run) => {
      const day = new Date(first + dayOf(run) * DAY_MS)
      const date = start.y ? day.toISOString().slice(0, 10) : `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`
      return `${date}${start.ends ? ',' : ': '}${said(run)}`
    })
    return [...(start.ends ? ['Week ending,Distance'] : []), ...lines].join('\n')
  }
  const weeks = new Map()
  for (const run of runs) weeks.set(run.week, [...(weeks.get(run.week) ?? []), run])
  const first = begin ? [`Plan starts ${begin.dow === null ? '' : `${DAY_NAMES[begin.dow]} `}${begin.d} ${MONTHS[begin.m - 1]}${begin.y ? ` ${begin.y}` : ''}`] : []
  return [...first, ...[...weeks].map(([week, list]) => {
    // A run with no day beside runs with one would be taken for a second run of the day before it. So each gets a line.
    const isMixed = list.some((run) => run.pos === null) && list.some((run) => run.pos !== null)
    // A distance alone beside a week could be its total. "Run" says that it is not, and says nothing about the kind of run.
    const name = isMixed || list.length === 1 ? 'run ' : ''
    const lines = list.map((run) => (run.pos === null ? said(run, name) : `${DAY_NAMES[run.pos].slice(0, 3)} ${said(run)}`))
    return isMixed ? [`Week ${week}`, ...lines].join('\n') : `Week ${week}: ${lines.join(', ')}`
  })].join('\n')
}

/** All that the answer is made from, whatever the longest run is: each run with its place, and how many lines were not checked. */
function basisFor({ rows, unit, skipped }) {
  const list = rows.filter((row) => row.dist !== null && !row.off)
  const end = trainingEnd(list)
  return [`${unit} ${skipped}`, ...placeRuns(list).map((run) => `${run.week} ${run.pos} ${run.day} ${run.when}: ${run.dist} ${run.race} ${run.id === end?.id}`)].join('\n')
}

/** The plan of a link, `{ text, left, check }`. Null when Plan check does not read that text as the very same link. */
function open(data) {
  const plan = unpack(data)
  if (!plan || (plan.start && plan.runs.some((run) => run.pos === null))) return null
  const { left } = plan
  const text = write(plan)
  const check = buildCheck({ text, left })
  // "Week ending" is the one line here that is no run.
  if (check.waitsFor !== 'longest' || check.read.cut || check.skipped !== left + (plan.start?.ends ? 1 : 0)) return null
  const again = planOf(check)
  return again && pack(again) === data ? { text, left, check } : null
}

/** A plan can be passed on before the sender has typed a longest run. */
export const canLink = (check) => Boolean(check.result) || ['longest', 'when'].includes(check.waitsFor)

/**
 * The link of the plan on the page: `{ url, left }`, where `left` is how many lines it leaves out, or `{ problem }` with
 * a sentence. Null while there is no plan, or a question about it is open. The link is opened here first: it is given
 * only when everything the answer is made from is the same there, so that the same longest run gets the same answer.
 * `begin` is the day week 1 begins, '2027-01-04', when the sender gave it and the plan does not.
 */
export function linkOf(check, origin, begin = null) {
  if (!canLink(check)) return null
  const plan = planOf(check, begin)
  const data = plan && pack(plan)
  const url = `${origin}${PATH}${MARK}${data}`
  if (check.read.cut || url.length > MAX_LINK) return { problem: 'This plan is too long for a link. Copy its text and send that instead.' }
  const opened = data && open(data)
  if (!opened || basisFor(opened.check) !== basisFor(check)) return { problem: 'We could not put this plan in a link without changing it. Copy its text and send that instead.' }
  return { url, left: plan.left }
}

export const planInAddress = (hash) => hash.startsWith(MARK)

/** What an address holds: null for none, `{ hash, text, left, weeks, runs }` for a plan, or `{ damaged: true }`. */
export function planInLink(hash) {
  if (!planInAddress(hash)) return null
  const opened = hash.length <= MAX_LINK ? open(hash.slice(MARK.length)) : null
  if (!opened) return { damaged: true }
  const weeks = opened.check.rows.filter((row) => row.dist !== null).map((row) => row.week)
  return { hash, text: opened.text, left: opened.left, weeks: Math.max(...weeks) - Math.min(...weeks) + 1, runs: weeks.length }
}
