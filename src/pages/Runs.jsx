import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import Button from '../components/Button.jsx'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow } from '../components/icons.jsx'
import Km from '../components/Km.jsx'
import Stale from '../components/Stale.jsx'
import Waiting from '../components/Waiting.jsx'
import { raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatKm, formatRunDayShort, formatRunMonth } from '../lib/format.js'
import { useNow, useTitle } from '../lib/hooks.js'
import { useRuns } from '../lib/queries.js'
import { listOf, listTrouble, pastMonth } from '../lib/runs.js'
import { sourcesOf } from '../lib/sources.js'
import '../styles/pages/runs.css'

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
const Row = ({ run, longest }) => {
  const notes = bits([
    longest && 'longest in this list',
    run.isRace && `${raceName(run.raceDistanceM ?? run.distanceM)} race`,
    run.pausedSec >= 10 && `stopped for ${formatDuration(run.pausedSec)}`,
  ])
  const names = bits([run.name, sourcesOf(run).brand && `data by ${sourcesOf(run).brand}`])
  return (
    <li>
      <Link className={longest ? 'run-row plain longest' : 'run-row plain'} to={`/runs/${run.id}`}>
        <span className="when">
          <b>{formatRunDayShort(run)}</b>
          <span className="about">
            <span className="time">{formatClock(run.officialTimeSec ?? run.timerSec)}</span>
            {notes.length > 0 && <span className="notes">{notes}</span>}
            {names.length > 0 && <span className="names">{names}</span>}
          </span>
        </span>
        <span className="dist">
          <Km m={run.distanceM} />
          <Arrow />
        </span>
      </Link>
    </li>
  )
}

const Runs = () => {
  useTitle('Runs')
  const now = useNow()
  const runs = useRuns()
  // The button for more runs goes away with the last of them, so the focus goes to the first that it added.
  const page = useRef(null)
  const before = useRef(0)
  useEffect(() => {
    if (!before.current || runs.hasNextPage) return
    page.current?.querySelectorAll('.rows a')[before.current]?.focus()
    before.current = 0
  }, [runs.hasNextPage])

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

  const list = listOf(runs.data.pages)
  if (!list.length) {
    return (
      <div className="page runs-page">
        <Waiting />
        <section className="card answer">
          <div className="answer-head">
            <p className="eyebrow">{QUESTION}</p>
            <h1>No runs here yet</h1>
          </div>
          <div className="answer-body">
            <p>
              Run with your watch as usual and wait until the run shows in your watch brand’s own app. Then open Today and
              press Check for new runs. Some brands only send runs recorded after you linked them.
            </p>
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

  // With older runs still to read, a count that takes in every run read so far is not yet the whole count.
  const { count: recent, orMore } = pastMonth(list, runs.hasNextPage, now)

  // A next page that did not come is said where it was asked for, not as a list that may be out of date.
  const trouble = listTrouble(runs)
  // The longest of the runs on the page is named, so it is found without reading every distance.
  const far = list.length > 1 ? list.reduce((a, b) => (b.distanceM > a.distanceM ? b : a)) : null
  const showMore = () => {
    before.current = list.length
    runs.fetchNextPage()
  }

  return (
    <div className="page runs-page list" ref={page}>
      <Stale query={{ data: runs.data, isError: trouble === 'refresh', isFetching: runs.isFetching, refetch: runs.refetch }} />
      <Waiting />
      <div className="page-intro">
        <p className="eyebrow">{QUESTION}</p>
        <h1>
          {recent ? (
            <>
              You ran <mark role="none">{times(recent)}{orMore && ' or more'}</mark> in the past 30 days
            </>
          ) : (
            'We have no runs from the past 30 days'
          )}
        </h1>
        <p className="lead">Open a run to see why it went the way it did.</p>
      </div>
      {byMonth(list).map((month, index, months) => (
        <section className="card" key={month.runs[0].id}>
          <div className="month-head">
            <h2 className="title label">{month.name}</h2>
            {/* A total only for a month that is all here: the last one may go on in the runs still to load. */}
            {(index < months.length - 1 || !runs.hasNextPage) && (
              <p className="month-total">
                {month.runs.length === 1 ? '1 run' : `${month.runs.length} runs`},{' '}
                {formatKm(month.runs.reduce((sum, run) => sum + run.distanceM, 0))}
              </p>
            )}
          </div>
          <ul className="rows">
            {month.runs.map((run) => (
              <Row key={run.id} run={run} longest={run === far} />
            ))}
          </ul>
        </section>
      ))}
      {/* The next page is added under the list. However long the history, the button is there until its first run. */}
      {runs.hasNextPage && (
        <div className="more" role="status">
          {trouble === 'more' && (
            <div className="notice warn">
              <p>We could not load more runs. The ones above are still right.</p>
            </div>
          )}
          {/* One button for both, so the focus stays on it when the runs arrive after all. */}
          <Button className="link-button" busy={runs.isFetching} onClick={showMore}>
            {trouble === 'more' ? 'Try again' : 'Show more runs'}
          </Button>
        </div>
      )}
    </div>
  )
}

export default Runs
