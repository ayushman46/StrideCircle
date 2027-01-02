import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Announce from '../components/Announce.jsx'
import Answer from '../components/Answer.jsx'
import CheckInForm from '../components/CheckInForm.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import Drawer from '../components/Drawer.jsx'
import ErrorState from '../components/ErrorState.jsx'
import { Arrow, GlyphRun, GlyphSun, GlyphTick } from '../components/icons.jsx'
import Km from '../components/Km.jsx'
import Loading from '../components/Loading.jsx'
import LongestForm from '../components/LongestForm.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import RunAgain from '../components/RunAgain.jsx'
import PlanInput from '../components/PlanInput.jsx'
import RunCredit from '../components/RunCredit.jsx'
import { RestScene } from '../components/Scenes.jsx'
import Sources from '../components/Sources.jsx'
import Stale from '../components/Stale.jsx'
import SyncButton from '../components/SyncButton.jsx'
import Waiting from '../components/Waiting.jsx'
import { renewals } from '../lib/account.js'
import { brandName } from '../lib/constants.js'
import { formatDay, formatKm, formatRunDayShort, parseKm } from '../lib/format.js'
import { useDebounced, useFocusOnChange, useNow, useTitle } from '../lib/hooks.js'
import { agree, readPlan } from '../lib/plan.js'
import { useKeepTimeZone, useMe, useStop, useToday } from '../lib/queries.js'
import { blamesWeather } from '../lib/sources.js'
import { flagLabel, glue, isPlanOver, layOut } from '../lib/words.js'
import '../styles/pages/today.css'

const QUESTION = 'How far today?'
const WEEK = 7 * 86_400_000
// What stands in for an answer that has just been overtaken by a stop.
const NO_ADVICE = { status: 'stop', confidence: 'low', numbers: [], caveat: null, rest: true }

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
  // While the runner is stopped the run is shown, and nothing is said about why it went as it did.
  const silent = explanation.status === 'stop'
  const asking = isFresh && !checkedIn && !saved && !open && !silent
  const hot = explanation.reasons?.some((reason) => reason.kind === 'heat')

  return (
    <section className="card bare">
      <h2 className="title">Your last run</h2>
      <Link className="run-row" to={`/runs/${run.id}`}>
        <span className={hot ? 'glyph sun' : 'glyph'}>{hot ? <GlyphSun /> : <GlyphRun />}</span>
        <span className="when">
          <b>{formatRunDayShort(run)}</b>
          {run.name && <span>{run.name}</span>}
        </span>
        <span className="dist">
          <Km m={run.distanceM} />
          <Arrow />
        </span>
      </Link>
      {!silent && (
        <>
          <p>{glue(explanation.headline)}</p>
          <div className="split-row">
            <Link className="text-link" to={`/runs/${run.id}`}>
              See why
              <Arrow />
            </Link>
            <Sources run={run} weather={blamesWeather(explanation)} />
          </div>
        </>
      )}
      <div className="check-in-slot" ref={box} tabIndex={-1}>
        {(asking || open || saved) && <hr className="divide" />}
        <div aria-live="polite">
          {saved && (
            <p className="saved">
              <span className="glyph small">
                <GlyphTick />
              </span>
              Check-in saved.
            </p>
          )}
        </div>
        {asking && (
          <>
            <p>How did your body feel? It takes a few seconds.</p>
            <button type="button" className="button tonal" onClick={() => show(true)}>
              Check in
            </button>
          </>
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

// `plan` is what stands in the plan box at first. Only a test gives one: it draws the page without a browser to type in.
const Today = ({ plan: startPlan = '' }) => {
  useTitle('Today')
  useKeepTimeZone()
  const [held, setHeld] = useState(null)
  const [typed, setTyped] = useState(startPlan)
  const settled = useDebounced(typed)
  const plannedKm = parseKm(settled)
  const now = useNow()
  const { data: me } = useMe()
  const stop = useStop()
  // Two answers: the limit stays put at the top while the plan below it changes with every keystroke.
  const today = useToday(null)
  const checked = useToday(plannedKm)

  const connections = me?.connections ?? []
  const asked = renewals(me)
  const broken = connections.filter((connection) => connection.needsReconnect)
  const isSample = me?.user?.isDemo
  // Known before the answer is, so they are in place while it loads and nothing is pushed down when it arrives.
  const head = (
    <>
      <div className="page-head">
        <p className="eyebrow">{formatDay(new Date(now).toISOString(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>
      {asked.includes('storage') && (
        <p className="notice warn span">
          We fetch no new runs until you agree to the new text. <Link to="/settings">Read it in Settings</Link>
        </p>
      )}
      {broken.map((connection) => (
        <p className="notice warn span" key={connection.id}>
          {brandName(connection.provider)} stopped sending runs. <Link to="/connect">Link it again</Link>
        </p>
      ))}
      <Waiting />
    </>
  )

  // The answer for a typed distance is asked for later than the one at the top, so it can know more: a check-in made
  // in another tab or on a phone. When the two differ about the day, the newer one is the answer, for the whole page,
  // and the older one is asked for again. So a typed distance is never checked against advice that has gone.
  const apart = plannedKm !== null && checked.data && today.data && !agree(checked.data.safe, today.data.safe)
  const newer = apart && !checked.isPlaceholderData && checked.dataUpdatedAt > today.dataUpdatedAt
  const { refetch } = today
  const { refetch: recheck } = checked
  useEffect(() => {
    if (newer) refetch()
    else if (apart) recheck({ cancelRefetch: false })
  }, [newer, apart, refetch, recheck])
  if (today.isPending) return <Loading question={QUESTION} lane wide head={head} />
  if (!today.data) return <ErrorState error={today.error} onRetry={today.refetch} />

  const { safe, weekly, pain, sync } = newer ? checked.data : today.data
  const lastRun = held ?? (newer ? checked.data : today.data).lastRun
  // An older answer for the typed distance is not used at all: the box says that it is checking.
  const check = apart && !newer ? null : checked.data?.safe
  const plan = readPlan({ typed, settled, safe: check })
  const failed = plan.waiting && plannedKm !== null && checked.isError
  // The marker may trail the box by a moment, because it carries its own distance. The words may not.
  const planned = plan.km === null ? null : (check?.planned ?? null)
  // While something hurts, today's figure is a short run. The drawing then shows that one, not the limit it lies below.
  const isShort = safe.shortKm > 0
  const over = isPlanOver(planned)
  // Before there is a limit, the answer at the top already says to start short. Once is enough.
  const repeats = weekly?.kind === 'start_short' && safe.status !== 'ok'
  // A yes to chest pain, trouble breathing or feeling faint: one answer, to get medical help, and no running advice
  // beside it. The account says so too, and is asked more often than this page is.
  const stopped = safe.status === 'stop' || Boolean(stop)
  const answer = stopped && safe.status !== 'stop' ? { ...NO_ADVICE, headline: stop.headline, detail: stop.detail } : safe
  // After a sore check-in the week's tip is the answer at the top, word for word. Its card then keeps the instruction
  // and the way to the plan, and leaves out only the paragraph that already stands in full view above it.
  const echoes = Boolean(weekly?.detail) && weekly.detail === layOut(answer).lead
  const showSaved = () => {
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }

  return (
    <div className="page wide today-page">
      {head}
      <Stale query={today} />
      {/* A check-in below, or in another tab, can turn a distance into "Do not run". The frame says a stop. */}
      <Announce text={stopped ? '' : answer.headline} />
      <div className="column">
        <Answer
          question={QUESTION}
          answer={answer}
          highlight={safe.limitKm && !safe.rest && !stopped && (isShort || !safe.beyond) ? formatKm((safe.shortKm ?? safe.limitKm) * 1000) : false}
          scene={safe.rest && !stopped ? <RestScene /> : null}
        >
          {/* Not to run until the runner says how it is: so here is where to say it, whatever the age of their last run. */}
          {safe.rest && !stopped && !pain?.care?.tooSoon && (
            <div className="actions">
              <Link className="button" to="/check-in">
                Tell us how it is now
              </Link>
            </div>
          )}
          {/* When the answer is to rest, a drawing with a distance on it would say the opposite. */}
          {safe.limitKm > 0 && !safe.rest && !stopped && (
            <>
              <DistanceLane
                longestKm={isShort ? null : safe.longestKm}
                limitKm={safe.shortKm ?? safe.limitKm}
                label={flagLabel(safe)}
                plannedKm={planned?.km ?? null}
                over={over}
              />
              <PlanInput
                value={typed}
                onChange={setTyped}
                answer={plan.answer}
                invalid={plan.invalid}
                waiting={plan.waiting}
                careful={['see_physio', 'ease_pain'].includes(weekly?.kind) || (weekly?.kind === 'recover_from_jump' && !planned?.note)}
                failed={failed}
              />
            </>
          )}
        </Answer>
        {stopped && (
          <section className="card">
            <h2 className="title">When a doctor has cleared you</h2>
            <RunAgain ids={pain?.checkInIds ?? stop?.checkInIds} />
          </section>
        )}
        {failed && (
          <div className="notice" role="alert">
            <p className="field-error">{checked.error.message}</p>
            <button type="button" className="link-button" onClick={() => checked.refetch()}>
              Check that distance again
            </button>
          </div>
        )}

        {safe.status === 'needs_input' && !stopped && (
          <section className="card">
            <h2 className="title">One question to get started</h2>
            {/* This section goes away once saved. Show the answer it made possible. */}
            <LongestForm onSaved={showSaved} />
          </section>
        )}

        {safe.status === 'returning' && !safe.rest && !safe.wait && !stopped && (
          <section className="card">
            <h2 className="title">Did you run without your watch?</h2>
            <Drawer label="Tell us your longest run">
              <LongestForm onSaved={showSaved} />
            </Drawer>
            <Link className="text-link" to="/plan">
              See a simple 7-day plan
              <Arrow />
            </Link>
          </section>
        )}
      </div>

      <div className="column aside">
        {pain && pain.status !== 'none' && !stopped && <PainAnswer pain={pain} />}

        {weekly && !repeats && !stopped && !(weekly.kind === 'see_physio' && pain?.status === 'see_physio') && (
          <section className="card bare">
            <p className="eyebrow">One thing to do this week</p>
            <h2 className="title">{weekly.headline}</h2>
            {weekly.detail && !echoes && <p>{weekly.detail}</p>}
            <Link className="text-link" to="/plan">
              See a simple 7-day plan
              <Arrow />
            </Link>
          </section>
        )}

        {lastRun ? (
          <LastRun key={lastRun.run.id} lastRun={lastRun} onHold={setHeld} />
        ) : broken.length > 0 ? null : (
          <section className="card bare">
            <h2 className="title">No runs yet</h2>
            <p>
              Go for a run with your watch as usual. When the run shows in your watch brand’s own app, come back here and check
              for new runs.
            </p>
          </section>
        )}
      </div>

      <div className="span sync-row">
        {/* A sample has no watch, so there is nothing to check for and nothing to link. */}
        {isSample ? null : connections.length ? (
          <SyncButton lastSyncAt={sync?.lastSyncAt} auto />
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
