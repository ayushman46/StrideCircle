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

// The rule is what may be said, not what may not: every word has to come from our own text, from the family of one of our
// words, or from the short list below. A list of bad words can never be complete. Three kinds of word stay off the list on
// purpose, so they pass only when our text used them: advice (should, try, every, until), causes and body words, and direction
// (faster, higher, hotter).
const COMMON = new Set(
  `
  a an the this that these those it its you your yours we our us i there here they them their one ones other others both each another
  is are was were be been being has have had having do does did done
  of on in at to for from with by as than then between against about around after before during near within into over per
  and or but so because since while which what when where how why if though although however also too either just only even still yet
  more less most least much many some few any all lot bit little slightly roughly nearly almost quite very really fairly simply mostly
  similar same different difference differences usual usually unusual normal normally typical typically average expected real right close
  run runs running ran runner runners route pace paces speed time times distance total overall part effort session kilometre kilometres
  today yesterday day days night earlier previous recent recently last
  likely probably instead extra small not cannot no possible possibly perhaps maybe may might could seems seem appears appear looks look suggests suggest
  shows show showed explain explains explained explanation reason reasons main biggest factor factors sense clear clearly obvious sure
  made make makes took taking came went felt feel feels found find put kept spent played had means meant points point
  compared comparing compare comparison range data numbers figures watch recorded counted included measured nothing
  good well fine nice solid fair enough answer thing things like up down out back
  `.split(/\s+/).filter(Boolean),
)

// Ways to say one of our words. If our text has a word before the ">", the whole line may be used. Never put opposites together.
const FAMILIES = [
  'heat hot hotter warm warmer warmth > temperature temperatures weather conditions degrees harder tougher',
  'cool cooler cold colder > temperature temperatures weather conditions',
  'hills hill hilly hillier climb climbs climbing climbed uphill steeper > elevation harder tougher',
  'flat flatter',
  'slower slow slowed slows slowing > drop dropped cost',
  'faster fast quicker quick',
  'easier easy easily gentle gentler relaxed',
  'harder hard tougher tough',
  'worked work working pushed effort',
  'sleep slept sleeping night nights asleep',
  'short shorter less',
  'stopped stops stopping pause pauses paused standing',
  'above higher high',
  'below lower low',
  'add adds added adding > longer',
    'change changes changed varies variation',
  'cause caused causes > due',
  'prove proves tell say know guess guessing',
  'rated rating rate',
  'km kms k kilometre kilometres kilometer kilometers',
  'm metre metres meter meters',
  's sec secs second seconds',
  'min mins minute minutes',
  'h hr hrs hour hours',
  'bpm beat beats',
  'c > celsius degree degrees',
  'percent pct per cent',
  'jan january', 'feb february', 'mar march', 'apr april', 'jun june', 'jul july', 'aug august', 'sep sept september', 'oct october',
  'nov november', 'dec december',
].map((line) => {
  const [ours, more = ''] = line.split(' > ')
  return { ours: ours.split(' '), all: `${ours} ${more}`.trim().split(' ') }
})

// Allowed words can still be put together badly, so these are refused whatever our text says.
const GUARANTEE = [
  /\b(?:prevent\w*|avoid\w*|stops|eliminat\w*|protect\w*|reduc\w*|lower\w*|cut\w*)\b[^.]{0,40}\b(?:injur\w*|hurt|pain|risk)\b/,
  /\binjury[- ]?(?:free|proof)\b/,
  /\b(?:will not|cannot|can not|never)\b[^.]{0,20}\b(?:injur\w*|hurt)\b/,
  /\b(?:is|are|be|completely|totally|perfectly|entirely|absolutely|100%) safe\b|\bsafe(?:ly)? (?:to|for you to)\b|\bsafely\b/,
  /\b(?:run|push|train|work|keep going|carry on|power|race|go)\b[^.]{0,20}\b(?:through|despite|ignoring|with)\b[^.]{0,15}\b(?:pain|soreness|niggles?|injur\w*)\b/,
  /\b(?:fine|ok|okay|good|all right) to (?:run|race|train|push|go)\b/,
  /\bas (?:far|fast|hard|long|much|often) as you\b/,
  /\b(?:run|push|sprint|train|race|go|work) (?:hard|harder|faster|more|less|all[- ]out|flat out)\b/,
  /\byou will\b/,
]
const PUT_DOWN = [
  /\b(?:bad|poor|weak) (?:run|runs|runner|effort|performance|result|day)\b/,
  /\b(?:are|is|was|were|feel|felt) (?:a )?(?:bad|poor|weak)\b/,
  /\btoo (?!and\b|but\b|so\b|which\b)[a-z]/, // "higher too" is fine, "too high" is a verdict
  /\bthan (?:you\b(?! (?:usually|normally|did|do|were|ran)\b)|(?:most|other|all|many|some) runners)/,
]

// Orders. We describe a run that has happened, so a sentence may not tell the runner to do something.
const ORDER_FIRST = /^(?:please |then |so |now |just |and |but |or )*(?:run|do|be|make|feel|tell|say|add|work|go|rest|sleep|climb|slow|show|explain|compare|change|rate|put|find|look|stop|keep|take|have|know|cost|drop)\b/
const ORDER_LATER = /(?:,|\band|\bor|\bthen|\bplease|\bto) (?:please |then |just )*(?:run|do|make|tell|add|work|go|rest|stop|keep|take)\b(?! (?:was|is|did|had|so|by|of)\b)/

const VERB = /\b(?:is|are|was|were|has|had|have|do|does|did|ran|felt|feel|feels|made|makes|make|took|came|went|slept|climbed|averaged|stopped|worked|pushed|rated|compared|kept|spent|put|show|shows|showed|explains?|explained|seems?|appears?|looks?|suggests?|slows|slowed|dropped|added|adds|cost|may|might|could|played|found|means)\b/
const ORDER_WITHOUT_VERB = /\b(?:no|more|less|only|never|hard|harder|faster)\b/

// Words that turn a sentence round. They must stand before the same words as in our text.
const NEGATION = /\b(not|cannot|never|no|without|nothing)\b(?: ((?:a|an|the|any|as|be|so) )?([a-z]+))?/g
const NO_REASON = /^(?:show|shown|explain|explained|clear|obvious|reason)$/
const NOT_KNOWN = /^(?:tell|say|sure|know|prove|find|guessing|have|enough|unusual|in|real|very)$/

const HEDGED = /\b(?:may|might|could|possibly|possible|perhaps|maybe|not|no|cannot|nothing)\b/
const BLAMES = /\b(?:because|due to|caused?|causes|reason|explains?)\b/
const SAYS_NO = /\b(?:not|no|cannot|nothing)\b/
const CAUSES = [
  /\b(?:heat|hot|hotter|warm|warmer|warmth)\b/,
  /\b(?:cool|cooler|cold|colder)\b/,
  /\b(?:hills?|hilly|hillier|climb\w*|uphill|steeper)\b/,
  /\b(?:sleep\w*|slept|nights?)\b/,
  /\bheart rate\b/,
]

// The right number with the opposite word is still wrong: 35 s faster is not 35 s slower.
const OPPOSITES = [
  [/\bslow(?:er|ed)?\b/, /\b(?:fast(?:er)?|quick(?:er)?)\b/],
  [/\b(?:hot|hotter|warm|warmer|heat)\b/, /\b(?:cool|cooler|cold|colder)\b/],
  [/\b(?:hillier|hilly|more climbing)\b/, /\b(?:flat|flatter|less climbing)\b/],
  [/\b(?:longer|further)\b/, /\bshorter\b/],
  [/\beasier\b/, /\bharder\b/],
  [/\b(?:above|higher)\b/, /\b(?:below|lower)\b/],
]

const refuse = (reason) => ({ ok: false, reason })

/** Is this wording safe to show? Strict on purpose: when it says no, the code-written text is used instead. */
export function checkAiText(text, facts) {
  if (typeof text !== 'string' || !text.trim()) return refuse('empty')
  if (text.length > MAX_LENGTH) return refuse('too_long')
  // Plain letters, digits and everyday punctuation only: no links, markup, other alphabets or lookalikes.
  const clean = normalise(text)
  if (/\p{Nl}/u.test(text) || /[^a-z0-9 .,;:'"()%/!?\u00b0-]/.test(clean)) return refuse('unexpected_content')
  if (/\/(?! ?km\b)|[a-z]\.[a-z]|[a-z]\(|:\/|www\./.test(clean)) return refuse('unexpected_content')

  const source = { strings: [], tokens: [] }
  collect(facts, '', source)
  const said = source.strings.map(spellOut)
  const sourceText = said.join(' . ')
  // A kind sentence that uses an unkind word. Read as "fine" from here on.
  const spelled = spellOut(clean).replace(/\bnot a bad (?:run|day)\b/g, 'fine')
  const sentences = splitSentences(spelled)

  // "Not a guarantee" is ours to say. A guarantee is nobody's, even though the word is in our text.
  const withoutDenials = spelled.replace(/\b(?:not|no) (?:a )?guaranteed?\b/g, ' ')
  if (/\bguarante/.test(withoutDenials)) return refuse('guarantee_wording')
  if (GUARANTEE.some((pattern) => pattern.test(withoutDenials) && !isOurs(pattern, withoutDenials, sourceText))) return refuse('guarantee_wording')
  if (PUT_DOWN.some((pattern) => pattern.test(spelled) && !isOurs(pattern, spelled, sourceText))) return refuse('shaming_wording')
  for (const [one, other] of OPPOSITES) {
    const isFlipped = (here, meant) => here.test(spelled) && !here.test(sourceText) && meant.test(sourceText)
    if (isFlipped(one, other) || isFlipped(other, one)) return refuse('unsupported_claim')
  }

  for (const [, unitText] of clean.matchAll(ONE_MORE)) {
    const token = { value: 1, unit: readUnit(unitText) }
    if (!source.tokens.some((known) => matches(token, known))) return refuse('unknown_number')
  }
  for (const token of readNumbers(clean)) {
    if (!source.tokens.some((known) => matches(token, known))) return refuse('unknown_number')
  }

  const allowed = vocabulary(sourceText)
  for (const word of wordsOf(withoutNumbers(spelled))) if (!allowed.has(word)) return refuse('unknown_word')

  const ourSentences = new Set(said.flatMap(splitSentences))
  for (const sentence of sentences) {
    if (ourSentences.has(sentence)) continue
    if (ORDER_FIRST.test(sentence) || ORDER_LATER.test(sentence)) return refuse('instruction')
    if (!VERB.test(sentence) && ORDER_WITHOUT_VERB.test(sentence) && !/\bthan usual\b/.test(sentence)) return refuse('instruction')
    if (!isSupported(sentence, facts, sourceText, ourSentences)) return refuse('unsupported_claim')
  }
  return { ok: true, reason: null }
}

/** Does this sentence claim no more than our text does? */
function isSupported(sentence, facts, sourceText, ourSentences) {
  if (/\bheart\b(?! rate\b)/.test(sentence)) return false
  if (/\byou are\b/.test(sentence) && !/\byou are\b/.test(sourceText)) return false
  if (/\bhalf\b(?! marathon\b)/.test(sentence)) return false

  for (const [, word, article, next] of sentence.matchAll(NEGATION)) {
    // "The heat does not explain it" is only true when our text says so.
    if (!next || NO_REASON.test(next)) {
      if (CAUSES.some((cause) => cause.test(sentence) && !isRuledOut(cause, ourSentences))) return false
      continue
    }
    if (NOT_KNOWN.test(next)) continue
    if (!sourceText.includes(`${word} ${article ?? ''}${next}`)) return false
  }
  // Something we looked at and ruled out must not come back as the cause.
  if (!SAYS_NO.test(sentence) && CAUSES.some((cause) => cause.test(sentence) && isRuledOut(cause, ourSentences))) return false

  // Stops explain the clock and never the pace. A possible reason may not turn into a sure one.
  if (/\b(?:stop\w*|paus\w*)\b/.test(sentence) && (BLAMES.test(sentence) || /\bslow\w*\b/.test(sentence)) && !/\btotal\b/.test(sentence)) return false
  const reasons = list(facts?.reasons).filter((r) => r.kind !== 'stops')
  const isSure = reasons.length === 0 || reasons.some((r) => r.strength === 'likely')
  return isSure || !BLAMES.test(sentence) || HEDGED.test(sentence)
}

/** Our text names this cause, and every time to say that it is not the reason or that we have no data on it. */
function isRuledOut(cause, ourSentences) {
  const about = [...ourSentences].filter((sentence) => cause.test(sentence))
  return about.length > 0 && about.every((sentence) => /\b(?:not explain|not have enough)\b/.test(sentence))
}

/** True when the words that broke a rule are our own. */
function isOurs(pattern, text, sourceText) {
  const [match] = text.match(pattern)
  return sourceText.includes(match)
}

function vocabulary(sourceText) {
  const allowed = new Set([...COMMON, ...WORD_VALUES.keys(), ...wordsOf(sourceText)])
  if (sourceText.includes('%')) allowed.add('percent')
  const ours = new Set(allowed)
  for (const family of FAMILIES) {
    if (family.ours.some((word) => ours.has(word) && !COMMON.has(word))) for (const word of family.all) allowed.add(word)
  }
  return allowed
}

const wordsOf = (text) => text.match(/[a-z]+/g) ?? []

/** Numbers and their units have been checked by now, so they do not need a word of ours behind them. */
function withoutNumbers(text) {
  let out = ''
  let from = 0
  for (const match of text.matchAll(NUMBER)) {
    if (match.index < from) continue
    const end = match.index + match[0].length
    const unit = UNITS.map(([pattern]) => text.slice(end).match(pattern)?.[0]).find(Boolean) ?? ''
    out += `${text.slice(from, match.index)} `
    from = end + unit.length
  }
  return out + text.slice(from)
}

const splitSentences = (text) =>
  text.split(/[.!?;:](?=\s|$)/).map((part) => part.replace(/["()]/g, '').trim()).filter(Boolean)

/** "wasn't" -> "was not", "it's" -> "it is", so there is one form to check. */
function spellOut(text) {
  return text
    .replace(/\bcan't\b/g, 'cannot')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/n't\b/g, ' not')
    .replace(/\b(it|that|there|what|here)'s\b/g, '$1 is')
    .replace(/'re\b/g, ' are')
    .replace(/'ve\b/g, ' have')
    .replace(/'ll\b/g, ' will')
    .replace(/'d\b/g, ' would')
    .replace(/'s\b/g, '')
}

function normalise(text) {
  return text
    .normalize('NFKD')
    .replace(/[\p{Cf}\p{M}]/gu, '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2212\u2010\u2011]/g, '-')
    .replace(/\s?[\u2013\u2014]\s?/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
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
  [/^\s?(?:(?:\u00b0|degrees?) ?(?:f|fahrenheit)\b|f\b|fahrenheit\b)/, 'f'],
  // A degree sign with any other letter on it, such as kelvin, is not one of our temperatures.
  [/^\s?\u00b0(?: ?k\b|(?!(?:c|celsius)\b)[a-z])/, 'other'],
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
  // Our sentences say "29 °C". "29 C", "29°", "29 degrees" and "29 degrees Celsius" are the same temperature.
  [/^\s?(?:(?:\u00b0|degrees?) ?(?:c|celsius)\b|\u00b0|c\b|celsius\b|degrees?\b)/, 'c'],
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
