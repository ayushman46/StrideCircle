import { useState } from 'react'
import { Link } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import Choices from '../components/Choices.jsx'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import RangeLane from '../components/RangeLane.jsx'
import ResultLane from '../components/ResultLane.jsx'
import { RACES, raceName } from '../lib/constants.js'
import { formatClock, formatDay, formatDuration } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { useMe, useRace } from '../lib/queries.js'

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
                  <Link className="row-main" to={`/runs/${item.raceRunId}`}>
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

const Race = () => {
  useTitle('Race')
  const { data: me } = useMe()
  const profile = me?.user?.profile
  const goal = RACES.find((race) => race.value === profile?.goalDistanceM)?.value
  const [distanceM, setDistanceM] = useState(goal ?? 5000)
  const [editing, setEditing] = useState(false)
  const query = useRace(distanceM)

  const race = query.data?.race
  const ready = race?.status === 'ok'

  return (
    <div>
      {query.isPending && <Loading question={QUESTION} lane />}
      {query.isError && !query.data && <ErrorState error={query.error} onRetry={query.refetch} />}
      {race && (
        <div className={query.isPlaceholderData ? 'page stale' : 'page'} aria-live="polite" aria-busy={query.isPlaceholderData}>
          <Answer question={QUESTION} answer={race} highlight={ready && `${formatClock(race.lowSec)} to ${formatClock(race.highSec)}`}>
            {ready && <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />}
          </Answer>
        </div>
      )}
      <div className="page">
        <div className="section quiet">
          <Choices legend="Distance" options={RACES} value={distanceM} onChange={setDistanceM} />
        </div>
        {race && (
          <section className="section">
            <h2>{ready ? 'Have a newer race time?' : 'Add a race time'}</h2>
            <p>A real race from the past 90 days makes the range tighter. A parkrun counts.</p>
            {editing || !ready ? (
              <RaceTimeForm key={profile?.declaredRace?.date ?? 'new'} onSaved={() => setEditing(false)}>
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
          </section>
        )}
        {query.data && <History history={query.data.history} />}
        <p>
          <Link className="text-link" to="/accuracy">
            See our accuracy across all runners
          </Link>
        </p>
      </div>
    </div>
  )
}

export default Race
