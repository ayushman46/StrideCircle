import { useState } from 'react'
import { Link } from 'react-router-dom'
import CheckInForm from '../components/CheckInForm.jsx'
import ErrorState from '../components/ErrorState.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import { areaName, painName } from '../lib/constants.js'
import { formatDay } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { useCheckIns, useRemoveCheckIn } from '../lib/queries.js'

const SHOWN = 10

const describe = (item) =>
  [
    `Pain: ${painName(item.pain).toLowerCase()}`,
    item.pain > 0 && item.area && areaName(item.area).toLowerCase(),
    item.pain > 0 && item.side && (item.side === 'both' ? 'both sides' : `${item.side} side`),
    item.effort && `effort ${item.effort} out of 10`,
  ]
    .filter(Boolean)
    .join(', ')

const CheckIn = () => {
  useTitle('Check in')
  const [saved, setSaved] = useState(null)
  const list = useCheckIns()
  const remove = useRemoveCheckIn()
  const items = list.data?.checkIns ?? []
  const pain = list.data?.pain ?? saved?.pain

  return (
    <div className="page">
      {saved ? (
        <div className="stack" role="status">
          <h1>Check-in saved</h1>
          {pain?.status === 'none' && <p>{pain.detail || pain.headline || 'No pain keeps coming back.'}</p>}
          <PainAnswer pain={pain} />
          <div className="actions">
            <Link className="button" to="/today">
              Open Today
            </Link>
            <button type="button" className="link-button" onClick={() => setSaved(null)}>
              Add another check-in
            </button>
          </div>
        </div>
      ) : (
        <>
          <h1>How does your body feel?</h1>
          <div className="lead">
            <CheckInForm onSaved={setSaved} />
          </div>
        </>
      )}

      {!saved && pain && pain.status !== 'none' && (
        <div className="section quiet">
          <PainAnswer pain={pain} />
        </div>
      )}

      {list.isError && <ErrorState inline error={list.error} onRetry={list.refetch} title="Past check-ins did not load" />}
      {items.length > 0 && (
        <section className="section">
          <h2>Past check-ins</h2>
          <ul className="rows">
            {items.slice(0, SHOWN).map((item) => (
              <li key={item.id}>
                <div className="row-head">
                  <span className="row-main">
                    {formatDay(item.at, { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                  <button
                    type="button"
                    className="link-button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(item.id)}
                    aria-label={`Remove check-in from ${formatDay(item.at)}`}
                  >
                    Remove
                  </button>
                </div>
                <p>{describe(item)}</p>
                {item.note && <p className="muted">{item.note}</p>}
              </li>
            ))}
          </ul>
          {remove.isError && <p className="field-error">{remove.error.message}</p>}
        </section>
      )}
    </div>
  )
}

export default CheckIn
