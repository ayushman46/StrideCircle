import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import StopNotice from '../components/StopNotice.jsx'
import Button from '../components/Button.jsx'
import CheckInForm from '../components/CheckInForm.jsx'
import Choices from '../components/Choices.jsx'
import ErrorState from '../components/ErrorState.jsx'
import FormError from '../components/FormError.jsx'
import { Arrow, ArrowBack, GlyphHeart, GlyphHills, GlyphMoon, GlyphRun, GlyphSun } from '../components/icons.jsx'
import Loading from '../components/Loading.jsx'
import { HeatScene, RestScene } from '../components/Scenes.jsx'
import Sources from '../components/Sources.jsx'
import SplitsChart from '../components/SplitsChart.jsx'
import Stale from '../components/Stale.jsx'
import StopLane from '../components/StopLane.jsx'
import TimeField from '../components/TimeField.jsx'
import { areaName, CHEST, painName, raceName } from '../lib/constants.js'
import { formatClock, formatDuration, formatKm, formatRunDay, formatRunTime } from '../lib/format.js'
import { useFocusOnChange, useTitle } from '../lib/hooks.js'
import { useMarkRace, useMe, useRun, useStop, useWording } from '../lib/queries.js'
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
  day_before: 'a long run the day before',
}

const AI_OFF = {
  demo: 'AI is switched off for the sample runner.',
  no_consent: 'AI wording is off in Settings.',
  not_set_up: 'AI is not set up on this site yet.',
  busy: 'You have used AI wording many times this hour. Try again in an hour.',
  brand_rules: 'AI wording is not available yet for Garmin or Fitbit runs, or for runs we compared with them.',
  failed: 'The AI provider did not answer.',
  check_failed: 'The AI wording did not match our numbers, so we dropped it.',
  health: 'This answer mentions a doctor, so we keep it in our own words.',
}

// The tile and the picture for each kind of reason. Any other kind gets the route.
const GLYPHS = {
  heat: ['glyph sun', GlyphSun],
  sleep: ['glyph night', GlyphMoon],
  hills: ['glyph', GlyphHills],
  easier_effort: ['glyph', GlyphHeart],
  harder_effort: ['glyph', GlyphHeart],
}

// '5 h 18 min' -> 19080. Only the durations the engine writes; anything else is null and is not drawn.
function secondsIn(value) {
  const found = /^(?:(\d+) h)?\s?(?:(\d+) min)?\s?(?:(\d+) s)?$/.exec(String(value).trim())
  if (!found) return null
  const [, h = 0, m = 0, s = 0] = found
  return Number(h) * 3600 + Number(m) * 60 + Number(s) || null
}

/** Two lengths of time as two bars: this run's first, the usual one second. The figures stay beside them as text. */
const Bars = ({ rows }) => {
  const most = Math.max(...rows.map((row) => row.sec))
  return (
    <dl className="bars">
      {rows.map(({ label, value, sec }, index) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <svg height="12" aria-hidden="true" focusable="false">
              <rect
                className={index ? 'bar usual' : 'bar'}
                x="0"
                y="0"
                width={`${((sec / most) * 100).toFixed(2)}%`}
                height="12"
                rx="6"
              />
            </svg>
            <span>{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The figures behind one reason. A short night is drawn; everything else is label over value. */
const ReasonFigures = ({ reason }) => {
  const numbers = Array.isArray(reason.numbers) ? reason.numbers : []
  if (!numbers.length) return null
  const timed = numbers.map((number) => ({ ...number, sec: secondsIn(number.value) }))
  if (reason.kind === 'sleep' && timed.length === 2 && timed.every((row) => row.sec)) return <Bars rows={timed} />
  return (
    <dl className="stats">
      {numbers.map(({ label, value }, index) => (
        <div key={`${label}-${index}`}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// The best reason is already told in full above, so here it only gets its label and its numbers.
// Stops have their own part further down, with the same words and numbers.
const Reasons = ({ reasons, told }) => (
  <section className="card">
    <h2 className="title">{reasons.length === 1 ? 'The reason we found' : 'The reasons we found'}</h2>
    <ul className="reasons">
      {reasons.map((reason) => {
        const [tile, Glyph] = GLYPHS[reason.kind] ?? ['glyph', GlyphRun]
        const likely = reason.strength === 'likely'
        return (
          <li key={reason.kind}>
            <div className="reason-head">
              <span className={tile}>
                <Glyph />
              </span>
              {/* Read as one sentence, "Likely: heat.", and shown as a chip and a name. */}
              <h3 className="reason-label">
                <span className={likely ? 'chip accent' : 'chip'}>
                  {likely ? 'Likely' : 'Possible'}
                  <span className="visually-hidden">: </span>
                </span>
                <span className="reason-name">
                  {KINDS[reason.kind] ?? reason.kind}
                  <span className="visually-hidden">.</span>
                </span>
              </h3>
            </div>
            {!told?.includes(reason.text) && <p className="small">{glue(reason.text)}</p>}
            <ReasonFigures reason={reason} />
          </li>
        )
      })}
    </ul>
  </section>
)

const AiWording = ({ id }) => {
  const wording = useWording(id)
  const result = wording.data
  // The button goes away once there is a wording, so the focus moves on to the wording.
  const said = useFocusOnChange(Boolean(result))
  return (
    <section className="ai-wording">
      {!result && (
        <Button className="link-button" onClick={() => wording.mutate()} busy={wording.isPending}>
          {wording.isPending ? 'Rewording' : 'Reword this with AI'}
        </Button>
      )}
      <div aria-live="polite" className="ai-said" ref={said} tabIndex={-1}>
        {wording.isError && <p className="field-error">{wording.error.message}</p>}
        {result && (
          <div className="card">
            <p className="eyebrow">
              {result.source === 'ai'
                ? 'Reworded by AI. Our code worked out the numbers.'
                : `${AI_OFF[result.reason] ?? 'AI was not used this time.'} This is our own wording.`}
            </p>
            <p>{result.text}</p>
          </div>
        )}
      </div>
    </section>
  )
}

const facts = (run) =>
  [
    formatKm(run.distanceM),
    run.elevationGainM != null && `${Math.round(run.elevationGainM)} m of climbing`,
    run.avgHr && `average heart rate ${Math.round(run.avgHr)}`,
    run.weather?.tempC != null && `${Math.round(run.weather.tempC)} °C air temperature`,
    // The explanation speaks of how warm it felt, which counts the humidity too. Side by side, the two figures
    // cannot be taken for one that disagrees with itself. As in the engine, the weather outside says nothing about
    // how a treadmill felt.
    run.weather?.apparentC != null && run.sport !== 'treadmill' && `felt like ${Math.round(run.weather.apparentC)} °C`,
  ].filter(Boolean)

/** The plain facts of the run, one chip each. Read out as one line, with commas: the chips hide them from the eye. */
const Facts = ({ run }) => {
  const items = facts(run)
  return (
    <p className="facts">
      {items.map((item, index) => (
        <span className="chip" key={item}>
          <span className="fact">{item}</span>
          {index < items.length - 1 && <span className="visually-hidden">, </span>}
        </span>
      ))}
    </p>
  )
}

const Clock = ({ run }) => (
  <section className="card">
    <h2 className="title">Clock time and watch time</h2>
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
    <p className="small">
      {run.pausedSec == null
        ? 'Your watch did not say how long you stopped.'
        : run.pausedSec > 0
          ? `You were stopped for ${formatDuration(run.pausedSec)}${run.pauseCount ? `, in ${run.pauseCount === 1 ? '1 stop' : `${run.pauseCount} stops`}` : ''}. The watch leaves that out.`
          : run.elapsedSec - run.timerSec > 1
            ? 'Your watch did not say why these two times differ.'
            : 'You did not stop, so both times match.'}
    </p>
    <hr className="divide" />
    <Facts run={run} />
    <Sources run={run} />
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
  // Always from what is saved. A time typed and then cancelled must not look like the saved one.
  const start = () => {
    setDistanceM(initial)
    setTime(toFields(run.officialTimeSec))
    setError(null)
    mark.reset()
    setOpen(true)
  }
  const cancel = () => {
    mark.reset()
    setOpen(false)
  }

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
    <section className="part">
      <h2 className="title" ref={box} tabIndex={-1}>
        {run.isRace ? 'You raced this' : 'Was this a race?'}
      </h2>
      {run.isRace && !open && (
        <>
          <p className="raced">
            {raceName(run.raceDistanceM ?? run.distanceM)}
            {run.officialTimeSec ? `, official time ${formatClock(run.officialTimeSec)}` : ', no official time yet'}.
          </p>
          <Link className="text-link" to="/race">
            See how our range did
            <Arrow />
          </Link>
        </>
      )}
      {!run.isRace && !open && (
        <p className="small muted">Add your official time so we can check our past range against it.</p>
      )}
      {!open && (
        <div className="actions">
          <button type="button" className="button tonal" onClick={start}>
            {run.isRace ? 'Change the race time' : 'This was a race'}
          </button>
          {run.isRace && (
            <Button
              className="link-button"
              busy={mark.isPending}
              onClick={() => mark.mutate({ isRace: false, raceDistanceM: null, officialTimeSec: null })}
            >
              This was not a race
            </Button>
          )}
        </div>
      )}
      {open && (
        <form className="race-form" onSubmit={submit} noValidate>
          <Choices legend="Race distance" options={options} value={distanceM} onChange={setDistanceM} />
          <TimeField
            legend="Official time, from the results"
            hint="Leave it blank if you do not have it yet."
            value={time}
            onChange={(value) => {
              setTime(value)
              setError(null)
            }}
            error={error}
          />
          <div className="actions">
            <Button type="submit" className="button" busy={mark.isPending}>
              Save race time
            </Button>
            <button type="button" className="link-button" onClick={cancel}>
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
    <section className="part">
      <h2 className="title" ref={box} tabIndex={-1}>
        How you felt
      </h2>
      {checkIn ? (
        <>
          <p>
            {checkIn.area === CHEST ? (
              'Chest pain, trouble breathing or feeling faint: yes.'
            ) : (
              <>
                Pain: {painName(checkIn.pain).toLowerCase()}
                {checkIn.pain > 0 && checkIn.area && `, ${areaName(checkIn.area).toLowerCase()}`}.
              </>
            )}
            {checkIn.effort && ` Effort: ${checkIn.effort} out of 10.`}
            {checkIn.note && ` ${checkIn.note}`}
          </p>
          <p className="small muted">
            Not right? Remove it on the <Link to="/check-in">Check in page</Link>, then check in here again.
          </p>
        </>
      ) : open ? (
        <CheckInForm runId={run.id} onCancel={() => setOpen(false)} onSaved={() => setOpen(false)} />
      ) : (
        <button type="button" className="button tonal" onClick={() => setOpen(true)}>
          Check in
        </button>
      )}
    </section>
  )
}

// The way back to the list. Known before the run is, so it is in place while the answer loads.
const back = (
  <Link className="text-link back span" to="/runs">
    <ArrowBack />
    Runs
  </Link>
)

const Run = () => {
  const { id } = useParams()
  const { data: me } = useMe()
  const stop = useStop()
  const query = useRun(id)
  useTitle(query.data ? `Run on ${formatRunDay(query.data.run)}` : 'Run')

  if (query.isPending) return <Loading question="Why did it go that way?" wide head={back} />
  if (query.error?.status === 404) {
    return (
      <div className="page run-page">
        <div className="card">
          <h1 className="title big">We could not find that run</h1>
          <p>It may have been deleted when a watch was unlinked.</p>
          <div className="actions">
            <Link className="button" to="/runs">
              See all runs
            </Link>
          </div>
        </div>
      </div>
    )
  }
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { run, explanation, checkIn } = query.data
  const stopped = explanation.status === 'stop'
  const reasons = (explanation.reasons ?? []).filter((reason) => reason.kind !== 'stops')
  const splits = (run.splits ?? []).filter((split) => split.sec > 0)
  // A picture only for the reason the sentence itself gives: two suns for heat, a night sky for a short night.
  const top = reasons[0]

  return (
    <div className="page wide run-page">
      {back}
      <Stale query={query} />
      <div className="column">
        {stopped ? (
          // No reasons for how a run went while the runner is stopped. The run's own numbers stay below.
          <>
            <p className="eyebrow">
              {formatRunDay(run)}, {formatRunTime(run)}, {formatKm(run.distanceM)}
            </p>
            <StopNotice stop={{ ...explanation, checkInIds: stop?.checkInIds }} level={1} />
          </>
        ) : (
          <Answer
            question={`${formatRunDay(run)}, ${formatRunTime(run)}. Why did it go that way?`}
            answer={explanation}
            highlight
            scene={top?.kind === 'sleep' ? <RestScene /> : null}
          >
            {top?.kind === 'heat' && <HeatScene numbers={top.numbers} />}
          </Answer>
        )}
        {/* A new explanation, after a check-in or a race mark, must not keep the old rewording under it. */}
        {me?.consents?.ai && !stopped && <AiWording key={`${id} ${explanation.headline} ${explanation.detail}`} id={id} />}
        {splits.length > 1 && (
          <section className="card">
            <h2 className="title">Kilometre by kilometre</h2>
            <SplitsChart splits={splits} />
          </section>
        )}
      </div>
      <div className="column aside">
        {reasons.length > 0 && <Reasons reasons={reasons} told={explanation.detail} />}
        <Clock run={run} />
        <div className="card">
          <CheckInPart key={`feel-${id}`} run={run} checkIn={checkIn} />
          <hr className="divide" />
          <RaceForm key={`race-${id}`} run={run} />
        </div>
      </div>
    </div>
  )
}

export default Run
