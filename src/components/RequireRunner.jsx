import { Fragment, lazy, useEffect, useRef, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { renewals } from '../lib/account.js'
import { useMe } from '../lib/queries.js'
import ErrorState from './ErrorState.jsx'
import Loading from './Loading.jsx'

// Rarely needed, so it is fetched only then.
const ConsentRenewal = lazy(() => import('./ConsentRenewal.jsx'))

const RequireRunner = () => {
  const me = useMe()
  const { pathname } = useLocation()
  const [later, setLater] = useState(false)

  // Settings stays open: it is where unlinking and deleting live.
  const asking = renewals(me.data).includes('storage') && !later && pathname !== '/settings'
  const asked = useRef(asking)
  useEffect(() => {
    if (asked.current && !asking) {
      window.scrollTo(0, 0)
      document.getElementById('main')?.focus({ preventScroll: true })
    }
    asked.current = asking
  }, [asking])

  if (me.isPending) return <Loading />
  if (me.isError && !me.data) return <ErrorState error={me.error} onRetry={me.refetch} />
  if (!me.data.user) return <Navigate to="/connect" replace state={{ from: pathname }} />
  if (asking) return <ConsentRenewal onLater={() => setLater(true)} />
  // A different runner gets fresh pages, so no half-filled form or old answer carries over.
  return (
    <Fragment key={me.data.user.id}>
      <Outlet />
    </Fragment>
  )
}

export default RequireRunner
