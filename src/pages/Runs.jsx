import { Link, useLocation, useNavigate } from 'react-router-dom'
import Button from '../components/Button.jsx'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow } from '../components/icons.jsx'
import Stale from '../components/Stale.jsx'
import { raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatKm, formatRunDayShort, formatRunMonth } from '../lib/format.js'
import { useNow, useTitle } from '../lib/hooks.js'
import { useRuns } from '../lib/queries.js'
import { sourcesOf } from '../lib/sources.js'
import '../styles/pages/runs.css'

const PAGE = 50
const MOST = 500
const QUESTION = 'What have you run lately?'

const times = (count) => (count === 1 ? 'once' : `${count} times`)

/** The list as it came, newest first, cut into months: the month where the run happened, as on its row. */
function byMonth(runs) {
  const months = []
  for (const run of runs) {
    const name = formatRunMonth(run)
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
  // Kept with the address, so Back from a run finds the list as long as it was.
  const limit = useLocation().state?.limit ?? PAGE
  const navigate = useNavigate()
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

  // There are older runs than these. While they are on their way the shorter list is still the one on screen.
  const isCut = list.length === limit || runs.isPlaceholderData

  return (
    <div className="page runs-page list">
      <Stale query={runs} />
      <div className="page-intro">
        <p className="eyebrow">{QUESTION}</p>
        <h1>
          {recent ? (
            <>
              You ran <mark role="none">{times(recent)}{isCut && recent === list.length && ' or more'}</mark> in the past 30 days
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
      {isCut && (limit < MOST || runs.isPlaceholderData) && (
        <div className="more">
          <Button
            className="link-button"
            busy={runs.isFetching}
            onClick={() => navigate('.', { replace: true, state: { limit: Math.min(MOST, limit + PAGE) } })}
          >
            Show more runs
          </Button>
        </div>
      )}
    </div>
  )
}

export default Runs
