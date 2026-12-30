import { useState } from 'react'
import { Link } from 'react-router-dom'
import Answer from '../components/Answer.jsx'
import CheckInForm from '../components/CheckInForm.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import LongestForm from '../components/LongestForm.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import PlanInput from '../components/PlanInput.jsx'
import RunCredit from '../components/RunCredit.jsx'
import Sources from '../components/Sources.jsx'
import SyncButton from '../components/SyncButton.jsx'
import { renewals } from '../lib/account.js'
import { brandName } from '../lib/constants.js'
import { formatKm, formatRunDayShort, parseKm } from '../lib/format.js'
import { useDebounced, useFocusOnChange, useNow, useTitle } from '../lib/hooks.js'
import { readPlan } from '../lib/plan.js'
import { useKeepTimeZone, useMe, useToday } from '../lib/queries.js'
import { blamesWeather } from '../lib/sources.js'
import { glue } from '../lib/words.js'

const QUESTION = 'How far is safe today?'
const WEEK = 7 * 86_400_000

/** `onHold` keeps this run on screen while its check-in is being filled in, even if a newer run arrives. */
const LastRun = ({ lastRun, onHold }) => {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const now = useNow()
  const box = useFocusOnChange(open)
  const { run, explanation, checkedIn } = lastRun
  const show = (next) => {
    setOpen(next)
    onHold(next ? lastRun : null)
  }
  // Nobody remembers how a run from last month felt.
  const isFresh = now - Date.parse(run.startAt) < WEEK

  return (
    <section className="section">
      <h2>Your last run</h2>
      <div>
        <Link className="row-link" to={`/runs/${run.id}`}>
          <span className="row-main">{formatRunDayShort(run)}</span>
          <span className="row-figure">{formatKm(run.distanceM)}</span>
        </Link>
        <p>{glue(explanation.headline)}</p>
        <Sources run={run} weather={blamesWeather(explanation)} />
        <Link className="text-link" to={`/runs/${run.id}`}>
          See why
        </Link>
      </div>
      <div ref={box} tabIndex={-1}>
        <div aria-live="polite">{saved && <p>Check-in saved.</p>}</div>
        {isFresh && !checkedIn && !saved && !open && (
          <div className="stack">
            <p>How did your body feel? It takes a few seconds.</p>
            <button type="button" className="button plain" onClick={() => show(true)}>
              Check in
            </button>
          </div>
        )}
        {open && (
          <CheckInForm
            runId={run.id}
            onCancel={() => show(false)}
            onSaved={() => {
              show(false)
              setSaved(true)
            }}
          />
        )}
      </div>
    </section>
  )
}

const Today = () => {
  useTitle('Today')
  useKeepTimeZone()
  const [held, setHeld] = useState(null)
  const [typed, setTyped] = useState('')
  const settled = useDebounced(typed)
  const plannedKm = parseKm(settled)
  const { data: me } = useMe()
  // Two answers: the limit stays put at the top while the plan below it changes with every keystroke.
  const today = useToday(null)
  const checked = useToday(plannedKm)

  if (today.isPending) return <Loading question={QUESTION} lane />
  if (!today.data) return <ErrorState error={today.error} onRetry={today.refetch} />

  const { safe, weekly, pain, sync } = today.data
  const lastRun = held ?? today.data.lastRun
  const connections = me?.connections ?? []
  const asked = renewals(me)
  const broken = connections.filter((connection) => connection.needsReconnect)
  const plan = readPlan({ typed, settled, safe: checked.data?.safe })
  const failed = plan.waiting && plannedKm !== null && checked.isError
  // The marker may trail the box by a moment, because it carries its own distance. The words may not.
  const planned = plan.km === null ? null : (checked.data?.safe.planned ?? null)
  const over = Boolean(planned) && planned.level !== 'within'
  const isSample = me?.user?.isDemo
  // Before there is a limit, the answer at the top already says to start short. Once is enough.
  const repeats = weekly?.kind === 'start_short' && safe.status !== 'ok'
  const showSaved = () => {
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }

  return (
    <div className="page">
      {isSample && (
        <p className="notice">
          You are looking at a sample runner with made-up runs. <Link to="/settings">Leave the sample</Link>
        </p>
      )}
      {asked.includes('storage') && (
        <p className="notice warn">
          We fetch no new runs until you agree to the new text. <Link to="/settings">Read it in Settings</Link>
        </p>
      )}
      {asked.includes('ai') && (
        <p className="notice">
          The text about AI wording changed, so it is off for now. <Link to="/settings">Read it in Settings</Link>
        </p>
      )}
      {broken.map((connection) => (
        <p className="notice warn" key={connection.id}>
          {brandName(connection.provider)} stopped sending runs. <Link to="/connect">Link it again</Link>
        </p>
      ))}
      {pain?.status === 'see_physio' && <PainAnswer pain={pain} level={null} />}

      <Answer question={QUESTION} answer={safe} highlight={safe.limitKm && !safe.rest ? formatKm(safe.limitKm * 1000) : false}>
        {/* When the answer is to rest, a drawing with a distance on it would say the opposite. */}
        {safe.limitKm > 0 && !safe.rest && (
          <>
            <DistanceLane
              longestKm={safe.longestKm}
              limitKm={safe.limitKm}
              plannedKm={planned?.km ?? null}
              over={over}
            />
            <PlanInput
              value={typed}
              onChange={setTyped}
              answer={plan.answer}
              invalid={plan.invalid}
              waiting={plan.waiting}
              painful={weekly?.kind === 'see_physio' || weekly?.kind === 'ease_pain'}
              failed={failed}
            />
          </>
        )}
      </Answer>
      {failed && (
        <div role="alert">
          <p className="field-error">{checked.error.message}</p>
          <button type="button" className="link-button" onClick={() => checked.refetch()}>
            Check that distance again
          </button>
        </div>
      )}

      {safe.status === 'needs_input' && (
        <section className="section">
          <h2>One question to get started</h2>
          {/* This section goes away once saved. Show the answer it made possible. */}
          <LongestForm onSaved={showSaved} />
        </section>
      )}

      {safe.status === 'returning' && !safe.rest && (
        <section className="section">
          <h2>Did you run without your watch?</h2>
          <details className="drawer">
            <summary>Tell us your longest run</summary>
            <LongestForm onSaved={showSaved} />
          </details>
          <Link className="text-link" to="/plan">
            See a simple 7-day plan
          </Link>
        </section>
      )}

      {pain?.status === 'watch' && (
        <div className="section quiet">
          <PainAnswer pain={pain} />
        </div>
      )}

      {weekly && !repeats && !(weekly.kind === 'see_physio' && pain?.status === 'see_physio') && (
        <section className="section">
          <p className="question">One thing to do this week</p>
          <h2>{weekly.headline}</h2>
          {weekly.detail && <p>{weekly.detail}</p>}
          <Link className="text-link" to="/plan">
            See a simple 7-day plan
          </Link>
        </section>
      )}

      {lastRun ? (
        <LastRun key={lastRun.run.id} lastRun={lastRun} onHold={setHeld} />
      ) : broken.length > 0 ? null : (
        <section className="section">
          <h2>No runs yet</h2>
          <p>
            Go for a run with your watch as usual. When the watch has synced to its own app, come back here and check
            for new runs.
          </p>
        </section>
      )}

      <div className="section quiet">
        {connections.length || isSample ? (
          <SyncButton lastSyncAt={sync?.lastSyncAt} auto={connections.length > 0 && !isSample} />
        ) : (
          <p>
            No watch is linked. <Link to="/connect">Link your watch</Link>
          </p>
        )}
        <RunCredit />
      </div>
    </div>
  )
}

export default Today
