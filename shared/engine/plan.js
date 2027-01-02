import { feelsLike } from './explain.js'
import { formatDay, formatKm, formatKmExact } from './format.js'
import { BUILD_MS, jumpWords, recentBreak, recentJumps, WINDOW_MS } from './jumps.js'
import { askWords, clearedLately, freeWords, patternFrom, soreWords, whoToSee } from './pain.js'
import { bestEffort } from './race.js'
import { countWords, MARATHON_KM, safeFrom, shortKmOf, shortRunM } from './safe.js'
import {
  credibleRuns, DAY_MS, floor1, latestOffset, list, localDay, longestBetween, median, num, paceOf, positive, runId, toMs,
} from './util.js'

// Slower than 8:30 per km over a whole run is, for most adults, running with walking in it. Asking for "strong" or
// "faster" there asks for something else than it does of a steady runner, so we do not ask.
const RUN_WALK_KM_SEC = 510
// A run that feels like 28 C or more is hard work at any pace.
const VERY_HOT_C = 28
const HARD_WEEKS_MS = 42 * DAY_MS
const HEAT_DAYS_MS = 7 * DAY_MS
// A run the runner rated this hard, out of 10, was a hard run whatever its pace.
const FELT_HARD = 8

/**
 * Whether a harder run may be suggested at all. Only to somebody whose own last six weeks already hold hard running,
 * twice at least: a race, a run they rated 8 out of 10 or more, or one clearly quicker than their usual over at least
 * three quarters of their usual distance. One quick kilometre or a short quick jog is not a habit of hard running. So we
 * never introduce it. And never while any pain of the last weeks still asks for care, within 3 weeks of a doctor
 * clearing them, within 3 weeks of coming back from a break, at run-walk paces, or when any run of the last 7 days
 * felt very hot.
 */
function mayGoHard({ usable, nowMs, pattern, checkIns, lastFourWeeks }) {
  if (pattern.status !== 'none' || clearedLately({ checkIns, nowMs }) || recentBreak(usable, nowMs, 21)) return false
  const recent = usable.filter((r) => r.startMs >= nowMs - HARD_WEEKS_MS)
  const usual = median(recent.map((r) => paceOf(r.run)))
  if (usual === null || usual >= RUN_WALK_KM_SEC) return false
  if (isHotNow({ usable, nowMs, lastFourWeeks })) return false
  const usualM = median(recent.map((r) => r.distanceM))
  const feltHard = new Set(
    list(checkIns).filter((c) => (num(c.effort) ?? 0) >= FELT_HARD && c.runId != null).map((c) => c.runId),
  )
  const isHard = (r) =>
    r.run.isRace === true || feltHard.has(runId(r.run)) || (paceOf(r.run) <= usual * 0.93 && r.distanceM >= usualM * 0.75)
  return recent.filter(isHard).length >= 2
}

/** Any run of the last 7 days that felt very hot, or, with no weather for those, usual runs of 4 weeks that did. */
function isHotNow({ usable, nowMs, lastFourWeeks }) {
  const week = usable.filter((r) => r.startMs >= nowMs - HEAT_DAYS_MS).map((r) => feelsLike(r.run)).filter((c) => c !== null)
  if (week.some((c) => c >= VERY_HOT_C)) return true
  const feels = median(lastFourWeeks.map((r) => feelsLike(r.run)))
  return feels !== null && feels >= VERY_HOT_C
}

/** Whether we know what the weather was for any run of the last 7 days. Without it, the advice says "not on a hot day". */
function knowsHeat({ usable, nowMs }) {
  return usable.some((r) => r.startMs >= nowMs - HEAT_DAYS_MS && feelsLike(r.run) !== null)
}

/** How far a long run should reach to feel comfortable at the goal distance. */
function longRunGoalKm(goalDistanceM) {
  const goal = positive(goalDistanceM)
  if (goal === null) return null
  return floor1(Math.min(30, Math.max(7, (goal / 1000) * 0.8)))
}

function lookAt({ runs, profile, checkIns, nowIso }) {
  const nowMs = toMs(nowIso)
  const { usable, leftOut } = nowMs === null ? { usable: [], leftOut: [] } : credibleRuns(runs, nowMs)
  const pattern = patternFrom({ checkIns, runs, nowMs, usable, profile })
  return {
    nowMs,
    usable,
    safe: safeFrom({ usable, leftOut, pattern, profile, checkIns, nowMs }),
    pattern,
    checkIns,
    care: pattern.care ?? null,
    stage: pattern.care?.stage ?? 'none',
    whom: whoToSee({ checkIns, nowMs }),
    gap: nowMs === null ? null : recentBreak(usable, nowMs),
    jump: nowMs === null ? null : (recentJumps({ usable, nowMs, days: 7 }).pop() ?? null),
    lastFourWeeks: usable.filter((r) => r.startMs >= nowMs - 28 * DAY_MS),
    // Recordings of those weeks that we did not believe. The list of runs shows them, so a count says "3 of your 4".
    leftOutWeeks: leftOut.filter((r) => r.startMs >= nowMs - 28 * DAY_MS).length,
  }
}

/** The best effort that says something about `target`, and whether the last 6 weeks hold one nearly as good. */
function testState({ usable, profile, nowMs, target }) {
  const { best, candidates } = bestEffort({ usable, profile, nowMs, target })
  const sinceMs = nowMs - 42 * DAY_MS
  return {
    hasAny: best !== null,
    isFresh: candidates.some((e) => e.ms >= sinceMs && e.predicted <= best.predicted * 1.05),
  }
}

/** The one thing worth doing this week. */
export function weeklyAction({ runs, profile, checkIns, nowIso } = {}) {
  const { kind, headline, detail } = chooseAction(lookAt({ runs, profile, checkIns, nowIso }), profile)
  return { kind, headline, detail }
}

/** The plan is built on the same choice, so the two never say different things. */
function chooseAction(state, profile) {
  const { nowMs, usable, safe, pattern, care, stage, whom, gap, jump, lastFourWeeks, leftOutWeeks } = state
  const recorded = leftOutWeeks
    ? `We counted ${countWords(lastFourWeeks.length, leftOutWeeks)} from the last 4 weeks`
    : `You recorded ${countWords(lastFourWeeks.length, 0)} in the last 4 weeks`
  if (pattern.status === 'stop') return { kind: 'medical_stop', headline: pattern.headline, detail: pattern.detail }
  const said = care ? `You reported ${care.told} ${care.when}.` : null
  if (stage === 'rest') {
    if (care.level === 3) return { kind: 'see_physio', headline: pattern.headline, detail: pattern.detail }
    const { headline, text } = soreWords(care, whom)
    return { kind: 'ease_pain', headline, detail: text }
  }
  const seen = care?.level === 3 ? ` If it has not gone, do not run, and see ${whom}.` : ` If it stays or gets worse, see ${whom}.`
  if (stage === 'short' && safe.status !== 'ok') {
    return {
      kind: 'ease_pain',
      headline: 'Start short once the pain has gone.',
      detail: `${said} You have no runs from the last 30 days, so wait until it has gone. Then start with short, easy runs.${seen}`,
    }
  }
  if (stage === 'short') {
    return {
      kind: 'ease_pain',
      headline: 'Keep every run short and easy this week.',
      detail: `${said} Leave out long and fast runs, and stop if it hurts.${seen}`,
    }
  }
  if (jump) {
    return {
      kind: 'recover_from_jump',
      headline: 'Keep the rest of this week easy.',
      detail: `Your ${formatKm(jump.distanceM)} run was ${jumpWords(jump.jumpPct)} anything in the 30 days before it. Runs more than 10% longer were linked with more overuse injuries in one large study, so give your body a few easy days before the next long run.`,
    }
  }
  if (safe.status !== 'ok') {
    return {
      kind: 'start_short',
      headline: 'Start with short, easy runs this week.',
      detail:
        safe.status === 'returning'
          ? 'You have no runs from the last 30 days. Run at a pace where you can talk, stop while it still feels comfortable, and build from there.'
          : 'We have no recent runs from you yet. One easy run, or your longest recent distance, gives us enough to start.',
    }
  }

  if (stage === 'easy') {
    return {
      kind: 'ease_pain',
      headline: 'Keep every run easy this week.',
      detail: `${said} Leave out long and fast runs for now.${seen}`,
    }
  }
  if (gap) {
    return {
      kind: 'start_short',
      headline: 'Keep every run short and easy for now.',
      detail: `${
        gap.back
          ? `You came back on ${formatDay(gap.back.run.startAt, gap.back.run.utcOffsetMin)} after ${gap.days} days without a recorded run.`
          : `Your last recorded run was ${gap.days} days ago.`
      } Give your body ${gap.days > 30 ? 'a few weeks' : 'a week or two'} of short, easy runs before anything long or fast.`,
    }
  }
  if (!lastFourWeeks.length) {
    return {
      kind: 'add_easy_run',
      headline: 'Record one short, easy run this week.',
      detail: 'We have no recorded runs from you in the last 4 weeks. One recorded run gives us more to go on.',
    }
  }

  // Three or more runs in the past 16 weeks that were clearly longer than anything in the last 30 days, while the
  // running went on: that looks like easing off before a race. One long day out does not. We cannot know that it is a
  // race, so we say what we see, and suggest nothing longer or harder.
  // Not within 3 weeks of coming back from a break: then the longer runs are from before it, and nobody is easing off.
  const longer = usable.filter((r) => r.startMs >= nowMs - BUILD_MS && r.distanceM >= safe.longestKm * 1300)
  if (longer.length >= 3 && !recentBreak(usable, nowMs, 21)) {
    const peak = longestBetween(longer, 0, nowMs)
    return {
      kind: 'keep_going',
      easedOff: true,
      headline: 'Keep to your own plan this week.',
      detail: `Your longest run in the last 30 days is ${formatKmExact(safe.longestKm * 1000)}, well short of your ${formatKm(peak.distanceM)} on ${formatDay(peak.run.startAt, peak.run.utcOffsetMin)}. If you are easing off before a race, keep to your plan. If not, build back up in small steps.`,
    }
  }

  const perWeek = lastFourWeeks.length / 4
  const lastWeek = usable.filter((r) => r.startMs >= nowMs - 7 * DAY_MS).length
  if (perWeek < 2.5 && lastWeek >= 3) {
    return {
      kind: 'keep_going',
      runCount: lastWeek,
      headline: 'Keep the same number of runs this week.',
      detail: `You recorded ${lastWeek} runs in the last 7 days, which is plenty. Keep them easy and let your body get used to it before you add more.`,
    }
  }
  if (perWeek < 2.5) {
    return {
      kind: 'add_easy_run',
      runCount: Math.round(perWeek) + 1,
      headline: 'Add one short, easy run this week.',
      detail: `${recorded}. Running a little more often is a gentler way to build than making one run much longer.`,
    }
  }

  const goalKm = longRunGoalKm(profile?.goalDistanceM)
  const longestMs = toMs(safe.longestAt)
  // Not while the limit is held because the longest run has only just gone up: that was this week's step.
  if (goalKm !== null && !safe.held && safe.longestKm < goalKm && longestMs !== null && nowMs - longestMs > 5 * DAY_MS) {
    const toKm = Math.min(safe.limitKm, goalKm)
    return {
      kind: 'stretch_long_run',
      headline: `Make one run a little longer this week, up to ${formatKm(toKm * 1000)}.`,
      detail: `Your longest run in the last 30 days is ${formatKmExact(safe.longestKm * 1000)}. Your goal needs a bit more than that, and small steps get you there. Keep the pace easy.`,
    }
  }

  // Judge the estimate at a distance the test can speak for: a strong 5 km says nothing about a marathon.
  const testM = safe.limitKm >= 6 ? 5000 : 1609.34
  const targetM = Math.min(positive(profile?.goalDistanceM) ?? 5000, testM * 4.5)
  const test = testState({ usable, profile, nowMs, target: targetM })
  if (mayGoHard(state) && safe.limitKm >= 2.5 && !test.isFresh) {
    const distance = testM === 5000 ? '5 km' : 'mile'
    return {
      kind: 'test_effort',
      testM,
      headline: `Run one strong ${distance} without stopping this week.`,
      detail: `${
        test.hasAny ? 'Your race estimate rests on an effort from more than 6 weeks ago.' : 'We have no recent effort to base a race estimate on.'
      } Pick a day you feel fresh${knowsHeat(state) ? '' : ', and not a hot day'}. Warm up first, and hold a pace you can keep to the end. If you have a heart condition, or have been told to be careful with exercise, ask a doctor first.`,
    }
  }
  return {
    kind: 'keep_going',
    headline: 'Keep doing what you are doing.',
    detail: care
      ? `${recorded}. ${said} Leave hard efforts for later.`
      : clearedLately({ checkIns: state.checkIns, nowMs })
        ? `${recorded}. You told us a doctor has cleared you to run. Leave hard efforts for later, and go by what the doctor said.`
        : `${recorded} and nothing in your data asks for a change. Keep most runs easy.`,
  }
}

const REST = 'Rest, or a walk if you feel like it.'
const REST_WITH_PAIN = 'Rest, or a walk if it does not hurt.'

// Which of the next 7 days to run on, by runs per week. The second set is for when today is better as a rest day.
const DAYS_FROM_TODAY = { 2: [0, 3], 3: [0, 2, 5], 4: [0, 2, 4, 6], 5: [0, 1, 3, 4, 6] }
const DAYS_FROM_TOMORROW = { 2: [1, 4], 3: [1, 3, 6], 4: [1, 3, 4, 6], 5: [1, 2, 4, 5, 6] }

/** A light outline for the next 7 days, starting today. */
export function simplePlan({ runs, profile, checkIns, nowIso } = {}) {
  const state = lookAt({ runs, profile, checkIns, nowIso })
  const { nowMs, usable, safe, pattern, care, stage, gap, jump, lastFourWeeks } = state
  if (nowMs === null) return { days: [], note: 'We could not work out the date for this plan.' }

  const offset = latestOffset(usable, profile)
  const dayOf = (index) => localDay(nowMs + index * DAY_MS, offset)
  // Every recording counts here, even one whose distance we do not believe: something was done that day.
  const starts = list(runs).map((r) => toMs(r.startAt)).filter((ms) => ms !== null && ms <= nowMs && ms > nowMs - 3 * DAY_MS)
  const ranOn = new Set(starts.map((ms) => localDay(ms, offset)))
  const ranToday = ranOn.has(dayOf(0))
  const startTomorrow = ranToday || ranOn.has(dayOf(-1))
  // A rest day says what the week says. While pain asks for no runs it says so, and offers nothing in their place: we do
  // not know what a walk does to that pain. While pain asks for care, a walk is only for when it does not hurt.
  const waiting = stage === 'short' && safe.status !== 'ok'
  const restNote =
    stage === 'rest' ? 'Do not run.' : waiting ? 'Do not run until the pain has gone.' : care && stage !== 'no_hard' ? REST_WITH_PAIN : REST
  const rest = (index) => ({
    dateIso: dayOf(index),
    kind: 'rest',
    km: null,
    note: index === 0 && ranToday ? 'You already ran today.' : restNote,
  })
  const week = Array.from({ length: 7 }, (_, i) => rest(i))
  const put = (index, kind, km, note) => {
    week[index] = { dateIso: dayOf(index), kind, km, note }
  }

  if (pattern.status === 'stop') {
    const { headline, detail } = pattern
    return { status: 'stop', days: [], headline, detail, note: `${headline} ${detail.replace('\n', ' ')}` }
  }
  const said = care ? `you reported ${care.told} ${care.when}` : null
  if (stage === 'rest') {
    return {
      days: week,
      note:
        care.level === 3
          ? `No runs planned. ${care.ask ? `${askWords(care)} If it still hurts, please see ${state.whom}.` : `Please see ${state.whom} first.`} ${freeWords(care)}`
          : `No runs planned. ${care.ask ? `${askWords(care)} ` : ''}Do not run until the pain has settled. Then check in without pain.`,
    }
  }

  if (safe.status !== 'ok') {
    if (stage === 'short') return { days: week, note: 'No runs planned yet. Start short once the pain has gone.' }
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

  // No run past a marathon: there the longest run plus 10% is a sum, and no guide.
  const limitKm = Math.min(safe.limitKm, MARATHON_KM)
  const fit = (km) => Math.min(limitKm, Math.max(Math.min(1, limitKm), floor1(km)))
  const recentKm = median(lastFourWeeks.map((r) => r.distanceM / 1000)) ?? safe.longestKm * 0.6
  const action = chooseAction(state, profile)
  const perWeek = Math.min(5, Math.max(2, action.runCount ?? Math.round(lastFourWeeks.length / 4)))

  // Just back from a break: with pain too, or a report of pain would give longer runs than none.
  const backKm = gap ? Math.max(3, (gap.usualBeforeM / 1000) * 0.5) : Infinity

  if (stage === 'short') {
    // Short runs with a rest day between them, each 6 tenths of the usual: what Today calls short.
    // Never more than the figure in Today's headline, "Keep today short and easy: 4.8 km or less."
    const shortKm = shortKmOf(shortRunM(usable.filter((r) => r.startMs >= nowMs - WINDOW_MS), safe.longestKm * 1000))
    const km = Math.min(fit(Math.min(recentKm, limitKm) * 0.6), shortKm, backKm)
    const indexes = startTomorrow ? [1, 4] : [0, 3, 6].slice(0, Math.max(2, Math.min(3, perWeek)))
    for (const index of indexes) put(index, 'easy', km, 'Only if it does not hurt. Stop if it does.')
    return { days: week, note: `Short, easy runs only, because ${said}.${care.level === 3 ? ` If it has not gone, do not run, and see ${state.whom}.` : ''}` }
  }

  const goalKm = longRunGoalKm(profile?.goalDistanceM)
  // Once the longest run is long enough for the goal, a normal week does not need to repeat it. Without a goal, one run far
  // longer than all the others is not a weekly habit either.
  const secondKm = lastFourWeeks.map((r) => r.distanceM / 1000).sort((a, b) => b - a)[1] ?? safe.longestKm
  const enoughKm = goalKm === null ? Math.max(secondKm, recentKm * 1.5) : Math.max(goalKm, recentKm * 1.3)
  const isShort = goalKm !== null && safe.longestKm < goalKm && !action.easedOff
  const longKm = fit(isShort ? Math.min(limitKm, goalKm) : Math.min(safe.longestKm, enoughKm))
  const easyKm = fit(Math.min(recentKm, longKm * 0.75, backKm))
  const indexes = (startTomorrow ? DAYS_FROM_TOMORROW : DAYS_FROM_TODAY)[perWeek]
  const last = indexes[indexes.length - 1]
  for (const index of indexes) put(index, 'easy', easyKm, 'Easy enough to hold a conversation.')
  if (jump) {
    return {
      days: week,
      note: `All easy this week, because your ${formatKm(jump.distanceM)} run was a bigger step than usual.`,
    }
  }
  if (stage === 'easy') {
    return { days: week, note: `All easy this week, because ${said}.` }
  }
  if (gap) {
    return { days: week, note: gap.back
        ? `All short and easy, because you are just back from a break of ${gap.days} days.`
        : `All short and easy, because your last recorded run was ${gap.days} days ago.` }
  }
  if (action.kind === 'add_easy_run' && action.runCount) put(indexes[0], 'easy', fit(easyKm * 0.6), 'The extra run. Keep it short and easy.')
  put(last, 'long', longKm, 'Your longest run of the week. Keep it slow.')
  if (action.kind === 'test_effort') {
    const isMile = action.testM < 5000
    const km = fit(Math.max(easyKm, isMile ? 2.5 : 6))
    put(indexes[1], 'quality', km, `Warm up, then run one strong ${isMile ? 'mile' : '5 km'} without stopping.${knowsHeat(state) ? '' : ' Not on a hot day.'}`)
  } else if (!action.runCount && !action.easedOff && perWeek >= 3 && easyKm >= 3 && mayGoHard(state)) {
    // Faster running is for a habit of three runs a week, not for a week that adds a run or has only just reached three.
    put(indexes[1], 'quality', easyKm, `Warm up, run a few short faster stretches, then finish easy.${knowsHeat(state) ? '' : ' Not on a hot day.'}`)
  }
  return {
    days: week,
    note: `${
      safe.beyond
        ? 'No run here is longer than a marathon. This guide cannot say if a longer run is safe.'
        : `No run here goes past today's guide of ${formatKm(limitKm * 1000)}.`
    } If you already follow a plan, keep to it and use this as a second opinion.`,
  }
}
