import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { markSignedOut } from './session.js'

function onError(error) {
  // The session ended somewhere else. Forget the runner so private pages send them to /connect.
  if (error?.status === 401) markSignedOut(queryClient)
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: (count, error) => count < 2 && (error?.status === 0 || error?.status >= 500),
      // By default a request made offline waits without a word. Let it fail, so the page can say so.
      networkMode: 'always',
      refetchOnReconnect: true,
    },
    mutations: { networkMode: 'always' },
  },
})
