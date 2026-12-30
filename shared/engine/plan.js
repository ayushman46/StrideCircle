import { formatKm } from './format.js'
import { recentJumps } from './jumps.js'
import { areaName, painPattern, recentPain } from './pain.js'
import { raceRange } from './race.js'
import { safeDistance } from './safe.js'
import { DAY_MS, floor1, latestOffset, localDay, median, positive, toMs, usableRuns } from './util.js'

/** How far a long run should reach to feel comfortable at the goal distance. */
function longRunGoalKm(goalDistanceM) {
  const goal = positive(goalDistanceM)
  if (goal === null) return null
  return Math.min(30, Math.max(7, (goal / 1000) * 0.8))
}

function lookAt({ runs, profile, checkIns, nowIso }) {
  const nowMs = toMs(nowIso)
  const usable = nowMs === null ? [] : usableRuns(runs, nowMs)
  return {
    nowMs,
    usable,
    safe: safeDistance({ runs, profile, checkIns, nowIso }),
    pattern: painPattern({ checkIns, runs, nowIso }),
    pain: recentPain({ checkIns, nowMs, days: 7 }),
    jump: nowMs === null ? null : (recentJumps({ runs, nowMs, days: 7 }).pop() ?? null),
    lastFourWeeks: usable.filter((r) => r.startMs >= nowMs - 28 * DAY_MS),
  }
}

/** Has the runner gone nearly as well as their best in the last 6 weeks? If so, the race estimate is fresh enough. */
function hasRecentTest({ race, usable, profile, nowMs, nowIso }) {
  if (race.status !== 'ok') return false
  const sinceMs = nowMs - 42 * DAY_MS
  const declaredMs = toMs(profile?.declaredRace?.date)
  const recent = raceRange({
    runs: usable.filter((r) => r.startMs >= sinceMs).map((r) => r.run),
    profile: declaredMs !== null && declaredMs >= sinceMs ? { declaredRace: profile.declaredRace } : null,
    distanceM: race.distanceM,
    nowIso,
  })
  return recent.status === 'ok' && recent.midSec <= race.midSec * 1.05
}

/** The one thing worth doing this week. */
export function weeklyAction({ runs, profile, checkIns, nowIso } = {}) {
  const { nowMs, usable, safe, pattern, pain, jump, lastFourWeeks } = lookAt({ runs, profile, checkIns, nowIso })

  if (pattern.status === 'see_physio') {
    return { kind: 'see_physio', headline: pattern.headline, detail: pattern.detail }
  }
  if (pain.active) {
    const name = areaName(pain.area)
    return {
      kind: 'ease_pain',
      headline: pain.max >= 2 ? 'Rest until the pain settles.' : 'Keep every run short and easy this week.',
      detail: `You reported ${name ? `${name} pain` : 'pain'} in the last 7 days. Leave out long and fast runs until it has gone, and see a physiotherapist if it stays or gets worse.`,
    }
  }
  if (jump) {
    return {
      kind: 'recover_from_jump',
      headline: 'Keep the rest of this week easy.',
      detail: `Your ${formatKm(jump.distanceM)} run was ${jump.jumpPct}% longer than anything in the 30 days before it. A bigger jump was linked with more injuries in one large study, so give your body a few easy days before the next long run.`,
    }
  }
  if (safe.status !== 'ok') {
    return {
      kind: 'start_short',
      headline: 'Start with one short, easy run this week.',
      detail:
        safe.status === 'returning'
          ? 'You have no runs from the last 30 days. Run at a pace where you can talk, stop while it still feels comfortable, and build from there.'
          : 'We have no recent runs from you yet. One easy run, or your longest recent distance, gives us enough to start.',
    }
  }

  const perWeek = lastFourWeeks.length / 4
  if (perWeek < 2.5) {
    return {
      kind: 'add_easy_run',
      headline: 'Add one short, easy run this week.',
      detail: `You recorded ${lastFourWeeks.length} ${lastFourWeeks.length === 1 ? 'run' : 'runs'} in the last 4 weeks. Running a little more often is a gentler way to build than making one run much longer.`,
    }
  }

  const goalKm = longRunGoalKm(profile?.goalDistanceM)
  const longestMs = toMs(safe.longestAt)
  if (goalKm !== null && safe.longestKm < goalKm && longestMs !== null && nowMs - longestMs > 5 * DAY_MS) {
    const toKm = Math.min(safe.limitKm, Math.ceil(goalKm * 10) / 10)
    return {
      kind: 'stretch_long_run',
      headline: `Make one run a little longer this week, up to ${formatKm(toKm * 1000)}.`,
      detail: `Your longest run in the last 30 days is ${formatKm(safe.longestKm * 1000)}. Your goal needs a bit more than that, and small steps get you there. Keep the pace easy.`,
    }
  }

  const race = raceRange({ runs, profile, distanceM: positive(profile?.goalDistanceM) ?? 5000, nowIso })
  if (safe.limitKm >= 2.5 && usable.length && !hasRecentTest({ race, usable, profile, nowMs, nowIso })) {
    const test = safe.limitKm >= 6 ? '5 km' : '1 mile'
    return {
      kind: 'test_effort',
      headline: `Run one strong ${test} without stopping this week.`,
      detail: `${
        race.status === 'ok' ? 'Your race estimate rests on an effort from more than 6 weeks ago.' : 'We have no recent effort to base a race estimate on.'
      } Pick a day you feel fresh, warm up first, and hold a pace you can keep to the end.`,
    }
  }
  return {
    kind: 'keep_going',
    headline: 'Keep doing what you are doing.',
    detail: `You recorded ${lastFourWeeks.length} runs in the last 4 weeks and nothing in your data asks for a change. Keep most runs easy.`,
  }
}

// Which of the next 7 days to run on, by runs per week. The second set is for when today is better as a rest day.
const DAYS_FROM_TODAY = { 2: [0, 3], 3: [0, 2, 5], 4: [0, 2, 4, 6], 5: [0, 1, 3, 4, 6] }
const DAYS_FROM_TOMORROW = { 2: [1, 4], 3: [1, 3, 6], 4: [1, 3, 4, 6], 5: [1, 2, 4, 5, 6] }

/** A light outline for the next 7 days, starting today. */
export function simplePlan({ runs, profile, checkIns, nowIso } = {}) {
  const { nowMs, usable, safe, pattern, pain, jump, lastFourWeeks } = lookAt({ runs, profile, checkIns, nowIso })
  if (nowMs === null) return { days: [], note: 'We could not work out the date for this plan.' }

  const offset = latestOffset(usable)
  const dayOf = (index) => localDay(nowMs + index * DAY_MS, offset)
  const ranOn = new Set(usable.map((r) => localDay(r.startMs, offset)))
  const ranToday = ranOn.has(dayOf(0))
  const startTomorrow = ranToday || ranOn.has(dayOf(-1))
  const rest = (index) => ({
    dateIso: dayOf(index),
    kind: 'rest',
    km: null,
    note: index === 0 && ranToday ? 'You already ran today.' : 'Rest, or a walk if you feel like it.',
  })
  const week = Array.from({ length: 7 }, (_, i) => rest(i))
  const put = (index, kind, km, note) => {
    week[index] = { dateIso: dayOf(index), kind, km, note }
  }

  if (pattern.status === 'see_physio' || (pain.active && pain.max >= 3)) {
    return { days: week, note: 'No runs planned. See a physiotherapist first, then build back slowly.' }
  }

  if (safe.status !== 'ok') {
    if (pain.active) return { days: week, note: 'No runs planned while you have pain. Start short once it has gone.' }
    const typical = usable.length ? median(usable.slice(-10).map((r) => r.distanceM)) / 1000 : 4
    const km = Math.max(0.5, Math.min(3, floor1(typical * 0.5)))
    for (const index of startTomorrow ? [1, 4] : [0, 3]) {
      put(index, 'easy', km, 'Go gently, and walk whenever you want to.')
    }
    return {
      days: week,
      note: 'Two short runs to start from, because we have no runs from the last 30 days. If these feel fine, the next plan can go further.',
    }
  }

  const limitKm = safe.limitKm
  const fit = (km) => Math.min(limitKm, Math.max(Math.min(1, limitKm), floor1(km)))
  const recentKm = median(lastFourWeeks.map((r) => r.distanceM / 1000)) ?? safe.longestKm * 0.6
  const perWeek = Math.min(5, Math.max(2, Math.round(lastFourWeeks.length / 4)))

  if (pain.active) {
    // Sore: two clear days first. A niggle: short runs with a rest day between them.
    const sore = pain.max >= 2
    const km = fit(Math.min(recentKm, limitKm) * (sore ? 0.4 : 0.6))
    const indexes = sore ? [3, 6] : startTomorrow ? [1, 4] : [0, 3, 6].slice(0, Math.max(2, Math.min(3, perWeek)))
    for (const index of indexes) put(index, 'easy', km, 'Only if it does not hurt. Stop if it does.')
    return { days: week, note: 'Short, easy runs only, because you reported pain in the last 7 days.' }
  }

  const goalKm = longRunGoalKm(profile?.goalDistanceM)
  const longKm = fit(goalKm !== null && safe.longestKm < goalKm ? Math.min(limitKm, goalKm) : safe.longestKm)
  const easyKm = fit(Math.min(recentKm, longKm * 0.75))
  const indexes = (startTomorrow ? DAYS_FROM_TOMORROW : DAYS_FROM_TODAY)[perWeek]
  const last = indexes[indexes.length - 1]
  for (const index of indexes) put(index, 'easy', easyKm, 'Easy enough to hold a conversation.')
  if (jump) {
    return {
      days: week,
      note: `All easy this week, because your ${formatKm(jump.distanceM)} run was a bigger step than usual.`,
    }
  }
  put(last, 'long', longKm, 'Your longest run of the week. Keep it slow.')
  if (perWeek >= 3 && easyKm >= 3) {
    put(indexes[1], 'quality', easyKm, 'Warm up, run a few short faster stretches, then finish easy.')
  }
  return {
    days: week,
    note: `No run here goes past today's guide of ${formatKm(limitKm * 1000)}. If you already follow a plan, keep to it and use this as a second opinion.`,
  }
}
