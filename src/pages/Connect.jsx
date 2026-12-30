import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import FormError from '../components/FormError.jsx'
import SampleButton from '../components/SampleButton.jsx'
import { connectUrl } from '../lib/api.js'
import { utcOffsetMin } from '../lib/dates.js'
import { useTitle } from '../lib/hooks.js'
import { useMe, useProviders } from '../lib/queries.js'

const ERRORS = {
  denied: 'You said no on the brand’s page, so nothing was linked. You can try again whenever you like.',
  state: 'The link took too long or was opened in another browser. Press the button again to start fresh.',
  already_linked: 'That watch account is already linked to a different Stride Circle runner. Log out in Settings, then link that watch to open that runner.',
  temporary: 'The brand did not answer properly. Nothing was lost. Wait a few minutes, then try again.',
  not_ready: 'That brand is not ready yet. Pick one that is ready.',
  too_many: 'That was a lot of tries in a short time. Wait ten minutes, then press the button again.',
  consent: 'Both boxes need a tick before you can link a watch.',
}
const UNKNOWN = 'The link did not finish and nothing was saved. Try again in a few minutes.'

const STATUS = {
  needs_setup: 'Not ready',
  awaiting_approval: 'Waiting for approval',
  later: 'Later',
}

const Brand = ({ provider, allowed, linked }) => {
  const ready = provider.status === 'ready'
  return (
    <li>
      <div className="row-head">
        <h3>{provider.name}</h3>
        <span className="brand-status small">
          {linked ? 'Linked' : ready ? 'Works now' : (STATUS[provider.status] ?? 'Not ready')}
        </span>
      </div>
      {provider.note && <p>{provider.note}</p>}
      {ready && !provider.sendsHistory && (
        <p className="muted">
          {provider.name} sends no past runs, so your first answers will use the distance you type in.
        </p>
      )}
      {ready &&
        (allowed ? (
          <a className="button" href={connectUrl(provider.id, utcOffsetMin())}>
            {linked ? `Link ${provider.name} again` : `Link ${provider.name}`}
          </a>
        ) : (
          <button type="button" className="button" disabled aria-describedby="tick-first">
            {linked ? `Link ${provider.name} again` : `Link ${provider.name}`}
          </button>
        ))}
    </li>
  )
}

const Connect = () => {
  useTitle('Link your watch')
  const [params] = useSearchParams()
  const { state } = useLocation()
  const { data: me } = useMe()
  const providers = useProviders()
  const [adult, setAdult] = useState(null)
  const [storage, setStorage] = useState(null)

  // Someone adding a second watch has already agreed, so start from what we have on record.
  const isAdult = adult ?? Boolean(me?.consents?.adult)
  const agreed = storage ?? Boolean(me?.consents?.storage)
  const allowed = isAdult && agreed
  const code = params.get('error')
  const linked = new Set((me?.connections ?? []).map((connection) => connection.provider))
  const list = providers.data?.providers ?? []

  return (
    <div className="page">
      {state?.from && !me?.user && (
        <p className="notice">
          You are not signed in, and that page shows your own runs. Link your watch below to open it. If you have linked
          it before, link the same one again.
        </p>
      )}
      {code && (
        <div className="notice warn" role="alert">
          <p className="notice-title">
            <strong>Your watch is not linked</strong>
          </p>
          <p>{Object.hasOwn(ERRORS, code) ? ERRORS[code] : UNKNOWN}</p>
          {code === 'already_linked' && me?.user && <Link to="/settings">Open Settings</Link>}
        </div>
      )}
      <h1>Link your watch</h1>
      <p className="lead">
        You link the account once and your runs arrive by themselves. You sign in on the brand’s own page, so we never
        see your password. Been here before? Link the same watch to log back in.
      </p>
      {me?.user?.isDemo && (
        <p className="lead">
          You are in the sample runner now. Linking your own watch leaves the sample and opens an account of your own.
        </p>
      )}

      <section className="section">
        <h2>First, two things to agree</h2>
        <div>
          <label className="check">
            <input type="checkbox" checked={isAdult} onChange={(event) => setAdult(event.target.checked)} />
            <span>I am 18 or over.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(event) => setStorage(event.target.checked)} />
            <span>I agree that Stride Circle stores my runs so it can work out my answers.</span>
          </label>
        </div>
        <h3>What is stored</h3>
        <ul className="plain-list">
          <li>Each run’s date, distance, times, stops, climbing, average and highest heart rate</li>
          <li>Time, stops and average heart rate for each kilometre, and your fastest standard distances</li>
          <li>Where the run started, rounded to about 11 km, to look up the weather</li>
          <li>How long you slept each night, if your watch sends it</li>
          <li>Your account number at the watch brand, and your first name if the brand sends it</li>
          <li>What you type in: pain, effort and notes in check-ins, race times, past injuries and other answers</li>
        </ul>
        <h3>What is thrown away</h3>
        <ul className="plain-list">
          <li>Your GPS route</li>
          <li>Second-by-second heart rate and speed</li>
        </ul>
        <p>
          You can download or delete everything at any time. <Link to="/privacy">Read the privacy page</Link>
        </p>
      </section>

      <section className="section">
        <h2>Then pick your watch</h2>
        {!allowed && <p id="tick-first">Tick both boxes above to switch the buttons on.</p>}
        {providers.isPending && <p className="muted">Loading the list of watches</p>}
        {providers.isError && !providers.data && <FormError error={providers.error} />}
        {providers.isError && !providers.data && (
          <button type="button" className="button plain" onClick={() => providers.refetch()}>
            Try again
          </button>
        )}
        <ul className="rows">
          {list.map((provider) => (
            <Brand key={provider.id} provider={provider} allowed={allowed} linked={linked.has(provider.id)} />
          ))}
        </ul>
      </section>

      {me?.demoAvailable && !me.user && (
        <section className="section">
          <h2>Not ready to link?</h2>
          <p>Open a sample runner with made-up runs. You do not need an account.</p>
          <SampleButton />
        </section>
      )}
    </div>
  )
}

export default Connect
