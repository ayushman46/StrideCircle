import { useId } from 'react'
import { showDist, weekLine } from '../lib/plancheck.js'

const BAR = 14
// A little room past the longest mark, so a guide at the far end is drawn whole.
const ROOM = 1.03

/**
 * A plan as one bar for each week: the week's longest run, with the guide for that run as a line across it. The part
 * of a run past its guide is clay hatching, as on the lane of Today. Everything that depends on a distance is an SVG
 * attribute in per cent, so nothing needs a style attribute. Each week also says the same figures in words, for a
 * screen reader: the pictures and the short labels are hidden from it.
 */
const PlanBars = ({ weeks, unit }) => {
  const id = useId()
  const marks = weeks.flatMap(({ run }) => (run ? [run.dist, run.guide ?? 0] : []))
  const max = Math.max(...marks, 1) * ROOM
  const pct = (value) => `${((value / max) * 100).toFixed(2)}%`
  const anyPast = weeks.some(({ run }) => run?.state === 'past')
  const anyGuide = weeks.some(({ run }) => run?.guide && run.state !== 'beyond')

  return (
    <figure className="plan-bars">
      <svg className="plan-bars-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <rect className="lane-hatch-ground" width="7" height="7" />
            <line className="lane-hatch-line" x1="1" x2="1" y1="0" y2="7" />
          </pattern>
        </defs>
      </svg>
      <ol className="week-bars">
        {weeks.map((item) => {
          const { week, run } = item
          const past = run?.state === 'past'
          const cut = past && run.guide !== null
          const judged = run && run.guide !== null && run.state !== 'beyond'
          return (
            <li key={week} className={past ? `week-bar past${run.near ? ' near' : ''}` : 'week-bar'}>
              <span className="week-name" aria-hidden="true">
                <span className="week-word">Week </span>
                {week}
              </span>
              <span className="week-track" aria-hidden="true">
                <svg height={BAR} focusable="false">
                  {run && (
                    <rect
                      className={run.state === 'beyond' ? 'bar-fill unjudged' : 'bar-fill'}
                      x="0"
                      y="0"
                      width={pct(cut ? run.guide : run.dist)}
                      height={BAR}
                    />
                  )}
                  {cut && <rect x={pct(run.guide)} y="0" width={pct(run.dist - run.guide)} height={BAR} fill={`url(#${id})`} />}
                  {judged && <line className="bar-guide" x1={pct(run.guide)} x2={pct(run.guide)} y1="0" y2={BAR} />}
                </svg>
              </span>
              <span className="week-dist" aria-hidden="true">
                {run ? showDist(run.dist, unit) : 'No run'}
              </span>
              <span className="visually-hidden">{weekLine(item, unit)}</span>
            </li>
          )
        })}
      </ol>
      <ul className="key" aria-hidden="true">
        <li>
          <span className="swatch bar" />
          Longest run of the week
        </li>
        {anyGuide && (
          <li>
            <span className="swatch guide" />
            The guide for that run
          </li>
        )}
        {anyPast && (
          <li>
            <span className="swatch over" />
            Past the guide
          </li>
        )}
      </ul>
    </figure>
  )
}

export default PlanBars
