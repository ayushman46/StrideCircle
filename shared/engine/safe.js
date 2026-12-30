import { formatDay, formatKm } from './format.js'
import { WINDOW_MS } from './jumps.js'
import { recentPain } from './pain.js'
import { DAY_MS, latestOffset, longestBetween, positive, round1, runId, toMs, usableRuns } from './util.js'

const GUIDE_CAVEAT =
  'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently.'

/** Longest recent run plus 10%, in km, rounded down to 0.1. Whole-number maths, so 8 km gives exactly 8.8. */
function limitFrom(distanceM) {
  return Math.floor((Math.round(distanceM * 10) * 11) / 10000) / 10
}

function planLevel(plannedM, longestM) {
  const ratio = plannedM / longestM
  if (ratio <= 1.1 + 1e-9) return 'within'
  if (ratio <= 1.3 + 1e-9) return 'over'
  return ratio <= 2 + 1e-9 ? 'far_over' : 'double'
}

export function safeDistance({ runs, profile, checkIns, nowIso, plannedKm } = {}) {
  const nowMs = toMs(nowIso)
  const usable = nowMs === null ? [] : usableRuns(runs, nowMs)
  const offset = latestOffset(usable)
  const longestRun = nowMs === null ? null : longestBetween(usable, nowMs - WINDOW_MS, nowMs)
  const declared = nowMs === null ? null : declaredLongest(profile, nowMs)
  const pain = recentPain({ checkIns, nowMs, days: 7 })

  const painCaveat =
    pain.max >= 2
      ? 'You reported pain in the last 7 days. Rest, or run less than this. If it keeps coming back, see a physiotherapist.'
      : null

  if (!longestRun && !declared) {
    const returning = usable.length > 0
    return {
      status: returning ? 'returning' : 'needs_input',
      headline: returning
        ? 'Start short today: you have no runs from the last 30 days.'
        : 'Tell us your longest run from the last 30 days.',
      detail: returning
        ? `Your last run we know of was on ${formatDay(usable[usable.length - 1].run.startAt, offset)}. After a break we cannot give a fair distance, so begin with a short, easy run and build from there.`
        : 'We have no recent runs to work from. One number from you is enough to start.',
      confidence: 'low',
      numbers: [],
      caveat: painCaveat ?? (returning ? 'After time off, how you feel matters more than any number here.' : null),
      limitKm: null,
      longestKm: null,
      longestRunId: null,
      longestAt: null,
      basis: 'none',
      planned: null,
    }
  }

  const useDeclared = declared !== null && (!longestRun || declared.distanceM > longestRun.distanceM)
  const longestM = useDeclared ? declared.distanceM : longestRun.distanceM
  const longestAt = useDeclared ? declared.at : longestRun.run.startAt
  const limitKm = limitFrom(longestM)
  const limitText = formatKm(limitKm * 1000)
  const longestText = formatKm(longestM)
  const dayText = formatDay(longestAt, useDeclared ? 0 : offset)
  const recentCount = usable.filter((r) => r.startMs >= nowMs - WINDOW_MS).length
  const confidence = useDeclared ? 'low' : recentCount >= 4 ? 'high' : 'medium'

  const planned = plan(plannedKm, longestM)
  const numbers = [
    { label: 'Longest run in the last 30 days', value: longestText },
    { label: 'Date of that run', value: dayText },
    { label: 'Added on top', value: '10%' },
    { label: 'Guide for today', value: limitText },
  ]
  if (planned) {
    numbers.push({ label: 'Your plan', value: formatKm(planned.km * 1000) })
    numbers.push({ label: 'Compared with your longest run', value: jumpText(planned.jumpPct) })
  }

  const sure = {
    high: `This uses ${recentCount} runs from the last 30 days, so we are fairly sure of the starting point.`,
    medium: `This uses only ${recentCount} ${recentCount === 1 ? 'run' : 'runs'} from the last 30 days, so we are only moderately sure.`,
    low: 'This uses the distance you told us, not a recorded run, so take it as a rough guide.',
  }[confidence]

  return {
    status: 'ok',
    headline: headline({ limitText, planned, painful: painCaveat !== null }),
    detail: `Your longest run in the last 30 days was ${longestText} on ${dayText}. We add 10% to that. A bigger jump was linked with more injuries in one large study. ${sure}`,
    confidence,
    numbers,
    caveat: painCaveat ? `${painCaveat} ${GUIDE_CAVEAT}` : GUIDE_CAVEAT,
    limitKm,
    longestKm: Math.round(longestM / 10) / 100,
    longestRunId: useDeclared ? null : runId(longestRun.run),
    longestAt,
    basis: useDeclared ? 'declared' : 'runs',
    planned,
  }
}

function headline({ limitText, planned, painful }) {
  if (painful) return `Rest today, or run well under ${limitText}.`
  if (!planned) return `Up to ${limitText} is a sensible limit today.`
  const km = formatKm(planned.km * 1000)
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
  return { km, jumpPct: round1(((km * 1000) / longestM - 1) * 100), level: planLevel(km * 1000, longestM) }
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
