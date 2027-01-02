import { Suspense, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { waysIn } from '../lib/access.js'
import { focusMain, useCanonical, usePageName, usePlace } from '../lib/hooks.js'
import { useMe, useStop } from '../lib/queries.js'
import Announce from './Announce.jsx'
import Boundary from './Boundary.jsx'
import { IconMore, IconRace, IconRecords, IconRuns, IconSettings, IconToday, Mark } from './icons.jsx'
import Loading from './Loading.jsx'
import Notices from './Notices.jsx'
import { StopBanner } from './StopNotice.jsx'
import SampleButton from './SampleButton.jsx'

const NAV = [
  ['/today', 'Today', IconToday],
  ['/runs', 'Runs', IconRuns],
  ['/race', 'Race', IconRace],
  ['/records', 'Records', IconRecords],
  ['/more', 'More', IconMore],
]

const UNDER_MORE = ['/settings', '/check-in', '/plan', '/plan-check', '/my-runs', '/accuracy', '/privacy', '/terms']

/**
 * The header of a visitor. Nothing is shown until the account is known: a button that arrived late would push the
 * links beside it. The same links are in the footer of every page.
 */
const STOP_ON = ['/runs', '/records', '/more', '/settings', '/welcome']

const PublicLinks = ({ me, pathname, state }) => {
  // Somebody who opened a shared plan has one thing to do. It stays so until the page is left, also once the plan is changed or kept.
  const [wasShared, setWasShared] = useState(false)
  const isShared = pathname.startsWith('/plan-check') && (wasShared || Boolean(state?.sharedPlan))
  if (isShared !== wasShared) setWasShared(isShared)
  if (!me) return null
  const signedIn = Boolean(me.user)
  return (
    <>
      {!signedIn && pathname !== '/plan-check' && (
        <Link className="quiet-link" to="/plan-check">
          Plan check
        </Link>
      )}
      {!signedIn && pathname !== '/privacy' && (
        <Link className="quiet-link" to="/privacy">
          Privacy
        </Link>
      )}
      {!signedIn && waysIn(me).linkingOpen && pathname !== '/connect' && (
        <Link className="button tonal compact" to="/connect">
          Link your watch
        </Link>
      )}
      {/* The way on from a page of words. The front page and the connect page have this button already. */}
      {!signedIn && !waysIn(me).linkingOpen && pathname !== '/' && pathname !== '/connect' && !isShared && (
        <SampleButton look="button tonal compact" />
      )}
    </>
  )
}

/**
 * Firefox does not scroll to a control that is in the window already, even when the tab bar lies over a part of it. This
 * asks it to, and the page leaves the room that `scroll-padding-bottom` says. Everywhere else it is done by now.
 */
const clearOfBar = ({ target }) => {
  if (target.matches('a, button, input, select, textarea, summary') && target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest' })
}

/**
 * The frame around every page. The order here is the reading and tab order at every width: header, navigation,
 * main, footer. styles/shell.css turns the navigation into a bar on a phone and a rail on a desk.
 */
const Shell = () => {
  const { data: me } = useMe()
  const stop = useStop()
  const { pathname, state } = useLocation()
  useCanonical(pathname)
  usePlace()
  const signedIn = Boolean(me?.user)
  const pageName = usePageName()
  const showNav = signedIn && pathname !== '/welcome'

  return (
    <div className={showNav ? 'shell has-tabs' : 'shell public'}>
      <a className="skip-link" href="#main">
        Skip to the page
      </a>
      <header className="top">
        <Link className="wordmark" to={signedIn ? '/today' : '/'}>
          <Mark />
          Stride Circle
        </Link>
        <div className="top-links">
          {showNav ? (
            pathname !== '/settings' && (
              <Link className="icon-button" to="/settings" aria-label="Settings">
                <IconSettings />
              </Link>
            )
          ) : (
            <PublicLinks me={me} pathname={pathname} state={state} />
          )}
        </div>
      </header>
      {showNav && (
        <nav className="tabs" aria-label="Main">
          <ul>
            {NAV.map(([to, label, Icon]) => (
              <li key={to}>
                <Link
                  className="tab"
                  to={to}
                  aria-current={
                    pathname === to ||
                    pathname.startsWith(`${to}/`) ||
                    (to === '/more' && UNDER_MORE.includes(pathname))
                      ? 'page'
                      : undefined
                  }
                >
                  <Icon />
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
      {/* A stop can reach any open page by itself, from another tab or a phone. The key: one that was there when the page
          opened is read on the page, and not said on top of that. */}
      <Announce key={me ? 'known' : 'waiting'} text={stop ? [stop.headline, stop.detail?.split('\n')[0]].filter(Boolean).join(' ') : ''} />
      <main id="main" tabIndex={-1} onFocus={clearOfBar}>
        <Notices onRead={focusMain} />
        {/* Pages with no running advice of their own. A stopped runner is told on these too, in a few words. */}
        {signedIn && STOP_ON.includes(pathname) && (
          <div className="notices">
            <StopBanner />
          </div>
        )}
        <Boundary key={pathname}>
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </Boundary>
      </main>
      <footer className="foot">
        <div className="foot-inner">
          <p>A guide for ordinary running, not medical advice. If something hurts, see a professional.</p>
          <ul>
            <li>
              <Link to="/plan-check">Plan check</Link>
            </li>
            <li>
              <Link to="/my-runs">Your own runs</Link>
            </li>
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
        </div>
      </footer>
    </div>
  )
}

export default Shell
