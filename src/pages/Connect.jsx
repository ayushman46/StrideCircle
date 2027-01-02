import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import FormError from '../components/FormError.jsx'
import HealthData from '../components/HealthData.jsx'
import { Arrow, GlyphTick } from '../components/icons.jsx'
import InviteForm from '../components/InviteForm.jsx'
import Loading from '../components/Loading.jsx'
import SampleButton from '../components/SampleButton.jsx'
import { wantsInvite } from '../lib/account.js'
import { waysIn } from '../lib/access.js'
import { connectUrl } from '../lib/api.js'
import { utcOffsetMin } from '../lib/dates.js'
import { useFocusOnChange, useNow, useTitle } from '../lib/hooks.js'
import { useMe, useProviders } from '../lib/queries.js'
import { runsToCome } from '../lib/sync.js'
import '../styles/pages/connect.css'

const ERRORS = {
  denied: 'You said no on the brand’s page, so nothing was linked. You can try again whenever you like.',
  state: 'The link took too long or was opened in another browser. Press the button again to start fresh.',
  already_linked: 'That watch account is already linked to a different Stride Circle runner. Log out in Settings, then link that watch to open that runner.',
  temporary: 'The brand did not answer properly. Nothing was lost. Wait a few minutes, then try again.',
  ours: 'Something went wrong on our side, so the watch is not linked yet. Wait a few minutes, then try again.',
  not_ready: 'That brand is not ready yet. Pick one that is ready.',
  too_many: 'That was a lot of tries in a short time. Wait ten minutes, then press the button again.',
  invite: 'That watch has no account here yet, and a new account needs an invite code. Nothing was stored. Enter your code below, then link the watch.',
  consent: 'Both boxes need a tick before you can link a watch.',
}
const UNKNOWN = 'The link did not finish and nothing was saved. Try again in a few minutes.'

const Status = ({ link }) => {
  if (!link) {
    return (
      <span className="chip accent">
        <span className="dot" />
        Works now
      </span>
    )
  }
  if (link.needsReconnect) return <span className="chip action">Needs linking again</span>
  return (
    <span className="chip accent">
      <GlyphTick />
      Linked
    </span>
  )
}

const Brand = ({ provider, allowed, link }) => {
  const action = link ? `Link ${provider.name} again` : `Link ${provider.name}`
  const now = useNow()
  const more = runsToCome(link, now)
  return (
    <li className="brand">
      <div className="brand-head">
        <span className="brand-letter" aria-hidden="true">
          {provider.name.slice(0, 1)}
        </span>
        <h3 className="brand-name">{provider.name}</h3>
        <Status link={link} />
      </div>
      {(provider.note || !provider.sendsHistory) && (
        <p className="small">
          {provider.note}
          {provider.note && !provider.sendsHistory && ' '}
          {!provider.sendsHistory && (
            <span className="muted">
              {provider.name} sends no past runs, so your first answers will use the distance you type in.
            </span>
          )}
        </p>
      )}
      {more && <p className="notice">{more}</p>}
      {allowed ? (
        <a className="button wide" href={connectUrl(provider.id, utcOffsetMin())}>
          {action}
        </a>
      ) : (
        <button type="button" className="button wide" disabled aria-describedby="tick-first">
          {action}
        </button>
      )}
    </li>
  )
}

/** The number of a step, for the eye. The words beside it already say "first" and "then". */
const Step = ({ number }) => (
  <span className="step-number" aria-hidden="true">
    {number}
  </span>
)

/** The site before watches can be linked. It says so first and offers what does work: nothing to tick, no dead buttons. */
const NotOpen = ({ me, sentHere }) => (
  <div className="page two-up connect-page">
    <div className="page-intro">
      <h1>Linking a watch is not open yet</h1>
      <p className="lead">There is nothing to sign up for here, and we store nothing about you or your running.</p>
    </div>
    <section className="card answer">
      <h2 className="title">Look around with a sample runner</h2>
      <p>
        {sentHere && 'The page you asked for shows a runner’s own runs. '}
        The sample runner shows every answer, worked out from made-up runs. You do not need an account.
      </p>
      <div className="actions">
        {me.user ? (
          <Link className="button" to="/today">
            Open Today
          </Link>
        ) : (
          <SampleButton look="button" />
        )}
      </div>
    </section>
    <section className="card bare">
      <h2 className="title">Use files from your watch instead</h2>
      <p className="muted">
        Linking is not open yet. Your watch’s app can export your runs as files. Choose them here and get your own answers. Your browser
        reads them, and nothing is sent.
      </p>
      <Link className="text-link" to="/my-runs">
        Open your own runs
        <Arrow />
      </Link>
    </section>
    <section className="card bare">
      <h2 className="title">Or check a training plan</h2>
      <p className="muted">Paste your plan and see which runs jump too far. You do not need an account.</p>
      <Link className="text-link" to="/plan-check">
        Check your plan
        <Arrow />
      </Link>
    </section>
  </div>
)

const LinkPage = ({ me }) => {
  const [params] = useSearchParams()
  const { state } = useLocation()
  const providers = useProviders()
  const [adult, setAdult] = useState(null)
  const [storage, setStorage] = useState(null)
  const [returning, setReturning] = useState(false)

  // Someone adding a second watch has already agreed, so start from what we have on record.
  const isAdult = adult ?? Boolean(me?.consents?.adult)
  const agreed = storage ?? Boolean(me?.consents?.storage)
  const allowed = isAdult && agreed
  const code = params.get('error')
  const list = providers.data?.providers ?? []
  const ready = list.filter((provider) => provider.status === 'ready')
  const notReady = list.filter((provider) => provider.status !== 'ready')

  const askInvite = wantsInvite(me) && !returning
  // The form goes away once the code is right, so take focus along to what comes next.
  const agreeing = useFocusOnChange(askInvite)

  return (
    <div className={askInvite ? 'page connect-page' : 'page two-up connect-page'}>
      {state?.from && !me?.user && (
        <p className="notice span">
          You are not signed in, and that page shows your own runs. Link your watch below to open it. If you have linked
          it before, link the same one again.
        </p>
      )}
      {code && (
        <div className="notice warn span" role="alert">
          <p className="notice-title">
            <strong>Your watch is not linked</strong>
          </p>
          <p>{Object.hasOwn(ERRORS, code) ? ERRORS[code] : UNKNOWN}</p>
          {code === 'already_linked' && me?.user && (
            <Link className="text-link" to="/settings">
              Open Settings
              <Arrow />
            </Link>
          )}
        </div>
      )}
      <div className="page-intro span">
        <h1>Link your watch</h1>
        <p className="lead">
          Do it once and your runs arrive by themselves. You sign in on the brand’s own page, so we never see your
          password. Been here before? Link the same watch to log back in.
        </p>
      </div>
      {me?.user?.isDemo && (
        <p className="notice span">
          You are in the sample runner now. Linking your own watch leaves the sample and opens an account of your own.
        </p>
      )}

      {askInvite ? (
        <section className="card">
          <h2 className="title step-label" ref={agreeing} tabIndex={-1}>
            <Step number="1" />
            First, your invite code
          </h2>
          <p>Stride Circle is open by invitation for now. A new account needs a code.</p>
          <InviteForm onReturning={() => setReturning(true)} />
        </section>
      ) : (
        <>
          <section className="card">
            <h2 className="title step-label" ref={agreeing} tabIndex={-1}>
              <Step number="1" />
              First, two things to agree
            </h2>
            {wantsInvite(me) && (
              <p className="small">
                Link the same watch as last time. If it has no account here yet, you need a code.{' '}
                <button type="button" className="link-button" onClick={() => setReturning(false)}>
                  Enter an invite code
                </button>
              </p>
            )}
            <label className="check">
              <input type="checkbox" checked={isAdult} onChange={(event) => setAdult(event.target.checked)} />
              <span>I am 18 or over.</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={agreed} onChange={(event) => setStorage(event.target.checked)} />
              <span>
                I agree that Stride Circle stores my runs, heart rate, sleep and what I say about pain and injuries. This
                is health data. It is used only to work out my answers.
              </span>
            </label>
            <HealthData />
          </section>

          <section className="card">
            <h2 className="title step-label">
              <Step number="2" />
              Then pick your watch
            </h2>
            {!allowed && ready.length > 0 && (
              <p className="tick-first" id="tick-first">
                Tick both boxes<span className="when-stacked"> above</span> to switch the buttons on.
              </p>
            )}
            {providers.isPending && <p className="muted">Loading the list of watches</p>}
            {providers.isError && !providers.data && (
              <>
                <FormError error={providers.error} />
                <div className="actions">
                  <button type="button" className="button tonal" onClick={() => providers.refetch()}>
                    Try again
                  </button>
                </div>
              </>
            )}
            {providers.data && !ready.length && <p>None is ready yet. We are still setting up the links.</p>}
            {ready.length > 0 && (
              <ul className="rows brands">
                {ready.map((provider) => (
                  <Brand
                    key={provider.id}
                    provider={provider}
                    allowed={allowed}
                    link={(me?.connections ?? []).find((connection) => connection.provider === provider.id)}
                  />
                ))}
              </ul>
            )}
            {notReady.length > 0 && (
              <>
                <hr className="divide" />
                <h3 className="eyebrow">Not ready yet</h3>
                <ul className="rows later">
                  {notReady.map((provider) => (
                    <li key={provider.id}>
                      <b>{provider.name}</b>
                      {provider.note && `: ${provider.note}`}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}

      {me?.demoAvailable && !me.user && (
        <section className="offer span">
          <div className="offer-copy">
            <h2 className="title">Not ready to link?</h2>
            <p className="muted">Open a sample runner with made-up runs. You do not need an account.</p>
          </div>
          <div className="actions">
            <SampleButton />
          </div>
        </section>
      )}
    </div>
  )
}

const Connect = () => {
  const { state } = useLocation()
  const { data: me, isPending, error, refetch } = useMe()
  // The tab and a screen reader are told what the page itself says: there is nothing to link while linking is closed.
  useTitle(me && !waysIn(me).linkingOpen ? 'Linking a watch is not open yet' : 'Link your watch')

  // The account decides which page this is. Wait for it, so the page does not change under somebody's thumb.
  if (isPending) return <Loading />
  if (!me) return <ErrorState error={error} onRetry={refetch} />
  if (!waysIn(me).linkingOpen) return <NotOpen me={me} sentHere={Boolean(state?.from) && !me.user} />
  return <LinkPage me={me} />
}

export default Connect
