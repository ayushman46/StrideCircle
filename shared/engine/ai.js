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

// ---- not, no, never, without ----

// A sentence is read one statement at a time. A statement with one of these words in it says what is not so. It may only
// repeat one of our own, and a statement without one may not say what we said is not so. When in doubt the answer is no:
// the runner then reads our own text, which costs little, while "it can prove the cause" for "it cannot" misleads.
const NEGATORS = new Set(['not', 'cannot', 'never', 'no', 'without', 'nothing', 'none', 'neither', 'nor'])
// Words that carry no claim of their own. "Only", "any", "more" and "enough" are not here: they change what is said.
const FUNCTION_WORDS = new Set(
  `
  a an the this that these those it its you your yours we our us i there here they them their
  is are was were be been being am has have had having do does did done can could may might will would
  of on in at to for from with by as than then between about around after before during into over per
  and or but so because since while which what when where how if though although however until unless
  very really quite fairly also either yet still just overall probably possibly possible likely perhaps maybe s
  `.split(/\s+/).filter(Boolean),
)
// A statement starts again after these, and after a comma that one of the joining words follows.
const STARTS_STATEMENT = new Set(['but', 'because', 'though', 'although', 'while', 'which', 'since', 'unless', 'if', 'until', 'when'])
const JOINS = new Set(['and', 'or', 'but', 'so', 'as', 'then', 'which', 'because', 'though', 'although', 'while', 'since'])
// A list ("heart rate, heat and sleep") has one verb for all of it. Two parts with a verb each are two statements.
const VERBS = new Set(
  `
  is are was were am has have had do does did can cannot could may might will would
  felt feel feels ran made makes make took came went slept climbed averaged stopped worked pushed rated compared kept spent put
  show shows showed explain explains explained seem seems appear appears look looks suggest suggests slows slowed dropped
  added adds add cost played found means comes come uses use fits goes need needs allowed reported recorded told tell tells
  give gives rests linked asks ask treat start begin stay keep leave expect see saw prove proves count counts counted
  measure measured know knows say says
  `.split(/\s+/).filter(Boolean),
)
const PLAIN_FORMS = {
  ran: 'run', slept: 'sleep', felt: 'feel', told: 'tell', said: 'say', knew: 'know', known: 'know', shown: 'show', found: 'find',
  made: 'make', took: 'take', came: 'come', went: 'go', gone: 'go', goes: 'go', kept: 'keep', seen: 'see', saw: 'see',
  early: 'early', earlier: 'early', further: 'far', explanation: 'explain', hurts: 'hurt',
}
// Words that say the same thing here, so "it is not clear why" can stand for "the data does not show why".
const SAME_HERE = new Map(
  [
    'show explain clear obvious reason tell say know prove sure',
    'heat hot warm warmth',
    'cool cold',
    'hill hilly climb uphill',
    'stop pause',
    'fast quick',
    'easy gentle relaxed',
    'hard tough',
    'change difference',
    'bigger more greater larger',
    'weather temperature conditions',
  ].flatMap((line) => line.split(' ').map((word) => [stem(word), line.split(' ')[0]])),
)
// Too general to be what a statement is about: "this time" is not about "the time you were stopped".
const GENERAL = new Set(['data', 'time', 'number', 'figure', 'watch', 'site', 'thing'].map(stem))
// These may be added to a statement of ours that says no without changing it.
const HARMLESS = new Set(['any', 'here', 'yet', 'either', 'also'].map(stem))
const KNOWING = SAME_HERE.get('know')
// "We cannot measure how much that mattered": after one of these, "mattered" is what the denial is about as well.
const HOW_MUCH = new Set(['much', 'many', 'far', 'long', 'why'].map(stem))
const MEASURE = stem('measure')
const OURS_HEDGED = /\b(?:may|might|could|possible|possibly|perhaps|maybe|likely|probably)\b/
// "Short sleep can make running feel harder, but we cannot tell if it did here": with one of these the first half stays a
// general remark. Without one it claims what the second half says we cannot tell.
const GENERAL_REMARK = /^(?:can|often|usually|may|might|could|possibly|perhaps|maybe|likely|probably)$/
// Words that say one thing did something to the run.
const EFFECT = new Set(['slow', 'fast', 'hard', 'easy', 'make', 'cost', 'cause', 'tired'].map(stem))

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
  let ours = null
  for (const sentence of sentences) {
    if (ourSentences.has(sentence)) continue
    if (ORDER_FIRST.test(sentence) || ORDER_LATER.test(sentence)) return refuse('instruction')
    if (!VERB.test(sentence) && ORDER_WITHOUT_VERB.test(sentence) && !/\bthan usual\b/.test(sentence)) return refuse('instruction')
    if (!isSupported(sentence, facts, sourceText, ourSentences)) return refuse('unsupported_claim')
    ours ??= ourStatements(ourSentences, sourceText)
    if (!keepsOurYesAndNo(sentence, ours)) return refuse('unsupported_claim')
  }
  return { ok: true, reason: null }
}

/** Our own statements, sorted into those that say what is not so and those that do not. */
function ourStatements(ourSentences, sourceText) {
  const all = [...ourSentences].flatMap((sentence) => statementsIn(sentence, VERBS))
  const no = all.filter((statement) => statement.negators > 0)
  const yes = all.filter((statement) => statement.negators === 0)
  return {
    no,
    yes,
    yesKeys: new Set(yes.map((statement) => statement.words.join(' '))),
    asserted: new Set(yes.flatMap((statement) => statement.words)),
    // What we deny is a verb for this purpose, so "heat was not it and hills explain it" is read as two statements.
    verbs: new Set([...VERBS, ...no.map((statement) => statement.head)]),
    isHedged: OURS_HEDGED.test(sourceText),
  }
}

/** No statement here turns one of ours round: none loses our "not", and none adds one that we did not write. */
function keepsOurYesAndNo(sentence, ours) {
  const statements = statementsIn(sentence, ours.verbs)
  if (!statements.every((statement) => (statement.negators > 0 ? repeatsOurNo(statement, ours) : !assertsWhatWeDeny(statement, ours)))) return false
  // "You slept less than usual, so running felt harder": the thing and its effect can stand in two parts of one sentence.
  const saidYes = describe(statements.filter((statement) => statement.negators === 0).flatMap((statement) => statement.raw))
  if (!isRemark(saidYes) && ours.no.some((mine) => claimsWhatWeDoubt(saidYes, mine.doubted))) return false
  // "The distance you told us, a recorded run": two parts that say yes, side by side, can be one denial of ours turned round.
  return statements.every((statement, i) => {
    const next = statements[i + 1]
    if (!next?.isSoft || statement.negators > 0 || next.negators > 0) return true
    const both = describe([...statement.raw, ...next.raw])
    return !ours.no.some((mine) => turnsRound(both, mine, ours, namesWhatWeDeny(both, mine, false)))
  })
}

const isRemark = (statement) => statement.raw.some((word) => GENERAL_REMARK.test(word))

const carriesClaim = (word) => !GENERAL.has(word) && !HARMLESS.has(word)

/** A statement that says no has to be one of ours, said again: the same thing denied, about the same subject, and nothing more. */
function repeatsOurNo(statement, ours) {
  const said = statement.words.filter(carriesClaim)
  // Nothing may be denied that we assert somewhere, unless this very statement of ours denies it in the same word.
  const deniesOnly = (allowed) => statement.denied.every((word) => !carriesClaim(word) || allowed.has(word) || !ours.asserted.has(word))
  const matches = (mine) =>
    mine.negators === statement.negators &&
    sameHere(mine.head) === sameHere(statement.head) &&
    (mine.head !== '' || mine.raw.join(' ') === statement.raw.join(' ')) &&
    statement.context.every((word) => mine.context.includes(word) || ours.asserted.has(word)) &&
    said.every((word) => mine.kinds.has(sameHere(word)) || mine.doubted.includes(word)) &&
    deniesOnly(new Set([...mine.stems, ...mine.doubted])) &&
    (mine.subjects.length === 0 || mine.subjects.some((subject) => subject.every((word) => statement.kinds.has(sameHere(word)))))
  if (ours.no.some(matches)) return true
  // "But we cannot be sure" adds no claim, and is fair where our own text is unsure as well and never says that it is sure.
  const isOnlyDoubt = statement.negators === 1 && said.length > 0 && said.every((word) => sameHere(word) === KNOWING)
  return isOnlyDoubt && ours.isHedged && deniesOnly(new Set())
}

/** A statement without a "not" that is about the very thing one of ours denies. */
function assertsWhatWeDeny(statement, ours) {
  if (!isRemark(statement) && ours.no.some((mine) => claimsWhatWeDoubt(statement, mine.doubted))) return true
  if (ours.yesKeys.has(statement.words.join(' '))) return false
  const isHedged = statement.raw.some((word) => OURS_HEDGED.test(word))
  for (const mine of ours.no) {
    const denied = mine.denied.filter(carriesClaim)
    if (!denied.length) {
      // Nothing to go by but the small words: "two weeks without it" must not come back as "two weeks with it".
      const rest = mine.raw.filter((word) => !NEGATORS.has(word))
      if (rest.length >= 3 && inOrder(statement.raw, rest) >= Math.ceil(rest.length * 0.8)) return true
      continue
    }
    const namesIt = namesWhatWeDeny(statement, mine, isHedged)
    if (turnsRound(statement, mine, ours, namesIt)) return true
    // It names what we deny without being our sentence turned round: then the words it shares with our denial must stand
    // together in something we do say.
    const shared = statement.words.filter((word) => mine.kinds.has(sameHere(word)))
    if (namesIt && !ours.yes.some((other) => shared.every((word) => other.stems.has(word)))) return true
  }
  return false
}

/**
 * "Short sleep can make running feel harder, but we cannot tell if it did here." A statement that is not a general remark
 * claims it did when it says nearly the same, or says of the same thing that it had an effect ("the short night slowed you").
 */
function claimsWhatWeDoubt(statement, doubted) {
  if (doubted.length < 2) return false
  if (inOrder(statement.words, doubted) >= Math.ceil(doubted.length * 0.6)) return true
  const effectAt = doubted.findIndex((word) => EFFECT.has(word))
  const thing = doubted.slice(0, effectAt < 0 ? doubted.length : effectAt).filter((word) => !GENERAL_REMARK.test(word))
  const text = statement.raw.join(' ')
  const sameThing = statement.words.some((word) => thing.includes(word)) || CAUSES.some((cause) => cause.test(thing.join(' ')) && cause.test(text))
  return sameThing && statement.words.some((word) => EFFECT.has(word))
}

/** Does this statement use the word our denial turns on ("prove" in "cannot prove what caused it"), or one that says the same? */
function namesWhatWeDeny(statement, mine, isHedged) {
  if (statement.words.includes(mine.head) || statement.words.includes(mine.asked)) return true
  // "The heat may be one reason" does not turn "we cannot tell if it did" round. Without the "may" it would.
  return !isHedged && statement.words.some((word) => sameHere(word) === sameHere(mine.head))
}

/**
 * Nearly the same words as our denial, without the "not", and not nearer to something we do say. With the word the denial
 * turns on, most of the words are enough. Without it, it takes nearly all the others: "the heat caused the change in pace".
 */
function turnsRound(statement, mine, ours, namesIt) {
  const whole = [...mine.context, ...mine.words]
  const close = inOrder(statement.words, whole)
  return close >= Math.max(1, Math.ceil(whole.length * (namesIt ? 0.6 : 0.75))) && !ours.yes.some((other) => inOrder(statement.words, other.words) > close)
}

/**
 * The statements in a sentence. Each has its words that carry meaning, how many negators, and for one that says no: what is
 * denied (the words after the negator), its first word, and the subjects in front.
 */
function statementsIn(sentence, verbs) {
  const tokens = withoutNumbers(sentence).replace(/\bcan not\b/g, 'cannot').match(/[a-z]+|,/g) ?? []
  const parts = []
  let part = { raw: [], isSoft: false }
  const close = (isSoft) => {
    if (!part.raw.length) return
    parts.push(part)
    part = { raw: [], isSoft }
  }
  tokens.forEach((token, i) => {
    if (token === ',') close(!JOINS.has(tokens[i + 1]))
    else {
      // "We cannot tell if it did" is one statement: what follows the "if" is what we cannot tell.
      if (STARTS_STATEMENT.has(token) && !(token === 'if' && part.raw.some((word) => NEGATORS.has(word)))) close(false)
      else if (token === 'and' || token === 'or') close(true)
      part.raw.push(token)
    }
  })
  close(false)

  const hasVerb = (words) => words.some((word) => verbs.has(word) || verbs.has(stem(word)))
  const startsWithNo = (words) => NEGATORS.has(words.find((word) => !JOINS.has(word)))
  const merged = []
  for (const next of parts) {
    const last = merged[merged.length - 1]
    if (last && next.isSoft && (!hasVerb(last.raw) || !hasVerb(next.raw)) && !startsWithNo(next.raw)) last.raw.push('|', ...next.raw)
    // "The distance you told us, not a recorded run": what is denied here is said of the part before.
    else merged.push({ raw: [...next.raw], before: last && next.isSoft ? last.raw : [], prior: last?.raw ?? [], isSoft: next.isSoft })
  }
  return merged.map(({ raw, before, prior, isSoft }) => ({ ...describe(raw, before, prior), isSoft }))
}

const meaning = (words) => words.filter((word) => word !== '|' && !FUNCTION_WORDS.has(word) && !NEGATORS.has(word)).map(stem)

function describe(raw, before = [], prior = []) {
  const first = raw.findIndex((word) => NEGATORS.has(word))
  const words = meaning(raw)
  const statement = {
    raw: raw.filter((word) => word !== '|'), words, stems: new Set(words), kinds: new Set(words.map(sameHere)), negators: 0, denied: [], context: [],
    doubted: [],
  }
  if (first < 0) return statement
  const inFront = meaning(raw.slice(0, first))
  const after = meaning(raw.slice(first + 1))
  const subjects = []
  let subject = []
  for (const word of raw.slice(0, first)) {
    if (word === '|' || word === 'and' || word === 'or') {
      subjects.push(subject)
      subject = []
    } else if (!FUNCTION_WORDS.has(word) && !GENERAL.has(stem(word))) subject.push(stem(word))
  }
  subjects.push(subject)
  // "And found none": with nothing after the negator, it is what stands in front that is denied.
  const denied = after.length ? after : inFront
  const head = denied.find(carriesClaim) ?? denied[0] ?? ''
  return {
    ...statement,
    // "..., not a recorded run" has no subject of its own.
    context: first === raw.findIndex((word) => !JOINS.has(word)) ? meaning(before) : [],
    // "Cannot prove what caused it", "cannot measure how much that mattered": the first word of what is not known.
    asked: sameHere(head) === KNOWING || head === MEASURE ? denied.slice(denied.indexOf(head) + 1).find((word) => carriesClaim(word) && !HOW_MUCH.has(word)) : undefined,
    // "..., but we cannot tell if it did": what we cannot tell is the part before.
    doubted: raw[0] === 'but' && sameHere(head) === KNOWING ? meaning(prior) : [],
    negators: raw.filter((word) => NEGATORS.has(word)).length,
    denied,
    head,
    subjects: after.length ? subjects.filter((item) => item.length > 0) : [],
  }
}

const sameHere = (word) => SAME_HERE.get(word) ?? word

/** One form for "stop", "stops", "stopped" and "stopping", near enough. Used to compare words, never shown. */
function stem(word) {
  let out = PLAIN_FORMS[word] ?? word
  if (out.length > 3 && out.endsWith('s') && !out.endsWith('ss')) out = out.slice(0, -1)
  if (out.length > 5 && /(?:ing|est)$/.test(out)) out = out.slice(0, -3)
  else if (out.length > 4 && /(?:ed|er|ly)$/.test(out)) out = out.slice(0, -2)
  out = out.replace(/([a-z])\1$/, '$1')
  if (out.length > 3 && out.endsWith('e')) out = out.slice(0, -1)
  if (out.length > 3 && out.endsWith('y')) out = `${out.slice(0, -1)}i`
  return out
}

/** How many words of `a` appear in `b` in the same order. */
function inOrder(a, b) {
  let row = new Array(b.length + 1).fill(0)
  for (const word of a) {
    const next = [0]
    for (let j = 1; j <= b.length; j++) next[j] = word === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1])
    row = next
  }
  return row[b.length]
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
