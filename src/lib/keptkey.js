// What the front page asks of every visitor. Apart from plankeep.js, which brings the reader of plans with it, and which keeps the plan
// under the same name: with an import between them both would be a file more for everybody (tests/web/kept-plan.test.js compares them).

/** Whether a plan is kept in this browser. What is in it is read later, and it may still turn out to be broken. */
export const hasKept = () => {
  try {
    return localStorage.getItem('stride-plan')?.startsWith('{"v":1,') ?? false
  } catch {
    return false
  }
}

/** The card itself, for a runner who keeps a plan and fetched for nobody else. Without it the page is as for a stranger. */
export const loadCard = () => import('../components/KeptPlan.jsx').catch(() => ({ default: () => null }))

/**
 * Room at the top of the front page for the card of a kept plan, which the HTML cannot know of (landing.css). Made before React takes the page
 * over, mostly before anything is painted. Where somebody has begun to read, type or press by then, what they see stays where it is: the page scrolls along.
 */
export function makeRoom() {
  const hero = document.querySelector('.hero')
  const inUse = window.scrollY > 0 || document.activeElement !== document.body || document.querySelector('a:active, input:active')
  const before = hero?.getBoundingClientRect().top
  document.documentElement.classList.add('has-kept')
  if (inUse && hero) window.scrollBy({ top: hero.getBoundingClientRect().top - before, behavior: 'instant' })
}
