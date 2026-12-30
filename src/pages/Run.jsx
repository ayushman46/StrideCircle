import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import CheckInForm from '../components/CheckInForm.jsx'
import Choices from '../components/Choices.jsx'
import ErrorState from '../components/ErrorState.jsx'
import FormError from '../components/FormError.jsx'
import Loading from '../components/Loading.jsx'
import Numbers from '../components/Numbers.jsx'
import Sources from '../components/Sources.jsx'
import SplitsChart from '../components/SplitsChart.jsx'
import StopLane from '../components/StopLane.jsx'
import TimeField from '../components/TimeField.jsx'
import { areaName, painName, raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatKm, formatRunDay, formatRunTime } from '../lib/format.js'
import { useFocusOnChange, useTitle } from '../lib/hooks.js'
import { useMarkRace, useMe, useRun, useWording } from '../lib/queries.js'
import { raceChoices } from '../lib/races.js'
import { isBlankTime, timeProblem, toFields, toSeconds } from '../lib/time.js'
import { glue } from '../lib/words.js'
import '../styles/pages/run.css'

const KINDS = {
  hills: 'hills',
  heat: 'heat',
  easier_effort: 'an easier effort',
  harder_effort: 'a harder effort',
  stops: 'stops',
  sleep: 'short sleep',
  fast_start: 'a fast start',
  day_before: 'a long run the day before',
}

const AI_OFF = {
  demo: 'AI is switched off for the sample runner.',
  no_consent: 'AI wording is off in Settings.',
  not_set_up: 'AI is not set up on this site yet.',
  busy: 'You have used AI wording many times this hour. Try again in an hour.',
  brand_rules: 'AI wording is not available yet for Garmin runs, or for runs we compared with them.',
  failed: 'The AI provider did not answer.',
  check_failed: 'The AI wording did not match our numbers, so we dropped it.',
}

// The best reason is already told in full above, so here it only gets its label and its numbers.
// Stops have their own part further down, with the same words and numbers.
const Reasons = ({ reasons, told }) => (
  <section className="section">
    <h2>{reasons.length === 1 ? 'The reason we found' : 'The reasons we found'}</h2>
    <ul className="reasons">
      {reasons.map((reason) => (
        <li key={reason.kind}>
          <p>
            <span className="strength">
              {reason.strength === 'likely' ? 'Likely' : 'Possible'}: {KINDS[reason.kind] ?? reason.kind}.
            </span>{' '}
            {!told?.includes(reason.text) && glue(reason.text)}
          </p>
          <Numbers numbers={Array.isArray(reason.numbers) ? reason.numbers : null} />
        </li>
      ))}
    </ul>
  </section>
)

const AiWording = ({ id }) => {
  const wording = useWording(id)
  const result = wording.data
  return (
    <section className="section quiet">
      {!result && (
        <button type="button" className="button plain" onClick={() => wording.mutate()} disabled={wording.isPending}>
          {wording.isPending ? 'Rewording' : 'Reword this with AI'}
        </button>
      )}
      <div aria-live="polite" className="stack">
        {wording.isError && <p className="field-error">{wording.error.message}</p>}
        {result && (
          <>
            <p className="question">
              {result.source === 'ai'
                ? 'Reworded by AI. Our code worked out the numbers.'
                : `${AI_OFF[result.reason] ?? 'AI was not used this time.'} This is our own wording.`}
            </p>
            <p>{result.text}</p>
          </>
        )}
      </div>
    </section>
  )
}

const Clock = ({ run }) => (
  <section className="section">
    <h2>Clock time and watch time</h2>
    <dl className="clock">
      <div>
        <dt>Start to finish</dt>
        <dd>{formatClock(run.elapsedSec)}</dd>
      </div>
      {formatClock(run.elapsedSec) !== formatClock(run.timerSec) && (
        <div>
          <dt>On your watch</dt>
          <dd>{formatClock(run.timerSec)}</dd>
        </div>
      )}
    </dl>
    <StopLane timerSec={run.timerSec} elapsedSec={run.elapsedSec} />
    <p>
      {run.pausedSec == null
        ? 'Your watch did not say how long you stopped.'
        : run.pausedSec > 0
          ? `You were stopped for ${formatDuration(run.pausedSec)}${run.pauseCount ? `, in ${run.pauseCount === 1 ? '1 stop' : `${run.pauseCount} stops`}` : ''}. The watch leaves that out.`
          : run.elapsedSec - run.timerSec > 1
            ? 'Your watch did not say why these two times differ.'
            : 'You did not stop, so both times match.'}
    </p>
  </section>
)

const RaceForm = ({ run }) => {
  const [open, setOpen] = useState(false)
  const { options, initial } = raceChoices(run)
  const [distanceM, setDistanceM] = useState(initial)
  const [time, setTime] = useState(toFields(run.officialTimeSec))
  const [error, setError] = useState(null)
  const mark = useMarkRace(run.id)
  const box = useFocusOnChange(`${open} ${run.isRace}`)

  const submit = (event) => {
    event.preventDefault()
    // Results can take days, so a race may be saved without a time.
    const problem = isBlankTime(time) ? null : timeProblem(distanceM, time)
    setError(problem)
    if (problem) return
    const officialTimeSec = toSeconds(time)
    mark.mutate({ isRace: true, raceDistanceM: distanceM, officialTimeSec }, { onSuccess: () => setOpen(false) })
  }

  return (
    <section className="section">
      <h2 ref={box} tabIndex={-1}>
        {run.isRace ? 'You raced this' : 'Was this a race?'}
      </h2>
      {run.isRace && !open && (
        <p>
          {raceName(run.raceDistanceM ?? run.distanceM)}
          {run.officialTimeSec ? `, official time ${formatClock(run.officialTimeSec)}` : ', no official time yet'}.{' '}
          <Link to="/race">See how our range did</Link>
        </p>
      )}
      {!run.isRace && !open && <p>Add your official time so we can check our past range against it.</p>}
      {!open && (
        <div className="actions">
          <button type="button" className="button plain" onClick={() => setOpen(true)}>
            {run.isRace ? 'Change the race time' : 'This was a race'}
          </button>
          {run.isRace && (
            <button
              type="button"
              className="link-button"
              disabled={mark.isPending}
              onClick={() =>
                mark.mutate(
                  { isRace: false, raceDistanceM: null, officialTimeSec: null },
                  { onSuccess: () => setTime(toFields(null)) },
                )
              }
            >
              This was not a race
            </button>
          )}
        </div>
      )}
      {open && (
        <form className="stack" onSubmit={submit} noValidate>
          <Choices legend="Race distance" options={options} value={distanceM} onChange={setDistanceM} />
          <TimeField
            legend="Official time, from the results"
            hint="Leave it blank if you do not have it yet."
            value={time}
            onChange={setTime}
            error={error}
          />
          <div className="actions">
            <button type="submit" className="button" disabled={mark.isPending}>
              Save race time
            </button>
            <button type="button" className="link-button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <FormError error={mark.error} />
    </section>
  )
}

const CheckInPart = ({ run, checkIn }) => {
  const [open, setOpen] = useState(false)
  const box = useFocusOnChange(checkIn ? 'saved' : open)
  return (
    <section className="section">
      <h2 ref={box} tabIndex={-1}>
        How you felt
      </h2>
      {checkIn ? (
        <>
          <p>
            Pain: {painName(checkIn.pain).toLowerCase()}
            {checkIn.pain > 0 && checkIn.area && `, ${areaName(checkIn.area).toLowerCase()}`}.
            {checkIn.effort && ` Effort: ${checkIn.effort} out of 10.`}
            {checkIn.note && ` ${checkIn.note}`}
          </p>
          <p className="muted">
            Not right? Remove it on the <Link to="/check-in">Check in page</Link>, then check in here again.
          </p>
        </>
      ) : open ? (
        <CheckInForm runId={run.id} onCancel={() => setOpen(false)} onSaved={() => setOpen(false)} />
      ) : (
        <button type="button" className="button plain" onClick={() => setOpen(true)}>
          Check in
        </button>
      )}
    </section>
  )
}

const facts = (run) =>
  [
    formatKm(run.distanceM),
    run.elevationGainM != null && `${Math.round(run.elevationGainM)} m of climbing`,
    run.avgHr && `average heart rate ${Math.round(run.avgHr)}`,
    run.weather?.tempC != null && `${Math.round(run.weather.tempC)} °C air temperature`,
  ]
    .filter(Boolean)
    .join(', ')

const Run = () => {
  const { id } = useParams()
  const { data: me } = useMe()
  const query = useRun(id)
  useTitle(query.data ? `Run on ${formatRunDay(query.data.run)}` : 'Run')

  if (query.isPending) return <Loading question="Why did it go that way?" />
  if (query.error?.status === 404) {
    return (
      <div className="page run-page">
        <h1>We could not find that run</h1>
        <p>It may have been deleted when a watch was unlinked.</p>
        <Link className="button" to="/runs">
          See all runs
        </Link>
      </div>
    )
  }
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { run, explanation, checkIn } = query.data
  const reasons = (explanation.reasons ?? []).filter((reason) => reason.kind !== 'stops')
  const splits = (run.splits ?? []).filter((split) => split.sec > 0)

  return (
    <div className="page run-page">
      <Answer
        question={`${formatRunDay(run)}, ${formatRunTime(run)}. Why did it go that way?`}
        answer={explanation}
        highlight
      />
      <p className="answer-sure">{facts(run)}</p>
      <Sources run={run} />
      {reasons.length > 0 && <Reasons reasons={reasons} told={explanation.detail} />}
      {/* A new explanation, after a check-in or a race mark, must not keep the old rewording under it. */}
      {me?.consents?.ai && <AiWording key={`${id} ${explanation.headline} ${explanation.detail}`} id={id} />}
      <Clock run={run} />
      {splits.length > 1 && (
        <section className="section">
          <h2>Kilometre by kilometre</h2>
          <SplitsChart splits={splits} />
        </section>
      )}
      <CheckInPart key={`feel-${id}`} run={run} checkIn={checkIn} />
      <RaceForm key={`race-${id}`} run={run} />
    </div>
  )
}

export default Run
