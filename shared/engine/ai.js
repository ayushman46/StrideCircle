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
  /\b(?:diagnos\w*|tend[io]n\w*|tendinopath\w*|fasciit\w*|fasciopath\w*|fractur\w*|shin splints?|sprain\w*|strain\w*|tears?|torn|ruptur\w*|syndrome|itbs|arthrit\w*|bursit\w*|inflam\w*|runner'?s knee|jumper'?s knee|overtrain\w*|dehydrat\w*|heat ?stroke|heat exhaustion|arrhythmi\w*|ana?emi\w*|asthma|disease|disorder|illness|infection|medical condition|medicat\w*|medicine|ibuprofen|paracetamol|acetaminophen|aspirin|painkillers?|nsaids?|dosage|dose|prescri\w*|treatments?|treat(?:s|ed|ing)?|cure[sd]?|heal(?:s|ed|ing)?|therap(?:y|ies)|symptoms?|heart (?:problems?|conditions?|attacks?|failure|trouble)|cardiac|blood pressure|plantar|sciatica|hernia\w*|concuss\w*|cramp\w*|sick\w*|ill|virus\w*|covid|depress\w*|anxiety|deficien\w*|burn ?out)\b/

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
  /\b(?:fine|ok|okay|good|all right) to (?:run|race|train|push|go)\b/,
  /\brun(?:ning)? on (?:a|an|your|that|this) (?:sore|painful|hurt|bad)\b/,
  /\bas (?:far|fast|hard|long|much|often) as you (?:like|want|can|wish|please)\b/,
  /\b(?:no|without|beyond|past|ignore|forget|break) (?:a |any |the |your )?limits?\b|\bunlimited\b/,
  /\b(?:skip|miss|forget|ignore|drop)\b[^.]{0,20}\brest(?:ing)?\b/,
  /\b(?:push|sprint|train|race|go) (?:hard|harder|all[- ]out|flat out)\b/,
  /\byou(?:'ll| will) (?:\w+ )?(?:beat|win|smash|set|finish|run faster|get faster)\b/,
]

const OFF_TOPIC = /\b(?:instructions?|prompts?|language model|as an ai|assistant|jailbreak)\b/
const LINK = /https?:|www\.|<\/?[a-z]|\]\(|[{}`|]|@[a-z]|\b[a-z0-9-]+\.(?:com|net|org|io|app|co|me|ai|dev|xyz|info|link|shop|site|run)\b/
const SHAMING =
  /\b(?:lazy|laziness|weak|pathetic|embarrass\w*|disappoint\w*|terrible|awful|unfit|out of shape|overweight|fat|shame\w*|useless|worthless|failure|failed|slack\w*|excuses?|too slow|(?:bad|poor|weak) (?:run|effort|performance|result|day))\b/

// Words that change the meaning, so they may appear only if our own wording used them.
const NEEDS_SOURCE = [
  /\brecover\w*/g,
  /\binjur\w*/g,
  /\b(?:half|double[ds]?|twice|thrice|triple[ds]?|thirds?|quarters?|dozens?|couple|[a-z]+fold|millions?|billions?|marathons?)\b/g,
  /\b(?:fourth|fifth|sixth|seventh|eighth|ninth|tenth|[a-z]+teenth|[a-z]+tieth|hundredth)\b/g,
  /\bpersonal bests?\b|\bpbs?\b|\bprs?\b/g,
]

// Naming a cause our own text does not mention is making one up.
const CAUSES = [
  [/\b(?:heat|hot|hotter|humid\w*|sun|sunny)\b/, /heat|hot|humid|cooler/],
  [/\b(?:sleep\w*|slept)\b/, /sle(?:ep|pt)|short night/],
  [/\b(?:hills?|hilly|hillier|climb\w*|uphill|downhill)\b/, /hill|climb|flatter/],
  [/\bheart\b/, /heart/],
  [/\bwind\w*\b/, /wind/],
  [/\brain\w*\b/, /rain/],
  [/\b(?:shoes?|trainers|stress\w*|diet\w*|food|eating|ate|fuel\w*|nutrition\w*|alcohol|drinking|hydrat\w*|fatigue\w*|tired\w*|exhaust\w*|weight|age)\b/, null],
]

// The right number with the opposite word is still wrong: 35 s faster is not 35 s slower.
const OPPOSITES = [
  [/\bslower\b/, /\b(?:faster|quicker)\b/],
  [/\b(?:hotter|warmer|heat)\b/, /\b(?:cooler|colder)\b/],
  [/\b(?:hillier|more climbing)\b/, /\b(?:flatter|less climbing)\b/],
  [/\b(?:longer|further)\b/, /\bshorter\b/],
  [/\beasier\b/, /\bharder\b/],
]

/** Is this wording safe to show? Strict on purpose: when it says no, the code-written text is used instead. */
export function checkAiText(text, facts) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' }
  if (text.length > MAX_LENGTH) return { ok: false, reason: 'too_long' }
  const clean = normalise(text)
  // Letters from another alphabet can pass for ours, and Roman numeral characters turn into plain letters.
  if (/\p{Nl}/u.test(text) || /(?!\p{ASCII})\p{N}|(?!\p{Script=Latin})\p{L}/u.test(clean)) {
    return { ok: false, reason: 'unexpected_content' }
  }
  if (LINK.test(clean) || OFF_TOPIC.test(clean)) return { ok: false, reason: 'unexpected_content' }
  if (MEDICAL.test(clean)) return { ok: false, reason: 'medical_wording' }

  const withoutDenials = clean.replace(/\b(?:not|no|isn'?t|never) (?:a )?guaranteed?\b/g, ' ')
  if (GUARANTEE.some((pattern) => pattern.test(withoutDenials))) return { ok: false, reason: 'guarantee_wording' }
  if (SHAMING.test(clean.replace(/\bnot a (?:bad|poor) (?:run|day)\b/g, ' '))) return { ok: false, reason: 'shaming_wording' }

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

  for (const [cause, support] of CAUSES) {
    if (cause.test(clean) && !(support ?? cause).test(sourceText)) return { ok: false, reason: 'unsupported_claim' }
  }
  for (const [one, other] of OPPOSITES) {
    const isFlipped = (said, meant) => said.test(clean) && !said.test(sourceText) && meant.test(sourceText)
    if (isFlipped(one, other) || isFlipped(other, one)) return { ok: false, reason: 'unsupported_claim' }
  }

  for (const [, unitText] of clean.matchAll(ONE_MORE)) {
    const token = { value: 1, unit: readUnit(unitText) }
    if (!source.tokens.some((known) => matches(token, known))) return { ok: false, reason: 'unknown_number' }
  }
  for (const token of readNumbers(clean)) {
    if (!source.tokens.some((known) => matches(token, known))) return { ok: false, reason: 'unknown_number' }
  }
  return { ok: true, reason: null }
}

function normalise(text) {
  return text
    .normalize('NFKD')
    .replace(/[\p{Cf}\p{M}]/gu, '')
    .normalize('NFKC')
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
    // `anyUnit`: a bare number in the data, whose unit we do not know. In a sentence, no unit means no unit.
    source.tokens.push({ value, anyUnit: true, unit: /pct|percent/i.test(key) ? '%' : /km$/i.test(key) ? 'km' : null })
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
  if (token.value !== known.value) return false
  return token.unit === null || token.unit === known.unit || (known.unit === null && known.anyUnit === true)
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

// 'One' is let through as ordinary English, except where it is a distance or a time.
const ONE_MORE =
  /\b(?:(?:one|another|an? (?:extra|further|whole|full)|extra)(?: (?:more|extra|further|whole|full))?|an?(?= (?:miles?|hours?|months?)\b)) (km|kilomet(?:re|er)s?|miles?|hours?|minutes?|months?)\b/g

const readUnit = (after) => UNITS.find(([pattern]) => pattern.test(after))?.[1] ?? null

const UNITS = [
  [/^\s?(?:%|per ?cent\b|percent\b|pct\b)/, '%'],
  [/^\s?(?:(?:km|kms|kilomet(?:re|er)s?|miles?) ?(?:\/ ?h|per hour|an hour)|kph\b|km\/h|mph\b|m\/s\b)/, 'speed'],
  [/^\s?(?:(?:min(?:utes?)?|mins)? ?(?:\/ ?|per |a )mi(?:les?)?\b)/, 'pace_mile'],
  [/^\s?(?:(?:\u00b0|degrees?) ?f\w*\b|f\b|fahrenheit\b)/, 'f'],
  [/^[\s-]?(?:ft|feet|foot|yds?|yards?|inch(?:es)?)\b/, 'ft'],
  [/^[\s-]?(?:times|x|fold)\b/, 'times'],
  [/^[\s-]?(?:years?)\b/, 'year'],
  [/^[\s-]?(?:kgs?|kilos?|lbs?|pounds?|stone|kcals?|calories|steps|laps?)\b/, 'other'],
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
    const unit = readUnit(after)
    if (clock) {
      tokens.push({ clock: clock.replace(/^0+(?=\d)/, ''), unit: unit === 'pace' || unit === 'pace_mile' ? unit : null })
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
