import { request } from './api.js'
import { keys } from './keys.js'

const NOBODY = {
  user: null,
  connections: [],
  consents: { storage: false, ai: false, adult: false },
  onboarded: false,
  needsConsent: [],
  notices: [],
}

/** Drops everything held about the runner: answers, and what was sent or received while saving. */
export function forgetRunner(client) {
  client.removeQueries({ queryKey: keys.runner })
  client.getMutationCache().clear()
}

/**
 * After a write. What is on screen is asked for again; what is not is dropped, so the next page waits for the new
 * answer. Kept, it would show the old one first: "up to 10 km" to somebody who has just reported pain. The list of
 * runs holds no advice, so it stays and is refreshed.
 */
export function refreshRunner(client) {
  client.removeQueries({ queryKey: keys.runner, type: 'inactive', predicate: ({ queryKey }) => queryKey[1] !== 'runs' })
  client.invalidateQueries({ queryKey: keys.runner })
}

/** The session ended. Consents go too, so the next person is not shown boxes somebody else ticked. */
export function markSignedOut(client) {
  client.setQueryData(keys.me, (me) => (me ? { ...me, ...NOBODY } : me))
  forgetRunner(client)
}

/**
 * The browser brought the page back from its memory (pageshow, persisted). Who is signed in may have changed, and the
 * answers may be from another day: the page waits for new ones and shows no old one meanwhile.
 */
export function returnToPage(client) {
  client.invalidateQueries({ queryKey: keys.me })
  client.resetQueries({ queryKey: keys.runner })
}

/** Another tab can log out or open a different runner. Nothing of the first one may stay on screen here. */
export async function fetchMe({ client, signal }) {
  const next = await request('/me', { signal })
  const before = client.getQueryData(keys.me)
  if (before && before.user?.id !== next.user?.id) forgetRunner(client)
  return next
}

// Each of these puts a finished write on screen at once. The refetch that follows fills in the rest.

/** `patch` is what the runner answered. The time zone alone does not count as answering the questions. */
export function applyProfile(client, { profile }, patch) {
  client.setQueryData(keys.me, (me) => {
    if (!me?.user) return me
    const onboarded = me.onboarded || Object.keys(patch).length > 0
    return { ...me, onboarded, user: { ...me.user, profile: { ...me.user.profile, ...profile } } }
  })
}

export function applyCheckIn(client, { checkIn, pain }) {
  client.setQueryData(keys.checkIns, (list) => (list ? { checkIns: [checkIn, ...list.checkIns], pain } : list))
  if (checkIn.runId) client.setQueryData(keys.run(checkIn.runId), (data) => (data ? { ...data, checkIn } : data))
}

export function applyRemovedCheckIn(client, id) {
  client.setQueryData(keys.checkIns, (list) =>
    list ? { ...list, checkIns: list.checkIns.filter((item) => item.id !== id) } : list,
  )
}

export function applyRun(client, { run }) {
  client.setQueryData(keys.run(run.id), (data) => (data ? { ...data, run } : data))
}
