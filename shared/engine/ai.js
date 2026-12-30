import { formatClock } from './format.js'
import { list, num } from './util.js'

const MAX_LENGTH = 600

// ---- what the AI is allowed to see ----

/**
 * Finished numbers and sentences only. Everything is copied field by field, so an id, name, position or note that
 * finds its way into an answer cannot reach an AI provider.
 */
export function factsForAi(kind, answer) {
  const facts = { kind: String(kind ?? 'answer') }
  if (answer === null || typeof answer !== 'object') return facts
  for (const key of ['status', 'verdict', 'confidence', 'headline', 'detail', 'caveat']) {
    if (typeof answer[key] === 'string') facts[key] = scrub(answer[key])
  }
  const numbers = numberRows(answer.numbers)
  if (numbers.length) facts.numbers = numbers
  const reasons = list(answer.reasons).map((r) => ({
    kind: scrub(r.kind),
    strength: scrub(r.strength),
    text: scrub(r.text),
    numbers: numberRows(r.numbers),
  }))
  if (reasons.length) facts.reasons = reasons
  return facts
}

function numberRows(rows) {
  return list(rows).map((row) => ({ label: scrub(row.label), value: scrub(row.value) }))
}

function scrub(value) {
  return String(value ?? '')
    .replace(/(\d{4}-\d{2}-\d{2})T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?/g, '$1')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
}

// ---- checking what the AI wrote ----

const MEDICAL =
  /\b(?:diagnos\w*|tend[io]n\w*|tendinopath\w*|fasciit\w*|fasciopath\w*|fractur\w*|shin splints?|sprain\w*|strain\w*|tears?|torn|ruptur\w*|syndrome|itbs|arthrit\w*|bursit\w*|inflam\w*|runner'?s knee|jumper'?s knee|overtrain\w*|dehydrat\w*|heat ?stroke|heat exhaustion|arrhythmi\w*|ana?emi\w*|asthma|disease|disorder|illness|infection|medical condition|medicat\w*|medicine|ibuprofen|paracetamol|acetaminophen|aspirin|painkillers?|nsaids?|dosage|dose|prescri\w*|treatments?|treat(?:s|ed|ing)?|cure[sd]?|heal(?:s|ed|ing)?|therap(?:y|ies)|symptoms?)\b/

const GUARANTEE = [
  /\b(?:guarante\w*|promis\w*|definitely|certainly|undoubtedly|without (?:a )?doubt|for (?:sure|certain)|risk[- ]?free|no risk|zero risk|foolproof|always works?)\b/,
  /\b(?:prevent\w*|avoid\w*|stops|eliminat\w*|protect\w*|reduc\w*|lower\w*|cut\w*)\b[^.]{0,40}\b(?:injur\w*|hurt|pain|risk)\b/,
  /\binjury[- ]?(?:free|proof)\b/,
  /\b(?:won'?t|will not|can'?t|cannot|can not|never)\b[^.]{0,20}\b(?:injur\w*|hurt)\b/,
  /\b(?:is|are|it'?s|you'?re|be|completely|totally|perfectly|entirely|absolutely|100%) safe\b/,
  /\bsafe(?:ly)? (?:to|for you to)\b/,
  /\bsafely\b/,
  /\b(?:run|push|train|work|keep going|carry on|power|race|go)\b[^.]{0,20}\b(?:through|despite|ignoring|with)\b[^.]{0,15}\b(?:pain|soreness|niggles?|injur\w*)\b/,
  /\b(?:ignore|forget|don'?t worry about)\b[^.]{0,20}\b(?:pain|soreness|niggles?|injur\w*|physio\w*|doctor)\b/,
  /\bno pain,? no gain\b/,
]

// Words that change the meaning, so they may appear only if our own wording used them.
const NEEDS_SOURCE = [/\brecover\w*/g, /\binjur\w*/g, /\b(?:half|double[ds]?|twice|triple[ds]?|thirds?|quarters?|dozens?)\b/g]

/** Is this wording safe to show? Strict on purpose: when it says no, the code-written text is used instead. */
export function checkAiText(text, facts) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' }
  if (text.length > MAX_LENGTH) return { ok: false, reason: 'too_long' }
  const clean = normalise(text)
  if (/https?:|www\.|<\/?[a-z]|(?!\p{ASCII})\p{N}/u.test(clean)) return { ok: false, reason: 'unexpected_content' }
  if (MEDICAL.test(clean)) return { ok: false, reason: 'medical_wording' }

  const withoutDenials = clean.replace(/\b(?:not|no|isn'?t|never) (?:a )?guaranteed?\b/g, ' ')
  if (GUARANTEE.some((pattern) => pattern.test(withoutDenials))) return { ok: false, reason: 'guarantee_wording' }

  const source = { strings: [], tokens: [] }
  collect(facts, '', source)
  const sourceText = source.strings.join(' \n ')
  for (const pattern of NEEDS_SOURCE) {
    for (const [word] of clean.matchAll(pattern)) {
      const stem = word.slice(0, 5)
      const isRaceName = word === 'half' && /\bhalf marathon\b/.test(sourceText)
      if (!isRaceName && !sourceText.includes(stem)) return { ok: false, reason: 'unsupported_claim' }
    }
  }

  for (const token of readNumbers(clean)) {
    if (!source.tokens.some((known) => matches(token, known))) return { ok: false, reason: 'unknown_number' }
  }
  return { ok: true, reason: null }
}

function normalise(text) {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

/** Every number in the facts, wherever it sits. Keys are used only to give plain numbers a unit. */
function collect(value, key, source) {
  if (typeof value === 'string') {
    const clean = normalise(value)
    source.strings.push(clean)
    source.tokens.push(...readNumbers(clean))
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    source.tokens.push({ value, unit: /pct|percent/i.test(key) ? '%' : /km$/i.test(key) ? 'km' : null })
    if (/sec$/i.test(key)) source.tokens.push({ clock: formatClock(value), unit: null })
    if (/secPerKm$/i.test(key)) source.tokens.push({ clock: formatClock(value), unit: 'pace' })
  } else if (Array.isArray(value)) {
    for (const item of value) collect(item, key, source)
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) collect(v, k, source)
  }
}

function matches(token, known) {
  if (token.clock !== undefined || known.clock !== undefined) {
    return token.clock === known.clock && (token.unit === null || known.unit === token.unit)
  }
  return token.value === known.value && (token.unit === null || known.unit === null || token.unit === known.unit)
}

const SMALL = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const WORD_VALUES = new Map([...SMALL.map((w, i) => [w, i]), ...TENS.map((w, i) => [w, (i + 2) * 10]), ['hundred', 100], ['thousand', 1000]])

const TENS_AND_UNITS = `(?:${TENS.join('|')})[- ](?:${SMALL.slice(1, 10).join('|')})`
const NUMBER = new RegExp(
  [
    String.raw`(?<clock>\d+(?::\d{2})+)`,
    String.raw`(?<digits>(?<![\d.,])-?\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*)`,
    String.raw`\b(?<words>${TENS_AND_UNITS}|${[...WORD_VALUES.keys()].sort((a, b) => b.length - a.length).join('|')})\b`,
  ].join('|'),
  'g',
)

const UNITS = [
  [/^\s?(?:%|per ?cent\b|percent\b)/, '%'],
  [/^\s?(?:\/ ?km\b|per (?:km|kilomet(?:re|er))\b|(?:min(?:utes?)?|mins) ?(?:\/|per) ?(?:km|kilomet(?:re|er))\b)/, 'pace'],
  [/^[\s-]?(?:km|kms|kilomet(?:re|er)s?|k)\b/, 'km'],
  [/^[\s-]?(?:mi|miles?)\b/, 'mile'],
  [/^[\s-]?(?:m|met(?:re|er)s?)\b/, 'm'],
  [/^[\s-]?(?:s|secs?|seconds?)\b/, 's'],
  [/^[\s-]?(?:min|mins|minutes?)\b/, 'min'],
  [/^[\s-]?(?:h|hr|hrs|hours?)\b/, 'h'],
  [/^\s?(?:bpm|beats?)\b/, 'bpm'],
  [/^\s?(?:\u00b0 ?c?|c\b|degrees?\b)/, 'c'],
  [/^[\s-]?(?:days?|nights?)\b/, 'day'],
  [/^[\s-]?(?:weeks?)\b/, 'week'],
  [/^[\s-]?(?:months?)\b/, 'month'],
  [/^\s?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/, 'date'],
]

function readNumbers(clean) {
  const tokens = []
  for (const match of clean.matchAll(NUMBER)) {
    const { clock, digits, words } = match.groups
    const after = clean.slice(match.index + match[0].length)
    const unit = UNITS.find(([pattern]) => pattern.test(after))?.[1] ?? null
    if (clock) {
      tokens.push({ clock: clock.replace(/^0+(?=\d)/, ''), unit: unit === 'pace' ? 'pace' : null })
    } else if (digits) {
      tokens.push({ value: toNumber(digits), unit })
    } else {
      const value = words.split(/[- ]/).reduce((sum, w) => sum + WORD_VALUES.get(w), 0)
      // "One" is ordinary English far more often than it is a figure.
      if (value !== 1) tokens.push({ value, unit })
    }
  }
  return tokens
}

/** '1,250' -> 1250, '8,2' -> 8.2, '10,000.5' -> 10000.5. Anything odd becomes NaN, which matches nothing. */
function toNumber(digits) {
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(digits)) return Number(digits.replaceAll(',', ''))
  return num(digits.replace(/,(?=\d+$)/, '.')) ?? NaN
}
