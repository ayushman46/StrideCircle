import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useMe } from '../lib/queries.js'
import ErrorState from './ErrorState.jsx'
import Loading from './Loading.jsx'

const RequireRunner = () => {
  const me = useMe()
  const { pathname } = useLocation()

  if (me.isPending) return <Loading />
  if (me.isError && !me.data) return <ErrorState error={me.error} onRetry={me.refetch} />
  if (!me.data.user) return <Navigate to="/connect" replace state={{ from: pathname }} />
  return <Outlet />
}

export default RequireRunner
