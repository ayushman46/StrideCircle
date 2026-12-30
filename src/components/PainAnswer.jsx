import { formatDay, formatKm } from '../lib/format.js'

const PainRuns = ({ runs }) => {
  if (!runs?.length) return null
  return (
    <details className="drawer">
      <summary>Show the runs before it started</summary>
      <ul className="plain-list">
        {runs.map((run, index) => (
          <li key={run.runId ?? index}>
            {formatDay(run.startAt, { weekday: 'short', day: 'numeric', month: 'short' })}, {formatKm(run.distanceM)}
            {run.jumpPct > 0 && `, ${run.jumpPct}% longer than your longest in the 30 days before it`}
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * What the check-ins add up to. Shown as a notice, never as a diagnosis.
 * `level={null}` is for above the page's own h1, where a lower heading would come out of order.
 */
const PainAnswer = ({ pain, level = 2 }) => {
  if (!pain || pain.status === 'none') return null
  const Line = `h${level}`
  return (
    <section className={pain.status === 'see_physio' ? 'notice warn' : 'notice'} aria-label="Pain">
      {level ? (
        <Line>{pain.headline}</Line>
      ) : (
        <p className="notice-title">
          <strong>{pain.headline}</strong>
        </p>
      )}
      {pain.detail && <p>{pain.detail}</p>}
      <PainRuns runs={pain.runsBefore} />
    </section>
  )
}

export default PainAnswer
