import { useState } from 'react'
import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatKm, formatRunDayShort } from '../lib/format.js'
import { useNow, useTitle } from '../lib/hooks.js'
import { useRuns } from '../lib/queries.js'
import { sourcesOf } from '../lib/sources.js'
import '../styles/pages/runs.css'

const PAGE = 50
const MOST = 500
const QUESTION = 'What have you run lately?'

const times = (count) => (count === 1 ? 'once' : `${count} times`)

const about = (run) =>
  [
    formatClock(run.officialTimeSec ?? run.timerSec),
    run.isRace && `${raceName(run.raceDistanceM ?? run.distanceM)} race`,
    run.pausedSec >= 10 && `stopped for ${formatDuration(run.pausedSec)}`,
    run.name,
    sourcesOf(run).brand && `data by ${sourcesOf(run).brand}`,
  ]
    .filter(Boolean)
    .join(', ')

const Runs = () => {
  useTitle('Runs')
  const [limit, setLimit] = useState(PAGE)
  const now = useNow()
  const runs = useRuns(limit)

  if (runs.isPending) return <Loading question={QUESTION} />
  if (!runs.data) return <ErrorState error={runs.error} onRetry={runs.refetch} />

  const list = runs.data.runs
  if (!list.length) {
    return (
      <div className="page runs-page">
        <h1>No runs here yet</h1>
        <p>
          Run with your watch as usual and let it sync to its own app. Then open Today and press Check for new runs.
          Some brands only send runs recorded after you linked them.
        </p>
        <Link className="button" to="/today">
          Open Today
        </Link>
      </div>
    )
  }

  const recent = list.filter((run) => now - Date.parse(run.startAt) <= 30 * 86_400_000).length

  return (
    <div className="page runs-page">
      <p className="question">{QUESTION}</p>
      <h1 className="answer-line">
        {recent ? (
          <>
            You ran <mark>{times(recent)}</mark> in the past 30 days
          </>
        ) : (
          'We have no runs from the past 30 days'
        )}
      </h1>
      <p className="answer-detail">Open a run to see why it went the way it did.</p>
      <ul className="rows section">
        {list.map((run) => (
          <li className="linked" key={run.id}>
            <Link className="row-link" to={`/runs/${run.id}`}>
              <span className="row-main">{formatRunDayShort(run)}</span>
              <span className="row-figure">{formatKm(run.distanceM)}</span>
              <span className="row-sub">{about(run)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {list.length === limit && limit < MOST && (
        <p>
          <button
            type="button"
            className="link-button"
            disabled={runs.isFetching}
            onClick={() => setLimit((current) => Math.min(MOST, current + PAGE))}
          >
            Show more runs
          </button>
        </p>
      )}
    </div>
  )
}

export default Runs
