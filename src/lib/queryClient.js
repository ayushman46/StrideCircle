import { MutationCache, notifyManager, QueryCache, QueryClient } from '@tanstack/react-query'
import { markSignedOut } from './session.js'

// By default a page hears of a change one timer later. A second press on a button can come before that timer, while the
// button still looks free, and would send the same thing twice.
notifyManager.setScheduler(queueMicrotask)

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
      // Not after a wait that was already long: three in a row would be a minute of nothing.
      retry: (count, error) => count < 2 && error?.code !== 'slow' && (error?.status === 0 || error?.status >= 500),
      // By default a request made offline waits without a word. Let it fail, so the page can say so.
      networkMode: 'always',
      refetchOnReconnect: true,
    },
    mutations: { networkMode: 'always' },
  },
})
