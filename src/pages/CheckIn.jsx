import { useState } from 'react'
import { Link } from 'react-router-dom'
import CheckInForm from '../components/CheckInForm.jsx'
import ErrorState from '../components/ErrorState.jsx'
import FormError from '../components/FormError.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import { areaName, painName } from '../lib/constants.js'
import { formatDay } from '../lib/format.js'
import { useFocusOnChange, useTitle } from '../lib/hooks.js'
import { useCheckIns, useRemoveCheckIn } from '../lib/queries.js'
import '../styles/pages/check-in.css'

const PAGE = 10

const describe = (item) =>
  [
    `Pain: ${painName(item.pain).toLowerCase()}`,
    item.pain > 0 && item.area && areaName(item.area).toLowerCase(),
    item.pain > 0 && item.side && (item.side === 'both' ? 'both sides' : `${item.side} side`),
    item.effort && `effort ${item.effort} out of 10`,
  ]
    .filter(Boolean)
    .join(', ')

const Past = ({ items }) => {
  const [shown, setShown] = useState(PAGE)
  const [removed, setRemoved] = useState(0)
  const remove = useRemoveCheckIn()
  const heading = useFocusOnChange(removed)
  if (!items.length && !removed) return null

  return (
    <section className="section">
      <h2 ref={heading} tabIndex={-1}>
        Past check-ins
      </h2>
      <div role="status">{removed > 0 && <p>Check-in removed.</p>}</div>
      <ul className="rows">
        {items.slice(0, shown).map((item) => (
          <li key={item.id}>
            <div className="row-head">
              <span className="row-main">
                {formatDay(item.at, { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
              <button
                type="button"
                className="link-button"
                disabled={remove.isPending}
                onClick={() => remove.mutate(item.id, { onSuccess: () => setRemoved((count) => count + 1) })}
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
      <FormError error={remove.error} />
      {items.length > shown && (
        <button type="button" className="link-button" onClick={() => setShown(shown + PAGE)}>
          Show older check-ins
        </button>
      )}
    </section>
  )
}

const CheckIn = () => {
  useTitle('Check in')
  const [saved, setSaved] = useState(null)
  const heading = useFocusOnChange(saved)
  const list = useCheckIns()
  const pain = list.data?.pain ?? saved?.pain

  return (
    <div className="page check-in-page">
      {saved ? (
        <div className="stack">
          <h1 ref={heading} tabIndex={-1}>
            Check-in saved
          </h1>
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
          <h1 ref={heading} tabIndex={-1}>
            How does your body feel?
          </h1>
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

      {list.isError && !list.data && (
        <ErrorState inline error={list.error} onRetry={list.refetch} title="Past check-ins did not load" />
      )}
      <Past items={list.data?.checkIns ?? []} />
    </div>
  )
}

export default CheckIn
