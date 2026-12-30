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

const Start = ({ me }) => (
  <div className="actions">
    {me?.user ? (
      <Link className="button" to="/today">
        Open Today
      </Link>
    ) : (
      <Link className="button" to="/connect">
        Link your watch
      </Link>
    )}
    {me?.demoAvailable && !me.user && <SampleButton />}
  </div>
)

const Landing = () => {
  useTitle(null)
  const [typed, setTyped] = useState(START_KM)
  const [params] = useSearchParams()
  const { data: me } = useMe()

  const plannedKm = parseKm(typed)
  const { invalid } = readPlan({ typed, settled: typed, safe: null })
  const checked = plannedKm ? safeDistance({ ...sample, plannedKm }) : null

  return (
    <div className="page landing">
      {params.has('deleted') && !me?.user && (
        <p className="notice" role="status">
          Everything we held about you has been deleted.
        </p>
      )}
      <section className="hero">
        <h1>
          Your plan says <mark>{plannedKm ?? START_KM} km</mark>. Is that too far today?
        </h1>
        <p className="lead measure">
          Link your running watch once and get three plain answers: how far is safe today, why a run went the way it
          did, and what time you can honestly race. It is a second opinion beside Runna, Garmin Coach or any other plan.
        </p>
        <Start me={me} />
      </section>

      <p className="example-note">
        This is an example. The runner is made up. The answers come from the same code that will read your runs.
      </p>

      <div className="example">
        <Answer question="How far is safe today?" answer={safe} level={2}>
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
        <Answer question="Why did yesterday’s run go that way?" answer={why} level={2} />
      </div>

      <div className="example">
        <Answer question="What time can you honestly race?" answer={race} level={2}>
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
          <h2>Watches that work now</h2>
          <Watches />
        </section>
      </div>

      <section className="section">
        <h2>Check your own next run</h2>
        <p className="measure">
          You sign in on your watch brand’s page, so we never see your password. You can delete everything at any time.
        </p>
        <Start me={me} />
      </section>
    </div>
  )
}

export default Landing
