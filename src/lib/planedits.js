// Which line of the plan a correction of the runner belongs to. Plan check may read a kept text in another way later, and a
// correction must never end up on another line, day or week because of it. So the name of a row holds its line, its week, its
// day and its number of how many there are on that day (`nameRows` in plan-read.js): when one of these is another, nothing has that name.
//
// Until January 2027 the name was a line and a count of all rows above it, such as '12.15.0'. Such a name says nothing about the
// row, so it is used only for a plan that is written so plainly that every version reads it alike. tests/web/plan-edits.test.js
// has what that version made of such plans.
const OLD_NAME = /^\d+\.\d+\.[\ds]+$/

const DAY = '(?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const RUN = '\\d{1,2}(?:\\.\\d)? ?(?:km|k|miles|mi)(?: (?:easy|long|easy run|long run|tempo|steady|run))?|half marathon(?: race)?|easy run|tempo'
const OTHER = '(?:strength|gym|yoga)(?: \\d\\d min)?|rest|\\d\\d min(?: easy)?|\\d{1,2} ?x ?\\d{3,4} m(?: intervals)?'
const ITEM = `${DAY}(?:: | - | )(?:${RUN}|${OTHER})`
const WEEK = '(?:week |wk |w)\\d{1,2}'
const TITLE = '(?:(?:my|\\d{1,2} km|\\d{1,2} week) )?(?:half marathon |marathon )?(?:training )?plan(?:, \\d{1,2} weeks)?|(?:hi all|hi \\p{L}+, here is your plan|good luck(?:, coach)?|thanks)!?'
const PLAIN_LINE = new RegExp(`^(?:${WEEK}:?|(?:${WEEK}: )?${ITEM}(?:, ${ITEM})*|${TITLE})?$`, 'iu')
const isPlain = (text) => text.split('\n').every((line) => line.length < 400 && PLAIN_LINE.test(line.trim()))

const isSaid = ({ dist, week, pos, race, off }) => Boolean(dist) || week !== undefined || pos !== undefined || race !== undefined || off === true

/**
 * The corrections by the rows of `read`, what readPlan made of the text: `{ edits, lost }`. `lost` has those that no row can be found
 * for with certainty. They count nowhere, and the page says so.
 */
export function placeEdits(edits, read) {
  const names = Object.keys(edits)
  if (!names.length) return { edits, lost: {} }
  const rows = [...read.rows, ...read.quiet]
  const ids = new Set(rows.map((row) => row.id))
  const isOld = names.some((name) => OLD_NAME.test(name))
  const before = new Map(isOld && isPlain(read.text) ? rows.map((row) => [row.was, row.id]) : [])
  const placed = {}
  const lost = {}
  for (const [name, edit] of Object.entries(edits)) {
    const id = ids.has(name) ? name : before.get(name)
    if (id !== undefined) placed[id] = edit
    else if (isSaid(edit)) lost[name] = edit
  }
  return { edits: placed, lost }
}

/** What the page says about them, or null. */
export function lostWords(lost) {
  const count = Object.keys(lost).length
  if (!count) return null
  return count === 1
    ? 'We read this plan in another way than when you changed it, and could not tell for sure which line 1 of your changes belongs to. It does not count now. Look through the lines and make it again.'
    : `We read this plan in another way than when you changed it, and could not tell for sure which lines ${count} of your changes belong to. They do not count now. Look through the lines and make them again.`
}
