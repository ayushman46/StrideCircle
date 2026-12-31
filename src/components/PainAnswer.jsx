import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatKm, formatRunDayShort } from '../lib/format.js'
import { useFocusOnChange } from '../lib/hooks.js'
import { useRemoveCheckIn } from '../lib/queries.js'
import Button from './Button.jsx'
import Drawer from './Drawer.jsx'
import FormError from './FormError.jsx'
import { Arrow, GlyphHeart } from './icons.jsx'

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
 * The one way back from a chest check-in: the runner says a doctor has cleared them, and then confirms. Two steps
 * on purpose. `ids` are the chest check-ins to remove; a page that does not have them points to the check-ins.
 */
export const RunAgain = ({ ids }) => {
  const [asking, setAsking] = useState(false)
  const remove = useRemoveCheckIn()
  const box = useFocusOnChange(asking)
  if (!ids?.length) {
    return (
      <Link className="text-link" to="/check-in">
        See your check-ins
        <Arrow />
      </Link>
    )
  }
  const removeAll = async () => {
    // Its error is shown below from `remove.error`.
    for (const id of ids) if (!(await remove.mutateAsync(id).then(() => true, () => false))) return
  }
  return (
    <div className="stack" ref={box} tabIndex={-1}>
      {asking ? (
        <>
          <p>
            This removes your chest check-in, and your answers come back. Only do this once a doctor has said you can run
            again.
          </p>
          <FormError error={remove.error} />
          <div className="actions">
            <Button className="button" busy={remove.isPending} onClick={removeAll}>
              Remove it
            </Button>
            <button type="button" className="link-button" onClick={() => setAsking(false)}>
              Not now
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="button tonal" onClick={() => setAsking(true)}>
          A doctor has said I can run again
        </button>
      )}
    </div>
  )
}

/**
 * What the check-ins add up to. Shown as a notice, never as a diagnosis: clay when it is time to see somebody,
 * quiet when it is only worth watching.
 * `level={null}` is for above the page's own h1, where a lower heading would come out of order.
 */
const PainAnswer = ({ pain, level = 2 }) => {
  if (!pain || pain.status === 'none') return null
  const Line = level ? `h${level}` : 'p'
  const stop = pain.status === 'stop'
  const care = stop || pain.status === 'see_physio'
  const title = <Line className="notice-title">{level ? pain.headline : <strong>{pain.headline}</strong>}</Line>
  return (
    <section className={care ? 'notice care' : 'notice'} aria-label={stop ? 'Medical help' : 'Pain'}>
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
      {stop && <RunAgain ids={pain.checkInIds} />}
      <PainRuns runs={pain.runsBefore} />
    </section>
  )
}

export default PainAnswer
