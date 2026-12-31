import { formatDay } from './format.js'
import { isJump, jumpBefore } from './jumps.js'
import { credibleRuns, DAY_MS, latestOffset, list, localDay, num, offsetOf, runId, toMs } from './util.js'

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

/** Words for a body area, in lower case. */
export function areaName(area) {
  return AREA_NAMES[area] ?? null
}

/**
 * A sore leg is a physiotherapist's work. Pain we cannot place may be anything, so a doctor is named first: whenever any
 * pain of the last 3 weeks was "somewhere else" or had no place given, and in every answer alike.
 */
export function whoToSee({ checkIns, nowMs }) {
  const unplaced = usableCheckIns(checkIns, nowMs).some((c) => c.pain >= 1 && c.ms >= nowMs - 21 * DAY_MS && !areaName(c.area))
  return unplaced ? 'a doctor or a physiotherapist' : 'a physiotherapist'
}

/**
 * Chest chosen in a check-in, at any level and however long ago. Every answer that would say how to run says this
 * instead. Nothing clears it but the runner taking that check-in away: not time, and not a later day without pain,
 * because neither tells us that somebody has looked at it. Never a cause, and never a physiotherapist.
 */
export function medicalStop({ checkIns, nowMs, offset = 0 }) {
  // Whatever its time: one saved by a server whose clock is a moment ahead of this one counts at once.
  const chest = nowMs === null ? [] : usableCheckIns(checkIns, Infinity).filter((c) => c.area === 'chest' && c.pain >= 1)
  if (!chest.length) return null
  return {
    headline: 'Stop running and get medical help now.',
    detail: `You chose Chest in your check-in on ${formatDay(chest[chest.length - 1].checkIn.at, offset)}. For chest pain, trouble breathing or feeling faint, call your local emergency number. This site cannot tell what it is, so it gives no running advice until a doctor has said you can run again. Then remove that check-in, and your answers come back.`,
    count: chest.length,
    checkInIds: chest.map((c) => c.checkIn.id).filter((id) => id != null),
  }
}

/** Check-ins with a time and a pain score, up to now, oldest first. */
function usableCheckIns(checkIns, nowMs) {
  return list(checkIns)
    .map((c) => ({ checkIn: c, ms: toMs(c.at), pain: num(c.pain), area: c.area ?? null, side: c.side ?? null }))
    .filter((c) => c.ms !== null && c.ms <= nowMs && c.pain !== null && c.pain >= 0)
    .sort((a, b) => a.ms - b.ms)
}

/**
 * Pain over the last few days. `active` means training should stay easy: sore or worse at any point, or a niggle that
 * the latest check-in has not cleared.
 */
export function recentPain({ checkIns, nowMs, days = 7 }) {
  const recent = usableCheckIns(checkIns, nowMs).filter((c) => c.ms >= nowMs - days * DAY_MS)
  const painful = recent.filter((c) => c.pain >= 1)
  const max = painful.reduce((m, c) => Math.max(m, c.pain), 0)
  const worst = painful.filter((c) => c.pain === max).pop() ?? null
  return {
    max,
    area: worst?.area ?? null,
    active: max >= 2 || (max === 1 && recent[recent.length - 1].pain >= 1),
  }
}

export function painPattern({ checkIns, runs, nowIso } = {}) {
  const nowMs = toMs(nowIso)
  return patternFrom({ checkIns, nowMs, usable: nowMs === null ? [] : credibleRuns(runs, nowMs).usable })
}

/** The same answer for callers that have already sorted the runs out. */
export function patternFrom({ checkIns, nowMs, usable }) {
  const stop = medicalStop({ checkIns, nowMs, offset: latestOffset(usable) })
  if (stop) return { status: 'stop', area: 'chest', side: null, runsBefore: [], ...stop }
  const all = nowMs === null ? [] : usableCheckIns(checkIns, nowMs).filter((c) => c.pain >= 1)
  const recent = all.filter((c) => c.ms >= nowMs - 21 * DAY_MS)
  if (!recent.length) {
    return {
      status: 'none',
      area: null,
      side: null,
      count: 0,
      headline: 'No pain pattern in your check-ins.',
      detail: 'You have not reported pain in the last 3 weeks. Keep checking in after runs so a pattern shows early.',
      runsBefore: [],
    }
  }

  const offset = latestOffset(usable)
  const groups = new Map()
  for (const c of recent) {
    if (!groups.has(c.area)) groups.set(c.area, [])
    groups.get(c.area).push(c)
  }
  const found = [...groups].map(([area, items]) => describeGroup(area, items, offset, nowMs))
  found.sort((a, b) => b.rank - a.rank || b.max - a.max || b.count - a.count || b.lastMs - a.lastMs)
  const top = found[0]

  const status = top.rank > 0 ? 'see_physio' : 'watch'
  const name = areaName(top.area)
  const where = name ? `${sideWord(top.side)}${name} pain` : 'pain'
  const days = `${top.count} ${top.count === 1 ? 'day' : 'days'}`
  const runsBefore = findRunsBefore(all.filter((c) => c.area === top.area), usable)

  let headline
  let detail
  if (status === 'see_physio') {
    headline = `Please see ${whoToSee({ checkIns, nowMs })} about your ${where}.`
    const why = {
      3: 'You reported pain that made you stop a run in the last 14 days.',
      2: `You reported it on ${days} in the last 3 weeks.`,
      1: `You reported it on ${days} in the last 3 weeks, and it was worse the last time.`,
    }[top.rank]
    detail = `${why} That is worth having checked in person. This site cannot tell you what is causing it. Until then, rest or keep runs short and easy, and stop if it hurts.`
  } else {
    headline = name ? `Keep an eye on your ${sideWord(top.side)}${name}.` : 'Keep an eye on that pain.'
    // Sore this week means rest on Today and in the plan, so it does here as well.
    const sore = recentPain({ checkIns, nowMs }).max >= 2
    detail = `You reported ${where} on ${days} in the last 3 weeks. That is not a clear pattern yet. ${sore ? 'Rest until it settles, then keep runs easy' : 'Keep runs easy while you feel it'}, and check in after each one.`
  }
  if (runsBefore.some((r) => isJump(r.distanceM, r.longestBeforeM))) {
    detail += ' A longer run than usual came shortly before it started. That does not prove it was the cause.'
  }
  return { status, area: top.area, side: top.side, count: top.count, headline, detail, runsBefore }
}

function sideWord(side) {
  return side === 'left' || side === 'right' ? `${side} ` : ''
}

function describeGroup(area, items, offset, nowMs) {
  const worstByDay = new Map()
  for (const c of items) {
    const day = localDay(c.ms, offset)
    worstByDay.set(day, Math.max(worstByDay.get(day) ?? 0, c.pain))
  }
  const daily = [...worstByDay.values()] // items are oldest first, so days are too
  const last = daily[daily.length - 1]
  const madeStop = items.some((c) => c.pain >= 3 && c.ms >= nowMs - 14 * DAY_MS)
  // Without a body area we cannot say it is the same pain, so only pain that stopped a run counts.
  const repeated = area !== null && daily.length >= 3
  const rising = area !== null && daily.length >= 2 && last >= 2 && last > Math.min(...daily)
  const sides = new Set(items.map((c) => c.side).filter(Boolean))
  return {
    area,
    side: sides.size > 1 ? 'both' : ([...sides][0] ?? null),
    count: daily.length,
    max: Math.max(...daily),
    lastMs: items[items.length - 1].ms,
    rank: madeStop ? 3 : repeated ? 2 : rising ? 1 : 0,
  }
}

/** Runs in the 7 days up to the first check-in of this spell of pain. A gap of 21 days starts a new spell. */
function findRunsBefore(sameArea, usable) {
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
