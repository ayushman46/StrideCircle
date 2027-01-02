import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { explainRun } from '../../shared/engine/explain.js'
import { raceRange } from '../../shared/engine/race.js'
import { safeDistance } from '../../shared/engine/safe.js'
import Answer from '../components/Answer.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import FormError from '../components/FormError.jsx'
import KmField from '../components/KmField.jsx'
import OneRun from '../components/OneRun.jsx'
import { PLAN_ERROR, PLAN_LABEL, PlanVerdict } from '../components/PlanInput.jsx'
import RangeLane from '../components/RangeLane.jsx'
import SampleButton from '../components/SampleButton.jsx'
import StopNotice from '../components/StopNotice.jsx'
import { Arrow } from '../components/icons.jsx'
import { HeatScene } from '../components/Scenes.jsx'
import Unconfirmed from '../components/Unconfirmed.jsx'
import Unsure from '../components/Unsure.jsx'
import { wantsInvite } from '../lib/account.js'
import { waysIn } from '../lib/access.js'
import { asksOneRun, formatKmExact, OWN_LIMITS, readTyped } from '../lib/format.js'
import { useInBrowser, useTitle } from '../lib/hooks.js'
import { ownAnswer, ownProblem } from '../lib/own.js'
import { hasKept } from '../lib/keptkey.js'
import { PLAN_EXAMPLE } from '../lib/planexample.js'
import { useMe, useProviders, useStopState } from '../lib/queries.js'
import { flagLabel, glue, isPlanOver } from '../lib/words.js'
import { sampleFor, undated } from '../sample/sampleRunner.js'
import '../styles/pages/landing.css'

const START_KM = '14'
// In place of an answer, while the longest run cannot be read: the made-up runner's limit must not pass for the visitor's own.
const NO_ANSWER = { headline: 'Type your longest run to see how far today.' }
// The engine's own caution about the guide. On this page it stands in view, not in the drawer with the numbers.
const GUIDE = 'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently.'
const STUDY = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110'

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

// The buttons beside or instead of "Check your plan". Which one leads depends on the account, which arrives a moment later. Until then the usual pair holds the space
// without being seen or pressed, so nothing jumps and no button changes under a thumb.
// While linking is not open there is no button for it, because it would lead nowhere. The page says so in words.
// While the page is only HTML, before React has taken it over, a button could not answer a press yet: it waits unseen
// as well ("early"), and the words beside it stay. `quiet` is for a place where "Check your plan" leads.
const Start = ({ account, on = 'page', quiet = false }) => {
  const { data: me, isPending: waiting, error, refetch } = account
  const early = !useInBrowser()
  const lead = quiet ? LOOKS[on].other : LOOKS[on].main
  if (!waiting && !me) {
    return (
      <div className="actions">
        <FormError error={error} />
        <button type="button" className={lead} onClick={() => refetch()}>
          Try again
        </button>
      </div>
    )
  }
  const { main, other } = waysIn(waiting ? { demoAvailable: true } : me)
  return (
    <div className={waiting ? 'actions waiting' : early ? 'actions early' : 'actions'}>
      <Way to={main} look={lead} />
      {other && other !== 'link' && <Way to={other} look={LOOKS[on].other} />}
    </div>
  )
}

// Only our own Settings page leads here after a delete. Anybody can write this address into a link, and then it would
// not be true.
const wasDeletedHere = () =>
  URL.canParse(document.referrer) && new URL(document.referrer).origin === window.location.origin

// `plan` and `longest` are what stands in the two boxes at first. Only a test gives them: it has no browser to type in.
// `Kept` is the place of the card of a kept plan. It comes from App.jsx, whose script every page has, so that this one stays small.
const Landing = ({ Kept, plan: startPlan = START_KM, longest: startLongest, sure: startSure = [] }) => {
  useTitle(null)
  const [{ sample, ...example }] = useState(buildExample)
  // This page is also drawn when the site is built, for the HTML a new visitor gets (src/front.jsx). That drawing
  // cannot know the visitor's day, so it says no date, and neither does React while it takes the drawing over.
  const inBrowser = useInBrowser()
  const say = inBrowser ? (answer) => answer : undated
  const { safe, why, race } = say(example)
  // Both boxes start with the made-up runner's numbers. A longest run the visitor types makes the answer theirs. It
  // lives in this page only: it is not stored, and no request carries it. While the box is empty or cannot be read there is no answer.
  // A runner whose own plan stands in the card above would read a made-up distance as theirs: then the box for the plan starts empty.
  const hasOwnPlan = inBrowser && Boolean(Kept) && hasKept()
  // The card told its runner to rest or to begin again: then no distance of a made-up runner stands under it.
  const [isQuiet, setIsQuiet] = useState(false)
  const [typedHere, setTyped] = useState(null)
  const typed = typedHere ?? (hasOwnPlan ? '' : startPlan)
  const [longest, setLongest] = useState(() => startLongest ?? String(safe.longestKm))
  const [isTheirs, setIsTheirs] = useState(startLongest !== undefined)
  const [params] = useSearchParams()
  const deleted = inBrowser && wasDeletedHere()
  const account = useMe()
  const me = account.data
  const { stop, unsure } = useStopState()
  // Until /api/me has answered, nobody knows whether this is a runner who has been told to stop. Every distance and time
  // on this page waits for it, a made-up runner's too, and keeps its place meanwhile. The page that arrives as HTML is
  // only given to a visitor without a session, and starts with that answer (assumeStranger).
  const unknown = account.isPending || (unsure && account.isFetching)
  // It did not answer, and this browser has had a runner: no distance and no time then, and the page says why.
  const silent = unsure && !unknown
  const { linkingOpen } = waysIn(me)
  // The sentence that stands in for a button to link a watch: as in Start, and unseen until the account is known.
  const notOpen = (unknown || me) && waysIn(unknown ? { demoAvailable: true } : me).other === 'link'

  const plan = readTyped(typed)
  const plannedKm = plan.km
  const invalid = plannedKm === null && typed.trim() !== ''
  // A week's total would give a limit that is no limit: no answer before they say that it was one run.
  const [sure, setSure] = useState(startSure)
  const typedKm = isTheirs ? readTyped(longest, OWN_LIMITS).km : null
  const isOpen = asksOneRun(typedKm, 'km', sure)
  const own = isTheirs && !isOpen ? ownAnswer({ typed: longest }) : null
  const shown = isTheirs ? (own ?? NO_ANSWER) : safe
  // The answers are in kilometres. Miles are taken too, and then the page says what they come to.
  const inMiles = [readTyped(longest, OWN_LIMITS), plan].filter(({ said }) => said?.endsWith('mi'))
  const tooFar = Boolean(own?.beyond)
  const checked = !plannedKm || shown === NO_ANSWER ? null : own ? ownAnswer({ typed: longest, plannedKm }) : say(safeDistance({ ...sample, plannedKm }))
  const heat = why.reasons?.find((reason) => reason.kind === 'heat')

  const fields = (
    <div className="tool-top">
      {/* Changes once, when the numbers become the visitor's own: not at every key. */}
      <p className="example-note" aria-live="polite">
        {isTheirs ? 'Your own limit. Nothing is saved or sent.' : <>A <span className="keep">made-up</span> runner’s numbers{hasOwnPlan && ', not from your plan'}. Type your own.</>} For miles, write 6 mi.
      </p>
      <div className="tool-fields">
        <KmField
          label="Your longest run in the past 30 days"
          value={longest}
          onChange={(value) => {
            setLongest(value)
            setIsTheirs(true)
          }}
          error={isTheirs && ownProblem(longest) ? 'Enter a distance from 0.5 to 250 kilometres, such as 8 or 8.5.' : null}
        />
        <KmField label={PLAN_LABEL} value={typed} onChange={setTyped} error={invalid ? PLAN_ERROR : null} />
      </div>
      <OneRun dist={isOpen ? typedKm : null} unit="km" onYes={(km) => {
          setSure([...sure, km])
          document.querySelector('.tool-fields input')?.focus()
        }} />
      {inMiles.length > 0 && (
        <p className="example-note">{glue(`${inMiles.map(({ said, km }) => `${said} is ${formatKmExact(km * 1000)}`).join(', and ')}. `)}The answer is in kilometres.</p>
      )}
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
      {Kept && <Kept onQuiet={setIsQuiet} />}
      <section className="hero">
        <span className="hero-sun" aria-hidden="true" />
        <div className="hero-copy">
          {/* True with no plan in the box as well, or with a stop in place of the box: then it names no distance. */}
          <h1 className="display">
            Your plan says{' '}
            <span className="keep">{plannedKm && !stop && !unknown && !silent && !isQuiet ? <mark role="none">{plan.said}</mark> : 'how far'}.</span>{' '}
            {/* On a line of its own: with the words left to flow, one of them changed lines when the font arrived. */}
            <span className="question">Is that too far today?</span>
          </h1>
          <p className="lead">A free second opinion for runners, beside Runna, Garmin Coach or any other plan.</p>
        </div>
        {/* A plan of the visitor's own comes first: it needs no account, and it is the one answer here that is about them. */}
        <div className="hero-ways">
          <Link className="button" to="/plan-check">Check your plan</Link>
          <Start account={account} quiet />
          <p className="way-note">Free, with no account. Your plan stays in your browser.</p>
        </div>
        <div className={unknown ? 'hero-tool unknown' : 'hero-tool'}>
          {stop ? (
            // A runner who is signed in and stopped gets no distance here either, not even a made-up runner's.
            <StopNotice stop={stop} />
          ) : silent ? (
            <Unsure account={account} />
          ) : isQuiet ? null : (
            <Answer question="How far today?" answer={shown} highlight={!tooFar && shown !== NO_ANSWER} level={2} brief="all" scene={fields}>
              {/* Straight under the answer, before the drawing: what this box cannot know. */}
              <p className="caution-note first">For a day with no pain and no illness. This box cannot know how you feel.</p>
              {shown !== NO_ANSWER && (
                <>
                  <DistanceLane
                    longestKm={shown.longestKm}
                    limitKm={shown.limitKm}
                    plannedKm={plannedKm}
                    over={isPlanOver(checked?.planned)}
                    label={flagLabel(shown)}
                  />
                  <PlanVerdict answer={checked} invalid={invalid} />
                </>
              )}
              <p className="caution-note">
                {GUIDE} <a href={STUDY}>Read the study</a>
              </p>
            </Answer>
          )}
        </div>
        <div className="hero-next">
          {!me?.user && (
            <p>
              There are two more answers: why a run went the way it did, and what time you can race.{' '}
              {linkingOpen ? 'Link your watch, or see them for a sample runner.' : 'See them for a sample runner.'}
            </p>
          )}
          {notOpen && (
            <p className={unknown ? 'not-open muted small unknown' : 'not-open muted small'}>
              Linking a watch is not open yet.
            </p>
          )}
          <p>
            <Link className="tall" to="/my-runs">Use files from your watch</Link> and get your own answers, with no account.
          </p>
          {wantsInvite(me) && <p className="muted small">For now, a new account needs an invite code.</p>}
        </div>
      </section>

      {/* What Plan check says of an invented plan. It names distances, so it waits and goes like every answer here. */}
      {!stop && !silent && !isQuiet && (
        <section className={unknown ? 'plan-example unknown' : 'plan-example'}>
          <div className="plan-given">
            <h2 className="title big">Paste a whole plan, and see which runs jump too far</h2>
            <p className="example-note">An invented plan, for a runner whose longest run of the past 30 days was {glue(PLAN_EXAMPLE.longest)}, in the week before the plan.</p>
            <ul className="plan-lines">
              {PLAN_EXAMPLE.lines.map(([before, run, after]) => (
                <li key={before}>
                  {before}
                  {run && <b>{run}</b>}
                  {after}
                </li>
              ))}
            </ul>
          </div>
          <div className="plan-found">
            <h3 className="voice second">{glue(PLAN_EXAMPLE.headline.replace('week ', 'week\u00a0'))}</h3>
            <p>{glue(PLAN_EXAMPLE.why)}</p>
            <p>
              <strong>The smallest change that would fit.</strong> {glue(PLAN_EXAMPLE.change)}
            </p>
            <p className="muted">Missed some weeks? It checks the rest of your plan against what you really ran.</p>
            <Link className="text-link" to="/plan-check">
              Check your plan
              <Arrow />
            </Link>
          </div>
        </section>
      )}

      {/* A runner who is stopped gets no answer under the notice either: no run explained, and no race time. */}
      {!stop && !silent && !isQuiet && (
      <div className={unknown ? 'examples unknown' : 'examples'}>
        <p className="example-note">
          Two more answers, for a <span className="keep">made-up</span> runner.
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
                <li>Plan check, for a whole plan of your own. It needs no account.</li>
                <li>
                  <Link to="/my-runs">Your own runs</Link>, from files that your watch or running app exported. Your browser reads them, and
                  nothing is sent.
                </li>
                <li>The sample runner, for a look at every answer with <span className="keep">made-up</span> runs.</li>
                <li>Linking your own watch is not open yet, so there is nothing to sign up for.</li>
              </ul>
            </>
          )}
        </section>
      </div>

      <section className="closing">
        <h2 className="voice">{linkingOpen ? 'Check your own next run' : 'Check your plan before you run it'}</h2>
        <p>
          {linkingOpen
            ? 'You sign in on your watch brand’s page, so we never see your password. You can delete everything at any time.'
            : <>See which runs jump too far, and what would fit. Or look at every page with a <span className="keep">made-up</span> runner’s numbers.</>}
        </p>
        {linkingOpen ? (
          <Start account={account} on="panel" />
        ) : (
          <div className="closing-ways">
            <Link className="button on-panel" to="/plan-check">Check your plan</Link>
            <Start account={account} on="panel" quiet />
          </div>
        )}
      </section>
    </div>
  )
}

export default Landing
