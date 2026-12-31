import { formatClock, formatDuration, formatKm, formatPace } from './format.js'
import { DAY_MS, FASTEST_KM_SEC, list, localDay, looksLikeWalk, median, num, paceOf, positive, round1, runId, toMs, usableRuns } from './util.js'

const MIN_SIMILAR = 3
const USUAL_SPREADS = 1.5
const HOT_C = 22
const HOTTER_BY_C = 4
const HR_GAP = 6
// About a whole training zone above this runner's own usual, and well outside their day-to-day change. From there we
// stop describing and say who to ask. A coach's rule of thumb, not a medical threshold.
const HR_FAR_ABOVE = 20
const EFFORT_EASY = 3
const EFFORT_HARD = 8

// Rough costs in percent of pace, used only to judge whether something is big enough to matter. Never shown.
const HEAT_COST = 0.35 // per degree above a mild day
const HILL_COST = 0.35 // per metre of climbing per km
const BEAT_COST = 0.5 // per heartbeat below usual
const MATTERS = 0.2 // explains less of the change than this: not worth naming
const EXPLAINS = 0.35 // explains this much or more: a likely reason

// When two reasons are equally strong, the more specific one comes first. Stops explain the clock, not the pace.
const ORDER = ['easier_effort', 'harder_effort', 'heat', 'hills', 'day_before', 'sleep', 'stops']

export { fastestKm, feelsLike }

export function explainRun({ run, runs, checkIns } = {}) {
  const pace = paceOf(run)
  const startMs = toMs(run?.startAt)
  const stops = stopsReason(run)
  const earlier = startMs === null ? [] : earlierRuns(run, runs, startMs)
  const similar = pace === null ? [] : earlier.filter((r) => isSimilar(r, run))

  if (similar.length < MIN_SIMILAR) {
    const have = similar.length === 0 ? 'no' : similar.length === 1 ? 'only one' : 'only two'
    return {
      status: 'needs_input',
      headline: 'Not enough similar runs to compare with yet.',
      detail:
        pace === null
          ? 'This run has no usable distance or time, so we cannot compare it.'
          : `We need 3 runs of a similar length from the 120 days before this one, and found ${have === 'no' ? 'none' : have}. A few more runs and we can say something fair.`,
      confidence: 'low',
      sure: null,
      numbers: [
        ...(pace === null ? [] : [{ label: 'This run', value: formatPace(pace) }]),
        { label: 'Similar runs found', value: String(similar.length) },
      ],
      caveat: null,
      verdict: 'not_enough',
      deltaSecPerKm: null,
      deltaPct: null,
      comparedWith: similar.length,
      reasons: stops ? [stops] : [],
    }
  }

  const paces = similar.map(paceOf)
  const usual = median(paces)
  const spreadPct = (median(paces.map((p) => Math.abs(p - usual))) / usual) * 100
  const deltaPct = ((pace - usual) / usual) * 100
  // Half of all ordinary runs are further from the middle than the usual spread, so a real change has to be bigger than that.
  const isUsual = Math.abs(deltaPct) < Math.max(2, spreadPct * USUAL_SPREADS)
  const verdict = isUsual ? 'usual' : deltaPct > 0 ? 'slower' : 'faster'
  // From the paces as shown, so the gap always matches the two numbers next to it.
  const deltaSecPerKm = Math.round(pace) - Math.round(usual)

  const context = { run, runs, startMs, similar, earlier, checkIns, verdict, deltaPct: Math.abs(deltaPct) }
  const effort = readEffort(context)
  const reasons = isUsual
    ? []
    : [effortReason, heatReason, hillsReason, dayBeforeReason, sleepReason]
        .map((find) => find(context, effort))
        .filter(Boolean)
  reasons.sort(
    (a, b) =>
      Number(b.strength === 'likely') - Number(a.strength === 'likely') || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind),
  )
  const paceReasons = reasons.length
  if (stops) reasons.push(stops)

  const top = paceReasons ? reasons[0] : null
  const isWalk = !top && looksLikeWalk(run, usual)
  const confidence = isUsual
    ? similar.length >= 6
      ? 'high'
      : 'medium'
    : top?.strength === 'likely'
      ? similar.length >= 6
        ? 'high'
        : 'medium'
      : 'low'
  // An ordinary run that we are fairly sure about needs no sentence on how sure we are.
  const sure = verdict !== 'usual' || confidence !== 'high' ? sureText(confidence, top) : null

  return {
    status: 'ok',
    headline: headline({ verdict, deltaSecPerKm, usual, top, isWalk, isHard: effort.isHard, cooler: coolerDay(context) }),
    detail: detail({ context, effort, top, sure, count: similar.length }),
    confidence,
    sure,
    numbers: [
      { label: 'This run', value: formatPace(pace) },
      { label: 'Your usual pace for this distance', value: formatPace(usual) },
      { label: 'Difference', value: isUsual ? 'within your normal range' : `${gapText(deltaSecPerKm)} ${verdict}` },
      { label: 'Similar runs compared', value: String(similar.length) },
    ],
    caveat:
      verdict === 'usual' || !top
        ? 'Pace is measured without the time you were stopped.'
        : 'This shows what was different about the run. It cannot prove what caused the change in pace.',
    verdict,
    deltaSecPerKm,
    deltaPct: round1(deltaPct),
    comparedWith: similar.length,
    reasons,
  }
}

// ---- which runs to compare with ----

function earlierRuns(run, runs, startMs) {
  const id = runId(run)
  return usableRuns(runs, startMs)
    .filter((r) => r.startMs < startMs && r.startMs >= startMs - 120 * DAY_MS)
    .map((r) => r.run)
    .filter((r) => r !== run && (id === null || runId(r) !== id) && (r.sport ?? 'run') === (run.sport ?? 'run'))
}

function isSimilar(other, run) {
  return paceOf(other) !== null && Math.abs(num(other.distanceM) / num(run.distanceM) - 1) <= 0.25 + 1e-9
}

/** The middle value across runs, or null unless at least three runs have one. */
function typical(runs, read) {
  const values = runs.map(read).filter((v) => num(v) !== null)
  return values.length >= MIN_SIMILAR ? median(values) : null
}

// ---- how hard it was ----

function readEffort({ run, similar, checkIns }) {
  const hr = positive(run.avgHr)
  const usualHr = typical(similar, (r) => positive(r.avgHr))
  const hrGap = hr !== null && usualHr !== null ? Math.round(hr) - Math.round(usualHr) : null
  const felt = feltEffort(run, checkIns)

  // Hard repeats with slow jogs between them have a slow average, so look for a fast stretch or a high peak.
  const usualKm = typical(similar, fastestKm)
  const km = fastestKm(run)
  const hadFastStretch = km !== null && usualKm !== null && km <= usualKm * 0.95
  const usualMax = typical(similar, (r) => positive(r.maxHr))
  const hadHighPeak = positive(run.maxHr) !== null && usualMax !== null && run.maxHr >= usualMax + 5

  // Heart rate moves from day to day, and more in some people and with some sensors.
  const usualSpread = usualHr === null ? 0 : typical(similar, (r) => (positive(r.avgHr) === null ? null : Math.abs(r.avgHr - usualHr)))
  const enough = Math.max(HR_GAP, usualSpread * 2)
  const hrLow = hrGap !== null && hrGap <= -enough
  // Heat raises heart rate at the same effort, so a hot day needs a bigger gap before we say the runner worked harder.
  const here = feelsLike(run)
  const usualFeel = typical(similar, feelsLike)
  const fromHeat = here === null || usualFeel === null ? 0 : Math.max(0, here - Math.max(usualFeel, 16)) * 0.6
  const hrHigh = hrGap !== null && hrGap >= enough + fromHeat
  const feltEasy = felt !== null && felt <= EFFORT_EASY
  const feltHard = felt !== null && felt >= EFFORT_HARD
  const isHard = feltHard || hrHigh || hadFastStretch || hadHighPeak || run.isRace === true
  return {
    hr,
    usualHr: usualHr === null ? null : Math.round(usualHr),
    hrGap,
    felt,
    hrHigh,
    // Heat does not make a very high heart rate less worth a word, so this one is not adjusted for it.
    hrFarAbove: hrGap !== null && hrGap >= Math.max(HR_FAR_ABOVE, usualSpread * 4),
    feltHard,
    hadFastStretch,
    isHard,
    // A slow, low heart rate run that felt tough is not an easy run.
    isEasy: (hrLow || feltEasy) && !isHard && !(felt !== null && felt >= 7),
    hrLow,
    feltEasy,
  }
}

function feltEffort(run, checkIns) {
  const id = run.id ?? null
  const providerId = run.providerRunId ?? null
  const match = list(checkIns)
    .filter((c) => positive(c.effort) !== null)
    .filter(
      (c) =>
        (id !== null && c.runId === id) ||
        (providerId !== null && c.providerRunId === providerId && (c.runId === null || c.runId === undefined)),
    )
    .sort((a, b) => (toMs(a.at) ?? 0) - (toMs(b.at) ?? 0))
    .pop()
  return match ? num(match.effort) : null
}

function fastestKm(run) {
  const effort = list(run.efforts).find((e) => Math.abs((num(e.distanceM) ?? 0) - 1000) <= 1)
  const times = [positive(effort?.nonstopSec), ...list(run.splits).map((s) => positive(s.sec))].filter(
    (t) => t !== null && t >= FASTEST_KM_SEC, // quicker than that is a GPS error, not a fast stretch
  )
  return times.length ? Math.min(...times) : null
}

// ---- reasons ----

function heartNumbers({ hr, usualHr }) {
  return hr === null || usualHr === null
    ? []
    : [
        { label: 'Average heart rate', value: `${Math.round(hr)} bpm` },
        { label: 'Your usual', value: `${usualHr} bpm` },
      ]
}

function effortReason({ run, verdict, deltaPct }, effort) {
  const numbers = heartNumbers(effort)
  if (effort.felt !== null) numbers.push({ label: 'How hard it felt', value: `${effort.felt} out of 10` })

  if (verdict === 'slower' && effort.isEasy) {
    const why = effort.hrLow
      ? `Your heart rate averaged ${Math.round(effort.hr)}, about ${-effort.hrGap} beats below your usual ${effort.usualHr}.`
      : `You rated it ${effort.felt} out of 10.`
    // A few beats less cannot account for a very slow run on their own.
    const isLikely = effort.feltEasy || (-effort.hrGap * BEAT_COST) / deltaPct >= EXPLAINS
    return {
      kind: 'easier_effort',
      strength: isLikely ? 'likely' : 'possible',
      text: `${isLikely ? 'You took this one easier.' : 'You may have taken this one easier.'} ${why} An easy run is not a bad run.`,
      numbers,
    }
  }
  // Only the runner can say that they worked harder. A watch can say that the heart beat faster, which has other causes too.
  if (verdict === 'faster' && (effort.feltHard || run.isRace === true)) {
    const why = effort.feltHard ? `You rated it ${effort.felt} out of 10.` : 'You marked it as a race.'
    return { kind: 'harder_effort', strength: 'likely', text: `You worked harder on this one. ${why}`, numbers }
  }
  if (verdict === 'faster' && effort.hrHigh) return { kind: 'harder_effort', strength: 'possible', text: heartText(effort), numbers }
  return null
}

/** A heart rate above this runner's usual: what it may mean, and when it is far above, who to ask. Never what it is. */
function heartText(effort) {
  return `Your heart rate averaged ${Math.round(effort.hr)}, about ${effort.hrGap} beats above your usual ${effort.usualHr}. That can mean a harder effort, but heat, illness or a loose watch can do it too.${
    effort.hrFarAbove ? ' If you felt unwell during or after this run, talk to a doctor.' : ''
  }`
}

/** How warm it felt. Weather outside says nothing about a treadmill. */
function feelsLike(run) {
  if (run.sport === 'treadmill') return null
  return num(run.weather?.apparentC) ?? num(run.weather?.tempC)
}

/** A faster run on a clearly cooler day than this runner's usual heat. It is not a `heat` reason, but it is worth saying. */
function coolerDay({ run, similar, verdict }) {
  const here = feelsLike(run)
  const usual = typical(similar, feelsLike)
  if (verdict !== 'faster' || here === null || usual === null) return null
  return usual >= HOT_C && usual - here >= HOTTER_BY_C ? { here: Math.round(here), usual: Math.round(usual) } : null
}

function heatReason({ run, similar, earlier, verdict, deltaPct }) {
  const here = feelsLike(run)
  const usual = typical(similar, feelsLike)
  if (verdict !== 'slower' || here === null || usual === null) return null
  if (here < HOT_C || here < usual + HOTTER_BY_C) return null
  let share = ((here - Math.max(usual, 15)) * HEAT_COST) / deltaPct

  const degrees = Math.round(here)
  const usualDegrees = Math.round(usual)
  const isHot = (r) => feelsLike(r) !== null && feelsLike(r) >= HOT_C && feelsLike(r) >= usual + HOTTER_BY_C
  const comparable = earlier.filter((r) => isSimilar(r, run) && feelsLike(r) !== null)
  const hotPaces = comparable.filter(isHot).map(paceOf)
  const coolPaces = comparable.filter((r) => !isHot(r)).map(paceOf)

  const numbers = [
    { label: 'Felt like', value: `${degrees} °C` },
    { label: 'Usual for similar runs', value: `${usualDegrees} °C` },
  ]
  let text = `It felt like ${celsius(degrees)}, against ${celsius(usualDegrees)} on your similar runs.`
  // What heat does to this runner is only known from their own hot runs. Without three of them it stays a maybe.
  let shown = false
  if (hotPaces.length >= 3 && coolPaces.length >= 1) {
    const cost = Math.round(median(hotPaces) - median(coolPaces))
    shown = cost > 0
    if (shown) {
      text += ` On your ${hotPaces.length} earlier hot runs of this length you were about ${gapText(cost)} slower.`
      numbers.push({ label: 'Your earlier hot runs', value: `${gapText(cost)} slower` })
      share = Math.max(share, (cost / median(coolPaces)) * (100 / deltaPct))
    } else {
      text += ' Your earlier hot runs were not slower, though, so it may be something else.'
    }
  } else {
    text += ' You have fewer than 3 earlier hot runs of this length, so we cannot say how much heat slows you.'
  }
  if (share < MATTERS) return null
  return { kind: 'heat', strength: shown && share >= EXPLAINS ? 'likely' : 'possible', text, numbers }
}

const climbPerKm = (run) => {
  if (run.sport === 'treadmill') return null
  const gain = num(run.elevationGainM)
  const distanceM = positive(run.distanceM)
  return gain === null || gain < 0 || distanceM === null ? null : gain / (distanceM / 1000)
}

function hillsReason({ run, similar, verdict, deltaPct }) {
  const here = climbPerKm(run)
  const usual = typical(similar, climbPerKm)
  if (here === null || usual === null) return null
  const extra = verdict === 'slower' ? here - usual : usual - here
  if (extra < 5) return null
  const share = (extra * HILL_COST) / deltaPct
  if (share < MATTERS) return null
  const rounded = { here: Math.round(here), usual: Math.round(usual) }
  return {
    kind: 'hills',
    strength: extra >= 8 && share >= EXPLAINS ? 'likely' : 'possible',
    text: `This route was ${verdict === 'slower' ? 'hillier' : 'flatter'} than your similar runs: ${rounded.here} m of climbing per km, against ${rounded.usual} m.`,
    numbers: [
      { label: 'Climb per km', value: `${rounded.here} m` },
      { label: 'Your usual', value: `${rounded.usual} m` },
    ],
  }
}

/** Average seconds per km of the first quarter of a run and of the rest, or null when the splits cannot say. */
function startAndRest(run) {
  const splits = list(run.splits).map((s) => positive(s.sec))
  if (splits.length < 4 || splits.some((sec) => sec === null || sec < FASTEST_KM_SEC)) return null
  const opening = Math.ceil(splits.length / 4)
  const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length
  const start = mean(splits.slice(0, opening))
  const rest = splits.slice(opening)
  return { start, rest: mean(rest), kms: opening, neverAsFast: rest.every((sec) => sec > start * 1.04), fade: mean(rest) / start - 1 }
}

/**
 * What the kilometre times show, and no more: the first part was quicker, and no later kilometre came near it. Whether
 * that slowed the rest, or the rest was slow for another reason, the times cannot say. So this is never a reason.
 */
function quickerStart(run) {
  const here = startAndRest(run)
  if (!here || !here.neverAsFast || here.fade < 0.1) return null
  const kms = here.kms === 1 ? 'first km' : `first ${here.kms} km`
  return `You ran the ${kms} faster than the rest: ${formatPace(here.start)}, then ${formatPace(here.rest)}.`
}

/** A much longer run than usual, or a race, on the day before. Left out for runners who often run the day after one. */
function dayBeforeReason({ run, runs, startMs, similar, earlier, verdict }) {
  if (verdict !== 'slower') return null
  const all = usableRuns(runs, startMs).filter((r) => r.startMs >= startMs - 122 * DAY_MS)
  const usualM = median(earlier.map((r) => positive(r.distanceM)))
  // Only the runs that could count, so this stays quick for years of runs.
  const big = all.filter((r) => r.distanceM >= (r.run.isRace === true ? 8000 : usualM * 1.8))
  const bigDayBefore = (atMs, offset) => {
    const yesterday = localDay(atMs - DAY_MS, offset)
    return big.find((r) => r.startMs < atMs && atMs - r.startMs < 2 * DAY_MS && localDay(r.startMs, offset) === yesterday)
  }
  const before = bigDayBefore(startMs, run.utcOffsetMin)
  if (!before) return null
  const often = similar.filter((r) => bigDayBefore(toMs(r.startAt), r.utcOffsetMin)).length
  if (often * 4 > similar.length) return null
  const what = before.run.isRace === true ? `raced ${formatKm(before.distanceM)}` : `ran ${formatKm(before.distanceM)}`
  return {
    kind: 'day_before',
    strength: 'possible',
    text: `You ${what} the day before. Legs are often still tired after that, but we cannot tell if yours were.`,
    numbers: [
      { label: 'The day before', value: formatKm(before.distanceM) },
      { label: 'Your usual run', value: formatKm(usualM) },
    ],
  }
}

function sleepReason({ run, similar, earlier, verdict }) {
  const slept = positive(run.sleepMin)
  const usual = typical(earlier, (r) => positive(r.sleepMin))
  if (verdict !== 'slower' || slept === null || usual === null) return null
  const isShort = (minutes) => minutes !== null && minutes < 360 && usual - minutes >= 60
  if (!isShort(slept)) return null
  // This runner's own short nights are better evidence than any rule.
  const pacesAfter = (short) => similar.filter((r) => positive(r.sleepMin) !== null && isShort(positive(r.sleepMin)) === short).map(paceOf)
  const afterShort = pacesAfter(true)
  const afterUsual = pacesAfter(false)
  if (afterShort.length >= 3 && afterUsual.length >= 3 && median(afterShort) <= median(afterUsual) * 1.01) return null
  const here = formatDuration(slept * 60)
  const normal = formatDuration(usual * 60)
  return {
    kind: 'sleep',
    strength: 'possible',
    text: `You slept ${here} the night before, against your usual ${normal}. Short sleep can make running feel harder, but we cannot tell if it did here.`,
    numbers: [
      { label: 'Sleep the night before', value: here },
      { label: 'Your usual', value: normal },
    ],
  }
}

function stopsReason(run) {
  const paused = num(run?.pausedSec)
  const timer = run ? positive(run.timerSec) : null
  if (paused === null || paused < 60) return null
  const text = `You were stopped for ${formatDuration(paused)}. That adds to the total time, but it is not counted in the pace.`
  const numbers = [{ label: 'Time stopped', value: formatDuration(paused) }]
  if (timer !== null) {
    numbers.push({ label: 'Watch time', value: formatClock(timer) })
    numbers.push({ label: 'Start to finish', value: formatClock(positive(run.elapsedSec) ?? timer + paused) })
  }
  return { kind: 'stops', strength: 'likely', text, numbers }
}

// ---- words ----

/** A temperature inside a sentence: 29 -> '29 °C'. The rows in `numbers` keep their own form. */
function celsius(degrees) {
  return `${degrees} \u00b0C`
}

/** How sure we are, in one sentence. It closes `detail`, and is also the answer's own `sure` field. */
function sureText(confidence, top) {
  return {
    high: 'We are fairly sure, because there are plenty of similar runs to compare with.',
    medium: 'We are moderately sure, because there are only a few similar runs to compare with.',
    low: top
      ? 'We are not very sure, because we cannot measure how much that mattered.'
      : 'We are not guessing further, because many everyday things never show up in the data.',
  }[confidence]
}

/** 35 -> '35 s per km', 65 -> '1 min 5 s per km' */
function gapText(sec) {
  return `${formatDuration(Math.abs(sec))} per km`
}

function headline({ verdict, deltaSecPerKm, usual, top, isWalk, isHard, cooler }) {
  if (verdict === 'usual') return `About your usual pace for this distance, ${formatPace(usual)}.`
  const gap = `${gapText(deltaSecPerKm)} ${verdict} than usual`
  // The detail says of a hard effort that it "was not an easy day", so the headline must not offer one.
  if (isWalk) return `${gap}, so this may have been a walk${isHard ? '' : ' or a very easy day'}.`
  if (!top) return cooler ? `${gap}, on a cooler day than usual.` : `${gap}, and the data does not show why.`
  const because = {
    easier_effort: 'because you took it easier',
    harder_effort: 'because you worked harder',
    heat: 'with the heat the most likely reason',
    hills: verdict === 'slower' ? 'with more climbing than usual' : 'on a flatter route than usual',
    sleep: 'after a short night',
  }[top.kind] // the other kinds are never likely
  if (top.strength === 'likely') return `${gap}, ${top.kind.endsWith('effort') ? 'most likely ' : ''}${because}.`
  // Only the order of events: when a tired day and an ordinary slow day look the same, we do not pick one.
  if (top.kind === 'day_before') return `${gap}, the day after a ${top.numbers[0].value} run.`
  const factor = {
    easier_effort: 'an easier effort',
    heat: 'the heat',
    harder_effort: 'a harder effort',
    hills: `the ${verdict === 'slower' ? 'hillier' : 'flatter'} route`,
    sleep: 'a short night',
  }[top.kind]
  return `${gap}, and ${factor} may be part of it.`
}

/** Says what we looked at and what we had no data for. Never claims to have checked something the watch did not record. */
function unexplained(context, effort) {
  const { run, similar, earlier } = context
  const cooler = coolerDay(context)
  const indoors = run.sport === 'treadmill'
  const both = (runs, read) => read(run) !== null && typical(runs, read) !== null
  const known = {
    'heart rate': effort.hrGap !== null,
    heat: indoors ? null : both(similar, feelsLike),
    hills: indoors ? null : both(similar, climbPerKm),
    sleep: both(earlier, (r) => positive(r.sleepMin)),
  }
  const missingName = { heat: 'weather', hills: 'climbing' }
  // For a runner whose runs are all hot, "heat does not explain it" would say that the heat does not matter.
  const alwaysHot = known.heat && typical(similar, feelsLike) >= HOT_C
  // A higher heart rate than usual gets its own sentence, so it is not waved away here.
  const skip = (name) => (name === 'heart rate' && (effort.hrHigh || effort.hrFarAbove)) || (name === 'heat' && (cooler || alwaysHot))
  const checked = Object.keys(known).filter((name) => known[name] && !skip(name))
  const missing = Object.keys(known).filter((name) => known[name] === false).map((name) => missingName[name] ?? name)

  const parts = []
  if (cooler) {
    parts.push(
      `It felt like ${celsius(cooler.here)}, against ${celsius(cooler.usual)} on your similar runs. Many runners are quicker when it is cooler.`,
    )
  }
  if (alwaysHot && !cooler) {
    parts.push(
      `It felt like ${celsius(Math.round(feelsLike(run)))}, against ${celsius(Math.round(typical(similar, feelsLike)))} on your similar runs, which were hot too. Your usual pace already has that heat in it. Many runners are quicker when it is cooler.`,
    )
  }
  if (checked.length) {
    const names = joinWords(checked, 'and')
    parts.push(
      `${names[0].toUpperCase()}${names.slice(1)} ${checked.length === 1 && checked[0] !== 'hills' ? 'does' : 'do'} not explain the difference, as far as we can see.`,
    )
  }
  if (missing.length) parts.push(`We do not have enough ${joinWords(missing, 'or')} data to compare.`)
  return parts
}

function joinWords(items, word) {
  return items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`
}

function detail({ context, effort, top, sure, count }) {
  const { run, similar, verdict } = context
  const parts = [`We compared this ${formatKm(run.distanceM)} run with ${count} similar runs you did before it.`]
  if (verdict === 'usual') {
    parts.push('The difference is no bigger than your normal day-to-day change.')
  } else if (top) {
    parts.push(top.text)
  } else {
    parts.push(...unexplained(context, effort))
  }

  if (verdict === 'slower') {
    const start = quickerStart(run)
    if (start) parts.push(start)
    if (effort.hadFastStretch) parts.push('This run had a fast stretch in it, so the average pace hides how hard you worked.')
    else if (effort.feltHard) parts.push(`You rated it ${effort.felt} out of 10, so this was not an easy day.`)
  }
  // On a slower run a raised heart rate is worth a sentence. Far above usual, it is on any run.
  const heart = effort.hrFarAbove || (verdict === 'slower' && effort.hrHigh) ? heartText(effort) : null
  if (heart && top?.text !== heart) parts.push(heart)
  if (verdict !== 'slower') {
    const here = climbPerKm(run)
    const usual = typical(similar, climbPerKm)
    if (here !== null && usual !== null && here - usual >= 5) parts.push('You did this on a hillier route than usual.')
  }

  if (sure) parts.push(sure)
  return parts.join(' ')
}
