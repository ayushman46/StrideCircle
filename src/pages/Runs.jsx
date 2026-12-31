import { useState } from 'react'
import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow } from '../components/icons.jsx'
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

// The month a run was in, where it happened: the same clock as the day on its row.
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthOf = (run) => monthName.format(new Date(Date.parse(run.startAt) + (run.utcOffsetMin ?? 0) * 60_000))

/** The list as it came, newest first, cut into months. */
function byMonth(runs) {
  const months = []
  for (const run of runs) {
    const name = monthOf(run)
    if (months.at(-1)?.name === name) months.at(-1).runs.push(run)
    else months.push({ name, runs: [run] })
  }
  return months
}

const bits = (items) => items.filter(Boolean).map((item) => <span key={item}>{item}</span>)

/**
 * One run. On a phone the day and the distance, with the rest as one line under the day, commas between. On a desk
 * the same words stand in columns. The commas are drawn by the stylesheet, so each fact is still a piece of its own.
 */
const Row = ({ run }) => {
  const notes = bits([
    run.isRace && `${raceName(run.raceDistanceM ?? run.distanceM)} race`,
    run.pausedSec >= 10 && `stopped for ${formatDuration(run.pausedSec)}`,
  ])
  const names = bits([run.name, sourcesOf(run).brand && `data by ${sourcesOf(run).brand}`])
  return (
    <li>
      <Link className="run-row plain" to={`/runs/${run.id}`}>
        <span className="when">
          <b>{formatRunDayShort(run)}</b>
          <span className="about">
            <span className="time">{formatClock(run.officialTimeSec ?? run.timerSec)}</span>
            {notes.length > 0 && <span className="notes">{notes}</span>}
            {names.length > 0 && <span className="names">{names}</span>}
          </span>
        </span>
        <span className="dist">
          {formatKm(run.distanceM)}
          <Arrow />
        </span>
      </Link>
    </li>
  )
}

const Runs = () => {
  useTitle('Runs')
  const [limit, setLimit] = useState(PAGE)
  const now = useNow()
  const runs = useRuns(limit)

  // The page as it will be, with the sentence still to come: the question is already in its place, so nothing moves.
  if (runs.isPending) {
    return (
      <div className="page runs-page list" aria-busy="true">
        <p className="visually-hidden" role="status">
          Loading
        </p>
        <div className="page-intro" aria-hidden="true">
          <p className="eyebrow">{QUESTION}</p>
          <p className="voice hold">
            <span>Counting the runs of your past 30 days</span>
          </p>
          <p className="lead hold">
            <span>Open a run to see why it went the way it did.</span>
          </p>
        </div>
      </div>
    )
  }
  if (!runs.data) return <ErrorState error={runs.error} onRetry={runs.refetch} />

  const list = runs.data.runs
  if (!list.length) {
    return (
      <div className="page runs-page">
        <div className="card">
          <h1 className="title big">No runs here yet</h1>
          <p>
            Run with your watch as usual and let it sync to its own app. Then open Today and press Check for new runs.
            Some brands only send runs recorded after you linked them.
          </p>
          <div className="actions">
            <Link className="button" to="/today">
              Open Today
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const recent = list.filter((run) => now - Date.parse(run.startAt) <= 30 * 86_400_000).length

  return (
    <div className="page runs-page list">
      <div className="page-intro">
        <p className="eyebrow">{QUESTION}</p>
        <h1>
          {recent ? (
            <>
              You ran <mark>{times(recent)}</mark> in the past 30 days
            </>
          ) : (
            'We have no runs from the past 30 days'
          )}
        </h1>
        <p className="lead">Open a run to see why it went the way it did.</p>
      </div>
      {byMonth(list).map((month) => (
        <section className="card" key={month.runs[0].id}>
          <h2 className="title">{month.name}</h2>
          <ul className="rows">
            {month.runs.map((run) => (
              <Row key={run.id} run={run} />
            ))}
          </ul>
        </section>
      ))}
      {list.length === limit && limit < MOST && (
        <div className="more">
          <button
            type="button"
            className="link-button"
            disabled={runs.isFetching}
            onClick={() => setLimit((current) => Math.min(MOST, current + PAGE))}
          >
            Show more runs
          </button>
        </div>
      )}
    </div>
  )
}

export default Runs
