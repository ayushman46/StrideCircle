import { StrictMode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import App from './App.jsx'

/**
 * The whole site inside a router: the browser's own (main.jsx), or one that stands still at the front page when that
 * page is drawn into the HTML (front.jsx). One piece for both, because React can only take a drawing over if it would
 * draw exactly the same.
 */
const Site = ({ client, Router, ...place }) => (
  <StrictMode>
    <QueryClientProvider client={client}>
      <Router {...place}>
        <App />
      </Router>
    </QueryClientProvider>
  </StrictMode>
)

export default Site
