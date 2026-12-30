import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { query, request } from './api.js'
import { keys } from './keys.js'

const get = (path) => ({ signal }) => request(path, { signal })

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: get('/me') })

export const useProviders = () => useQuery({ queryKey: keys.providers, queryFn: get('/providers') })

export const useAccuracy = () => useQuery({ queryKey: keys.accuracy, queryFn: get('/accuracy') })

export const useToday = (plannedKm) =>
  useQuery({
    queryKey: keys.today(plannedKm),
    queryFn: get(`/today${query({ plannedKm })}`),
    placeholderData: keepPreviousData,
  })

export const useRuns = (limit) =>
  useQuery({
    queryKey: keys.runs(limit),
    queryFn: get(`/runs${query({ limit })}`),
    placeholderData: keepPreviousData,
  })

export const useRun = (id) =>
  useQuery({ queryKey: keys.run(id), queryFn: get(`/runs/${encodeURIComponent(id)}`) })

export const useRecords = () => useQuery({ queryKey: keys.records, queryFn: get('/records') })

export const useRace = (distanceM) =>
  useQuery({
    queryKey: keys.race(distanceM),
    queryFn: get(`/race${query({ distanceM })}`),
    placeholderData: keepPreviousData,
  })

export const useCheckIns = () => useQuery({ queryKey: keys.checkIns, queryFn: get('/checkins') })

export const usePlan = () => useQuery({ queryKey: keys.plan, queryFn: get('/plan') })

function useWrite(mutationFn, { me = false } = {}) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: keys.runner })
      if (me) client.invalidateQueries({ queryKey: keys.me })
    },
  })
}

export const useSync = () => useWrite(() => request('/sync', { method: 'POST' }), { me: true })

export const useSaveProfile = () =>
  useWrite((patch) => request('/profile', { method: 'PUT', body: patch }), { me: true })

export const useSaveCheckIn = () =>
  useWrite((checkIn) => request('/checkins', { method: 'POST', body: checkIn }))

export const useRemoveCheckIn = () =>
  useWrite((id) => request(`/checkins/${encodeURIComponent(id)}`, { method: 'DELETE' }))

export const useMarkRace = (id) =>
  useWrite((patch) => request(`/runs/${encodeURIComponent(id)}`, { method: 'PUT', body: patch }))

export const useUnlink = () =>
  useWrite(
    ({ id, runs }) =>
      request(`/connections/${encodeURIComponent(id)}${query({ runs })}`, { method: 'DELETE' }),
    { me: true },
  )

export const useWording = (id) =>
  useMutation({
    mutationFn: () => request(`/runs/${encodeURIComponent(id)}/wording`, { method: 'POST' }),
  })

export function useSaveAiChoice() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (ai) => request('/consents', { method: 'PUT', body: { ai } }),
    onSuccess: ({ consents }) => {
      client.setQueryData(keys.me, (me) => (me ? { ...me, consents } : me))
    },
  })
}

// `onReady` runs here rather than in the button, which disappears as soon as somebody is signed in.
export function useStartSample({ onReady }) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => request('/demo', { method: 'POST' }),
    onSuccess: async () => {
      client.removeQueries({ queryKey: keys.runner })
      await client.invalidateQueries({ queryKey: keys.me })
      onReady()
    },
  })
}

// Log out and delete both end with a fresh page, so nothing about the runner stays in memory.
function useLeave(mutationFn, to) {
  return useMutation({
    mutationFn,
    onSuccess: () => {
      window.location.replace(to)
      return new Promise(() => {})
    },
  })
}

export const useLogOut = () => useLeave(() => request('/logout', { method: 'POST' }), '/')

export const useDeleteEverything = () =>
  useLeave(() => request('/me', { method: 'DELETE', body: { confirm: 'DELETE' } }), '/?deleted=1')
