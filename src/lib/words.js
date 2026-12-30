const NBSP = '\u00a0'

/** Keeps a number and its unit on one line, so "10 km" or "29 C" never breaks in the middle. */
export const glue = (text) => text.replace(/(\d) (?=(?:\/km|km|m|h|min|s|C|bpm|beats|weeks?|days?|runs?)\b)/g, `$1${NBSP}`)

/**
 * The order the words of an answer go in. `lead` is read first, `minor` sits under it, `tucked` waits in the drawer.
 * When the answer is to rest, the pain is the reason. How the distance was worked out is not, so that moves away.
 */
export function layOut(answer, brief = false) {
  const detail = answer.detail || null
  const caveat = answer.caveat || null
  if (!caveat || !answer.numbers?.length) return { lead: detail, minor: caveat, tucked: null }
  if (answer.rest) return { lead: caveat, minor: null, tucked: detail }
  return brief ? { lead: detail, minor: null, tucked: caveat } : { lead: detail, minor: caveat, tucked: null }
}

/** What to say about a planned distance: a sentence in bold when it matters, then how it compares. */
export function planWords({ planned, headline }, painful = false) {
  const { jumpPct, level } = planned
  const gap =
    jumpPct === 0
      ? 'the same as your longest recent run.'
      : `${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'} than your longest recent run.`
  // With recent pain the advice is to rest or run less, so "inside the limit" would be the wrong thing to say.
  if (painful) return { strong: headline, rest: `That is ${gap}` }
  if (level === 'within') return { strong: `Inside the limit: ${gap}`, rest: null }
  // The limit itself is already on the screen, so only the first sentence is new.
  return { strong: /^.*?\.(?=\s[A-Z]|$)/.exec(headline)?.[0] ?? headline, rest: `Past the limit: ${gap}` }
}
