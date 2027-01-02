import './lib/older-browsers.js'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
// Shared styles, in this order. A page's own rules are imported by the page: see styles/pages.
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/components.css'
import './styles/drawings.css'
import './styles/print.css'
import { queryClient } from './lib/queryClient.js'
import { hasKept, loadCard, makeRoom } from './lib/keptkey.js'
import { mayHaveRunner } from './lib/known.js'
import { readyLanding } from './lib/landing.js'
import { assumeStranger, returnToPage } from './lib/session.js'
import { hearTabs } from './lib/tabs.js'
import Site from './Site.jsx'

if (import.meta.env.DEV && import.meta.env.VITE_MOCK_API === '1') {
  const { installMockApi } = await import('./dev/mockApi.js')
  installMockApi()
}

// Back and Forward can bring a page back exactly as it was left, answers and all. Safari does it most: after a brand's
// sign-in page, or any other site. Nothing from before may stand there as today's, so the answers are asked for again.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) returnToPage(queryClient)
})
hearTabs(() => returnToPage(queryClient))

const root = document.getElementById('root')
const site = <Site client={queryClient} Router={BrowserRouter} />

// A visitor without a session gets the front page already drawn in the HTML, where the site has only the sample runner
// (docs/ARCHITECTURE.md, "The front page in the HTML"). React takes that drawing over. Everybody else, and every
// other address, gets an empty page that is drawn here. So does a browser that has had a runner: nobody is assumed there.
if (root.hasChildNodes() && !mayHaveRunner() && window.location.pathname === '/') {
  if (hasKept()) {
    makeRoom()
    loadCard()
  }
  assumeStranger(queryClient)
  await readyLanding()
  hydrateRoot(root, site)
} else {
  createRoot(root).render(site)
}
