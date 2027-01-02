import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { RecordsAnswer, RecordsTable } from '../components/RecordTimes.jsx'
import RunCredit from '../components/RunCredit.jsx'
import Stale from '../components/Stale.jsx'
import { useTitle } from '../lib/hooks.js'
import { useRecords } from '../lib/queries.js'
import { shownRecords } from '../lib/records.js'
import '../styles/pages/records.css'

const QUESTION = 'How fast are you without stopping?'

const Records = () => {
  useTitle('Records')
  const query = useRecords()

  if (query.isPending) return <Loading question={QUESTION} wide />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  if (!shownRecords(query.data).length) {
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

  return (
    <div className="page wide records-page">
      <Stale query={query} />
      <div className="column">
        <RecordsAnswer question={QUESTION} data={query.data} />
      </div>
      <div className="column aside">
        <section className="card bare">
          <RecordsTable data={query.data} />
        </section>
        <RunCredit />
      </div>
    </div>
  )
}

export default Records
