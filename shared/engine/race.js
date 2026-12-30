import { formatClock, formatDay, formatKm } from './format.js'
import { WINDOW_MS } from './jumps.js'
import {
  credibleRuns, DAY_MS, DISTANCES, distanceLabel, isPossibleTime, list, num, positive, round1, runId, toMs, usableRuns,
} from './util.js'

const WINDOW_DAYS = 90
const MIN_EFFORT_M = 1500
const MAX_STRETCH = 4.5
const EXPONENT = 1.06

const RACE_CAVEAT = 'This assumes a flat course, cool weather and a steady start. Hills, heat or a fast start will cost time.'

export function raceRange({ runs, profile, distanceM, nowIso } = {}) {
  const target = positive(distanceM)
  const nowMs = toMs(nowIso)
  if (target === null || nowMs === null) {
    return needsInput(target, 'Pick a race distance first.', 'We need a distance to work out a time.')
  }
  const name = distanceName(target)
  const { usable } = credibleRuns(runs, nowMs)
  const all = findEfforts({ usable, profile, nowMs })
  const candidates = all.filter((e) => target <= e.distanceM * MAX_STRETCH + 1e-6)

  if (!candidates.length) {
    const needed = DISTANCES.find((d) => d.distanceM >= Math.max(MIN_EFFORT_M, target / MAX_STRETCH - 1e-6))
    const neededText = needed ? needed.label : formatKm(target / MAX_STRETCH)
    return needsInput(
      target,
      `We need a longer recent run before we can estimate ${name}.`,
      `Run ${neededText} or further without stopping, or tell us a race result from the last ${WINDOW_DAYS} days. ${
        all.length
          ? 'Your recent efforts are too short to say anything honest about this distance.'
          : 'We have no recent effort to work from yet.'
      }`,
    )
  }

  for (const e of candidates) e.predicted = e.sec * (target / e.distanceM) ** EXPONENT
  // Candidates are oldest first, so an equally good newer effort wins.
  const best = candidates.reduce((a, b) => (b.predicted <= a.predicted ? b : a))

  const doublings = Math.abs(Math.log2(target / best.distanceM))
  const ageDays = Math.max(0, (nowMs - best.ms) / DAY_MS)
  const isRace = best.kind !== 'effort'
  const widen = 0.015 * doublings + 0.01 * (ageDays / 30)
  const midSec = Math.round(best.predicted)
  const lowSec = Math.min(midSec - 1, Math.round(best.predicted * (1 - 0.02 - widen)))
  const highSec = Math.max(midSec + 1, Math.round(best.predicted * (1.03 + widen + (isRace ? 0 : 0.02))))

  const longestM = longestRecent({ usable, profile, nowMs })
  const shortOnDistance = target >= 10000 - 1 && longestM < target / 2
  const lastRunMs = Math.max(best.ms, usable.length ? usable[usable.length - 1].startMs : 0)
  const isAway = lastRunMs < nowMs - WINDOW_MS

  const doubts = []
  if (!isRace) doubts.push('it comes from a training run, not a race')
  if (doublings > 1.25) doubts.push('the race is a very different distance from that effort')
  if (ageDays > 45) doubts.push('that effort is more than 45 days old')
  if (shortOnDistance) doubts.push('your longest recent run is under half the race distance')
  if (isAway) doubts.push('we have no runs from the last 30 days')
  const confidence = ['high', 'medium'][doubts.length] ?? 'low'
  const sure = {
    high: 'We are fairly sure, because it comes from a recent race of a similar length.',
    medium: `We are moderately sure, because ${doubts[0]}.`,
    low: `We are not very sure, because ${joinWords(doubts)}.`,
  }[confidence]

  const basisDay = best.runId === null ? formatDay(best.date) : formatDay(best.date, best.offset)
  const basisName = distanceLabel(best.distanceM)
  const source = {
    race: `your ${basisName} race`,
    declared: `the ${basisName} race you told us about`,
    effort: `your fastest ${basisName} without stopping`,
  }[best.kind]

  const caveats = []
  if (isAway) {
    caveats.push('You have no recorded runs from the last 30 days. After a break, expect to be slower than this until you have built back up.')
  }
  if (shortOnDistance) {
    caveats.push(
      `Your longest recent run is ${formatKm(longestM)}, less than half the race distance, so the end of the race may feel much harder than this suggests.`,
    )
  }
  if (!isRace) caveats.push('If you were not running hard that day, you may be able to go faster.')
  caveats.push(RACE_CAVEAT)

  return {
    status: 'ok',
    headline: `You can honestly aim for ${name} in ${formatClock(lowSec)} to ${formatClock(highSec)}.`,
    detail: `This comes from ${source}, ${formatClock(best.sec)} on ${basisDay}. ${sure}`,
    confidence,
    numbers: [
      { label: 'Fast end', value: formatClock(lowSec) },
      { label: 'Most likely', value: formatClock(midSec) },
      { label: 'Slow end', value: formatClock(highSec) },
      { label: 'Based on', value: `${basisName} in ${formatClock(best.sec)}` },
      { label: 'Date of that effort', value: basisDay },
    ],
    caveat: caveats.join(' '),
    distanceM: target,
    lowSec,
    midSec,
    highSec,
    basis: { kind: best.kind, distanceM: best.distanceM, sec: best.sec, date: best.date, runId: best.runId },
  }
}

function needsInput(distanceM, headline, detail) {
  return {
    status: 'needs_input',
    headline,
    detail,
    confidence: 'low',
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
  if (/marathon/i.test(label)) return `a ${label.toLowerCase()}`
  return `${/^(?:8|11\b|18\b)/.test(label) ? 'an' : 'a'} ${label} race`
}

function joinWords(items) {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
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
    const base = { date: run.startAt, ms: startMs, runId: runId(run), offset: num(run.utcOffsetMin) ?? 0 }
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
      add({ kind: 'declared', distanceM: declaredM, sec: declaredSec, date: declared.date, ms: declaredMs, runId: null })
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

  const items = []
  for (const { run, startMs, distanceM } of usableRuns(races).reverse()) {
    if (run.isRace === false) continue
    const raceM = positive(run.raceDistanceM) ?? distanceM
    const actualSec = officialTime(run, raceM) ?? wholeRaceEffort(run, raceM)
    if (actualSec === null) continue
    const before = known
      .filter((k) => k.ms < startMs && Math.abs(k.m / raceM - 1) <= 0.01)
      .sort((a, b) => Number(Boolean(a.p.reconstructed)) - Number(Boolean(b.p.reconstructed)) || b.ms - a.ms)[0]
    if (!before) continue
    const missSec = Math.max(0, before.low - actualSec, actualSec - before.high)
    items.push({
      raceRunId: runId(run),
      distanceM: raceM,
      date: run.startAt,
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

function wholeRaceEffort(run, raceM) {
  const effort = list(run.efforts).find((e) => Math.abs((num(e.distanceM) ?? 0) / raceM - 1) <= 0.02)
  return positive(effort?.nonstopSec)
}
