import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { explainRun } from '../../shared/engine/explain.js'
import { raceRange } from '../../shared/engine/race.js'
import { safeDistance } from '../../shared/engine/safe.js'
import Answer from '../components/Answer.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import FormError from '../components/FormError.jsx'
import PlanInput from '../components/PlanInput.jsx'
import RangeLane from '../components/RangeLane.jsx'
import SampleButton from '../components/SampleButton.jsx'
import Unconfirmed from '../components/Unconfirmed.jsx'
import { wantsInvite } from '../lib/account.js'
import { waysIn } from '../lib/access.js'
import { parseKm } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { readPlan } from '../lib/plan.js'
import { useMe, useProviders } from '../lib/queries.js'
import { SAMPLE_NOW, sampleRuns } from '../sample/sampleRunner.js'

const START_KM = '14'

// Worked out here by the same engine that answers real runners, from fixed made-up runs.
const sample = { runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW }
const safe = safeDistance(sample)
const why = explainRun({ ...sample, run: sampleRuns[0] })
const race = raceRange({ ...sample, distanceM: 10000 })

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
        <p className="muted">Not ready yet: {waiting.map((provider) => provider.name).join(', ')}.</p>
      )}
    </>
  )
}

const Way = ({ to, main = false }) => {
  const look = main ? 'button' : 'button plain'
  if (to === 'sample') return <SampleButton main={main} />
  if (to === 'today') return <Link className={look} to="/today">Open Today</Link>
  return <Link className={look} to="/connect">Link your watch</Link>
}

// Which button leads depends on the account, which arrives a moment later. Until then the usual pair holds the space
// without being seen or pressed, so nothing jumps and no button changes under a thumb.
const Start = ({ me, waiting }) => {
  const { main, other } = waysIn(waiting ? { demoAvailable: true } : me)
  return (
    <div className={waiting ? 'actions waiting' : 'actions'}>
      <Way to={main} main />
      {other && <Way to={other} />}
    </div>
  )
}

const Landing = () => {
  useTitle(null)
  const [typed, setTyped] = useState(START_KM)
  const [params] = useSearchParams()
  const { data: me, isPending: waiting } = useMe()
  const { linkingOpen } = waysIn(me)

  const plannedKm = parseKm(typed)
  const { invalid } = readPlan({ typed, settled: typed, safe: null })
  const checked = plannedKm ? safeDistance({ ...sample, plannedKm }) : null

  return (
    <div className="page landing">
      {params.has('deleted') && !me?.user && (
        <div className="notice" role="status">
          <p>Everything we held about you has been deleted.</p>
          <Unconfirmed brands={params.get('remove')?.split(',')} />
        </div>
      )}
      <section className="hero">
        <h1>
          Your plan says <mark>{plannedKm ?? START_KM} km</mark>. Is that too far today?
        </h1>
        <p className="lead measure">
          Link your running watch once and get three plain answers: how far is safe today, why a run went the way it
          did, and what time you can honestly race. It works beside Runna, Garmin Coach or any other plan.
        </p>
        <Start me={me} waiting={waiting} />
        {!linkingOpen && !me.user && (
          <p className="start-note muted">Linking a watch is not open yet. The sample runner shows every answer.</p>
        )}
        {wantsInvite(me) && <p className="start-note muted">For now, a new account needs an invite code.</p>}
      </section>

      <p className="example-note">
        An example with a made-up runner. Your own answers come from the same code.
      </p>

      <div className="example">
        <Answer question="How far is safe today?" answer={safe} level={2} brief>
          <DistanceLane
            longestKm={safe.longestKm}
            limitKm={safe.limitKm}
            plannedKm={plannedKm}
            over={Boolean(checked) && checked.planned.level !== 'within'}
          />
          <PlanInput value={typed} onChange={setTyped} answer={checked} invalid={invalid} />
        </Answer>
      </div>

      <div className="example">
        <Answer question="Why did yesterday’s run go that way?" answer={why} level={2} brief />
      </div>

      <div className="example">
        <Answer question="What time can you honestly race?" answer={race} level={2} brief>
          <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />
        </Answer>
      </div>

      <div className="split-columns">
        <section className="section">
          <h2>What it does not do</h2>
          <ul className="plain-list">
            <li>It does not replace your plan or your coach.</li>
            <li>It does not diagnose pain, and it cannot promise you will not get hurt.</li>
            <li>It does not let AI work out a number. Code does that, and every answer shows its numbers.</li>
            <li>It does not keep your GPS route.</li>
          </ul>
        </section>
        <section className="section">
          {linkingOpen ? (
            <>
              <h2>Watches that work now</h2>
              <Watches />
            </>
          ) : (
            <>
              <h2>Which watches work?</h2>
              <p>None yet. Linking a watch is not open, so there is nothing to sign up for.</p>
            </>
          )}
        </section>
      </div>

      <section className="section">
        <h2>{linkingOpen ? 'Check your own next run' : 'See it with a sample runner'}</h2>
        <p className="measure">
          {linkingOpen
            ? 'You sign in on your watch brand’s page, so we never see your password. You can delete everything at any time.'
            : 'Made-up runs, worked out by the real code. You do not need an account.'}
        </p>
        <Start me={me} waiting={waiting} />
      </section>
    </div>
  )
}

export default Landing
