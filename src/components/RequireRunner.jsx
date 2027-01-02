import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { renewals } from '../lib/account.js'
import { focusMain } from '../lib/hooks.js'
import { useCheckAfterWait, useMe, useNewDay } from '../lib/queries.js'
import ErrorState from './ErrorState.jsx'
import Loading from './Loading.jsx'

// Rarely needed, so it is fetched only then.
const ConsentRenewal = lazy(() => import('./ConsentRenewal.jsx'))

// Who said "Not now" on this visit. Kept here because every page starts this component afresh.
let postponedBy = null

/** On every page of the sample, not only the first: none of these figures belong to the visitor. */
const SampleNote = () => (
  <p className="sample-note small">
    You are looking at a sample runner with <span className="keep">made-up</span> runs. <Link to="/settings#leave">Leave the sample</Link>
  </p>
)

const RequireRunner = () => {
  useNewDay()
  useCheckAfterWait()
  const me = useMe()
  const { pathname } = useLocation()
  const [later, setLater] = useState(postponedBy)
  const user = me.data?.user

  // Settings stays open: it is where unlinking and deleting live.
  const asking = renewals(me.data).includes('storage') && later !== user?.id && pathname !== '/settings'
  const asked = useRef(asking)
  useEffect(() => {
    if (asked.current && !asking) {
      window.scrollTo(0, 0)
      focusMain()
    }
    asked.current = asking
  }, [asking])

  if (me.isPending) return <Loading />
  if (me.isError && !me.data) return <ErrorState error={me.error} onRetry={me.refetch} />
  if (!user) return <Navigate to="/connect" replace state={{ from: pathname }} />
  const postpone = () => {
    postponedBy = user.id
    setLater(user.id)
  }
  if (asking) return <ConsentRenewal onLater={postpone} />
  // A different runner gets fresh pages, so no half-filled form or old answer carries over.
  return (
    <Fragment key={user.id}>
      {user.isDemo && <SampleNote />}
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </Fragment>
  )
}

export default RequireRunner
