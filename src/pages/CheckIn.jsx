import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Announce from '../components/Announce.jsx'
import Button from '../components/Button.jsx'
import CheckInForm from '../components/CheckInForm.jsx'
import ErrorState from '../components/ErrorState.jsx'
import FormError from '../components/FormError.jsx'
import { GlyphHeart, GlyphTick } from '../components/icons.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import RunAgain from '../components/RunAgain.jsx'
import Stale from '../components/Stale.jsx'
import { runToCheckIn } from '../lib/checkin.js'
import { areaName, CHEST, painName } from '../lib/constants.js'
import { formatDay, formatKm, formatRunDayShort } from '../lib/format.js'
import { useFocusOnChange, useNow, useTitle } from '../lib/hooks.js'
import { useCheckIns, useRemoveCheckIn, useToday } from '../lib/queries.js'
import '../styles/pages/check-in.css'

const PAGE = 10

const isStop = (item) => item.area === CHEST

const describe = (item) =>
  isStop(item)
    ? `Chest pain, trouble breathing or feeling faint: yes. ${
        item.clearedAt ? `Cleared by a doctor, you told us on ${formatDay(item.clearedAt)}.` : 'This stops your running answers.'
      }`
    : [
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
  // The button for older ones goes away with the last of them, so the focus goes to the first that it added.
  const added = useFocusOnChange(shown)
  const isAdded = (index) => index > 0 && index === shown - PAGE && items.length <= shown

  return (
    <section className="card bare">
      <h2 className="title" ref={heading} tabIndex={-1}>
        Past check-ins
      </h2>
      {!items.length && <p className="muted">None yet.</p>}
      <div role="status">
        {removed > 0 && (
          <p className="saved">
            <span className="glyph small">
              <GlyphTick />
            </span>
            Check-in removed.
          </p>
        )}
      </div>
      <ul className="rows">
        {items.slice(0, shown).map((item, index) => (
          <li className="past" key={item.id} ref={isAdded(index) ? added : undefined} tabIndex={isAdded(index) ? -1 : undefined}>
            {/* The picture repeats the first words of the line beside it: pain, or none. */}
            <span className={item.pain > 0 || isStop(item) ? 'glyph small hurt' : 'glyph small'} aria-hidden="true">
              {item.pain > 0 || isStop(item) ? <GlyphHeart /> : <GlyphTick />}
            </span>
            <b className="day">{formatDay(item.at, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
            <p className="said small">{describe(item)}</p>
            {item.note && <p className="said small muted">{item.note}</p>}
            {isStop(item) && !item.clearedAt ? (
              // Never one tap: taking this one away is the question about a doctor, as everywhere else.
              <RunAgain ids={[item.id]} />
            ) : (
              <Button
                className="link-button"
                busy={remove.isPending}
                onClick={() => remove.mutate(item.id, { onSuccess: () => setRemoved((count) => count + 1) })}
                aria-label={`Remove check-in from ${formatDay(item.at)}`}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <FormError error={remove.error} />
      {items.length > shown && (
        <button type="button" className="button tonal" onClick={() => setShown(shown + PAGE)}>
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
  // The last run, when it is new enough to remember: the check-in is then about it, and can say how hard it felt.
  // Without it, or while it has not loaded, the page asks about pain only, as it always did.
  const today = useToday()
  const now = useNow()
  const [apart, setApart] = useState(false)
  const form = useRef(null)
  const run = apart ? null : runToCheckIn(today.data?.lastRun, now)
  const pain = list.data?.pain ?? saved?.pain
  const hurts = pain && pain.status !== 'none'
  // The stop goes above the form, where a phone shows it first. Any other word about pain stays beside the list.
  const stopped = pain?.status === 'stop'
  // The button goes away with the question about the run, and the focus would go with it.
  const leaveRun = () => {
    setApart(true)
    form.current.focus({ preventScroll: true })
  }

  return (
    <div className="page wide check-in-page">
      {/* The focus goes to "Check-in saved", and "Do not run" stands under it. The frame says a stop. */}
      <Announce text={saved && hurts && !stopped ? [pain.headline, pain.detail].filter(Boolean).join(' ') : ''} />
      {!saved && (
        <div className="page-intro span">
          <h1 ref={heading} tabIndex={-1}>
            How does your body feel?
          </h1>
        </div>
      )}
      <div className="column">
        {!saved && stopped && <PainAnswer pain={pain} />}
        {saved ? (
          <section className="card answer">
            <div className="answer-head">
              <span className="glyph">
                <GlyphTick />
              </span>
              <h1 ref={heading} tabIndex={-1}>
                Check-in saved
              </h1>
            </div>
            {pain?.status === 'none' && <p>{pain.detail || pain.headline || 'No pain keeps coming back.'}</p>}
            <PainAnswer pain={pain} />
            <div className="actions">
              <Link className="button" to="/today">
                Open Today
              </Link>
              <button type="button" className="button tonal" onClick={() => setSaved(null)}>
                Add another check-in
              </button>
            </div>
          </section>
        ) : (
          <div className="card" ref={form} tabIndex={-1}>
            <CheckInForm
              runId={run?.id ?? null}
              about={
                run && (
                  <p className="about-run small">
                    About your run on {formatRunDayShort(run)}, <span className="keep">{formatKm(run.distanceM)}</span>.{' '}
                    <button type="button" className="link-button" onClick={leaveRun}>
                      Not about that run
                    </button>
                  </p>
                )
              }
              onSaved={setSaved}
            />
          </div>
        )}
      </div>

      <div className="column aside">
        <Stale query={list} />
        {!saved && hurts && !stopped && <PainAnswer pain={pain} />}
        {list.isError && !list.data && (
          <ErrorState inline error={list.error} onRetry={list.refetch} title="Past check-ins did not load" />
        )}
        {list.data && <Past items={list.data.checkIns ?? []} />}
      </div>
    </div>
  )
}

export default CheckIn
