import { CANNOT_JUDGE } from '../../shared/engine/safe.js'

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

/** Today's answer when it says not to run now, else null. A stop counts as well: this can be newer than the one that came with the account. */
export const restOf = (safe) => (safe.rest || safe.wait ? safe : null)
/** Today's answer where pain holds its limit down, for the pages that work out a distance of their own: `{ km, said }`. Else null. */
export const painOf = (safe) => (safe.painKm ? { km: safe.painKm, said: safe.headline } : null)
export const painLine = ({ said }) => `Today says: ${said}`

/**
 * A plan the engine still counts as within the limit, although it is a few metres past the limit as shown, which is
 * rounded down. "Inside" would not agree with the drawing.
 */
export const isPastFlag = (plannedKm, limitKm) => limitKm > 0 && plannedKm > limitKm + 1e-9

/**
 * Whether a planned distance is past what today's answer allows: the short run while something hurts, or else the
 * limit. The drawing and the words under it both ask here, so one cannot be clay while the other is green.
 */
export const isPlanOver = (planned) => Boolean(planned) && (planned.short === false || planned.level !== 'within')

/**
 * The word on the flag of the drawing when it is not "Limit": the short run while something hurts, or the sum when the
 * longest run plus 10% is past a marathon and the guide cannot call it a limit. One rule for Today and the front page.
 */
export const flagLabel = (answer) => (answer.shortKm > 0 ? 'Short today' : answer.beyond ? 'Plus 10%' : undefined)

/** What to say about a planned distance: a sentence in bold when it matters, then how it compares. */
export function planWords({ planned, headline, limitKm, beyond }, careful = false) {
  const { jumpPct, level } = planned
  const gap =
    jumpPct === 0
      ? 'the same as your longest recent run.'
      : `${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'} than your longest recent run.`
  // With recent pain, or just after a big step, the advice is to run less or easy. "Inside the limit" alone would be the
  // wrong thing to say, so the engine's own sentence stands here.
  if (careful) return { strong: headline, rest: `That is ${gap}` }
  // A plan past a marathon: the guide has nothing to say about it.
  if (planned.beyond) return { strong: CANNOT_JUDGE, rest: `That is ${gap}` }
  // A plan up to a marathon, for a runner whose longest run plus 10% is past one. There is no limit to be inside of
  // then, so it is only compared with their longest run.
  if (beyond) return { strong: `No longer than a marathon: ${gap}`, rest: null }
  if (level === 'within') return { strong: `${isPastFlag(planned.km, limitKm) ? 'At' : 'Inside'} the limit: ${gap}`, rest: null }
  // The limit itself is already on the screen, so only the first sentence is new.
  // `note` is what the engine adds when the distance is a standard race far past the limit.
  return { strong: /^.*?\.(?=\s[A-Z]|$)/.exec(headline)?.[0] ?? headline, rest: planned.note ?? `Past the limit: ${gap}` }
}

/** "Week 3", "Weeks 1 to 5", "Weeks 1, 2 and 4". */
export const weeksSaid = (weeks) =>
  weeks.length === 1 ? `Week ${weeks[0]}`
    : weeks.length > 2 && weeks.at(-1) - weeks[0] === weeks.length - 1 ? `Weeks ${weeks[0]} to ${weeks.at(-1)}`
    : `Weeks ${weeks.slice(0, -1).join(', ')} and ${weeks.at(-1)}`
