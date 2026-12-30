import { Suspense, useEffect, useRef } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { waysIn } from '../lib/access.js'
import { usePageName } from '../lib/hooks.js'
import { useMe } from '../lib/queries.js'
import Boundary from './Boundary.jsx'
import Loading from './Loading.jsx'
import Notices from './Notices.jsx'

const NAV = [
  ['/today', 'Today'],
  ['/runs', 'Runs'],
  ['/race', 'Race'],
  ['/records', 'Records'],
  ['/more', 'More'],
]

const UNDER_MORE = ['/settings', '/check-in', '/plan', '/accuracy', '/privacy', '/terms']

const Shell = () => {
  const { data: me } = useMe()
  const { pathname } = useLocation()
  const main = useRef(null)
  const previous = useRef(pathname)
  const signedIn = Boolean(me?.user)
  const pageName = usePageName()
  const showNav = signedIn && pathname !== '/welcome'

  useEffect(() => {
    if (previous.current === pathname) return
    previous.current = pathname
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  return (
    <div className={showNav ? 'shell has-nav' : 'shell'}>
      <a className="skip-link" href="#main">
        Skip to the page
      </a>
      <header className={showNav ? 'top with-nav' : 'top'}>
        <Link className="wordmark" to={signedIn ? '/today' : '/'}>
          <img src="/mark.svg" alt="" width="26" height="26" />
          Stride Circle
        </Link>
        {me && !signedIn && waysIn(me).linkingOpen && pathname !== '/connect' && (
          <Link className="top-link" to="/connect">
            Link your watch
          </Link>
        )}
      </header>
      {showNav && (
        <nav className="nav" aria-label="Main">
          <ul>
            {NAV.map(([to, label]) => (
              <li key={to}>
                <Link
                  to={to}
                  aria-current={
                    pathname === to ||
                    pathname.startsWith(`${to}/`) ||
                    (to === '/more' && UNDER_MORE.includes(pathname))
                      ? 'page'
                      : undefined
                  }
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <p className="visually-hidden" role="status">
        {pageName}
      </p>
      <main id="main" ref={main} tabIndex={-1}>
        <Notices onRead={() => main.current?.focus()} />
        <Boundary key={pathname}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </Boundary>
      </main>
      <footer className="foot">
        <p>A guide for ordinary running, not medical advice. If something hurts, see a professional.</p>
        <ul>
          <li>
            <Link to="/accuracy">Our accuracy</Link>
          </li>
          <li>
            <Link to="/privacy">Privacy</Link>
          </li>
          <li>
            <Link to="/terms">Terms</Link>
          </li>
        </ul>
      </footer>
    </div>
  )
}

export default Shell
