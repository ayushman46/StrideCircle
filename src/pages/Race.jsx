import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import Choices from '../components/Choices.jsx'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow } from '../components/icons.jsx'
import Loading from '../components/Loading.jsx'
import RunAgain from '../components/RunAgain.jsx'
import RaceTimeForm from '../components/RaceTimeForm.jsx'
import RangeLane from '../components/RangeLane.jsx'
import ResultLane from '../components/ResultLane.jsx'
import RunCredit from '../components/RunCredit.jsx'
import Stale from '../components/Stale.jsx'
import { RACES, raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatRunDate } from '../lib/format.js'
import { useFocusOnChange, useTitle } from '../lib/hooks.js'
import { useMe, useRace } from '../lib/queries.js'
import '../styles/pages/race.css'

const MARATHON_M = 42195
const QUESTION = 'What time can you honestly race?'

const History = ({ history }) => {
  const items = history?.items ?? []
  return (
    <section className="card">
      {items.length === 0 ? (
        <>
          <h2 className="title">How our past ranges did</h2>
          <p>
            Nothing to compare yet. After your next race, open that run, press <strong>This was a race</strong> and add
            your official time.
          </p>
        </>
      ) : (
        <>
          <p className="eyebrow">How our past ranges did</p>
          <h2 className="title">
            {history.hits} of {history.total} {history.total === 1 ? 'race' : 'races'} landed inside the range.
          </h2>
          <ul className="rows past">
            {items.map((item) => (
              <li key={item.raceRunId}>
                <Link className="run-row plain" to={`/runs/${item.raceRunId}`}>
                  <span className="when">
                    <b>
                      {raceName(item.distanceM)}, {formatRunDate({ startAt: item.date, utcOffsetMin: item.utcOffsetMin })}
                    </b>
                  </span>
                  <span className="dist">
                    {formatClock(item.actualSec)}
                    <Arrow />
                  </span>
                </Link>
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
      <Link className="text-link" to="/accuracy">
        See our accuracy across all runners
        <Arrow />
      </Link>
    </section>
  )
}

/**
 * The distance, as one pill of choices. It lives inside the answer, so it is drawn again when an answer replaces an
 * error or an error replaces an answer: `refocus` then puts the focus back on the chosen distance, where it was.
 */
const Distance = ({ value, onChange, refocus }) => {
  const box = useRef(null)
  const wanted = useRef(refocus)
  useEffect(() => {
    if (wanted.current) box.current?.querySelector('input:checked')?.focus()
  }, [])
  return (
    <div className="distance" ref={box}>
      <Choices legend="Distance" hideLegend columns="segments" options={RACES} value={value} onChange={onChange} />
    </div>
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
  // A chest check-in: no estimate for any distance, and no invitation to add a race.
  const stopped = race?.status === 'stop'
  const box = useFocusOnChange(`${editing} ${saves}`)

  if (query.isPending) return <Loading question={QUESTION} lane wide />

  const distance = (
    <Distance
      value={distanceM}
      refocus={picked}
      onChange={(value) => {
        setPicked(true)
        setDistanceM(value)
      }}
    />
  )

  // No answer for this distance. Another one may still work, so the choice stays.
  if (!race) {
    return (
      <>
        <ErrorState error={query.error} onRetry={query.refetch} />
        <div className="page race-page after-error">
          <div className="card">{distance}</div>
          <RunCredit />
          <Link className="text-link" to="/accuracy">
            See our accuracy across all runners
            <Arrow />
          </Link>
        </div>
      </>
    )
  }

  const add = (
    <section className="card">
      <h2 className="title">{ready ? 'Have a newer race time?' : 'Add a race time'}</h2>
      <p>
        {distanceM === MARATHON_M
          ? 'For a marathon, a half marathon or longer from the past 90 days says most. A parkrun is too short for this.'
          : 'A real race from the past 90 days usually makes the range tighter. A parkrun counts.'}
      </p>
      <div className="slot" ref={box} tabIndex={-1}>
        <div role="status">
          {saves > 0 && !editing && !query.isFetching && <p className="notice">{savedText(ready)}</p>}
        </div>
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
          <button type="button" className="button tonal" onClick={() => setEditing(true)}>
            Add a race time
          </button>
        )}
      </div>
    </section>
  )

  return (
    <div className="page wide race-page">
      <Stale query={query} />
      {/* The words of an answer that is about to be replaced fade. The choice of distance in it does not. */}
      <div className="column" aria-busy={query.isPlaceholderData}>
        <Answer question={QUESTION} answer={race} highlight={ready && `${formatClock(race.lowSec)} to ${formatClock(race.highSec)}`}>
          {/* The choice first, then the range it gives: how sure we are then follows the range in the document too. */}
          {!stopped && distance}
          {ready && <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />}
        </Answer>
        {/* The sentence only. Reading out the whole answer on every choice would be too much. */}
        <p className="visually-hidden" role="status">
          {picked && !query.isPlaceholderData ? race.headline : ''}
        </p>
        {stopped ? (
          <section className="card">
            <h2 className="title">When a doctor has cleared you</h2>
            <RunAgain />
          </section>
        ) : (
          add
        )}
      </div>
      <div className="column aside">
        <History history={query.data.history} />
      </div>
      <div className="span credit">
        <RunCredit />
      </div>
    </div>
  )
}

export default Race
