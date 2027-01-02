import { formatClock, formatDay, formatKm } from './format.js'
import { recentBreak, WINDOW_MS } from './jumps.js'
import { careFor, medicalStop } from './pain.js'
import { heldBackText } from './safe.js'
import {
  credibleRuns, DAY_MS, DISTANCES, distanceLabel, isPossibleTime, list, median, num, offsetOf, paceOf, positive, round1, runId,
  latestOffset, toMs, usableRuns,
} from './util.js'

/** How far back an effort, and the usual pace and heart rate it is read by, can come from. */
export const WINDOW_DAYS = 90
const MIN_EFFORT_M = 1500
const MAX_STRETCH = 4.5
const EXPONENT = 1.06

// The range is meant to hold about 8 in 10 races on a flat course in cool weather. Each share below is of the predicted
// time, and was set on made-up runners and then checked on two other kinds of made-up runner. Real races come next.
const BASE = 0.035 // two races by the same person in the same shape differ by about this much
const PER_DOUBLING = 0.015
const PER_30_DAYS = 0.01
const TREADMILL = 0.02 // a treadmill's own distance is often a little off
const RACE_LIFT = 0.2 // training tables put an easy run at about 1.25 times the pace of a 5 km race
const LIFT_M = 5000 // so every effort is first read as the 5 km pace it is worth
const MAX_ROOM = 0.18
const UNKNOWN_ROOM = 0.12
const EASY_ROOM = 0.06 // from here on we say that we have not seen the runner go hard
const HARD_BEATS = 15
const PER_DAY_OFF = 0.002 // fitness starts to fade after about 10 days without running
const MAX_OFF = 0.12

// A marathon from a shorter effort. In Vickers and Vertosick 2016 (BMC Sports Sci Med Rehabil 8:26) the formula with 1.07 was
// 10:09 too fast for the middle runner of 156 (Table 4), about 5% of the time it gave, and 8 in 10 ended between 2:53 quicker
// and 30:24 slower than it said. It held up to a half marathon, so shorter races keep 1.06. docs/ARCHITECTURE.md says what is ours here.
const MARATHON_M = 42195
const LONG_M = 30000 // an effort this long has shown most of what a marathon asks
const MARATHON_EXPONENT = 1.07
const MARATHON_SLOWER = 0.05 // at the 64 km (40 miles) a week that the middle marathon runner of the study ran
const PER_WEEKLY_KM = 0.00135 // the less a week, the slower
const STUDY_WEEK_KM = 64
const LOW_WEEK_KM = 48 // three in four marathon runners of the study ran this much or more
const UNKNOWN_WEEK_KM = 48 // the middle of all runners in the study
const LEAST_SLOWER = 0.02
const MOST_SLOWER = 0.12
const MARATHON_FAST = 0.015 // on top of the spread, which from a half marathon is then 6.5% at the fast end
const MARATHON_SLOW = 0.03 // and 8% at the slow end: more people finish far behind the sum than far ahead of it

const RACE_CAVEAT = 'This assumes a flat course, cool weather and a steady start. Hills, heat or a fast start will cost time.'

/**
 * Every recent effort that can say something about `target`, each with its own range, and the one that leads to the
 * fastest most likely time: `best`. Null when there is none. `predicted` is the plain sum, before anything is allowed for.
 *
 * The answer takes each end from the effort that puts it earliest (`ends`). So a faster effort can only move an end
 * to a faster time, and a longer race, which fewer efforts reach, can only get a slower pace.
 */
export function bestEffort({ usable, profile, nowMs, target }) {
  const all = findEfforts({ usable, profile, nowMs })
  const candidates = all.filter((e) => target <= e.distanceM * MAX_STRETCH + 1e-6)
  const hadStops = usable.some((r) => stoppedOnTheWay(r, target, nowMs))
  if (!candidates.length) return { best: null, candidates, ends: null, found: all.length, hadStops }

  const longestM = longestRecent({ usable, profile, nowMs })
  const lacking = Math.min(1, Math.max(0, 1 - longestM / (target * 0.7)))
  const gap = recentBreak(usable, nowMs)
  const usual = usualBySport(usable, nowMs)
  const races = all.filter((e) => e.kind !== 'effort')
  const weekKm = weeklyKm(usable, nowMs)
  const from = { target, nowMs, lacking, weekKm, gap, races, usual, racedLow: null }
  // A race is the real thing. Where there is one, a training run's room cannot put the fast end before the race's own.
  if (races.length) from.racedLow = Math.max(...races.map((race) => rangeFrom(race, from).low))
  for (const e of candidates) Object.assign(e, rangeFrom(e, from))

  // Efforts are oldest first, so an equally good newer one wins.
  const earliest = (key) => candidates.reduce((a, b) => (b[key] <= a[key] ? b : a))
  const best = earliest('mid')
  const midSec = Math.round(best.mid)
  const ends = {
    lowSec: Math.min(midSec - 1, Math.round(earliest('low').low)),
    midSec,
    highSec: Math.max(midSec + 1, Math.round(earliest('high').high)),
  }
  return { best, candidates, ends, longestM, weekKm, found: all.length, hadStops }
}

/** A recent run that was long enough for an estimate, but had no unbroken stretch that was. */
function stoppedOnTheWay({ run, startMs, distanceM }, target, nowMs) {
  if (startMs < nowMs - WINDOW_DAYS * DAY_MS || distanceM < Math.max(MIN_EFFORT_M, target / MAX_STRETCH)) return false
  return list(run.efforts).some((e) => positive(e.watchSec) !== null && positive(e.nonstopSec) === null)
}

/** Kilometres a week over the last 90 days, or since the first run in them. Null with less than 4 weeks to go by. */
function weeklyKm(usable, nowMs) {
  const recent = usable.filter((r) => r.startMs >= nowMs - WINDOW_DAYS * DAY_MS)
  const weeks = recent.length ? (nowMs - recent[0].startMs) / (7 * DAY_MS) : 0
  return weeks >= 4 ? recent.reduce((sum, r) => sum + r.distanceM, 0) / 1000 / weeks : null
}

/** How far a race is on the way from 30 km, where the usual formula still does, to a marathon: 0 to 1. Always 0 for a long effort. */
function marathonShare(effortM, target) {
  if (effortM >= LONG_M) return 0
  return Math.min(1, Math.max(0, Math.log(target / LONG_M) / Math.log(MARATHON_M / LONG_M)))
}

/** What one effort says about `target` on a cool, flat course: the fastest, most likely and slowest time, as it stands today. */
function rangeFrom(e, { target, nowMs, lacking, weekKm, gap, races, usual, racedLow }) {
  const predicted = e.sec * (target / e.distanceM) ** EXPONENT
  const doublings = Math.abs(Math.log2(target / e.distanceM))
  const ageDays = Math.max(0, (nowMs - e.ms) / DAY_MS)
  const indoors = e.run?.sport === 'treadmill'
  const { room, isKnown } = roomToGoFaster(e, races, usual)

  // The usual formula is too quick for most marathons, and more so without long runs or on few kilometres a week.
  const marathon = marathonShare(e.distanceM, target)
  const missed = MARATHON_SLOWER + PER_WEEKLY_KM * (STUDY_WEEK_KM - (weekKm ?? UNKNOWN_WEEK_KM))
  const slowed = (target / e.distanceM) ** (MARATHON_EXPONENT - EXPONENT) * (1 + Math.min(MOST_SLOWER, Math.max(LEAST_SLOWER, missed))) - 1
  const fade = target >= LONG_M && e.distanceM < LONG_M ? Math.max(0.02 + 0.1 * lacking, marathon * slowed) : 0
  const centre = predicted * (1 + fade)
  // How far the formula and the day can be off, either way.
  const spread = BASE + PER_DOUBLING * doublings + (indoors ? TREADMILL : 0)
  const aged = PER_30_DAYS * (ageDays / 30)
  const slower = spread + MARATHON_SLOW * marathon + aged + (target >= 10000 - 1 ? 0.05 * lacking : 0)
  // An old race may be more or less than this runner can do today. An old training run only widens the slow side: its
  // fast end rests on the usual pace of the last 90 days, and the oldest run would otherwise set it.
  const quicker = spread + MARATHON_FAST * marathon + (e.kind === 'effort' ? 0 : aged)
  const daysOff = gap && (!gap.back || e.ms < gap.back.startMs) ? gap.days : 0
  const lost = Math.min(MAX_OFF, Math.max(0, daysOff - 10) * PER_DAY_OFF)
  const kinder = lostToConditions(e.run)
  return {
    predicted,
    doublings,
    ageDays,
    indoors,
    room,
    isKnown,
    daysOff,
    mid: centre * (1 - (room + kinder) / 2 + lost / 2),
    // The room comes off first, so that a quicker effort never leaves a slower fast end. A break costs the fast end what it
    // costs the middle: the best day after two months off is not the best day of somebody who never stopped.
    low: Math.max(centre * (1 - room) * (1 - kinder - quicker), Math.min(centre * (1 - kinder - quicker), racedLow ?? 0)) * (1 + lost / 2),
    // The more a run looks like an everyday one, the less likely a race is to be slower than it.
    high: centre * (1 + slower * (1 - 3 * room) + lost),
  }
}

/** This runner's usual pace and heart rate over the last 90 days, for each kind of run. Worked out when first asked for. */
function usualBySport(usable, nowMs) {
  const known = new Map()
  return (sport) => {
    if (!known.has(sport)) {
      const recent = usable
        .filter((r) => r.startMs >= nowMs - WINDOW_DAYS * DAY_MS && (r.run.sport ?? 'run') === sport)
        .map((r) => r.run)
      const paces = recent.map(paceOf).filter((p) => p !== null)
      const beats = recent.map((r) => positive(r.avgHr)).filter((v) => v !== null)
      known.set(sport, { pace: paces.length >= 4 ? median(paces) : null, beats: beats.length >= 4 ? median(beats) : null })
    }
    return known.get(sport)
  }
}

/**
 * How much faster than this effort the runner could probably race, as a share of its time. An everyday run says little
 * about racing. A run well quicker than this runner's usual pace, or with a much higher heart rate, says a lot.
 *
 * The room reaches down to a 5 km race at 0.8 of the usual pace and no further, whatever the effort. So of two efforts
 * the weaker one never points to the faster race, and a quicker effort never has a slower fast end.
 */
function roomToGoFaster(effort, races, usual) {
  if (effort.kind !== 'effort') return { room: 0, isKnown: true }
  const { pace: usualPace, beats } = usual(effort.run.sport ?? 'run')
  let room = UNKNOWN_ROOM
  if (usualPace !== null) {
    const worthPace = (effort.sec / (effort.distanceM / 1000)) * (LIFT_M / effort.distanceM) ** (EXPONENT - 1)
    room = Math.min(MAX_ROOM, Math.max(0, 1 - ((1 - RACE_LIFT) * usualPace) / worthPace))
  }
  const hr = positive(effort.run.avgHr)
  if (hr !== null && beats !== null && hr - beats >= HARD_BEATS) room = Math.min(room, EASY_ROOM - 0.01)
  // A race shows what is there, so the room ends at the time that race is worth over this distance. The further apart
  // the two distances, the less a race says: the same leeway per doubling as in the range.
  for (const race of races) {
    const apart = Math.abs(Math.log2(effort.distanceM / race.distanceM))
    const worthSec = race.sec * (effort.distanceM / race.distanceM) ** EXPONENT * (1 - PER_DOUBLING * apart)
    room = Math.min(room, Math.max(0, 1 - worthSec / effort.sec))
  }
  return { room, isKnown: usualPace !== null }
}

/** Time the weather and the hills probably cost on that day. The estimate itself is for a cool, flat race. */
function lostToConditions(run) {
  if (!run || run.sport === 'treadmill') return 0
  const feels = num(run.weather?.apparentC) ?? num(run.weather?.tempC) ?? 0
  const climb = (positive(run.elevationGainM) ?? 0) / ((positive(run.distanceM) ?? Infinity) / 1000)
  return Math.min(0.06, Math.max(0, feels - 16) * 0.003 + Math.max(0, climb - 5) * 0.0025)
}

/**
 * `checkIns` are read for two things. Chest chosen in one of them stops this answer like the others. And while pain
 * asks for no runs, or for short or easy ones, the range stays and says that it is no reason to race, and nothing
 * here asks for a run.
 */
export function raceRange({ runs, profile, distanceM, nowIso, checkIns } = {}) {
  const target = positive(distanceM)
  const nowMs = toMs(nowIso)
  if (target === null || nowMs === null) {
    return needsInput(target, 'Pick a race distance first.', 'We need a distance to work out a time.')
  }
  const name = distanceName(target)
  const { usable, leftOut } = credibleRuns(runs, nowMs)
  // A recording too fast to place is no basis for a range. The answer says that one was left out.
  const heldBack = heldBackText(leftOut.filter((r) => r.distanceM >= MIN_EFFORT_M), nowMs - WINDOW_DAYS * DAY_MS)
  const held = heldBack ? ` ${heldBack}` : ''
  const stop = medicalStop({ checkIns, nowMs, offset: num(usable[usable.length - 1]?.run.utcOffsetMin) ?? 0 })
  if (stop) return { ...needsInput(target, stop.headline, stop.detail), status: 'stop' }
  const care = careFor({ checkIns, runs, nowMs, offset: latestOffset(usable, profile) })
  const painful = care && care.stage !== 'no_hard' ? `You reported ${care.told} ${care.when}` : null
  const unbroken = bestEffort({ usable, profile, nowMs, target })
  const { found, hadStops } = unbroken
  // No unbroken stretch long enough, but runs with stops in them: the whole time of one of those, on the clock.
  const { best, ends, longestM, weekKm } = unbroken.best || !hadStops ? unbroken : clockRange({ usable, profile, nowMs, target })

  if (!best) {
    // Runs are timed over the distances in DISTANCES, so the shortest of those that would do is the one to ask for.
    const needed = DISTANCES.find((d) => d.distanceM >= Math.max(MIN_EFFORT_M, target / MAX_STRETCH - 1e-6))
    const soFar = found
      ? 'Your recent efforts are too short to say anything honest about this distance.'
      : 'We have no recent effort to work from yet.'
    if (!needed) {
      // Past four and a half marathons no timed stretch is long enough. Rounded up, so a race of that length is enough.
      const raceText = formatKm(Math.ceil(target / MAX_STRETCH / 100 - 1e-9) * 100)
      return needsInput(
        target,
        `We need a long race result before we can estimate ${name}.`,
        `Tell us a race result of ${raceText} or further from the last ${WINDOW_DAYS} days. ${soFar}${held}`,
      )
    }
    return needsInput(
      target,
      `We need a longer recent run before we can estimate ${name}.`,
      `${
        // Today says not to run, or to keep runs short and easy. An unbroken run for our sake would be neither.
        painful ? `${painful}, so this can wait. Once you are running as usual again, run` : 'Run'
      } ${inSentence(needed.label, true)} or further without stopping, or tell us a race result from the last ${WINDOW_DAYS} days. ${
        hadStops ? 'Your recent runs of that length had stops in them, and we only count unbroken stretches.' : soFar
      }${held}`,
    )
  }

  const { doublings, ageDays, indoors, room, isKnown, daysOff } = best
  const isClock = best.kind === 'clock'
  const isRace = !isClock && best.kind !== 'effort'
  const looksEasy = room >= EASY_ROOM
  const { lowSec, midSec, highSec } = ends

  // Checked against real runners, a marathon worked out from a shorter race misses by more than any other distance does.
  const isStretched = target >= MARATHON_M * 0.99 && best.distanceM < LONG_M
  const isFar = doublings > 1.25
  const shortOnDistance = target >= 10000 - 1 && longestM < target / 2
  const lastRunMs = Math.max(best.ms, usable.length ? usable[usable.length - 1].startMs : 0)
  const isAway = lastRunMs < nowMs - WINDOW_MS

  // Most important first: all of them count, and the first two are told.
  const doubts = []
  if (looksEasy) doubts.push(isKnown ? 'we have not seen you run hard lately' : 'we cannot tell yet how hard that run was for you')
  if (shortOnDistance) doubts.push('your longest recent run is under half the race distance')
  if (isStretched) doubts.push(`a marathon is hard to judge from a ${isFar ? 'much ' : ''}shorter distance`)
  if (isAway) doubts.push('we have no runs from the last 30 days')
  else if (daysOff) doubts.push('you have had a break since then')
  if (isClock) doubts.push('it counts the time you were stopped')
  else if (!looksEasy && !isRace) doubts.push('it comes from a training run')
  if (indoors) doubts.push('it was on a treadmill')
  if (isStretched && !isAway && weekKm === null) doubts.push('we cannot tell yet how far you run in a week')
  else if (isStretched && !isAway && weekKm < LOW_WEEK_KM) doubts.push(`you have run about ${Math.round(weekKm)} km a week lately`)
  if (isFar && !isStretched) doubts.push('the race is a very different distance')
  if (ageDays > 45) doubts.push('that effort is more than 45 days old')
  const confidence = looksEasy || isClock || (isStretched && isFar) ? 'low' : (['high', 'medium'][doubts.length] ?? 'low')
  // A doubt that begins with "it" goes in front, so that "it" is read as the estimate and not as the run named before it.
  const told = doubts.slice(0, 2).sort((a, b) => Number(b.startsWith('it ')) - Number(a.startsWith('it ')))
  const sure = {
    high: 'We are fairly sure, because it comes from a recent race of a similar length.',
    medium: `We are moderately sure, because ${doubts[0]}.`,
    low: `We are not very sure, because ${told.join(' and ')}.`,
  }[confidence]

  const basisDay = formatDay(best.date, best.utcOffsetMin)
  const basisName = distanceLabel(best.distanceM)
  const basisWords = inSentence(basisName)
  const source = {
    race: `your ${basisWords} race`,
    declared: `the ${basisWords} race you told us about`,
    effort: `your fastest ${basisWords} without stopping`,
    clock: `the whole time of your ${formatKm(best.distanceM)} run`,
  }[best.kind]
  const wide = isTooWide({ lowSec, midSec, highSec })

  const caveats = []
  if (painful) caveats.push(`${painful}. This range is what your runs point to. It does not say that you should race.`)
  if (isAway) {
    caveats.push('You have no recorded runs from the last 30 days. After a break, expect to be slower than this until you have built back up.')
  }
  if (!isAway && daysOff) {
    caveats.push(`We allowed for a break of ${daysOff} days without a recorded run. It can take a few weeks to get back to where you were.`)
  }
  if (shortOnDistance) {
    caveats.push(
      `Your longest recent run is ${formatKm(longestM)}, less than half the race distance, so the last part may be harder than this suggests.`,
    )
  }
  if (isStretched) {
    caveats.push('Most people run a marathon slower than a shorter race suggests, more so on fewer kilometres a week, so we added time for that.')
  }
  // A wide range already names the result that would narrow it, in `detail`.
  if (looksEasy) caveats.push(`Most people race faster than they train, so we left room at the fast end.${wide ? '' : ' A race result will narrow this.'}`)
  caveats.push(RACE_CAVEAT)

  return {
    status: 'ok',
    headline: rangeHeadline({ name, lowSec, highSec, wide, isClock, isRace, looksEasy, isKnown }),
    detail: [
      `This comes from ${source}, ${formatClock(best.sec)} ${isClock ? 'from start to finish, stops included, ' : ''}on ${basisDay}.`,
      isClock ? 'None of your recent runs has an unbroken stretch long enough, so your breaks are counted as part of the race.' : null,
      sure,
      // Not an instruction to race: after pain or a break, a hard effort is the wrong thing to be sent off to do.
      wide ? `A recent ${narrowingRace(target)} would narrow it most, when you are ready to run one.` : null,
      heldBack,
    ].filter(Boolean).join(' '),
    confidence,
    sure,
    numbers: [
      { label: 'Fast end', value: formatClock(lowSec) },
      { label: 'Most likely', value: formatClock(midSec) },
      { label: 'Slow end', value: formatClock(highSec) },
      { label: 'Based on', value: `${basisName} in ${formatClock(best.sec)}${isClock ? ', stops included' : ''}` },
      { label: 'Date of that effort', value: basisDay },
    ],
    caveat: caveats.join(' '),
    distanceM: target,
    lowSec,
    midSec,
    highSec,
    // `date` is the start of a run with its offset, or the plain day of a race the runner typed in, which has none.
    basis: {
      kind: best.kind, distanceM: best.distanceM, sec: best.sec, date: best.date, utcOffsetMin: best.utcOffsetMin, runId: best.runId,
    },
  }
}

// ---- words for the range, and the estimate for a runner who takes walk breaks. Nothing here changes how a time is worked out. ----

// From here on the fast and the slow end are too far apart to pace a race by, or to pick a goal from: at 20% of the
// middle time that is 6 minutes over a 30-minute 5 km, and 48 minutes over a 4-hour marathon.
const TOO_WIDE = 0.2

function isTooWide({ lowSec, midSec, highSec }) {
  return (highSec - lowSec) / midSec > TOO_WIDE
}

/** The one result that would narrow a wide range most: a race of about half the distance, or of the distance itself. */
function narrowingRace(target) {
  const half = [...DISTANCES].reverse().find((d) => d.distanceM >= 5000 && d.distanceM <= target * 0.55)
  const label = half ? half.label : distanceLabel(target)
  return /marathon/i.test(label) ? `${label.toLowerCase()} result` : `${label} race result`
}

/** "You can honestly aim for" is kept for a range that rests on a race. A training run is given in softer words. */
function rangeHeadline({ name, lowSec, highSec, wide, isClock, isRace, looksEasy, isKnown }) {
  const range = `${formatClock(lowSec)} to ${formatClock(highSec)}`
  if (isClock) return `With your walk breaks counted, ${name} may take about ${range}.`
  if (wide) return `${name[0].toUpperCase()}${name.slice(1)} could take you anywhere from ${range}. That is too wide to plan on.`
  if (looksEasy) return `A fair range for ${name} is ${range}, ${isKnown ? 'as we have not seen you run hard' : 'from the few runs we have'}.`
  return isRace ? `You can honestly aim for ${name} in ${range}.` : `Your training points to ${name} in ${range}.`
}

const CLOCK_RUNS = 3 // fewer runs with stops than this say too little about what a usual day is

/**
 * For a runner with no unbroken stretch long enough: a whole run on the clock, start to finish, stops and all. They
 * would take those breaks in a race as well. Of their recent runs with stops it is the middle one, not the best, and
 * the slower of two middle ones. `best` is null when there are fewer than three.
 */
function clockRange({ usable, profile, nowMs, target }) {
  const runs = usable
    .filter((r) => stoppedOnTheWay(r, target, nowMs))
    .map(({ run, startMs, distanceM }) => ({ run, distanceM, sec: positive(run.elapsedSec), ms: startMs }))
    .filter((e) => e.sec !== null && isPossibleTime(e.distanceM, e.sec))
    .sort((a, b) => a.sec / a.distanceM ** EXPONENT - b.sec / b.distanceM ** EXPONENT)
  if (runs.length < CLOCK_RUNS) return { best: null }
  const { run, ...middle } = runs[Math.floor(runs.length / 2)]
  const best = { ...middle, run, kind: 'clock', date: run.startAt, utcOffsetMin: offsetOf(run.utcOffsetMin), runId: runId(run) }
  // The same sum as for every other effort, with no room at the fast end: this is not a run to be beaten by racing.
  const longestM = longestRecent({ usable, profile, nowMs })
  const lacking = Math.min(1, Math.max(0, 1 - longestM / (target * 0.7)))
  const weekKm = weeklyKm(usable, nowMs)
  Object.assign(best, rangeFrom(best, { target, nowMs, lacking, weekKm, gap: recentBreak(usable, nowMs), races: [], usual: null, racedLow: null }))
  const midSec = Math.round(best.mid)
  return { best, ends: { lowSec: Math.min(midSec - 1, Math.round(best.low)), midSec, highSec: Math.max(midSec + 1, Math.round(best.high)) }, longestM, weekKm }
}

function needsInput(distanceM, headline, detail) {
  return {
    status: 'needs_input',
    headline,
    detail,
    confidence: 'low',
    sure: null,
    numbers: [],
    caveat: null,
    distanceM,
    lowSec: null,
    midSec: null,
    highSec: null,
    basis: null,
  }
}

/** '5 km' -> 'a 5 km race', 'Half marathon' -> 'a half marathon' */
function distanceName(distanceM) {
  const label = distanceLabel(distanceM)
  if (/marathon/i.test(label)) return inSentence(label, true)
  return `${/^(?:8|11\b|18\b)/.test(label) ? 'an' : 'a'} ${label} race`
}

/** A distance label as it reads inside a sentence: 'Half marathon' -> 'half marathon', or 'a half marathon'. '5 km' stays. */
function inSentence(label, withArticle = false) {
  if (!/marathon/i.test(label)) return label
  return `${withArticle ? 'a ' : ''}${label.toLowerCase()}`
}

/** Everything from the last 90 days that says something about race fitness. */
function findEfforts({ usable, profile, nowMs }) {
  const sinceMs = nowMs - WINDOW_DAYS * DAY_MS
  const efforts = []
  const add = (effort) => {
    if (effort.distanceM >= MIN_EFFORT_M && isPossibleTime(effort.distanceM, effort.sec)) efforts.push(effort)
  }

  for (const { run, startMs, distanceM } of usable) {
    if (startMs < sinceMs) continue
    const base = { date: run.startAt, utcOffsetMin: offsetOf(run.utcOffsetMin), ms: startMs, runId: runId(run), run }
    const raceM = run.isRace ? (positive(run.raceDistanceM) ?? distanceM) : null
    const officialSec = run.isRace ? officialTime(run, raceM) : null
    if (officialSec !== null) add({ ...base, kind: 'race', distanceM: raceM, sec: officialSec })

    for (const effort of list(run.efforts)) {
      const effortM = positive(effort.distanceM)
      const sec = positive(effort.nonstopSec)
      if (effortM === null || sec === null) continue
      const isWholeRace = raceM !== null && Math.abs(effortM / raceM - 1) <= 0.02
      // An official time beats the watch's own idea of the same race.
      if (officialSec !== null && effortM >= raceM * 0.95) continue
      add({ ...base, kind: isWholeRace ? 'race' : 'effort', distanceM: effortM, sec })
    }
  }

  const declared = profile?.declaredRace
  const declaredM = positive(declared?.distanceM)
  const declaredSec = positive(declared?.timeSec)
  const declaredMs = toMs(declared?.date)
  if (declaredM !== null && declaredSec !== null && declaredMs !== null) {
    if (declaredMs >= sinceMs && declaredMs <= nowMs + DAY_MS) {
      add({ kind: 'declared', distanceM: declaredM, sec: declaredSec, date: declared.date, utcOffsetMin: null, ms: declaredMs, runId: null })
    }
  }
  return efforts
}

/** The official time, or null when it is missing or a typing mistake no human could run. */
function officialTime(run, raceM) {
  const sec = positive(run.officialTimeSec)
  return sec !== null && isPossibleTime(raceM, sec) ? sec : null
}

function longestRecent({ usable, profile, nowMs }) {
  const sinceMs = nowMs - WINDOW_DAYS * DAY_MS
  const distances = usable.filter((r) => r.startMs >= sinceMs).map((r) => r.distanceM)
  const declaredMs = toMs(profile?.declaredLongestAt)
  const declaredKm = positive(profile?.declaredLongestKm)
  if (declaredKm !== null && declaredMs !== null && declaredMs >= sinceMs) distances.push(declaredKm * 1000)
  const raceMs = toMs(profile?.declaredRace?.date)
  if (raceMs !== null && raceMs >= sinceMs) distances.push(positive(profile.declaredRace.distanceM) ?? 0)
  return distances.reduce((a, b) => Math.max(a, b), 0)
}

/** When a prediction was made, or null if it does not say. A bare day counts as the end of that day. */
function madeAt(prediction) {
  const value = prediction.madeAt ?? prediction.at ?? prediction.createdAt ?? prediction.day ?? prediction.date
  const ms = toMs(value)
  if (ms === null) return null
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? ms + DAY_MS : ms
}

/**
 * Checks each race against the latest estimate made before it started. Estimates made later are never used.
 * An estimate worked out afterwards from older runs (`reconstructed`) is used only when there is no real one.
 */
export function scorePredictions({ predictions, races } = {}) {
  const known = list(predictions)
    .map((p) => ({ p, ms: madeAt(p), low: positive(p.lowSec), high: positive(p.highSec), m: positive(p.distanceM) }))
    .filter((k) => k.ms !== null && k.low !== null && k.high !== null && k.m !== null)

  // Per distance, oldest first, with estimates made in time apart from those worked out afterwards.
  const byDistance = new Map()
  known.forEach((k, order) => {
    if (!byDistance.has(k.m)) byDistance.set(k.m, { real: [], later: [] })
    byDistance.get(k.m)[k.p.reconstructed ? 'later' : 'real'].push({ ...k, order })
  })
  const oldestFirst = (a, b) => a.ms - b.ms || b.order - a.order
  for (const group of byDistance.values()) for (const kind of ['real', 'later']) group[kind].sort(oldestFirst)
  const newest = (kind, raceM, startMs) =>
    [...byDistance]
      .filter(([m]) => Math.abs(m / raceM - 1) <= 0.01)
      .map(([, group]) => lastBefore(group[kind], startMs))
      .filter(Boolean)
      .sort(oldestFirst)
      .pop()

  const items = []
  for (const { run, startMs, distanceM } of usableRuns(races).reverse()) {
    if (run.isRace === false) continue
    const raceM = positive(run.raceDistanceM) ?? distanceM
    const actualSec = officialTime(run, raceM) ?? wholeRaceEffort(run, raceM)
    if (actualSec === null) continue
    const before = newest('real', raceM, startMs) ?? newest('later', raceM, startMs)
    if (!before) continue
    const missSec = Math.max(0, before.low - actualSec, actualSec - before.high)
    items.push({
      raceRunId: runId(run),
      distanceM: raceM,
      date: run.startAt,
      utcOffsetMin: offsetOf(run.utcOffsetMin),
      lowSec: before.low,
      highSec: before.high,
      actualSec,
      inside: missSec === 0,
      missSec,
      missPct: round1((missSec / actualSec) * 100),
      reconstructed: Boolean(before.p.reconstructed),
    })
  }
  return { items, hits: items.filter((i) => i.inside).length, total: items.length }
}

/** The last entry made before `ms`, in a list sorted by time. */
function lastBefore(sorted, ms) {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid].ms < ms) lo = mid + 1
    else hi = mid
  }
  return sorted[lo - 1]
}

function wholeRaceEffort(run, raceM) {
  const effort = list(run.efforts).find((e) => Math.abs((num(e.distanceM) ?? 0) / raceM - 1) <= 0.02)
  return positive(effort?.nonstopSec)
}
