import { declaredLongest, isJump, jumpBefore, WINDOW_MS } from './jumps.js'
import { credibleRuns, DAY_MS, latestOffset, list, localDay, longestBetween, num, offsetOf, runId, toMs } from './util.js'

const AREA_NAMES = {
  foot: 'foot',
  ankle: 'ankle',
  achilles: 'Achilles',
  calf: 'calf',
  shin: 'shin',
  knee: 'knee',
  it_band: 'outer thigh or knee',
  hamstring: 'back of the thigh',
  quad: 'front of the thigh',
  hip: 'hip',
  glute: 'buttock',
  groin: 'groin',
  back: 'back',
}

/**
 * Not a place that hurts. A check-in with this area says yes to "chest pain, trouble breathing or feeling faint",
 * with any pain score or none, and stops every answer about running until the runner says a doctor has cleared them.
 */
export const CHEST = 'chest'

/** Words for a body area, in lower case. */
export function areaName(area) {
  return AREA_NAMES[area] ?? null
}

/**
 * How careful the answers are after pain, from most careful to none. Every answer reads the same stage, so no two
 * of them can say different things. docs/ARCHITECTURE.md, "After pain", has the table.
 *   rest:    do not run
 *   short:   short, easy runs only, and stop if it hurts
 *   easy:    usual length, all easy, no long run and nothing fast
 *   no_hard: as usual, without hard efforts
 */
export const STAGES = ['rest', 'short', 'easy', 'no_hard', 'none']

// Days after a report of pain at which the advice moves on by one stage. For a little pain time is enough, one stage at a
// time. Sore pain, and pain to be seen, are different. The answer to them is "do not run until", and no number of days
// is what that waits for, so time alone never ends it: it stays at `rest` until a check-in without pain. That moves it
// on by one stage at once, and from then on the days count.
const STEPS = {
  3: [14, 21, 28], // made me stop, or pain that keeps coming back: see somebody
  2: [7, 14, 21], // sore
  1: [-1, 7, 14], // a little: never a reason to rest by itself
}
/** The last day without hard efforts: three weeks after a little pain, four after sore, five after pain to be seen. */
const LAST_DAY = { 1: 21, 2: 28, 3: 35 }
const LOOK_BACK_DAYS = 35
/**
 * Days after the answer at which each stage of the way back may end: short, easy, no hard efforts. The table above goes by
 * the day of the pain, which after a late answer is long over. A week each after pain to be seen, less after sore.
 */
const AFTER_ANSWER = { 2: [3, 7, 14], 3: [7, 14, 21] }
/** Days without a word about pain that keeps the runner from running after which we ask how it is. */
const ASK_DAYS = { 2: 7, 3: 14 }
const PATTERN_MS = 21 * DAY_MS

/**
 * A sore leg is a physiotherapist's work. Pain we cannot place may be anything, so a doctor is named first: whenever any
 * pain of the last 3 weeks was "somewhere else" or had no place given, and in every answer alike.
 */
export function whoToSee({ checkIns, nowMs }) {
  const unplaced = usableCheckIns(checkIns, nowMs).some((c) => c.pain >= 1 && c.ms >= nowMs - 21 * DAY_MS && !areaName(c.area))
  return unplaced ? 'a doctor or a physiotherapist' : 'a physiotherapist'
}

/** Check-ins that say yes to chest pain, trouble breathing or feeling faint, oldest first. Whatever their date. */
function chestCheckIns(checkIns) {
  return list(checkIns)
    .filter((c) => c.area === CHEST && toMs(c.at) !== null)
    .map((c) => ({ checkIn: c, ms: toMs(c.at), clearedMs: toMs(c.clearedAt) }))
    .sort((a, b) => a.ms - b.ms)
}

/**
 * A check-in that says yes to chest pain, trouble breathing or feeling faint, with any pain score or none, and
 * however long ago. Every answer that would say how to run, or why a run went as it did, says this instead.
 * Nothing ends it but the runner saying that a doctor has cleared them (`clearedAt` on that check-in): not time, a
 * later day without pain, or a clock that runs behind. Never a cause, and never a physiotherapist.
 */
export function medicalStop({ checkIns } = {}) {
  const open = chestCheckIns(checkIns).filter((c) => c.clearedMs === null)
  if (!open.length) return null
  const told = open.length === 1 ? 'You reported this in a check-in.' : `You reported this in ${open.length} check-ins.`
  return {
    headline: 'Stop running and get medical help now.',
    // The first line is what to do. It stands alone, so nobody has to read past anything else to find it.
    detail: `Call your local emergency number if you have chest pain, trouble breathing or feel faint.\n${told} This site cannot tell what it is. It gives no running advice until a doctor has said you can run again. Then tell us, and your answers come back.`,
    count: open.length,
    checkInIds: open.map((c) => c.checkIn.id).filter((id) => id != null),
    latestAt: open[open.length - 1].checkIn.at,
  }
}

/** Whether the runner said within the last 3 weeks that a doctor cleared them. Hard efforts wait that long. */
export function clearedLately({ checkIns, nowMs }) {
  return chestCheckIns(checkIns).some((c) => c.clearedMs !== null && c.clearedMs >= nowMs - 21 * DAY_MS)
}

/** Check-ins about pain in the body, with a time and a pain score, up to now, oldest first. Never the chest question. */
function usableCheckIns(checkIns, nowMs) {
  return list(checkIns)
    .filter((c) => c.area !== CHEST)
    .map((c) => ({ checkIn: c, ms: toMs(c.at), pain: num(c.pain), area: c.area ?? null, side: c.side ?? null }))
    .filter((c) => c.ms !== null && c.ms <= nowMs && c.pain !== null && c.pain >= 0)
    .sort((a, b) => a.ms - b.ms)
}

// Two copies of one run, from two watches, start within 3 minutes of each other (`mergeRuns`).
const SAME_RUN_MS = 180_000

/**
 * The time a new check-in is kept under. Now, with one exception: a check-in without pain about a run that is not the
 * runner's newest (`newest`, by start) says how that run felt, not how the body is now. It is dated at the start of
 * that run, which no check-in made after a run can be, and by that date the engine knows it (`isAboutItsRun`).
 * Decided once, when it is saved, so a run that arrives later or a shorter history changes nothing. A report of pain,
 * and a yes to chest pain, are always kept under now: they stay as strict as they were.
 */
export function checkInTime({ pain, area = null, run = null, newest = null, nowIso }) {
  const [startMs, newestMs] = [toMs(run?.startAt), toMs(newest?.startAt)]
  if (num(pain) !== 0 || area === CHEST || startMs === null || newestMs === null) return nowIso
  return newestMs - startMs > SAME_RUN_MS && startMs <= toMs(nowIso) ? new Date(startMs).toISOString() : nowIso
}

/** A check-in dated at the start of its own run: see `checkInTime`. `starts` is run id -> start in milliseconds. */
function isAboutItsRun(c, starts) {
  const startMs = c.checkIn.runId == null ? undefined : starts.get(c.checkIn.runId)
  return startMs !== undefined && Math.abs(c.ms - startMs) <= SAME_RUN_MS
}

/** 'today', 'yesterday', '9 days ago': by the days of the runner's own clock. */
function whenWords(ms, nowMs, offset) {
  const days = Math.round((Date.parse(localDay(nowMs, offset)) - Date.parse(localDay(ms, offset))) / DAY_MS)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

function sideWord(side) {
  return side === 'left' || side === 'right' ? `${side} ` : ''
}

/**
 * The stage for one report of pain: by its age, and one step on when a check-in without pain came after it, at
 * `settledMs`. Sore pain and pain to be seen go nowhere without that check-in, and after it never faster than AFTER_ANSWER: one
 * tap a month later must not turn "do not run" into an ordinary week.
 */
function stageOf({ level, ms, settledMs }, nowMs) {
  const settled = settledMs !== null
  if (level >= 2 && !settled) return 'rest'
  const ageDays = (nowMs - ms) / DAY_MS
  const byTime = STEPS[level].filter((day) => ageDays > day).length
  // A little pain that a later check-in says has gone needs no easy week: only the hard efforts wait.
  let index = settled ? (level === 1 ? 3 : byTime + 1) : byTime
  const answerDays = (nowMs - settledMs) / DAY_MS
  if (level >= 2) index = Math.min(index, 1 + AFTER_ANSWER[level].filter((day) => answerDays > day).length)
  if (index < 3) return STAGES[index]
  if (level >= 2 && answerDays <= AFTER_ANSWER[level][2]) return 'no_hard'
  return ageDays <= LAST_DAY[level] ? 'no_hard' : 'none'
}

/**
 * What the check-ins ask for now: the most careful stage any report of pain still calls for, and
 * that report. A little pain is over within 3 weeks; any more counts however old it is, until a check-in without
 * pain. `level` is 1 a little, 2 sore, 3 see somebody: pain that made the runner stop (`rank` 3), the same
 * place, or no place given, on 3 or more days within 3 weeks (`rank` 2), or sore on a later day than a lower report
 * within 3 weeks (`rank` 1).
 * Null when nothing asks for care.
 */
export function careFor({ checkIns, runs, nowMs, offset = 0 }) {
  if (nowMs === null) return null
  const all = usableCheckIns(checkIns, nowMs)
  const painful = all.filter((c) => c.pain >= 1)
  if (!painful.length) return null
  // A check-in without pain that is about an older run says how that run felt. It settles nothing.
  const starts = new Map(list(runs).map((run) => [runId(run), toMs(run.startAt)]).filter(([id, ms]) => id !== null && ms !== null))
  const free = all.filter((c) => c.pain === 0 && !isAboutItsRun(c, starts))
  const dayOf = (ms) => localDay(ms, offset)
  // Pain that made the runner stop, or that should be seen, is not over the same day: only a check-in without pain
  // from the next day on, by the runner's own clock, counts. For sore and a little, any later one does.
  const settledAt = (c, level) => free.find((f) => f.ms > c.ms && (level < 3 || dayOf(f.ms) > dayOf(c.ms)))?.ms ?? null

  const groups = new Map()
  for (const c of painful) {
    if (!groups.has(c.area)) groups.set(c.area, [])
    groups.get(c.area).push(c)
  }
  const reports = []
  for (const [area, items] of groups) {
    const last = items[items.length - 1]
    // The pattern is judged at every report, from the 3 weeks up to it, and never again later. So it does not come apart
    // as its first day ages, and one more report of pain cannot take an earlier one back: only an answer without pain can.
    const days = items.map((c) => dayOf(c.ms))
    items.forEach((c, at) => {
      const worstByDay = new Map()
      let lowestBefore = Infinity
      for (let i = at; i >= 0 && items[i].ms >= c.ms - PATTERN_MS; i--) {
        worstByDay.set(days[i], Math.max(worstByDay.get(days[i]) ?? 0, items[i].pain))
        if (days[i] !== days[at]) lowestBefore = Math.min(lowestBefore, items[i].pain)
      }
      const daily = [...worstByDay.values()] // newest day first
      // Without a body area we cannot say that it is another pain each time, so it counts as one that keeps coming back.
      const repeated = daily.length >= 3
      // Any lower report of an earlier day counts, also one with a worse report later that same day. Going by the worst
      // of each day, one more report of pain would hide the rise, and give a longer run than silence.
      const rising = area !== null && daily[0] >= 2 && lowestBefore < daily[0]
      const rank = c.pain >= 3 ? 3 : repeated ? 2 : rising ? 1 : 0
      const level = rank > 0 ? 3 : c.pain
      const report = { area, ms: c.ms, lastMs: last.ms, pain: c.pain, level, rank, count: daily.length, settledMs: settledAt(c, level), worseNow: daily[0] > Math.min(...daily) }
      reports.push({ ...report, stage: stageOf(report, nowMs) })
    })
  }
  reports.sort(
    (a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || b.level - a.level || b.rank - a.rank || b.count - a.count || b.ms - a.ms,
  )
  const [first] = reports
  if (first.stage === 'none') return null
  // Of several reports of one pain that say the same, the newest is the one to name.
  const same = (r) => ['area', 'stage', 'level', 'rank'].every((key) => r[key] === first[key])
  const lead = reports.filter(same).reduce((a, b) => (b.ms > a.ms ? b : a))
  // Whichever pain is named: while one to be seen is from today, a check-in without pain counts from tomorrow.
  const ofToday = reports.filter((r) => r.level === 3 && r.settledMs === null && dayOf(r.ms) === dayOf(nowMs))
  const tooSoon = ofToday.length > 0
  const name = areaName(lead.area)
  // The sides named in the last 5 weeks, or since this report when it is older.
  const sidesFrom = Math.min(lead.ms, nowMs - LOOK_BACK_DAYS * DAY_MS)
  const sides = new Set(groups.get(lead.area).filter((c) => c.ms >= sidesFrom).map((c) => c.side).filter(Boolean))
  const side = sides.size > 1 ? 'both' : ([...sides][0] ?? null)
  // Pain that keeps the runner from running, a week or two on, without a check-in that says it has gone. We ask how it
  // is, unless the runner told us within those days that it still hurts.
  const askMs = (ASK_DAYS[lead.level] ?? Infinity) * DAY_MS
  const overdue = lead.stage === 'rest' && nowMs - lead.ms > askMs
  return {
    ...lead,
    name,
    side,
    overdue,
    ask: overdue && !tooSoon && nowMs - lead.lastMs > askMs,
    // "knee pain", "left calf pain", or "pain" when we were not told where.
    where: name ? `${sideWord(side)}${name} pain` : 'pain',
    // As the runner said it: "a little knee pain" for the lowest score.
    told: `${lead.pain === 1 ? 'a little ' : ''}${name ? `${sideWord(side)}${name} pain` : 'pain'}`,
    when: whenWords(lead.ms, nowMs, offset),
    // For pain to be seen that was reported today: a check-in without pain counts from tomorrow, and `freeToday` says
    // that one was made today already, which changed nothing.
    tooSoon,
    freeToday: tooSoon && free.some((f) => f.ms > Math.max(...ofToday.map((r) => r.ms))),
  }
}

/** `profile` is read for one thing: a longest run the runner typed in, which counts as a run to start from. */
export function painPattern({ checkIns, runs, nowIso, profile } = {}) {
  const nowMs = toMs(nowIso)
  return patternFrom({ checkIns, runs, nowMs, usable: nowMs === null ? [] : credibleRuns(runs, nowMs).usable, profile })
}

/**
 * Added to "you reported ..." when that was a week or two ago: why the answer has not changed with the days. "Since that
 * day", because a check-in without pain on the very day is one they did make, and too soon to count.
 */
export const unheard = (care) => (care.overdue ? ' You have not told us since that day that it has gone.' : '')
/** For somebody who was seen in the meantime. What they were told counts for more than anything here. */
export const OVERDUE = 'If somebody has seen it already, go by what they told you.'
/** The question that stands in place of an answer: "First tell us how your left knee is now." */
export const askWords = (care) => `First tell us how ${care.name ? `your ${sideWord(care.side)}${care.name}` : 'that pain'} is now.`

/** What sore pain asks for while it lasts, word for word the same on Today and in the week. */
export const soreWords = (care, whom) => ({
  headline: care.ask ? `Do not run yet. ${askWords(care)}` : 'Do not run until it has settled.',
  text: `You reported ${care.told} ${care.when}. Do not run until it has settled. Then check in without pain. If it ${
    care.overdue ? 'still hurts' : 'keeps coming back'
  }, see ${whom}.${care.overdue ? `${unheard(care)} ${OVERDUE}` : ''}`,
})

/** When a check-in without pain will count, for pain that should be seen: in the same words in every answer. */
export function freeWords(care) {
  if (care.freeToday) {
    return 'You checked in without pain today. After pain like this, the same day is too soon to count, so do not run today. If it has gone tomorrow, check in without pain again.'
  }
  return care.tooSoon ? 'If it has gone tomorrow, check in without pain.' : 'If the pain has gone, check in without pain.'
}

/** The same answer for callers that have already sorted the runs out. `care` is what every other answer goes by. */
/** `runs` are all the runner's runs, believed or not: a check-in can be about any of them. */
export function patternFrom({ checkIns, runs, nowMs, usable, profile }) {
  const stop = medicalStop({ checkIns })
  if (stop) return { status: 'stop', area: CHEST, side: null, runsBefore: [], care: null, ...stop }
  const care = careFor({ checkIns, runs, nowMs, offset: latestOffset(usable, profile) })
  if (!care) {
    return {
      status: 'none',
      area: null,
      side: null,
      count: 0,
      headline: 'No pain pattern in your check-ins.',
      detail: 'You have not reported pain in the last 3 weeks. Keep checking in after runs so a pattern shows early.',
      runsBefore: [],
      care: null,
    }
  }

  const { name, where, told, when, stage } = care
  const whom = whoToSee({ checkIns, nowMs })
  const sameArea = usableCheckIns(checkIns, nowMs).filter((c) => c.pain >= 1 && c.area === care.area)
  // After 5 weeks without a word about this place, which runs came before it is old news.
  const isRecent = sameArea[sameArea.length - 1].ms >= nowMs - LOOK_BACK_DAYS * DAY_MS
  const runsBefore = isRecent ? findRunsBefore(sameArea, usable) : []
  const status = care.level === 3 && stage === 'rest' ? 'see_physio' : 'watch'

  let headline
  let detail
  if (status === 'see_physio') {
    headline = care.ask
      ? `How is ${name ? `your ${sideWord(care.side)}${name}` : 'that pain'} now?`
      : `Please see ${whom} about your ${where}.`
    const days = `${care.count} ${care.count === 1 ? 'day' : 'days'}`
    const why = {
      3: `You reported pain that made you stop a run ${when}.`,
      2: `You reported ${care.area ? 'it' : 'pain'} on ${days} within 3 weeks${care.overdue ? `, the last time ${when}` : ''}.`,
      1: `You reported it on ${days} within 3 weeks, and it ${care.worseNow ? 'was worse the last time' : 'got worse'}${care.overdue ? `, ${when}` : ''}.`,
    }[care.rank]
    const seenBy = care.ask ? `If it still hurts, please see ${whom}.` : 'That is worth having checked in person.'
    detail = `${why}${unheard(care)} ${seenBy} This site cannot tell you what is causing it. ${care.overdue ? `${OVERDUE} ` : ''}Until then, do not run. ${freeWords(care)}`
  } else {
    headline = care.ask ? `How is ${name ? `your ${sideWord(care.side)}${name}` : 'that pain'} now?` : name ? `Keep an eye on your ${sideWord(care.side)}${name}.` : 'Keep an eye on that pain.'
    // With no run in 30 days there is no "short" to keep to: Today, the week and the plan all say to wait, so this does too.
    const waiting = stage === 'short' && !longestBetween(usable, nowMs - WINDOW_MS, nowMs) && !declaredLongest(profile, nowMs)
    const next = {
      rest: 'Do not run until it has settled. Then check in without pain.',
      short: waiting
        ? 'Wait until it has gone. Then start with short, easy runs, and check in after each one.'
        : 'Keep runs short and easy, and stop if it hurts. Check in after each one.',
      easy: 'Keep runs easy for now, and check in after each one.',
      no_hard: 'Leave hard efforts for later, and check in after each run.',
    }[stage]
    const seen =
      care.level === 3 ? ` If it has not gone, do not run, and see ${whom}.` : care.overdue ? ` If it still hurts, see ${whom}. ${OVERDUE}` : ''
    detail = `You reported ${told} ${when}.${unheard(care)} ${next}${seen}`
  }
  if (runsBefore.some((r) => isJump(r.distanceM, r.longestBeforeM))) {
    detail += ' A longer run than usual came shortly before it started. That does not prove it was the cause.'
  }
  return { status, area: care.area, side: care.side, count: care.count, headline, detail, runsBefore, care }
}

/** Runs in the 7 days up to the first check-in of this spell of pain. A gap of 21 days starts a new spell. */
function findRunsBefore(sameArea, usable) {
  if (!sameArea.length) return []
  let first = sameArea.length - 1
  while (first > 0 && sameArea[first].ms - sameArea[first - 1].ms <= 21 * DAY_MS) first--
  const startMs = sameArea[first].ms
  return usable
    .filter((r) => r.startMs <= startMs && r.startMs >= startMs - 7 * DAY_MS)
    .map((r) => ({
      runId: runId(r.run),
      startAt: r.run.startAt,
      utcOffsetMin: offsetOf(r.run.utcOffsetMin),
      distanceM: r.distanceM,
      ...jumpBefore(usable, r),
    }))
}
