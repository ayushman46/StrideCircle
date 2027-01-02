import { formatDay, formatKm, formatKmExact, tensOfMetres } from './format.js'
import { BUILD_MS, declaredLongest, jumpWords, recentBreak, recentJumps, WINDOW_MS } from './jumps.js'
import { askWords, clearedLately, OVERDUE, patternFrom, soreWords, unheard, whoToSee } from './pain.js'
import {
  credibleRuns, DAY_MS, DISTANCES, latestOffset, localDay, longestBetween, median, offsetOf, paceOf, positive, runId, toMs,
  wholePct,
} from './util.js'

const GUIDE_CAVEAT =
  'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently. It knows your runs, not your health.'

// The study behind the guide was of ordinary training runs. Past a marathon the longest run plus 10% is still a sum
// anybody can check, but nothing stands behind it: it is shown as a sum, and never called sensible or a limit.
export const MARATHON_KM = 42.2
export const BEYOND = 'The study behind this guide was of ordinary training runs. It says nothing about distances past a marathon.'
export const CANNOT_JUDGE = 'This guide cannot judge a run this long.'

/** How many runs an answer rests on, and out of how many when some recordings were left out, so no page counts twice. */
export function countWords(used, leftOut) {
  const all = used + leftOut
  return leftOut ? `${used} of your ${all} runs` : `${used} ${used === 1 ? 'run' : 'runs'}`
}

/**
 * The longest recent run as we show it plus 10%, in km, rounded down to 0.1. It starts from the figure on the screen
 * (whole tens of metres, rounded down), so the runner's own sum gives this limit, and it is never more than the run
 * itself would allow. Whole-number maths, so 8 km gives exactly 8.8.
 */
export function limitFrom(shownTens) {
  return Math.floor((shownTens * 11) / 100) / 10
}

const WEEK_MS = 7 * DAY_MS

/**
 * One step a week. The 10% is added to the longest run, so somebody who runs the whole limit every other day would be
 * given a longer one each time: 10, 11 and 12.1 km in six days, and then 13.3. So when the longest run has gone up in
 * the last 7 days, the limit stays where it stood before that: 10% past the longest run from before those 7 days, or
 * the longest run already done, whichever is further. Once the longest run is 7 days old the full 10% is added again.
 * This is our own caution. The study compared a run with the longest of 30 days and says nothing about how fast that may grow.
 *
 * The longest from before is looked for from 30 days before the longest run, which is what that run itself went past,
 * up to 7 days ago. That start does not move, so the limit never goes down and up again while nobody runs.
 *   - No runs there (a new runner, or one back from a break): the first run of the week is what the others are measured
 *     by. A first run alone has nothing before it, so nothing is held and the plain guide stands.
 *   - A longest run the runner typed in counts like a run on the day they gave. On its own it holds nothing either.
 *   - A race counts like any run. The day after a half marathon the limit is that half marathon and not 10% more.
 *   - A usual distance that came out a few metres longer costs nothing: 10 km and then 10.02 km still gives 11 km.
 *   - Past a marathon the figure is a sum and no limit, so there is nothing to hold.
 * Null when nothing is held, or else the limit in km as shown, and in metres before it was rounded down.
 */
function weekHold({ usable, declared, longestM, longestMs, nowMs }) {
  const weekAgo = nowMs - WEEK_MS
  const done = usable.map((r) => ({ ms: r.startMs, distanceM: r.distanceM }))
  if (declared) done.push({ ms: toMs(declared.at), distanceM: declared.distanceM })
  const before = done.filter((d) => d.ms <= weekAgo && d.ms >= longestMs - WINDOW_MS)
  const first = done.filter((d) => d.ms > weekAgo).reduce((a, b) => (a && a.ms <= b.ms ? a : b), null)
  const from = before.length ? Math.max(...before.map((d) => d.distanceM)) : (first?.distanceM ?? longestM)
  if (longestM <= from) return null
  const [longestTens, fromTens] = [tensOfMetres(longestM), tensOfMetres(from)]
  const limitKm = Math.max(Math.floor(longestTens / 10) / 10, limitFrom(fromTens))
  if (limitKm >= limitFrom(longestTens) || limitKm > MARATHON_KM) return null
  return { limitKm, allowedM: Math.max(longestTens * 10, fromTens * 11) }
}

export function planLevel(plannedM, longestM) {
  const ratio = plannedM / longestM
  if (ratio <= 1.1 + 1e-9) return 'within'
  if (ratio <= 1.3 + 1e-9) return 'over'
  return ratio <= 2 + 1e-9 ? 'far_over' : 'double'
}

export function safeDistance({ runs, profile, checkIns, nowIso, plannedKm } = {}) {
  const nowMs = toMs(nowIso)
  const { usable, leftOut } = nowMs === null ? { usable: [], leftOut: [] } : credibleRuns(runs, nowMs)
  const pattern = patternFrom({ checkIns, runs, nowMs, usable, profile })
  return safeFrom({ usable, leftOut, pattern, profile, checkIns, nowMs, plannedKm })
}

/**
 * What pain asks of today, in the same words in every state. `rest` and `short` leave no distance to aim for.
 * Null when the check-ins ask for nothing, or only for no hard efforts.
 */
function painWords(care, whom) {
  if (!care || care.stage === 'no_hard') return null
  const said = `You reported ${care.told} ${care.when}.`
  if (care.stage === 'rest') {
    return care.level === 3
      ? {
          headline: care.ask ? `Do not run yet. ${askWords(care)}` : `Do not run today. Please see ${whom} first.`,
          // Reported today: a check-in without pain counts from tomorrow, and the words promise no more than that.
          text: `${said} Do not run until ${whom} has seen it, or until it has gone and you have checked in without pain${care.tooSoon ? ', tomorrow at the earliest' : ''}.${care.overdue ? `${unheard(care)} ${OVERDUE}` : ''}`,
        }
      : soreWords(care, whom)
  }
  const seen = care.level === 3 ? ` If it has not gone, do not run, and see ${whom}.` : ''
  return { headline: null, text: `${said}${seen}` }
}

/** The same answer for callers that have already sorted the runs out. */
export function safeFrom({ usable, leftOut, pattern, profile, checkIns, nowMs, plannedKm }) {
  if (pattern.status === 'stop') return { ...NO_ANSWER, status: 'stop', headline: pattern.headline, detail: pattern.detail, rest: true }
  const offset = latestOffset(usable, profile)
  const longestRun = nowMs === null ? null : longestBetween(usable, nowMs - WINDOW_MS, nowMs)
  const declared = nowMs === null ? null : declaredLongest(profile, nowMs)
  const care = pattern.care ?? null
  const stage = care?.stage ?? 'none'
  const whom = whoToSee({ checkIns, nowMs })
  const words = painWords(care, whom)
  const resting = stage === 'rest'
  // When the answer is not to run, this is the reason, so it opens `detail`: before how any distance was worked out.
  const restText = resting ? words.text : null
  // For a headline: what was reported, without the day. The pain card and the week's tip give the day.
  const said = care ? `You reported ${care.told}` : null

  if (!longestRun && !declared) {
    const returning = usable.length > 0
    const skipped = leftOutText(leftOut, nowMs, 0)
    // Pain that still asks for short runs: there is no "today" to start on until it has gone.
    const waiting = stage === 'short'
    const lastRun = returning ? `Your last run we know of was on ${formatDay(usable[usable.length - 1].run.startAt, offset)}.` : null
    const known = returning
      ? resting || waiting
        ? `${lastRun} After a break we cannot give a fair distance.${skipped}`
        : `${lastRun} After a break we cannot give a fair distance, so begin with a short, easy run and build from there.${skipped}`
      : `We have no recent runs to work from. One number from you is enough to start.${skipped}`
    return {
      ...NO_ANSWER,
      status: returning ? 'returning' : 'needs_input',
      headline: resting
        ? words.headline
        : waiting
          ? `${said}. Start short once it has gone.`
          : returning
            ? 'Start short today: you have no runs from the last 30 days.'
            : 'Tell us your longest run from the last 30 days.',
      detail: restFirst(restText ?? (waiting && care.level === 3 ? words.text : null), known),
      caveat: returning && !resting ? 'After time off, how you feel matters more than any number here.' : null,
      rest: resting,
      wait: resting || waiting,
    }
  }

  const useDeclared = declared !== null && (!longestRun || declared.distanceM > longestRun.distanceM)
  const longestM = useDeclared ? declared.distanceM : longestRun.distanceM
  const longestAt = useDeclared ? declared.at : longestRun.run.startAt
  // A longest run the runner typed in is a plain day, with no clock to be on.
  const longestUtcOffsetMin = useDeclared ? null : offsetOf(longestRun.run.utcOffsetMin)
  // Everything a runner can check is worked out from the longest run as shown: the limit, and how a plan compares.
  const shownTens = tensOfMetres(longestM)
  const shownM = shownTens * 10
  const hold = weekHold({ usable, declared, longestM, longestMs: toMs(longestAt), nowMs })
  const limitKm = hold?.limitKm ?? limitFrom(shownTens)
  const limitText = formatKm(limitKm * 1000)
  const longestText = formatKmExact(shownM)
  const dayText = formatDay(longestAt, longestUtcOffsetMin)
  const recent = usable.filter((r) => r.startMs >= nowMs - WINDOW_MS)
  const recentCount = recent.length
  const confidence = useDeclared ? 'low' : recentCount >= 4 ? 'high' : 'medium'

  const beyond = limitKm > MARATHON_KM
  const planned = plan(plannedKm, shownM)
  // Inside 10% of the longest run, but past a limit that is held for the week.
  if (planned && hold && planned.level === 'within' && planned.km * 1000 > hold.allowedM + 1e-6) planned.level = 'over'
  // A plan no longer than a marathon is still compared with the longest run. A longer one is not judged at all.
  if (planned && beyond && planned.km > MARATHON_KM) planned.beyond = true
  // Not while pain asks for short or easy runs: then that is what the runner should read.
  const careful = stage === 'rest' || stage === 'short' || stage === 'easy'
  const raceDay = planned && !careful && !planned.beyond ? raceDayNote({ planned, usable, nowMs }) : null
  if (raceDay) planned.note = raceDay.note
  // What "short" is while pain asks for short runs: 6 tenths of the longest run, or of the usual one when that is less.
  // The plan counts the same way, so a distance it would not plan is never called short here. `shortKm` is the figure
  // in the headline, and then the drawing shows it too: the full limit beside it would say the opposite.
  const shortM = shortRunM(recent, longestM)
  const shortKm = stage === 'short' ? shortKmOf(shortM) : null
  if (planned && shortKm !== null) planned.short = planned.km * 1000 <= shortM + 1e-6
  const numbers = [
    { label: 'Longest run in the last 30 days', value: longestText },
    { label: 'Date of that run', value: dayText },
    { label: 'Added on top', value: hold ? addedText(limitKm, shownM) : '10%' },
    { label: beyond ? SUM_ROW : resting || shortKm !== null ? 'Guide once you are free of pain' : 'Guide for today', value: limitText },
  ]
  if (shortKm !== null) numbers.push({ label: 'Short for you today', value: formatKm(shortKm * 1000) })
  if (planned) {
    numbers.push({ label: 'Your plan', value: planText(planned.km) })
    numbers.push({ label: 'Compared with your longest run', value: jumpText(planned.jumpPct) })
  }
  if (raceDay) numbers.push({ label: 'Longest run in the last 16 weeks', value: raceDay.longestText })

  // Recordings we did not believe are in the list of runs all the same. Said here, so the two counts read as one.
  const counted = countWords(recentCount, leftOut.filter((r) => r.startMs >= nowMs - WINDOW_MS).length)
  const sure = {
    high: `This uses ${counted} from the last 30 days, so we are fairly sure of the starting point.`,
    medium: `This uses ${counted} from the last 30 days, so we are only moderately sure.`,
    low: 'This uses the distance you told us, not a recorded run, so take it as a rough guide.',
  }[confidence]

  const gap = recentBreak(usable, nowMs)
  // The same jump the week and the plan go by: while they say all easy, so does this.
  const jump = recentJumps({ usable, nowMs, days: 7 }).pop() ?? null
  const today = localDay(nowMs, offset)
  const ranTodayM = recent.filter((r) => localDay(r.startMs, offset) === today).reduce((sum, r) => sum + r.distanceM, 0)
  // The guide is about how far, not how soon. The day after the longest run, a full limit would read as leave to do it again.
  const longestDay = useDeclared ? null : localDay(longestRun.startMs, offset)
  const justRan = longestDay !== null && longestDay === localDay(nowMs - DAY_MS, offset)

  return {
    status: 'ok',
    headline: resting
      ? words.headline
      : headline({ limitText, limitKm, planned, stage, said, ranTodayM, gap, longestM, longestText, justRan, shortKm, beyond, held: hold !== null, jump }),
    detail: restFirst(
      restText ?? (careful && care.level === 3 ? words.text : null),
      // Under "do not run", a sentence that says "a guide, your body may respond differently" reads as leave to run. It
      // belongs to the distance, so it goes with how the distance was worked out, which the page keeps in the drawer.
      `Your longest run in the last 30 days was ${longestText} on ${dayText}. We ${hold ? 'normally ' : ''}add 10% to that. Runs more than 10% longer were linked with more overuse injuries in one large study. ${hold ? `${holdText(limitText)} ` : ''}${resting ? `${GUIDE_CAVEAT} ` : ''}${sure}${leftOutText(leftOut, nowMs, longestM)}`,
    ),
    confidence,
    sure,
    numbers,
    caveat: [
      !resting && beyond ? BEYOND : null,
      // The stop is over, and the runner should not have to wonder whether we still know of it.
      !resting && clearedLately({ checkIns, nowMs }) ? CLEARED : null,
      samePlaceText(profile, care) ??
        (resting ? null : (careText({ gap, jump, later: stage === 'no_hard' ? `${said} ${care.when}` : null }) ?? pastInjuryText(profile))),
      resting || useDeclared ? null : startingPointText(recent, longestM),
      resting ? null : GUIDE_CAVEAT,
    ].filter(Boolean).join(' ') || null,
    limitKm,
    held: hold !== null,
    beyond,
    shortKm,
    painKm: shortKm ?? (stage === 'easy' ? limitKm : null),
    longestKm: shownTens / 100,
    longestRunId: useDeclared ? null : runId(longestRun.run),
    longestAt,
    longestUtcOffsetMin,
    basis: useDeclared ? 'declared' : 'runs',
    planned,
    rest: resting,
  }
}

/** Why the limit did not go up with the longest run. Ours, and said so: the study did not look at this. */
const holdText = (limitText) =>
  `Your longest run went up in the last 7 days, so we keep the limit at ${limitText} for now: that is our own caution, not a finding of the study.`

function addedText(limitKm, shownM) {
  const addedM = Math.round(limitKm * 1000) - shownM
  return addedM > 0 ? formatKmExact(addedM) : 'Nothing for now'
}

// Past a marathon the same figure is a sum and no guide, so its row in the drawer says only what it is.
const SUM_ROW = 'Longest run plus 10%'

/** What every answer without a distance has in common. */
const NO_ANSWER = {
  confidence: 'low',
  sure: null,
  numbers: [],
  caveat: null,
  limitKm: null,
  held: false,
  beyond: false,
  shortKm: null,
  painKm: null,
  longestKm: null,
  longestRunId: null,
  longestAt: null,
  longestUtcOffsetMin: null,
  basis: 'none',
  planned: null,
}

/** The text of an answer, with the reason to rest in front when there is one. */
function restFirst(restText, text) {
  return restText ? `${restText} ${text}` : text
}

/** Names recent recordings we did not believe, when one would have set the limit. */
function leftOutText(leftOut, nowMs, longestM) {
  const skipped = leftOut.filter((r) => r.startMs >= nowMs - WINDOW_MS && r.distanceM > longestM)
  if (!skipped.length) return ''
  const { run, distanceM, isWalk, isUnsure } = skipped[skipped.length - 1]
  const more = skipped.length - 1
  const others = more ? ` and ${more} other ${more === 1 ? 'recording' : 'recordings'}` : ''
  return ` We left out your ${formatKm(distanceM)} recording from ${formatDay(run.startAt, run.utcOffsetMin)}${others}, because ${
    isUnsure ? TOO_FAST_TO_PLACE : isWalk ? 'the speed looks more like a walk' : 'the speed or length does not look like a run on foot'
  }.` + (isUnsure ? ` ${SETTLE}` : '')
}

/** Said for 3 weeks after the runner told us that a doctor cleared them. The doctor knows more than this site does. */
export const CLEARED = 'You told us a doctor has cleared you to run. If the doctor told you something different from this, go by what the doctor said.'

/** How the runner settles a recording that was held back. The same on Today, Race and Records. */
const SETTLE = 'If it was a race, open it and choose “This was a race”.'
const TOO_FAST_TO_PLACE = 'we have too few of your runs to tell whether one this fast was on foot'

/**
 * One sentence about the latest recording we could not place since `sinceMs`, for the records and the race range it
 * was kept out of, with the way to settle it. Null when there is none.
 */
export function heldBackText(leftOut, sinceMs = -Infinity) {
  const held = leftOut.filter((r) => r.isUnsure && r.startMs >= sinceMs)
  if (!held.length) return null
  const { run, distanceM } = held[held.length - 1]
  const more = held.length - 1
  const others = more ? ` and ${more} other ${more === 1 ? 'recording' : 'recordings'}` : ''
  return `We left out your ${formatKm(distanceM)} recording from ${formatDay(run.startAt, run.utcOffsetMin)}${others}: ${TOO_FAST_TO_PLACE}. ${SETTLE}`
}

/** A reason to stay well inside the limit, even though the sum allows it. */
function careText({ gap, jump, later }) {
  // Pain that asks for more than this opens the headline. `later` is pain that only keeps hard efforts away.
  if (later) return `${later}, so leave hard efforts for later.`
  if (gap && !gap.back) return `Your last recorded run was ${gap.days} days ago, so start well inside this and build back up.`
  if (gap) return `You are just back from a break of ${gap.days} days, so stay well inside this for now.`
  if (!jump) return null
  return `Your ${formatKm(jump.distanceM)} run on ${formatDay(jump.run.startAt, jump.run.utcOffsetMin)} was already a big step, so keep the next few days easy.`
}

/** When the longest run says little about what this runner is used to. The number stays, and the caveat says so. */
function startingPointText(recent, longestM) {
  const lengths = recent.map((r) => r.distanceM).sort((a, b) => b - a)
  if (lengths.length >= 4 && longestM >= lengths[1] * 2) {
    return 'That run was far longer than your others, so treat this as a ceiling and not a target.'
  }
  const pace = median(recent.map((r) => paceOf(r.run)))
  return pace !== null && pace >= 630 ? 'If many of these were walks, start running with a shorter distance than this.' : null
}

// Changes the advice, never the number: the evidence is one study, and we say how small it was.
const INJURY_STUDY = 'In one study of 224 runners, those who had been injured before were about twice as likely to be injured again'

function pastInjuryText(profile) {
  if (!Array.isArray(profile?.pastInjuries) || !profile.pastInjuries.length) return null
  return `You told us about a past injury. ${INJURY_STUDY}, so leave some room below this.`
}

/** Pain that still asks for care, in the very place of an old injury. Said whether the answer is a distance or to rest. */
function samePlaceText(profile, care) {
  if (!care?.name || !Array.isArray(profile?.pastInjuries) || !profile.pastInjuries.includes(care.area)) return null
  return `Your ${care.name} is where you told us about a past injury. ${INJURY_STUDY}, so it is worth being extra careful with it.`
}

/**
 * A plan far past the limit that is the length of a race. A race somebody trained for is not a training run, and after
 * easing off for it their last 30 days say little. So the longest run of 16 weeks is put beside it. We do not say yes.
 */
function raceDayNote({ planned, usable, nowMs }) {
  const isRace = DISTANCES.some((d) => d.distanceM >= 5000 && Math.abs((planned.km * 1000) / d.distanceM - 1) <= 0.015)
  const longest = longestBetween(usable, nowMs - BUILD_MS, nowMs)
  if (!isRace || !longest || (planned.level !== 'far_over' && planned.level !== 'double')) return null
  const longestText = formatKmExact(longest.distanceM)
  const day = formatDay(longest.run.startAt, longest.run.utcOffsetMin)
  const ratio = (planned.km * 1000) / longest.distanceM
  const compared = ratio <= 1 ? 'no longer than' : jumpWords(wholePct(ratio))
  return {
    longestText,
    note: `A race you have trained for is a different case from a training run. Your longest run in the past 16 weeks was ${longestText} on ${day}, and ${planText(planned.km)} is ${compared} that. This guide cannot tell you whether to run it.`,
  }
}

/** The plan as typed: 8.85 must not turn into 8.9, which would sit on the wrong side of the limit. */
function planText(km) {
  const exact = Math.round(km * 100) / 100
  return Number.isInteger(Math.round(exact * 100) / 10) ? formatKm(exact * 1000) : `${exact.toFixed(2)} km`
}

/** A run this short is "short" for this runner: at most 6 tenths of their longest recent run, or of their usual one. */
const SHORT_SHARE = 0.6

/** The same length as a figure to show: in km, rounded down to 0.1, and never nothing. */
export function shortKmOf(shortM) {
  return Math.max(0.1, Math.floor(shortM / 100 + 1e-6) / 10)
}

/** That length in metres. `recent` are the runs of the last 30 days. One sum, for Today and for the plan. */
export function shortRunM(recent, longestM) {
  return Math.min(longestM, median(recent.map((r) => r.distanceM)) ?? longestM) * SHORT_SHARE
}

function headline({ limitText, limitKm, planned, stage, said, ranTodayM, gap, longestM, longestText, justRan, shortKm, beyond, held, jump }) {
  // The pain comes first: a full limit in front of it reads as leave to run the whole of it.
  if (stage === 'short') {
    // The figure the plan uses for its short runs, not the limit: "well under 68.2 km" tells an ultra runner nothing.
    if (!planned) return `${said}. Keep today short and easy: ${formatKm(shortKm * 1000)} or less.`
    return planned.short
      ? `${said}. ${planText(planned.km)} is short for you, but stop if it hurts.`
      : `${said}. ${planText(planned.km)} is too far today: keep it short and easy.`
  }
  if (stage === 'easy') {
    if (!planned) return `${said}. Keep today easy, and inside ${limitText}.`
    return planned.level === 'within'
      ? `${said}. ${planText(planned.km)} is inside the limit, but keep it easy.`
      : `${said}. ${planText(planned.km)} is too far today: keep it shorter and easy.`
  }
  if (planned?.beyond) return `${planText(planned.km)} is past a marathon. ${CANNOT_JUDGE}`
  if (planned?.note) return `${planText(planned.km)} is far past today's guide of ${limitText} for a training run.`
  if (!planned) {
    if (ranTodayM > 0 && jump) return `You already ran ${formatKm(ranTodayM)} today. Keep the rest of this week easy.`
    if (ranTodayM > 0 && beyond) return `You already ran ${formatKm(ranTodayM)} today. For one whole run the 10% guide gives ${limitText}.`
    if (ranTodayM > 0) return `You already ran ${formatKm(ranTodayM)} today. For one whole run the limit is ${limitText}.`
    if (gap && !gap.back) return `Your last run was ${gap.days} days ago. Keep the first one short, and stay well under ${limitText}.`
    if (gap) return `You are just back from a break. Keep it short, and stay well under ${limitText}.`
    if (longestM < 1000) return `Start gently today. The longest recent run we know of is ${longestText}.`
    // A big step in the last 7 days: the week and the plan say all easy, and a full limit here would say the opposite.
    // The one distance in the sentence is the limit: the page colours it, and the drawing flags it.
    if (jump && beyond) return `You took a big step in the last 7 days. Keep today easy. Your longest run plus 10% is ${limitText}.`
    if (jump) return `You took a big step in the last 7 days. Keep today easy, and well inside ${limitText}.`
    if (justRan && held) return `The limit for one run is ${limitText}. It does not tell you how soon.`
    if (justRan) return `The 10% guide gives ${limitText} for one run. It does not tell you how soon.`
    if (beyond) return `Your longest run plus 10% is ${limitText}. This guide cannot say if that is safe.`
    return `Up to ${limitText} is a sensible limit today.`
  }
  const km = planText(planned.km)
  if (jump) {
    if (planned.level !== 'within') return `${km} is too far today: keep it shorter and easy.`
    if (planned.km > limitKm + 1e-9) return `${km} is right at the limit, so keep it easy.`
    return `${km} is ${beyond ? 'no more than 10% past your longest recent run' : 'inside the limit'}, but keep it easy.`
  }
  // The limit is held, so "10% past your longest run" is not what it stands for this week.
  if (planned.level === 'within' && held) {
    return planned.km > limitKm + 1e-9 ? `${km} is right at the limit for now.` : `${km} fits: it is inside the limit of ${limitText}.`
  }
  if (planned.level === 'within' && planned.km > limitKm + 1e-9) {
    return `${km} is right at the limit: no more than 10% past your longest recent run.`
  }
  if (planned.level === 'within') return `${km} fits: it is no more than 10% past your longest recent run.`
  if (planned.level === 'over') return `${km} is a bit far today. Up to ${limitText} is a sensible limit.`
  if (planned.level === 'far_over') return `${km} is a big jump today. Up to ${limitText} is a sensible limit.`
  return `${km} is more than double your longest recent run. Up to ${limitText} is a sensible limit.`
}

function jumpText(jumpPct) {
  if (jumpPct === 0) return 'the same'
  return `${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'}`
}

function plan(plannedKm, longestM) {
  const km = positive(plannedKm)
  if (km === null) return null
  return { km, jumpPct: wholePct((km * 1000) / longestM), level: planLevel(km * 1000, longestM) }
}
