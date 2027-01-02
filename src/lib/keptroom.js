/**
 * How much room the card of a kept plan needs on the front page, by what it will say today: it puts 'has-kept' and 'kept-<state>' on the page, and
 * landing.css has the heights. The build writes this function into a small script of its own, which runs before the front page is painted
 * (vite.config.js). So it stands alone: nothing from outside it can be used in it. What it takes for a guess, the card works out with care (`weekNow`).
 */
export function markRoom() {
  try {
    const raw = localStorage.getItem('stride-plan')
    const html = document.documentElement
    for (const name of [...html.classList]) if (name.startsWith('kept-')) html.classList.remove(name)
    if (!raw?.startsWith('{"v":1,') || location.pathname !== '/') return
    const plan = JSON.parse(raw)
    const number = (iso) => (/^\d{4}-\d\d-\d\d$/.test(iso) ? Date.parse(iso) / 86400000 : null)
    const now = new Date()
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
    const from = plan.from ?? null
    // Kept by an older version: the highest number that stands after the word.
    const named = [...String(plan.text).matchAll(/week\s*(\d{1,2})\b/gi)].map((found) => Number(found[1]))
    const [first, last] = Array.isArray(plan.span) ? plan.span : [1, named.length ? Math.max(...named) : 99]
    const day = number(plan.started ?? plan.held?.day)
    let next = from
    if (number(plan.still) !== today) {
      if (day !== null && day <= today) {
        const week = Math.min(last + 1, first + Math.floor((today - day) / 7))
        next = from === null && week === first ? null : Math.max(from ?? first, week)
      } else if (day === null && from !== null) {
        const days = today - (number(plan.since) ?? today - 7)
        next = Math.min(Math.max(last + 1, from), from + (days < 3 ? 0 : Math.max(1, Math.floor(days / 7))))
      }
    }
    const state = day !== null && day > today ? 'before' : next === null ? (day === null ? 'noday' : 'first') : next > last ? (from > last ? 'done' : 'over') : next === from ? 'feel' : 'ask'
    html.classList.add('has-kept', `kept-${state}`)
  } catch {
    // No storage, or a record that is broken: the page is as for a stranger until the card says otherwise.
  }
}
