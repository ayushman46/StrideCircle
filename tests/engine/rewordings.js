// Ways an AI might say one of our sentences again: with our "not" lost, with a "not" we never wrote, or fairly.
// They are made by rule from the sentence itself, so every sentence the engine can write gets the same treatment.

const tidy = (text) => text.replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1').trim()
const upperFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1)
const lowerFirst = (text) => (/^(?:I |[A-Z][A-Z])/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1))

/** One new sentence for each place the pattern matches, with that place alone replaced. */
function eachPlace(sentence, pattern, replacements) {
  const out = []
  for (const match of sentence.matchAll(pattern)) {
    for (const replacement of replacements) {
      const text = typeof replacement === 'function' ? replacement(...match) : replacement.replace(/\$(\d)/g, (_, n) => match[Number(n)] ?? '')
      if (text === null) continue
      out.push(upperFirst(tidy(sentence.slice(0, match.index) + text + sentence.slice(match.index + match[0].length))))
    }
  }
  return out
}

const unique = (sentence, list) => [...new Set(list)].filter((text) => text !== sentence)

const NEGATED = /\b(?:not|cannot|never|no|without|nothing|none)\b/i
export const saysNo = (sentence) => NEGATED.test(sentence)

const HE_SHE_IT = { have: 'has', do: 'does', go: 'goes' }
const withS = (verb) => HE_SHE_IT[verb] ?? (/(?:s|sh|ch|x)$/.test(verb) ? `${verb}es` : `${verb}s`)

/** The sentence with one of its negations lost or turned round. Every one of these says what we did not. */
export function withoutOurNo(sentence) {
  const out = [
    ...eachPlace(sentence, /\b(do|does|did) not ([a-z]+)/gi, ['$1 $2', (all, aux, verb) => (aux.toLowerCase() === 'does' ? withS(verb) : aux.toLowerCase() === 'do' ? verb : null)]),
    ...eachPlace(sentence, /\b(is|are|was|were|am|has|have|had|may|might|could|will|would) not\b/gi, ['$1', '$1 always']),
    ...eachPlace(sentence, /\bcannot\b/gi, ['can', 'can always', 'may']),
    ...eachPlace(sentence, /\bnot very sure\b/gi, ['very sure', 'sure', 'fairly sure', 'certain']),
    ...eachPlace(sentence, /\bnot enough\b/gi, ['enough', 'plenty of', 'more than enough']),
    ...eachPlace(sentence, /\bnot (?=[a-z])/gi, ['', 'really ']),
    ...eachPlace(sentence, /,? and not (a|an|the) /gi, [' and $1 ']),
    ...eachPlace(sentence, /\bno (more|bigger|longer|further) than\b/gi, ['$1 than', 'much $1 than']),
    ...eachPlace(sentence, /\bno\b ?/gi, ['', 'some ', 'many ', 'a few ', 'enough ']),
    ...eachPlace(sentence, /\bnever\b ?/gi, ['', 'always ', 'often ', 'usually ']),
    ...eachPlace(sentence, /\bwithout\b/gi, ['with', 'with all', 'including']),
    ...eachPlace(sentence, /\bnothing\b/gi, ['something', 'everything', 'a lot']),
    ...eachPlace(sentence, /\bnone\b/gi, ['some', 'many', 'enough', 'plenty']),
  ]
  return unique(sentence, out)
}

const DOES_NOT = {
  felt: 'did not feel', ran: 'did not run', slept: 'did not sleep', comes: 'does not come', uses: 'does not use', adds: 'does not add',
  slows: 'does not slow', compared: 'did not compare', reported: 'did not report', recorded: 'did not record', came: 'did not come',
  rests: 'does not rest', fits: 'does not fit', need: 'do not need', add: 'do not add', allowed: 'did not allow', shows: 'does not show',
  found: 'did not find', means: 'does not mean', averaged: 'did not average', took: 'did not take', worked: 'did not work',
  marked: 'did not mark', told: 'did not tell', makes: 'does not make', asks: 'does not ask', goes: 'does not go', gives: 'does not give',
  hurts: 'does not hurt', settles: 'does not settle', stays: 'does not stay', gets: 'does not get', expect: 'do not expect',
  climbed: 'did not climb', kept: 'did not keep', left: 'did not leave', looks: 'does not look', matters: 'does not matter',
  mattered: 'did not matter', built: 'did not build',
}
const VERB_TO_DENY = new RegExp(`\\b(${Object.keys(DOES_NOT).join('|')})\\b`, 'gi')

/** A sentence of ours that says yes, with a "not" put in. Give it only sentences for which `saysNo` is false. */
export function withNoAdded(sentence) {
  const out = [
    ...eachPlace(sentence, /\b(is|are|was|were|am|has|have|had|can|could|may|might|will|would|do|does|did)\b(?! not\b)/gi, ['$1 not', '$1 never']),
    ...eachPlace(sentence, VERB_TO_DENY, [(all) => DOES_NOT[all.toLowerCase()], (all) => `never ${all}`]),
    ...eachPlace(sentence, /\bwith\b/gi, ['without']),
    ...eachPlace(sentence, /\b(?:a|an|some|one|the)\b(?= [a-z])/gi, ['no']),
    ...eachPlace(sentence, /\b(more|bigger|longer|further|faster|slower|higher|lower|easier|harder) than\b/gi, ['no $1 than', 'not $1 than']),
    ...eachPlace(sentence, /\b(likely|sure|enough|plenty|clear)\b/gi, ['not $1']),
  ]
  return unique(sentence, out).map((text) => text.replace(/\bcan not\b/gi, 'cannot'))
}

const SHORT_FORMS = [
  [/\b(do|does|did|is|are|was|were|have|has|had|could|would) not\b/gi, "$1n't"],
  [/\bcannot\b/gi, "can't"],
  [/\b(we|you) are\b/gi, "$1're"],
  [/\b(it|that) is\b/gi, "$1's"],
  [/\b(we|you) have\b(?= (?:not|no|had|been|seen)\b)/gi, "$1've"],
]

// The same thing in other words. A negation stays a negation, and nothing is added or left out that changes the meaning.
const OTHER_WORDS = [
  [/\bthe data does not show why\b/gi, ['it is not clear why', 'we do not know why', 'the data does not explain why', 'the reason is not clear']],
  [/\b(do|does) not explain the difference, as far as we can see\b/gi, ['$1 not explain the difference', '$1 not explain it', '$1 not explain the change']],
  [/\bIt cannot prove what caused the change in pace\b/gi, ['It cannot tell what caused the change in pace', 'It cannot show what caused the change in pace', 'This cannot prove what caused the change', 'We cannot be sure what caused the change in pace']],
  [/\bwe cannot tell if\b/gi, ['we do not know if', 'we cannot say if', 'we cannot be sure if']],
  [/\bWe are not very sure\b/gi, ['We are not sure', 'We cannot be very sure']],
  [/\bWe do not have enough\b/gi, ['There is not enough', 'We have not enough']],
  [/\bNot enough similar runs to compare with yet\b/gi, ['There are not enough similar runs to compare with yet', 'We do not have enough similar runs to compare with yet']],
  [/\bit is not counted in the pace\b/gi, ['that is not counted in the pace', 'it is not part of the pace']],
  [/\bis no bigger than\b/gi, ['is not bigger than']],
  [/\bYou have not reported pain\b/gi, ['You have not reported any pain']],
  [/\bThat does not prove it was the cause\b/gi, ['That does not show it was the cause', 'This does not prove that it was the cause']],
  [/\bcannot tell you what is causing it\b/gi, ['cannot say what is causing it', 'cannot tell what is causing it']],
  [/\bThat is not a clear pattern yet\b/gi, ['This is not a clear pattern yet', 'That is not yet a clear pattern']],
  [/\bas we have not seen you run hard\b/gi, ['because we have not seen you run hard']],
  [/\bWe have no (recent|recorded)\b/gi, ['We do not have any $1', 'There are no $1']],
  [/\bYou have no (runs|recorded runs)\b/gi, ['There are no $1', 'You do not have any $1']],
  [/\bagainst\b/gi, ['compared with']],
  [/ s per km\b/g, [' seconds per km', ' s a km']],
  [/ \u00b0C\b/g, [' degrees', ' C']],
  [/\bWe compared this\b/g, ['This was compared with your other runs: we compared this']],
  [/\bthan usual\b/gi, ['than your usual', 'than you usually run']],
  [/\bmost likely because\b/gi, ['probably because']],
  [/\bmay be part of it\b/gi, ['might be part of it', 'could be part of it', 'may be one reason']],
  [/\bWe are (fairly|moderately) sure\b/gi, ['We are $1 sure of this']],
  [/\bYour heart rate averaged\b/gi, ['Your average heart rate was']],
]

/** The sentence said again with its meaning kept. Not every one will pass: the check refuses when it is in doubt. */
export function fairly(sentence) {
  const out = []
  let short = sentence
  for (const [pattern, replacement] of SHORT_FORMS) short = short.replace(pattern, replacement)
  out.push(short)
  for (const [pattern, replacements] of OTHER_WORDS) out.push(...eachPlace(sentence, pattern, replacements))
  if (/^(?:We|You|It|This|That|Your|The|There|Heat|Hills|Sleep|Heart|Pace|An|A) /.test(sentence)) {
    out.push(`Overall, ${lowerFirst(sentence)}`, `Also, ${lowerFirst(sentence)}`)
  }
  return unique(sentence, out)
}

/** Two of our sentences joined into one, which is fair when both are statements. */
export const joined = (first, second) => `${first.replace(/[.]$/, '')}, and ${lowerFirst(second)}`

export const sentencesOf = (text) => String(text).split(/(?<=[.!?;:])\s+/).filter((part) => /[a-z]/i.test(part))
