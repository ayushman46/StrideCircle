import { formatClock, formatDuration, formatKm, formatPace } from './format.js'
import { DAY_MS, FASTEST_KM_SEC, list, median, num, paceOf, positive, round1, runId, toMs, usableRuns } from './util.js'

const MIN_SIMILAR = 3
const HOT_C = 22
const HOTTER_BY_C = 4
const HR_GAP = 6
const EFFORT_EASY = 3
const EFFORT_HARD = 8

// When two reasons are equally strong, the more specific one comes first. Stops explain the clock, not the pace.
const ORDER = ['easier_effort', 'harder_effort', 'heat', 'hills', 'sleep', 'stops']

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
  const isUsual = Math.abs(deltaPct) < Math.max(2, spreadPct)
  const verdict = isUsual ? 'usual' : deltaPct > 0 ? 'slower' : 'faster'
  // From the paces as shown, so the gap always matches the two numbers next to it.
  const deltaSecPerKm = Math.round(pace) - Math.round(usual)

  const context = { run, similar, earlier, checkIns, verdict, deltaPct: Math.abs(deltaPct) }
  const effort = readEffort(context)
  const reasons = isUsual
    ? []
    : [effortReason(context, effort), heatReason(context), hillsReason(context), sleepReason(context)].filter(Boolean)
  reasons.sort(
    (a, b) =>
      Number(b.strength === 'likely') - Number(a.strength === 'likely') || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind),
  )
  const paceReasons = reasons.length
  if (stops) reasons.push(stops)

  const top = paceReasons ? reasons[0] : null
  const confidence = isUsual
    ? similar.length >= 6
      ? 'high'
      : 'medium'
    : top?.strength === 'likely'
      ? similar.length >= 6
        ? 'high'
        : 'medium'
      : 'low'

  return {
    status: 'ok',
    headline: headline({ verdict, deltaSecPerKm, usual, top, cooler: coolerDay(context) }),
    detail: detail({ context, effort, top, confidence, count: similar.length }),
    confidence,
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

  const hrLow = hrGap !== null && hrGap <= -HR_GAP
  const hrHigh = hrGap !== null && hrGap >= HR_GAP
  const feltEasy = felt !== null && felt <= EFFORT_EASY
  const feltHard = felt !== null && felt >= EFFORT_HARD
  const isHard = feltHard || hrHigh || hadFastStretch || hadHighPeak || run.isRace === true
  return {
    hr,
    usualHr: usualHr === null ? null : Math.round(usualHr),
    hrGap,
    felt,
    hrHigh,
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

function effortReason({ run, verdict }, effort) {
  const numbers = heartNumbers(effort)
  if (effort.felt !== null) numbers.push({ label: 'How hard it felt', value: `${effort.felt} out of 10` })

  if (verdict === 'slower' && effort.isEasy) {
    const why = effort.hrLow
      ? `Your heart rate averaged ${Math.round(effort.hr)}, about ${-effort.hrGap} beats below your usual ${effort.usualHr}.`
      : `You rated it ${effort.felt} out of 10.`
    return {
      kind: 'easier_effort',
      strength: 'likely',
      text: `You took this one easier. ${why} An easy run is not a bad run.`,
      numbers,
    }
  }
  if (verdict === 'faster' && (effort.hrHigh || effort.feltHard || run.isRace === true)) {
    const why = effort.hrHigh
      ? `Your heart rate averaged ${Math.round(effort.hr)}, about ${effort.hrGap} beats above your usual ${effort.usualHr}.`
      : effort.feltHard
        ? `You rated it ${effort.felt} out of 10.`
        : 'You marked it as a race.'
    return { kind: 'harder_effort', strength: 'likely', text: `You worked harder on this one. ${why}`, numbers }
  }
  return null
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

function heatReason({ run, similar, earlier, verdict }) {
  const here = feelsLike(run)
  const usual = typical(similar, feelsLike)
  if (verdict !== 'slower' || here === null || usual === null) return null
  if (here < HOT_C || here < usual + HOTTER_BY_C) return null

  const degrees = Math.round(here)
  const usualDegrees = Math.round(usual)
  const isHot = (r) => feelsLike(r) !== null && feelsLike(r) >= HOT_C && feelsLike(r) >= usual + HOTTER_BY_C
  const comparable = earlier.filter((r) => isSimilar(r, run) && feelsLike(r) !== null)
  const hotPaces = comparable.filter(isHot).map(paceOf)
  const coolPaces = comparable.filter((r) => !isHot(r)).map(paceOf)

  const numbers = [
    { label: 'Felt like', value: `${degrees} C` },
    { label: 'Usual for similar runs', value: `${usualDegrees} C` },
  ]
  let strength = here >= usual + 7 || here >= 27 ? 'likely' : 'possible'
  let text = `It felt like ${degrees} C, against ${usualDegrees} C on your similar runs. Heat slows most runners.`
  if (hotPaces.length >= 3 && coolPaces.length >= 1) {
    const cost = Math.round(median(hotPaces) - median(coolPaces))
    if (cost > 0) {
      text += ` On your ${hotPaces.length} earlier hot runs of this length you were about ${gapText(cost)} slower.`
      numbers.push({ label: 'Your earlier hot runs', value: `${gapText(cost)} slower` })
      strength = 'likely'
    } else {
      text += ' Your earlier hot runs were not slower, though, so it may be something else.'
      strength = 'possible'
    }
  }
  return { kind: 'heat', strength, text, numbers }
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
  // Rough cost of climbing, used only to judge whether the hills are big enough to matter. Never shown.
  const couldExplain = extra * 0.35 >= deltaPct * 0.4
  const rounded = { here: Math.round(here), usual: Math.round(usual) }
  return {
    kind: 'hills',
    strength: extra >= 8 && couldExplain ? 'likely' : 'possible',
    text: `This route was ${verdict === 'slower' ? 'hillier' : 'flatter'} than your similar runs: ${rounded.here} m of climbing per km, against ${rounded.usual} m.`,
    numbers: [
      { label: 'Climb per km', value: `${rounded.here} m` },
      { label: 'Your usual', value: `${rounded.usual} m` },
    ],
  }
}

function sleepReason({ run, earlier, verdict }) {
  const slept = positive(run.sleepMin)
  const usual = typical(earlier, (r) => positive(r.sleepMin))
  if (verdict !== 'slower' || slept === null || usual === null) return null
  if (slept >= 360 || usual - slept < 60) return null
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

/** 35 -> '35 s per km', 65 -> '1 min 5 s per km' */
function gapText(sec) {
  return `${formatDuration(Math.abs(sec))} per km`
}

function headline({ verdict, deltaSecPerKm, usual, top, cooler }) {
  if (verdict === 'usual') return `About your usual pace for this distance, ${formatPace(usual)}.`
  const gap = `${gapText(deltaSecPerKm)} ${verdict} than usual`
  if (!top) return cooler ? `${gap}, on a cooler day than usual.` : `${gap}, and the data does not show why.`
  const because = {
    easier_effort: 'because you took it easier',
    harder_effort: 'because you worked harder',
    heat: 'with the heat the most likely reason',
    hills: verdict === 'slower' ? 'with more climbing than usual' : 'on a flatter route than usual',
    sleep: 'after a short night',
  }[top.kind]
  if (top.strength === 'likely') return `${gap}, ${top.kind.endsWith('effort') ? 'most likely ' : ''}${because}.`
  const factor = {
    heat: 'the heat',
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
  // A higher heart rate than usual gets its own sentence, so it is not waved away here.
  const skip = (name) => (name === 'heart rate' && effort.hrHigh) || (name === 'heat' && cooler)
  const checked = Object.keys(known).filter((name) => known[name] && !skip(name))
  const missing = Object.keys(known).filter((name) => known[name] === false).map((name) => missingName[name] ?? name)

  const parts = []
  if (cooler) parts.push(`It felt like ${cooler.here} C, against ${cooler.usual} C on your similar runs. Many runners are quicker when it is cooler.`)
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

function detail({ context, effort, top, confidence, count }) {
  const { run, similar, verdict } = context
  const parts = [`We compared this ${formatKm(run.distanceM)} run with ${count} similar runs you did before it.`]
  if (verdict === 'usual') {
    parts.push('The difference is no bigger than your normal day-to-day change.')
  } else if (top) {
    parts.push(top.text)
  } else {
    parts.push(...unexplained(context, effort))
  }

  if (verdict === 'slower' && effort.isHard) {
    if (effort.hadFastStretch) {
      parts.push('This run had a fast stretch in it, so the average pace hides how hard you worked.')
    } else if (effort.hrHigh || effort.feltHard) {
      const sign = effort.hrHigh ? 'Your heart rate was higher than usual' : `You rated it ${effort.felt} out of 10`
      parts.push(`${sign}, so this was not an easy day.`)
    }
  }
  if (verdict !== 'slower') {
    const here = climbPerKm(run)
    const usual = typical(similar, climbPerKm)
    if (here !== null && usual !== null && here - usual >= 5) parts.push('You did this on a hillier route than usual.')
  }

  if (verdict !== 'usual' || confidence !== 'high') {
    parts.push(
      {
        high: 'We are fairly sure, because there are plenty of similar runs to compare with.',
        medium: 'We are moderately sure, because there are only a few similar runs to compare with.',
        low: top
          ? 'We are not very sure, because the difference in conditions was small or its effect is hard to measure.'
          : 'We are not guessing further, because many everyday things never show up in the data.',
      }[confidence],
    )
  }
  return parts.join(' ')
}
