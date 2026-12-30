import { useState } from 'react'
import { Link } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import Choices from '../components/Choices.jsx'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import RangeLane from '../components/RangeLane.jsx'
import ResultLane from '../components/ResultLane.jsx'
import RunCredit from '../components/RunCredit.jsx'
import { RACES, raceName } from '../lib/constants.js'
import { formatClock, formatDay, formatDuration } from '../lib/format.js'
import { useFocusOnChange, useTitle } from '../lib/hooks.js'
import { useMe, useRace } from '../lib/queries.js'
import '../styles/pages/race.css'

const QUESTION = 'What time can you honestly race?'

const History = ({ history }) => {
  const items = history?.items ?? []
  return (
    <section className="section">
      <h2>How our past ranges did</h2>
      {items.length === 0 ? (
        <p>
          Nothing to compare yet. After your next race, open that run, press <strong>This was a race</strong> and add
          your official time.
        </p>
      ) : (
        <>
          <p>
            {history.hits} of {history.total} {history.total === 1 ? 'race' : 'races'} landed inside the range.
          </p>
          <ul className="rows">
            {items.map((item) => (
              <li key={item.raceRunId}>
                <div className="row-head">
                  <Link className="row-main text-link" to={`/runs/${item.raceRunId}`}>
                    {raceName(item.distanceM)}, {formatDay(item.date)}
                  </Link>
                  <span className="row-figure">{formatClock(item.actualSec)}</span>
                </div>
                <ResultLane {...item} />
                <p>
                  We said {formatClock(item.lowSec)} to {formatClock(item.highSec)}.{' '}
                  {item.inside ? 'You finished inside it.' : `We missed by ${formatDuration(Math.abs(item.missSec))}.`}
                  {item.reconstructed && ' Worked out later, using only runs from before that race.'}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

const savedText = (ready) =>
  ready
    ? 'Race time saved. The range above uses your best recent effort, which may still be a different one.'
    : 'Race time saved, but it is too short to say anything honest about this distance. Pick a shorter one above.'

const Race = () => {
  useTitle('Race')
  const { data: me } = useMe()
  const profile = me?.user?.profile
  const goal = RACES.find((race) => race.value === profile?.goalDistanceM)?.value
  const [distanceM, setDistanceM] = useState(goal ?? 5000)
  const [editing, setEditing] = useState(false)
  const [picked, setPicked] = useState(false)
  const [saves, setSaves] = useState(0)
  const query = useRace(distanceM)

  const race = query.data?.race
  const ready = race?.status === 'ok'
  const box = useFocusOnChange(`${editing} ${saves}`)

  return (
    <div>
      {query.isPending && <Loading question={QUESTION} lane />}
      {query.isError && !query.data && <ErrorState error={query.error} onRetry={query.refetch} />}
      {race && (
        <div className={query.isPlaceholderData ? 'page race-page stale' : 'page race-page'} aria-busy={query.isPlaceholderData}>
          <Answer question={QUESTION} answer={race} highlight={ready && `${formatClock(race.lowSec)} to ${formatClock(race.highSec)}`}>
            {ready && <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />}
          </Answer>
        </div>
      )}
      {/* Shown with the first answer, so nothing here is pushed down when it arrives. */}
      {!query.isPending && (
        <div className="page race-page">
          <div className="section quiet">
            <Choices
              legend="Distance"
              options={RACES}
              value={distanceM}
              onChange={(value) => {
                setPicked(true)
                setDistanceM(value)
              }}
            />
            {/* The sentence only. Reading out the whole answer on every choice would be too much. */}
            <p className="visually-hidden" role="status">
              {picked && race && !query.isPlaceholderData ? race.headline : ''}
            </p>
          </div>
          {race && (
            <section className="section">
              <h2>{ready ? 'Have a newer race time?' : 'Add a race time'}</h2>
              <p>A real race from the past 90 days makes the range tighter. A parkrun counts.</p>
              <div ref={box} tabIndex={-1}>
                <div role="status">{saves > 0 && !editing && !query.isFetching && <p>{savedText(ready)}</p>}</div>
                {editing || !ready ? (
                  <RaceTimeForm
                    onSaved={() => {
                      setEditing(false)
                      setSaves(saves + 1)
                    }}
                  >
                    {ready && (
                      <button type="button" className="link-button" onClick={() => setEditing(false)}>
                        Cancel
                      </button>
                    )}
                  </RaceTimeForm>
                ) : (
                  <button type="button" className="button plain" onClick={() => setEditing(true)}>
                    Add a race time
                  </button>
                )}
              </div>
            </section>
          )}
          {query.data && <History history={query.data.history} />}
          <RunCredit />
          <p>
            <Link className="text-link" to="/accuracy">
              See our accuracy across all runners
            </Link>
          </p>
        </div>
      )}
    </div>
  )
}

export default Race
