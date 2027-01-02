// The plan check on the front page: an invented plan, read and checked by the same code as a runner's own.
// The build works it out and leaves only the answer in the page (vite.config.js, planExample), because the reader of
// plans is larger than the rest of the front page together.
import { buildCheck, changeLine, showDist, sizeLine } from './plancheck.js'

const LONGEST = '11'
const PLAN = `Week 1: Tue 5 km, Thu 6 km, Sun 12 km
Week 2: Tue 5 km, Thu 7 km, Sun 13 km
Week 3: Tue 6 km, Thu 7 km, Sun 18 km
Week 4: Tue 6 km, Thu 8 km, Sun 14 km`

function workOut() {
  const check = buildCheck({ text: PLAN, longest: LONGEST, when: '7' })
  const { result, unit, rows, read } = check
  const [run] = result.flags
  const [from, to] = rows.find((row) => row.id === run.id).at
  const start = read.text.lastIndexOf('\n', from) + 1
  return {
    longest: showDist(check.longest, unit),
    /** The lines of the plan. The one with the run past the guide is in three parts: before it, the run, after it. */
    lines: read.text.split('\n').map((line) => (read.text.indexOf(line) === start ? [line.slice(0, from - start), line.slice(from - start, to - start), line.slice(to - start)] : [line])),
    headline: check.headline,
    why: sizeLine(run, unit),
    change: changeLine(result.fit.changes[0], unit),
  }
}

export const PLAN_EXAMPLE = workOut()
