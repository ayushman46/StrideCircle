import { useId } from 'react'
import { Link } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow } from '../components/icons.jsx'
import Loading from '../components/Loading.jsx'
import RunCredit from '../components/RunCredit.jsx'
import Stale from '../components/Stale.jsx'
import StopLane from '../components/StopLane.jsx'
import { formatClock, formatDuration, formatRunDate } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { useRecords } from '../lib/queries.js'
import '../styles/pages/records.css'

const QUESTION = 'How fast are you without stopping?'
const NONSTOP = 'Without stopping'
const WATCH = 'What the watch says'
const TRACK = 20

const leavesOut = (watch) => `The watch time leaves out ${formatDuration(watch.pausedSec)} of stopping.`

const same = ({ nonstop, watch }) =>
  Boolean(nonstop && watch) && nonstop.runId === watch.runId && formatClock(nonstop.sec) === formatClock(watch.sec)

// Lead with the record where the watch flatters most often: 5 km, then whichever comes first.
function pickLead(records) {
  const real = records.filter((record) => record.nonstop)
  return (
    real.find((record) => record.differs && record.distanceM === 5000) ??
    real.find((record) => record.differs) ??
    real.find((record) => record.distanceM === 5000) ??
    real[0]
  )
}

function compare(lead, flattered) {
  if (!flattered) return 'A watch hides the time you spend stopped. Here are both versions, side by side.'
  const time = formatClock(flattered.sec)
  const stopped = formatDuration(flattered.pausedSec)
  // Two different runs: the stop in one does not explain the time of the other.
  return flattered.runId === lead.nonstop.runId
    ? `Your watch says ${time}, because it left out ${stopped} of standing still.`
    : `On another day your watch showed ${time}, but that leaves out ${stopped} of standing still.`
}

/**
 * Both times as two short lanes on one scale. The watch's lane goes on, hatched, for as long as it stood still:
 * its solid part is the shorter one, and from start to finish it is not.
 */
const Lanes = ({ record: { nonstop, watch } }) => {
  const id = useId()
  const stopped = watch.pausedSec > 0 ? watch.pausedSec : 0
  const whole = Math.max(nonstop.sec, watch.sec + stopped)
  const pct = (sec) => `${((sec / whole) * 100).toFixed(2)}%`
  return (
    <figure className="record-lanes">
      <div className="record-lanes-picture" aria-hidden="true">
        <div className="record-lane">
          <p>
            {NONSTOP} <b>{formatClock(nonstop.sec)}</b>
          </p>
          <div className="lane-track short">
            <svg height={TRACK} focusable="false">
              <rect className="lane-fill" x="0" y="0" width={pct(nonstop.sec)} height={TRACK} rx={TRACK / 2} />
            </svg>
          </div>
        </div>
        <div className="record-lane">
          <p>
            {WATCH} <b>{formatClock(watch.sec)}</b>
          </p>
          <div className="lane-track short">
            <svg height={TRACK} focusable="false">
              <defs>
                <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
                  <rect className="lane-hatch-ground stop" width="7" height="7" />
                  <line className="lane-hatch-line stop" x1="1" x2="1" y1="0" y2="7" />
                </pattern>
              </defs>
              {stopped > 0 && (
                <rect x="0" y="0" width={pct(watch.sec + stopped)} height={TRACK} rx={TRACK / 2} fill={`url(#${id})`} />
              )}
              <rect className="lane-fill" x="0" y="0" width={pct(watch.sec)} height={TRACK} rx={TRACK / 2} />
            </svg>
          </div>
        </div>
        {stopped > 0 && (
          <p className="key">
            <span>
              <span className="swatch stopped" />
              Stopped <b>{formatDuration(stopped)}</b>
            </span>
          </p>
        )}
      </div>
      <figcaption className="visually-hidden">
        {NONSTOP}: {formatClock(nonstop.sec)}. {WATCH}: {formatClock(watch.sec)}.{stopped > 0 && ` ${leavesOut(watch)}`}
      </figcaption>
    </figure>
  )
}

const Best = ({ title, best, empty, quiet = false }) => (
  <div className={quiet ? 'quiet' : undefined}>
    <dt>{title}</dt>
    <dd>
      {best ? (
        <>
          <span className="record-time">{formatClock(best.sec)}</span>
          <Link className="text-link small" to={`/runs/${best.runId}`}>
            {formatRunDate(best, { day: 'numeric', month: 'short', year: 'numeric' })}
            <Arrow />
          </Link>
        </>
      ) : (
        <span className="muted">{empty}</span>
      )}
    </dd>
  </div>
)

const Records = () => {
  useTitle('Records')
  const query = useRecords()

  if (query.isPending) return <Loading question={QUESTION} wide />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const records = query.data.records.filter((record) => record.nonstop || record.watch)
  const lead = pickLead(records)
  // Fractions of a second can differ where the shown times do not.
  const flattered =
    lead?.watch?.pausedSec > 0 && formatClock(lead.watch.sec) !== formatClock(lead.nonstop.sec) ? lead.watch : null

  if (!records.length) {
    return (
      <div className="page records-page">
        <section className="card answer">
          <div className="answer-head">
            <p className="eyebrow">{QUESTION}</p>
            <h1>No records yet</h1>
          </div>
          <div className="answer-body">
            <p>
              Records come from runs of at least 1&nbsp;km that your watch sent in detail. Go for a run, then open Today and
              check for new runs.
            </p>
            {query.data.heldBack && <p>{query.data.heldBack}</p>}
          </div>
          <div className="actions">
            <Link className="button" to="/today">
              Open Today
            </Link>
          </div>
        </section>
      </div>
    )
  }

  const best = lead ? formatClock(lead.nonstop.sec) : null

  return (
    <div className="page wide records-page">
      <Stale query={query} />
      <div className="column">
        <Answer
          question={QUESTION}
          answer={{
            headline: lead
              ? `Your best ${lead.label.toLowerCase()} without stopping is ${best}`
              : 'No full distance without a stop yet',
            // A recording too fast to place may hold a better time, so the answer names it.
            detail: [compare(lead, flattered), query.data.heldBack].filter(Boolean).join(' '),
            sure: query.data.sure,
            confidence: query.data.confidence,
          }}
          highlight={best ?? false}
        >
          {lead?.watch && !same(lead) && <Lanes record={lead} />}
        </Answer>
      </div>
      <div className="column aside">
        <section className="card">
          <ul className="rows">
            {records.map((record) => (
              <li key={record.distanceM}>
                <h2 className="title">{record.label}</h2>
                <dl className="record-times">
                  <Best title={NONSTOP} best={record.nonstop} empty="Not yet" />
                  {!same(record) && <Best title={WATCH} best={record.watch} empty="Not known" quiet />}
                </dl>
                {same(record) && <p className="caution-note">Your watch says the same.</p>}
                {record.watch?.pausedSec > 0 && (
                  <div className="record-stop">
                    <StopLane timerSec={record.watch.sec} elapsedSec={record.watch.sec + record.watch.pausedSec} />
                    <p className="caution-note">{leavesOut(record.watch)}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
        <RunCredit />
      </div>
    </div>
  )
}

export default Records
