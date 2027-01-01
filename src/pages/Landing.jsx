import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { explainRun } from '../../shared/engine/explain.js'
import { raceRange } from '../../shared/engine/race.js'
import { safeDistance } from '../../shared/engine/safe.js'
import Answer from '../components/Answer.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import FormError from '../components/FormError.jsx'
import KmField from '../components/KmField.jsx'
import { PLAN_ERROR, PLAN_LABEL, PlanVerdict } from '../components/PlanInput.jsx'
import RangeLane from '../components/RangeLane.jsx'
import SampleButton from '../components/SampleButton.jsx'
import StopNotice from '../components/StopNotice.jsx'
import { HeatScene } from '../components/Scenes.jsx'
import Unconfirmed from '../components/Unconfirmed.jsx'
import { wantsInvite } from '../lib/account.js'
import { waysIn } from '../lib/access.js'
import { parseKm } from '../lib/format.js'
import { useInBrowser, useTitle } from '../lib/hooks.js'
import { ownAnswer, ownProblem } from '../lib/own.js'
import { readPlan } from '../lib/plan.js'
import { useMe, useProviders, useStop } from '../lib/queries.js'
import { flagLabel, isPlanOver } from '../lib/words.js'
import { sampleFor, undated } from '../sample/sampleRunner.js'
import '../styles/pages/landing.css'

const START_KM = '14'
// The engine's own caution about the guide. On this page it stands in view, not in the drawer with the numbers.
const GUIDE = 'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently.'

// Worked out here by the same engine that answers real runners, from fixed made-up runs that end yesterday.
function buildExample() {
  const sample = sampleFor(new Date())
  return {
    sample,
    safe: safeDistance(sample),
    why: explainRun({ ...sample, run: sample.runs[0] }),
    race: raceRange({ ...sample, distanceM: 10000 }),
  }
}

const Watches = () => {
  const { data, isPending, isError, error, refetch } = useProviders()
  if (isPending) return <p className="muted">Loading the list of watches</p>
  if (isError && !data) {
    return (
      <>
        <FormError error={error} />
        <button type="button" className="link-button" onClick={() => refetch()}>
          Try again
        </button>
      </>
    )
  }
  const ready = data.providers.filter((provider) => provider.status === 'ready')
  const waiting = data.providers.filter((provider) => provider.status !== 'ready')
  return (
    <>
      {ready.length ? (
        <ul className="plain-list">
          {ready.map((provider) => (
            <li key={provider.id}>
              <strong>{provider.name}</strong>
              {!provider.sendsHistory && ', new runs only. It does not send past ones.'}
            </li>
          ))}
        </ul>
      ) : (
        <p>None yet. We are still setting up the links.</p>
      )}
      {waiting.length > 0 && (
        <p className="muted small">Not ready yet: {waiting.map((provider) => provider.name).join(', ')}.</p>
      )}
    </>
  )
}

// The two looks of a pair of buttons: on the page, and on the pine panel that closes it.
const LOOKS = {
  page: { main: 'button', other: 'button tonal' },
  panel: { main: 'button on-panel', other: 'button ghost-on-panel' },
}

const Way = ({ to, look }) => {
  if (to === 'sample') return <SampleButton look={look} />
  if (to === 'today') return <Link className={look} to="/today">Open Today</Link>
  return <Link className={look} to="/connect">Link your watch</Link>
}

// Which button leads depends on the account, which arrives a moment later. Until then the usual pair holds the space
// without being seen or pressed, so nothing jumps and no button changes under a thumb.
// While linking is not open, a sentence that says so stands where that button would be: a button would lead nowhere.
// While the page is only HTML, before React has taken it over, a button could not answer a press yet: it waits unseen
// as well ("early"), and the words beside it stay.
const Start = ({ account, on = 'page' }) => {
  const { data: me, isPending: waiting, error, refetch } = account
  const early = !useInBrowser()
  if (!waiting && !me) {
    return (
      <div className="actions">
        <FormError error={error} />
        <button type="button" className={LOOKS[on].main} onClick={() => refetch()}>
          Try again
        </button>
      </div>
    )
  }
  const { main, other } = waysIn(waiting ? { demoAvailable: true } : me)
  return (
    <div className={waiting ? 'actions waiting' : early ? 'actions early' : 'actions'}>
      <Way to={main} look={LOOKS[on].main} />
      {other === 'link' ? (
        on === 'page' && (
          <p className="not-open muted small">Linking a watch is not open yet. The sample runner shows every answer.</p>
        )
      ) : (
        other && <Way to={other} look={LOOKS[on].other} />
      )}
    </div>
  )
}

// Only our own Settings page leads here after a delete. Anybody can write this address into a link, and then it would
// not be true.
const wasDeletedHere = () =>
  URL.canParse(document.referrer) && new URL(document.referrer).origin === window.location.origin

// `plan` and `longest` are what stands in the two boxes at first. Only a test gives them: it has no browser to type in.
const Landing = ({ plan: startPlan = START_KM, longest: startLongest }) => {
  useTitle(null)
  const [{ sample, ...example }] = useState(buildExample)
  // This page is also drawn when the site is built, for the HTML a new visitor gets (src/front.jsx). That drawing
  // cannot know the visitor's day, so it says no date, and neither does React while it takes the drawing over.
  const inBrowser = useInBrowser()
  const say = inBrowser ? (answer) => answer : undated
  const { safe, why, race } = say(example)
  // Both boxes start with the made-up runner's numbers. A longest run the visitor types makes the answer theirs. It
  // lives in this page only: it is not stored, and no request carries it. Emptying the box brings the example back.
  const [typed, setTyped] = useState(startPlan)
  const [longest, setLongest] = useState(() => startLongest ?? String(safe.longestKm))
  const [isTheirs, setIsTheirs] = useState(startLongest !== undefined)
  const [params] = useSearchParams()
  const deleted = inBrowser && wasDeletedHere()
  const account = useMe()
  const me = account.data
  const stop = useStop()
  // Until /api/me has answered, nobody knows whether this is a runner who has been told to stop. Every distance and time
  // on this page waits for it, a made-up runner's too, and keeps its place meanwhile. The page that arrives as HTML is
  // only given to a visitor without a session, and starts with that answer (assumeStranger).
  const unknown = account.isPending
  const { linkingOpen } = waysIn(me)

  const plannedKm = parseKm(typed)
  const { invalid } = readPlan({ typed, settled: typed, safe: null })
  const own = isTheirs ? ownAnswer({ typed: longest }) : null
  const shown = own ?? safe
  const tooFar = Boolean(own?.beyond)
  const checked = !plannedKm ? null : own ? ownAnswer({ typed: longest, plannedKm }) : say(safeDistance({ ...sample, plannedKm }))
  const heat = why.reasons?.find((reason) => reason.kind === 'heat')

  const fields = (
    <div className="tool-top">
      {/* Changes once, when the answer becomes the visitor's own or the example comes back: not at every key. */}
      <p className="example-note" aria-live="polite">
        {own ? 'Your own limit. Nothing is saved or sent.' : 'A made-up runner’s numbers. Type your own.'}
      </p>
      <div className="tool-fields">
        <KmField
          label="Your longest run in the past month"
          value={longest}
          onChange={(value) => {
            setLongest(value)
            setIsTheirs(true)
          }}
          error={isTheirs && ownProblem(longest) ? 'Enter a distance from 0.5 to 250 kilometres, such as 8 or 8.5.' : null}
        />
        <KmField label={PLAN_LABEL} value={typed} onChange={setTyped} error={invalid ? PLAN_ERROR : null} />
      </div>
    </div>
  )

  return (
    <div className="page landing-page">
      {deleted && params.has('deleted') && !me?.user && (
        <div className="notice" role="status">
          <p>Everything we held about you has been deleted.</p>
          <Unconfirmed brands={params.get('remove')?.split(',')} />
        </div>
      )}
      <section className="hero">
        <span className="hero-sun" aria-hidden="true" />
        <div className="hero-copy">
          {/* True with no plan in the box as well, or with a stop in place of the box: then it names no distance. */}
          <h1 className="display">
            Your plan says{' '}
            <span className="keep">{plannedKm && !stop && !unknown ? <mark role="none">{plannedKm} km</mark> : 'how far'}.</span> Is that too far
            today?
          </h1>
          <p className="lead">A second opinion beside Runna, Garmin Coach or any other plan.</p>
        </div>
        <div className={unknown ? 'hero-tool unknown' : 'hero-tool'}>
          {stop ? (
            // A runner who is signed in and stopped gets no distance here either, not even a made-up runner's.
            <StopNotice stop={stop} />
          ) : (
            <Answer question="How far is safe today?" answer={shown} highlight={!tooFar} level={2} brief="all" scene={fields}>
              {/* Straight under the answer, before the drawing: what this box cannot know. */}
              <p className="caution-note first">For a day with no pain and no illness. This box cannot know how you feel.</p>
              <DistanceLane
                longestKm={shown.longestKm}
                limitKm={shown.limitKm}
                plannedKm={plannedKm}
                over={isPlanOver(checked?.planned)}
                label={flagLabel(shown)}
              />
              <PlanVerdict answer={checked} invalid={invalid} />
              <p className="caution-note">{GUIDE}</p>
            </Answer>
          )}
        </div>
        <div className="hero-next">
          <p className="plan-check-way">
            <Link to="/plan-check">Check a whole plan</Link>: paste it, and see the first run that jumps too far. Missed
            some weeks? See what to change in the rest.
          </p>
          {!me?.user && (
            <p>
              Want the other two answers?{' '}
              {linkingOpen ? 'Link your watch, or see them for a sample runner.' : 'See them for a sample runner.'}
            </p>
          )}
          <Start account={account} />
          {wantsInvite(me) && <p className="muted small">For now, a new account needs an invite code.</p>}
        </div>
      </section>

      {/* A runner who is stopped gets no answer under the notice either: no run explained, and no race time. */}
      {!stop && (
      <div className={unknown ? 'examples unknown' : 'examples'}>
        <p className="example-note">
          {own ? 'Two more answers, for a made-up runner.' : 'Two more answers for the same made-up runner.'}
        </p>
        <Answer question="Why did yesterday’s run go that way?" answer={why} level={2} brief>
          {heat && <HeatScene numbers={heat.numbers} />}
        </Answer>
        <Answer question="What time can you honestly race?" answer={race} level={2} brief>
          <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />
        </Answer>
      </div>
      )}

      <div className="pairing">
        <section className="card">
          <h2 className="title big">What it does not do</h2>
          <ul className="plain-list not">
            <li>It does not replace your plan or your coach.</li>
            <li>It does not diagnose pain, and it cannot promise you will not get hurt.</li>
            <li>It does not use AI. Code works out every number and writes every sentence, and none of your data is sent to an AI service.</li>
            <li>It does not keep your GPS route.</li>
          </ul>
        </section>
        <section className="card">
          {linkingOpen ? (
            <>
              <h2 className="title big">Watches that work now</h2>
              <Watches />
            </>
          ) : (
            <>
              <h2 className="title big">What works today</h2>
              <ul className="plain-list">
                <li>The box at the top of this page, for your own runs, on any day. Nothing you type there is saved or sent.</li>
                <li>The sample runner, for a look at every answer with made-up runs.</li>
                <li>Linking your own watch is not open yet, so there is nothing to sign up for.</li>
              </ul>
            </>
          )}
        </section>
      </div>

      <section className="closing">
        <h2 className="voice">{linkingOpen ? 'Check your own next run' : 'See it with a sample runner'}</h2>
        <p>
          {linkingOpen
            ? 'You sign in on your watch brand’s page, so we never see your password. You can delete everything at any time.'
            : 'Made-up runs, worked out by the real code. You do not need an account.'}
        </p>
        <Start account={account} on="panel" />
      </section>
    </div>
  )
}

export default Landing
