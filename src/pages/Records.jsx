import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { formatClock, formatDay, formatDuration } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { useRecords } from '../lib/queries.js'

const QUESTION = 'How fast are you without stopping?'

const Best = ({ title, best, empty }) => (
  <div>
    <dt>{title}</dt>
    <dd>
      {best ? (
        <>
          <span className="row-figure">{formatClock(best.sec)}</span>
          <br />
          <Link className="small" to={`/runs/${best.runId}`}>
            {formatDay(best.startAt, { day: 'numeric', month: 'short', year: 'numeric' })}
          </Link>
        </>
      ) : (
        <span className="muted">{empty}</span>
      )}
    </dd>
  </div>
)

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

const Records = () => {
  useTitle('Records')
  const query = useRecords()

  if (query.isPending) return <Loading question={QUESTION} />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const records = query.data.records.filter((record) => record.nonstop || record.watch)
  const lead = pickLead(records)
  // Fractions of a second can differ where the shown times do not.
  const flattered =
    lead?.watch?.pausedSec > 0 && formatClock(lead.watch.sec) !== formatClock(lead.nonstop.sec) ? lead.watch : null

  if (!records.length) {
    return (
      <div className="page stack">
        <h1>No records yet</h1>
        <p>
          Records come from runs of at least 1 km that your watch sent in detail. Go for a run, then open Today and
          check for new runs.
        </p>
        <Link className="button" to="/today">
          Open Today
        </Link>
      </div>
    )
  }

  return (
    <div className="page">
      <p className="question">{QUESTION}</p>
      <h1 className="answer-line">
        {lead ? (
          <>
            Your best {lead.label.toLowerCase()} without stopping is <mark>{formatClock(lead.nonstop.sec)}</mark>
          </>
        ) : (
          'No full distance without a stop yet'
        )}
      </h1>
      <p className="answer-detail">
        {flattered
          ? `Your watch says ${formatClock(flattered.sec)}, because it left out ${formatDuration(flattered.pausedSec)} of standing still.`
          : 'A watch hides the time you spend stopped. Here are both versions, side by side.'}
      </p>
      <ul className="rows section">
        {records.map((record) => (
          <li key={record.distanceM}>
            <h2>{record.label}</h2>
            <dl className="record-times">
              <Best title="Without stopping" best={record.nonstop} empty="Not yet" />
              <Best title="What the watch says" best={record.watch} empty="Not known" />
            </dl>
            {record.watch?.pausedSec > 0 && (
              <p className="muted">The watch time leaves out {formatDuration(record.watch.pausedSec)} of stopping.</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default Records
