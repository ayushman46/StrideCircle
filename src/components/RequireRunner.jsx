import { Fragment, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { renewals } from '../lib/account.js'
import { useMe } from '../lib/queries.js'
import ConsentRenewal from './ConsentRenewal.jsx'
import ErrorState from './ErrorState.jsx'
import Loading from './Loading.jsx'

const RequireRunner = () => {
  const me = useMe()
  const { pathname } = useLocation()
  const [later, setLater] = useState(false)

  if (me.isPending) return <Loading />
  if (me.isError && !me.data) return <ErrorState error={me.error} onRetry={me.refetch} />
  if (!me.data.user) return <Navigate to="/connect" replace state={{ from: pathname }} />
  // Settings stays open: it is where unlinking and deleting live.
  if (renewals(me.data).includes('storage') && !later && pathname !== '/settings') {
    return <ConsentRenewal onLater={() => setLater(true)} />
  }
  // A different runner gets fresh pages, so no half-filled form or old answer carries over.
  return (
    <Fragment key={me.data.user.id}>
      <Outlet />
    </Fragment>
  )
}

export default RequireRunner
