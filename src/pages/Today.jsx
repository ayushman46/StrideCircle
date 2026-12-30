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
import SyncButton from '../components/SyncButton.jsx'
import { brandName } from '../lib/constants.js'
import { formatKm, formatRunDayShort, parseKm } from '../lib/format.js'
import { useDebounced, useNow, useTitle } from '../lib/hooks.js'
import { useMe, useToday } from '../lib/queries.js'

const QUESTION = 'How far is safe today?'
const WEEK = 7 * 86_400_000

const LastRun = ({ lastRun }) => {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  const now = useNow()
  const { run, explanation, checkedIn } = lastRun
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
        <p>{explanation.headline}</p>
        <Link className="text-link" to={`/runs/${run.id}`}>
          See why
        </Link>
      </div>
      <div aria-live="polite">{saved && <p>Check-in saved.</p>}</div>
      {isFresh && !checkedIn && !saved && !open && (
        <div className="stack">
          <p>How did your body feel? It takes a few seconds.</p>
          <button type="button" className="button plain" onClick={() => setOpen(true)}>
            Check in
          </button>
        </div>
      )}
      {open && (
        <CheckInForm
          runId={run.id}
          onCancel={() => setOpen(false)}
          onSaved={() => {
            setOpen(false)
            setSaved(true)
          }}
        />
      )}
    </section>
  )
}

const Today = () => {
  useTitle('Today')
  const [typed, setTyped] = useState('')
  const settled = useDebounced(typed)
  const plannedKm = parseKm(settled)
  const invalid = settled.trim() !== '' && plannedKm === null
  const { data: me } = useMe()
  // Two answers: the limit stays put at the top while the plan below it changes with every keystroke.
  const today = useToday(null)
  const checked = useToday(plannedKm)

  if (today.isPending) return <Loading question={QUESTION} lane />
  if (!today.data) return <ErrorState error={today.error} onRetry={today.refetch} />

  const { safe, weekly, pain, lastRun, sync } = today.data
  const connections = me?.connections ?? []
  const broken = connections.filter((connection) => connection.needsReconnect)
  const planAnswer = plannedKm ? checked.data?.safe : null
  const planned = planAnswer?.planned ?? null
  const over = Boolean(planned) && planned.level !== 'within'
  const isSample = me?.user?.isDemo

  return (
    <div className="page">
      {isSample && (
        <p className="notice">
          You are looking at a sample runner with made-up runs. <Link to="/settings">Leave the sample</Link>
        </p>
      )}
      {broken.map((connection) => (
        <p className="notice warn" key={connection.id}>
          {brandName(connection.provider)} stopped sending runs. <Link to="/connect">Link it again</Link>
        </p>
      ))}
      {pain?.status === 'see_physio' && <PainAnswer pain={pain} />}

      <Answer question={QUESTION} answer={safe} highlight={safe.limitKm ? formatKm(safe.limitKm * 1000) : false}>
        {safe.limitKm > 0 && (
          <>
            <DistanceLane
              longestKm={safe.longestKm}
              limitKm={safe.limitKm}
              plannedKm={planned?.km ?? null}
              over={over}
            />
            <PlanInput value={typed} onChange={setTyped} answer={planAnswer} invalid={invalid} />
          </>
        )}
      </Answer>
      {plannedKm && checked.isError && (
        <p className="field-error" role="alert">
          {checked.error.message}
        </p>
      )}

      {safe.status === 'needs_input' && (
        <section className="section">
          <h2>One question to get started</h2>
          <LongestForm />
        </section>
      )}

      {pain?.status === 'watch' && (
        <div className="section quiet">
          <PainAnswer pain={pain} />
        </div>
      )}

      {weekly && !(weekly.kind === 'see_physio' && pain?.status === 'see_physio') && (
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
        <LastRun key={lastRun.run.id} lastRun={lastRun} />
      ) : (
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
      </div>
    </div>
  )
}

export default Today
