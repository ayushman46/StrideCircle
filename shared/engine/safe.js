import { formatDay, formatKm, formatKmExact, tensOfMetres } from './format.js'
import { BUILD_MS, jumpWords, recentBreak, recentJumps, WINDOW_MS } from './jumps.js'
import { areaName, patternFrom, recentPain, whoToSee } from './pain.js'
import {
  credibleRuns, DAY_MS, DISTANCES, latestOffset, localDay, longestBetween, median, offsetOf, paceOf, positive, runId, toMs,
  wholePct,
} from './util.js'

const GUIDE_CAVEAT =
  'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently.'

/**
 * The longest recent run as we show it plus 10%, in km, rounded down to 0.1. It starts from the figure on the screen
 * (whole tens of metres, rounded down), so the runner's own sum gives this limit, and it is never more than the run
 * itself would allow. Whole-number maths, so 8 km gives exactly 8.8.
 */
function limitFrom(shownTens) {
  return Math.floor((shownTens * 11) / 100) / 10
}

function planLevel(plannedM, longestM) {
  const ratio = plannedM / longestM
  if (ratio <= 1.1 + 1e-9) return 'within'
  if (ratio <= 1.3 + 1e-9) return 'over'
  return ratio <= 2 + 1e-9 ? 'far_over' : 'double'
}

export function safeDistance({ runs, profile, checkIns, nowIso, plannedKm } = {}) {
  const nowMs = toMs(nowIso)
  const { usable, leftOut } = nowMs === null ? { usable: [], leftOut: [] } : credibleRuns(runs, nowMs)
  const pattern = patternFrom({ checkIns, nowMs, usable })
  return safeFrom({ usable, leftOut, pattern, profile, checkIns, nowMs, plannedKm })
}

/** The same answer for callers that have already sorted the runs out. */
export function safeFrom({ usable, leftOut, pattern, profile, checkIns, nowMs, plannedKm }) {
  if (pattern.status === 'stop') return { ...NO_ANSWER, status: 'stop', headline: pattern.headline, detail: pattern.detail, rest: true }
  const offset = latestOffset(usable)
  const longestRun = nowMs === null ? null : longestBetween(usable, nowMs - WINDOW_MS, nowMs)
  const declared = nowMs === null ? null : declaredLongest(profile, nowMs)
  const pain = recentPain({ checkIns, nowMs, days: 7 })
  const whom = whoToSee({ checkIns, nowMs })

  const needsPhysio = pattern.status === 'see_physio'
  // When the answer is to rest, this is the reason, so it opens `detail`: before how any distance was worked out.
  const restText =
    pain.max >= 2
      ? `You reported pain in the last 7 days. Rest until it settles. If it keeps coming back, see ${whom}.`
      : needsPhysio
        ? `Please see ${whom} first. Until then, rest or keep any run short and easy.`
        : null
  // A niggle the latest check-in has not cleared. Sore or worse is a reason to rest, and is told above.
  const niggle = !restText && pain.active ? `You reported a ${areaName(pain.area) ? `${areaName(pain.area)} ` : ''}niggle` : null

  if (!longestRun && !declared) {
    const returning = usable.length > 0
    const skipped = leftOutText(leftOut, nowMs, 0)
    const known = returning
      ? `Your last run we know of was on ${formatDay(usable[usable.length - 1].run.startAt, offset)}. After a break we cannot give a fair distance, so begin with a short, easy run and build from there.${skipped}`
      : `We have no recent runs to work from. One number from you is enough to start.${skipped}`
    return {
      ...NO_ANSWER,
      status: returning ? 'returning' : 'needs_input',
      headline: returning
        ? restText
          ? 'Rest today, and start short once the pain has gone.'
          : 'Start short today: you have no runs from the last 30 days.'
        : 'Tell us your longest run from the last 30 days.',
      detail: restFirst(restText, known),
      caveat: returning && !restText ? 'After time off, how you feel matters more than any number here.' : null,
      rest: restText !== null,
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
  const limitKm = limitFrom(shownTens)
  const limitText = formatKm(limitKm * 1000)
  const longestText = formatKmExact(shownM)
  const dayText = formatDay(longestAt, longestUtcOffsetMin)
  const recent = usable.filter((r) => r.startMs >= nowMs - WINDOW_MS)
  const recentCount = recent.length
  const confidence = useDeclared ? 'low' : recentCount >= 4 ? 'high' : 'medium'

  const planned = plan(plannedKm, shownM)
  // Not with pain in the last two weeks: then the caution below is what the runner should read.
  const sore = recentPain({ checkIns, nowMs, days: 14 }).active
  const raceDay = planned && !restText && !sore ? raceDayNote({ planned, usable, nowMs }) : null
  if (raceDay) planned.note = raceDay.note
  const numbers = [
    { label: 'Longest run in the last 30 days', value: longestText },
    { label: 'Date of that run', value: dayText },
    { label: 'Added on top', value: '10%' },
    { label: restText ? 'Guide once you are free of pain' : 'Guide for today', value: limitText },
  ]
  if (planned) {
    numbers.push({ label: 'Your plan', value: planText(planned.km) })
    numbers.push({ label: 'Compared with your longest run', value: jumpText(planned.jumpPct) })
  }
  if (raceDay) numbers.push({ label: 'Longest run in the last 16 weeks', value: raceDay.longestText })

  const sure = {
    high: `This uses ${recentCount} runs from the last 30 days, so we are fairly sure of the starting point.`,
    medium: `This uses ${recentCount} ${recentCount === 1 ? 'run' : 'runs'} from the last 30 days, so we are only moderately sure.`,
    low: 'This uses the distance you told us, not a recorded run, so take it as a rough guide.',
  }[confidence]

  const gap = recentBreak(usable, nowMs)
  const today = localDay(nowMs, offset)
  const ranTodayM = recent.filter((r) => localDay(r.startMs, offset) === today).reduce((sum, r) => sum + r.distanceM, 0)

  return {
    status: 'ok',
    headline: headline({ limitText, limitKm, planned, painful: restText !== null, niggle, ranTodayM, gap, longestM, longestText }),
    detail: restFirst(
      restText,
      `Your longest run in the last 30 days was ${longestText} on ${dayText}. We add 10% to that. A bigger jump was linked with more injuries in one large study. ${sure}${leftOutText(leftOut, nowMs, longestM)}`,
    ),
    confidence,
    sure,
    numbers,
    caveat: [
      samePlaceText(profile, checkIns, nowMs) ?? (restText ? null : (careText({ gap, usable, nowMs, sore: sore && !niggle }) ?? pastInjuryText(profile))),
      restText || useDeclared ? null : startingPointText(recent, longestM),
      GUIDE_CAVEAT,
    ].filter(Boolean).join(' '),
    limitKm,
    longestKm: shownTens / 100,
    longestRunId: useDeclared ? null : runId(longestRun.run),
    longestAt,
    longestUtcOffsetMin,
    basis: useDeclared ? 'declared' : 'runs',
    planned,
    rest: restText !== null,
  }
}

/** What every answer without a distance has in common. */
const NO_ANSWER = {
  confidence: 'low',
  sure: null,
  numbers: [],
  caveat: null,
  limitKm: null,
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
  }.`
}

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
  return `We left out your ${formatKm(distanceM)} recording from ${formatDay(run.startAt, run.utcOffsetMin)}${others}: ${TOO_FAST_TO_PLACE}. If it was a race, open it and choose “This was a race”.`
}

/** A reason to stay well inside the limit, even though the sum allows it. */
function careText({ gap, usable, nowMs, sore }) {
  // A niggle that is still there opens the headline, so `sore` is only pain that is not said there.
  if (sore) return 'You reported a sore spot in the last 14 days, so stay well inside this and keep it easy.'
  if (gap && !gap.back) return `Your last recorded run was ${gap.days} days ago, so start well inside this and build back up.`
  if (gap) return `You are just back from a break of ${gap.days} days, so stay well inside this for now.`
  const jump = recentJumps({ usable, nowMs, days: 7 }).pop()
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

/** Pain in the last two weeks in the very place of an old injury. Said whether the answer is a distance or to rest. */
function samePlaceText(profile, checkIns, nowMs) {
  const { max, area } = recentPain({ checkIns, nowMs, days: 14 })
  const name = areaName(area)
  if (!max || !name || !Array.isArray(profile?.pastInjuries) || !profile.pastInjuries.includes(area)) return null
  return `Your ${name} is where you told us about a past injury. ${INJURY_STUDY}, so it is worth being extra careful with it.`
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

function headline({ limitText, limitKm, planned, painful, niggle, ranTodayM, gap, longestM, longestText }) {
  if (painful) return 'Rest today, or keep any run short and easy.'
  // The niggle comes first: a full limit in front of it reads as leave to run the whole of it.
  if (niggle && !planned) return `${niggle}. Keep today short and easy, well under ${limitText}.`
  if (niggle && planned.level === 'within') {
    return `${niggle}. ${planText(planned.km)} is within the usual limit, but keep it easy and stop if it hurts.`
  }
  if (niggle) return `${niggle}, and ${planText(planned.km)} is past the limit of ${limitText}. Keep today short and easy.`
  if (planned?.note) return `${planText(planned.km)} is far past today's guide of ${limitText} for a training run.`
  if (!planned) {
    if (ranTodayM > 0) return `You already ran ${formatKm(ranTodayM)} today. For one whole run the limit is ${limitText}.`
    if (gap && !gap.back) return `Your last run was ${gap.days} days ago. Keep the first one short, and stay well under ${limitText}.`
    if (gap) return `You are just back from a break. Keep it short, and stay well under ${limitText}.`
    if (longestM < 1000) return `Start gently today. The longest recent run we know of is ${longestText}.`
    return `Up to ${limitText} is a sensible limit today.`
  }
  const km = planText(planned.km)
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

/** What the runner told us, while it is still less than 30 days old. */
function declaredLongest(profile, nowMs) {
  const km = positive(profile?.declaredLongestKm)
  const atMs = toMs(profile?.declaredLongestAt)
  if (km === null || atMs === null) return null
  // A plain date can look a few hours ahead of UTC for runners in the east.
  if (atMs < nowMs - WINDOW_MS || atMs > nowMs + DAY_MS) return null
  return { distanceM: km * 1000, at: profile.declaredLongestAt }
}
