import { useId } from 'react'
import { Link } from 'react-router-dom'
import { formatClock, formatDuration, formatRunDate } from '../lib/format.js'
import { shownRecords } from '../lib/records.js'
import '../styles/pages/records.css'
import Answer from './Answer.jsx'
import { Arrow } from './icons.jsx'
import StopLane from './StopLane.jsx'

// The honest records, as the Records page and the page for a runner's own files show them. Their rules in records.css
// begin with either page's class.
const NONSTOP = 'Without stopping'
const WATCH = 'What the watch says'
const TRACK = 20
const DAY = { day: 'numeric', month: 'short', year: 'numeric' }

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

/** `linked` is false where the runs have no page of their own. The date then stands there as words. */
const Best = ({ title, best, empty, quiet = false, linked }) => (
  <div className={quiet ? 'quiet' : undefined}>
    <dt>{title}</dt>
    <dd>
      {best ? (
        <>
          <span className="record-time">{formatClock(best.sec)}</span>
          {linked ? (
            <Link className="text-link small" to={`/runs/${best.runId}`}>
              {formatRunDate(best, DAY)}
              <Arrow />
            </Link>
          ) : (
            <span className="muted small">{formatRunDate(best, DAY)}</span>
          )}
        </>
      ) : (
        <span className="muted">{empty}</span>
      )}
    </dd>
  </div>
)

/** The answer: one distance, without stopping and by the watch. `data` is what `honestRecords` gives. */
export const RecordsAnswer = ({ question, data, level = 1 }) => {
  const lead = pickLead(shownRecords(data))
  // Fractions of a second can differ where the shown times do not.
  const flattered =
    lead?.watch?.pausedSec > 0 && formatClock(lead.watch.sec) !== formatClock(lead.nonstop.sec) ? lead.watch : null
  const best = lead ? formatClock(lead.nonstop.sec) : null
  return (
    <Answer
      question={question}
      level={level}
      answer={{
        headline: lead
          ? `Your best ${lead.label.toLowerCase()} without stopping is ${best}`
          : 'No full distance without a stop yet',
        // A recording too fast to place may hold a better time, so the answer names it.
        detail: [compare(lead, flattered), data.heldBack].filter(Boolean).join(' '),
        sure: data.sure,
        confidence: data.confidence,
      }}
      highlight={best ?? false}
    >
      {lead?.watch && !same(lead) && <Lanes record={lead} />}
    </Answer>
  )
}

/** Every distance, with both times. `level` is that of the headings above it, plus one. */
export const RecordsTable = ({ data, linked = true, level = 2 }) => {
  const Name = `h${level}`
  return (
    <ul className="rows">
      {shownRecords(data).map((record) => (
        <li key={record.distanceM}>
          <Name className="title label">{record.label}</Name>
          <dl className="record-times">
            <Best title={NONSTOP} best={record.nonstop} empty="Not yet" linked={linked} />
            {!same(record) && <Best title={WATCH} best={record.watch} empty="Not known" quiet linked={linked} />}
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
  )
}
