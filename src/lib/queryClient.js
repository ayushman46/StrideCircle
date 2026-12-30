import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { keys } from './keys.js'

function onError(error) {
  // The session ended somewhere else. Forget the runner so private pages send them to /connect.
  if (error?.status === 401) {
    queryClient.setQueryData(keys.me, (me) => (me ? { ...me, user: null, connections: [] } : me))
    queryClient.removeQueries({ queryKey: keys.runner })
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: (count, error) => count < 2 && (error?.status === 0 || error?.status >= 500),
    },
  },
})
