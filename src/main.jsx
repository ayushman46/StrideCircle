import './lib/older-browsers.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
// Shared styles, in this order. A page's own rules are imported by the page: see styles/pages.
import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/components.css'
import './styles/drawings.css'
import './styles/print.css'
import App from './App.jsx'
import { queryClient } from './lib/queryClient.js'
import { returnToPage } from './lib/session.js'

if (import.meta.env.DEV && import.meta.env.VITE_MOCK_API === '1') {
  const { installMockApi } = await import('./dev/mockApi.js')
  installMockApi()
}

// Back and Forward can bring a page back exactly as it was left, answers and all. Safari does it most: after a brand's
// sign-in page, or any other site. Nothing from before may stand there as today's, so the answers are asked for again.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) returnToPage(queryClient)
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
