import { formatKm, formatRunDayShort } from '../lib/format.js'
import Drawer from './Drawer.jsx'
import { GlyphHeart } from './icons.jsx'
import StopNotice from './StopNotice.jsx'

const PainRuns = ({ runs }) => {
  if (!runs?.length) return null
  return (
    <Drawer label="Show the runs before it started">
      <ul className="plain-list">
        {runs.map((run, index) => (
          <li key={run.runId ?? index}>
            {formatRunDayShort(run)}, {formatKm(run.distanceM)}
            {run.jumpPct > 0 && `, ${run.jumpPct}% longer than your longest in the 30 days before it`}
          </li>
        ))}
      </ul>
    </Drawer>
  )
}

/**
 * What the check-ins add up to. Shown as a notice, never as a diagnosis: clay when it is time to see somebody,
 * quiet when it is only worth watching.
 * `level={null}` is for above the page's own h1, where a lower heading would come out of order.
 */
const PainAnswer = ({ pain, level = 2 }) => {
  if (!pain || pain.status === 'none') return null
  if (pain.status === 'stop') return <StopNotice stop={pain} level={level} />
  const Line = level ? `h${level}` : 'p'
  const care = pain.status === 'see_physio'
  const title = <Line className="notice-title">{level ? pain.headline : <strong>{pain.headline}</strong>}</Line>
  return (
    <section className={care ? 'notice care' : 'notice'} aria-label="Pain">
      {care ? (
        <div className="notice-head">
          <span className="glyph">
            <GlyphHeart />
          </span>
          {title}
        </div>
      ) : (
        title
      )}
      {pain.detail && <p>{pain.detail}</p>}
      <PainRuns runs={pain.runsBefore} />
    </section>
  )
}

export default PainAnswer
