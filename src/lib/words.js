const NBSP = '\u00a0'

/** Keeps a number and its unit on one line, so "10 km" or "29 °C" never breaks in the middle. */
export const glue = (text) =>
  text.replace(/(\d) (?=(?:\/km|km|m|h|min|s|°C|C|bpm|beats|weeks?|days?|runs?)\b)/g, `$1${NBSP}`)

const tidy = (text) => text.replace(/\s{2,}/g, ' ').trim() || null

// Sentences end at a full stop that is followed by a capital letter.
const sentences = (text) => text.replace(/\.\s+(?=[A-Z])/g, '.\n').split('\n')

/**
 * A rest answer opens with the reason to rest, then says how the distance was worked out. The working starts at the
 * first sentence that quotes the first of the answer's numbers. Returns [reason, working]; working is null when the
 * two cannot be told apart.
 */
function restParts(detail, numbers) {
  const parts = sentences(detail)
  const at = parts.findIndex((sentence) => sentence.includes(numbers[0].value))
  if (at < 1) return [detail, null]
  return [parts.slice(0, at).join(' '), parts.slice(at).join(' ')]
}

/**
 * Where the words of an answer go. `lead` is read first, with `sure` (how sure we are, the engine's own sentence,
 * taken out of the detail it also closes) in a row of its own under it and `minor` under that. `tucked` paragraphs
 * wait in the drawer with the numbers, and `sureTucked` says the how-sure row waits there too.
 *
 * `brief` is for the examples on the front page: true tucks the caution away, 'all' tucks the reason away as well.
 * When the answer is to rest, the pain is the reason: how the distance was worked out moves into the drawer.
 * Nothing is ever tucked into a drawer that is not there.
 */
export function layOut(answer, brief = false) {
  const sure = answer.sure || null
  const detail = answer.detail ? (sure ? tidy(answer.detail.replace(sure, '')) : answer.detail) : null
  const caveat = answer.caveat || null
  const open = { lead: detail, sure, sureTucked: false, minor: caveat, tucked: [] }
  if (!answer.numbers?.length) return open
  if (brief === 'all') {
    return { lead: null, sure, sureTucked: Boolean(sure), minor: null, tucked: [detail, caveat].filter(Boolean) }
  }
  if (answer.rest && detail) {
    const [reason, working] = restParts(detail, answer.numbers)
    if (working) return { lead: reason, sure, sureTucked: Boolean(sure), minor: caveat, tucked: [working] }
  }
  if (brief && caveat) return { ...open, minor: null, tucked: [caveat] }
  return open
}

/**
 * A plan the engine still counts as within the limit, although it is a few metres past the limit as shown, which is
 * rounded down. "Inside" would not agree with the drawing.
 */
export const isPastFlag = (plannedKm, limitKm) => limitKm > 0 && plannedKm > limitKm + 1e-9

/** What to say about a planned distance: a sentence in bold when it matters, then how it compares. */
export function planWords({ planned, headline, limitKm }, painful = false) {
  const { jumpPct, level } = planned
  const gap =
    jumpPct === 0
      ? 'the same as your longest recent run.'
      : `${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'} than your longest recent run.`
  // With recent pain the advice is to rest or run less, so "inside the limit" would be the wrong thing to say.
  if (painful) return { strong: headline, rest: `That is ${gap}` }
  // On the front page only: a longest run so long that the guide has nothing to say about it.
  if (planned.beyond) return { strong: 'This guide cannot judge a run this long.', rest: `That is ${gap}` }
  if (level === 'within') return { strong: `${isPastFlag(planned.km, limitKm) ? 'At' : 'Inside'} the limit: ${gap}`, rest: null }
  // The limit itself is already on the screen, so only the first sentence is new.
  // `note` is what the engine adds when the distance is a standard race far past the limit.
  return { strong: /^.*?\.(?=\s[A-Z]|$)/.exec(headline)?.[0] ?? headline, rest: planned.note ?? `Past the limit: ${gap}` }
}
