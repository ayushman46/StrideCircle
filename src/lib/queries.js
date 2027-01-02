import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useInfiniteQuery, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { afterDelete } from './account.js'
import { query, request } from './api.js'
import { localDay, offsetToSend, utcOffsetMin } from './dates.js'
import { useNow } from './hooks.js'
import { keys } from './keys.js'
import { mayHaveRunner, noteRunner } from './known.js'
import { RUNS_PAGE } from './runs.js'
import {
  applyCheckIn, applyClearedCheckIn, applyProfile, applyRemovedCheckIn, applyRun, fetchMe, forgetRunner, refreshRunner,
} from './session.js'
import { nextCheckIn } from './sync.js'
import { tellTabs } from './tabs.js'

const get = (path) => ({ signal }) => request(path, { signal })

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: fetchMe })

/**
 * The stop for the runner who is signed in, or null. Every page can ask. It comes with the account, and is asked for
 * again by itself every few minutes, like every answer: a yes in another tab or on a phone reaches an open page.
 * The account itself is not asked again on a timer, because the links to the watches in it say when to check for runs.
 *
 * `unsure` is for the pages that anybody can open, which give distances without an account: true while nobody can say
 * whether the person here was told to stop. That is a runner whose stop is being asked for again or could not be, and
 * a browser that has had a runner (known.js) while the account has not answered. Anybody else is not held up.
 */
export function useStopState() {
  const { data: me, dataUpdatedAt, isFetching, isError } = useMe()
  const { data } = useQuery({
    queryKey: keys.stop,
    queryFn: ({ signal }) => request('/me', { signal }).then(({ stop }) => ({ stop: stop ?? null })),
    enabled: Boolean(me?.user),
  })
  if (!me?.user) return { stop: null, unsure: (dataUpdatedAt === 0 || isError) && mayHaveRunner() }
  return { stop: data ? data.stop : (me.stop ?? null), unsure: !data && !me.stop && (isFetching || isError) }
}

export const useStop = () => useStopState().stop

export const useProviders = () => useQuery({ queryKey: keys.providers, queryFn: get('/providers') })

export const useAccuracy = () => useQuery({ queryKey: keys.accuracy, queryFn: get('/accuracy') })

export const useToday = (plannedKm) =>
  useQuery({
    queryKey: keys.today(plannedKm),
    queryFn: get(`/today${query({ plannedKm })}`),
    placeholderData: keepPreviousData,
  })

/**
 * The list of runs, a page at a time: each answer says where the next page starts, and `next` is null at the end.
 * The pages stay for half an hour after the list was left, so Back from a run finds it as long as it was.
 */
export const runsQuery = {
  queryKey: keys.runs,
  queryFn: ({ pageParam, signal }) => request(`/runs${query({ limit: RUNS_PAGE, cursor: pageParam })}`, { signal }),
  initialPageParam: null,
  getNextPageParam: (last) => last.next,
  gcTime: 30 * 60_000,
}

export const useRuns = () => useInfiniteQuery(runsQuery)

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

/**
 * Every write refreshes the runner's answers, even a failed one: a request that timed out may still have worked.
 * With `tell`, the other open tabs ask again as well: they may show a distance that this write has taken away.
 * With `me`, the write stays pending until the account is up to date, so its button cannot be pressed again too soon.
 */
function useWrite(mutationFn, { me = false, tell = false, apply, scope, mutationKey } = {}) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    mutationKey,
    scope,
    onSuccess: (result, variables) => apply?.(client, result, variables),
    onSettled: () => {
      if (tell) tellTabs()
      refreshRunner(client)
      return me ? client.invalidateQueries({ queryKey: keys.me }) : undefined
    },
  })
}

export const useSync = () =>
  useWrite(() => request('/sync', { method: 'POST' }), { me: true, mutationKey: keys.sync })

/** The newest check for runs since this page opened, whether the runner asked for it or the page did by itself. */
export function useLastSync() {
  const [openedAt] = useState(() => Date.now())
  const checks = useMutationState({ filters: { mutationKey: keys.sync }, select: ({ state }) => state })
  return checks.filter(({ submittedAt }) => submittedAt >= openedAt).at(-1) ?? { status: 'idle' }
}

let lastCheck = -Infinity

/** While a brand's own limit holds runs back, an open page checks once by itself soon after that is over. */
export function useCheckAfterWait() {
  const client = useQueryClient()
  const { data: me } = useMe()
  const { mutate } = useSync()
  // Looked at again every minute, because a timer stands still while a laptop sleeps.
  const now = useNow()
  const connections = me?.connections
  useEffect(() => {
    const wait = nextCheckIn(connections ?? [], Date.now(), lastCheck)
    if (wait === null || wait > 60_000) return undefined
    const timer = setTimeout(() => {
      if (client.isMutating({ mutationKey: keys.sync })) return
      lastCheck = Date.now()
      mutate()
    }, wait)
    return () => clearTimeout(timer)
  }, [client, connections, mutate, now])
}

// One at a time: the server merges each change into the whole profile.
export const useSaveProfile = () =>
  useWrite((patch) => request('/profile', { method: 'PUT', body: { ...patch, utcOffsetMin: utcOffsetMin() } }), {
    apply: applyProfile,
    scope: { id: 'profile' },
  })

let lastSent = null

/** Tells the server this browser's time zone when it differs from the saved one, once per visit. */
export function useKeepTimeZone() {
  const { data: me } = useMe()
  const { mutate } = useSaveProfile()
  const user = me?.user
  useEffect(() => {
    const key = offsetToSend({ user, offsetMin: utcOffsetMin(), lastSent })
    if (!key) return
    lastSent = key
    mutate({})
  }, [user, mutate])
}

/** A page left open past midnight asks again: "today" has become another day. */
export function useNewDay() {
  const client = useQueryClient()
  const day = localDay(new Date(useNow()))
  const seen = useRef(day)
  useEffect(() => {
    if (seen.current === day) return
    seen.current = day
    client.invalidateQueries({ queryKey: keys.runner })
  }, [client, day])
}

// With `me`: a check-in can start or end the stop that the account carries to every page.
export const useSaveCheckIn = () =>
  useWrite((checkIn) => request('/checkins', { method: 'POST', body: checkIn }), { me: true, tell: true, apply: applyCheckIn })

export const useRemoveCheckIn = () =>
  useWrite((id) => request(`/checkins/${encodeURIComponent(id)}`, { method: 'DELETE' }), {
    me: true,
    tell: true,
    apply: (client, _result, id) => applyRemovedCheckIn(client, id),
  })

/** The runner says that a doctor has said they can run again. The check-in stays, marked as cleared. */
export const useClearCheckIn = () =>
  useWrite((id) => request(`/checkins/${encodeURIComponent(id)}/clear`, { method: 'POST', body: { doctor: true } }), {
    me: true,
    tell: true,
    apply: applyClearedCheckIn,
  })

export const useMarkRace = (id) =>
  useWrite((patch) => request(`/runs/${encodeURIComponent(id)}`, { method: 'PUT', body: patch }), { apply: applyRun })

// `onDone` belongs to the page, because the row that asked is gone by the time the answer is in.
export const useUnlink = ({ onDone } = {}) =>
  useWrite(
    ({ id, runs }) =>
      request(`/connections/${encodeURIComponent(id)}${query({ runs })}`, { method: 'DELETE' }),
    // Deleted runs must not flash up again from memory, so drop them instead of marking them old.
    {
      me: true,
      apply: (client, result) => {
        client.removeQueries({ queryKey: keys.runner })
        onDone?.(result)
      },
    },
  )

function useConsent(toBody) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (choice) => request('/consents', { method: 'PUT', body: toBody(choice) }),
    onSuccess: async ({ consents, needsConsent = [] }) => {
      // An account request that left before this choice must not bring the old one back.
      await client.cancelQueries({ queryKey: keys.me })
      client.setQueryData(keys.me, (me) => (me?.user ? { ...me, consents, needsConsent } : me))
    },
  })
}

/** Agrees to the storage text again, after it changed. */
export const useAgree = () => useConsent(() => ({ storage: true }))

export function useReadNotice({ onRead }) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id) => request(`/notices/${encodeURIComponent(id)}/read`, { method: 'POST' }),
    onSuccess: async (_result, id) => {
      await client.cancelQueries({ queryKey: keys.me })
      onRead()
      client.setQueryData(keys.me, (me) =>
        me?.notices ? { ...me, notices: me.notices.filter((notice) => notice.id !== id) } : me,
      )
    },
  })
}

/** The code goes in the body, never in an address. The answer is a cookie, and the account then says `invited`. */
export function useSendInvite() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (code) => request('/invite', { method: 'POST', body: { code } }),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.me }),
  })
}

// `onReady` runs here rather than in the button, which disappears as soon as somebody is signed in.
export function useStartSample({ onReady }) {
  const client = useQueryClient()
  return useMutation({
    // The offset lets the sample runner's "today" be the visitor's day, not the server's.
    mutationFn: () =>
      request('/demo', { method: 'POST', body: { utcOffsetMin: -new Date().getTimezoneOffset() } }),
    onSuccess: async () => {
      tellTabs()
      forgetRunner(client)
      await client.cancelQueries({ queryKey: keys.me })
      // Unlike a refetch, this fails out loud when the account cannot be read.
      await client.fetchQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 0 })
      onReady()
    },
  })
}

// Log out and delete both end with a fresh page, so nothing about the runner stays in memory.
function useLeave(mutationFn, to) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      tellTabs()
      noteRunner(null)
      forgetRunner(client)
      // The Back button can bring this page back exactly as it was left. Load it again if that happens.
      window.addEventListener('pageshow', (event) => event.persisted && window.location.reload())
      window.location.replace(to(result))
      return new Promise(() => {})
    },
  })
}

export const useLogOut = () => useLeave(() => request('/logout', { method: 'POST' }), () => '/')

export const useDeleteEverything = () =>
  useLeave(() => request('/me', { method: 'DELETE', body: { confirm: 'DELETE' } }), afterDelete)
