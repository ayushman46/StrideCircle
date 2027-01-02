import { request } from './api.js'
import { keys } from './keys.js'
import { noteRunner } from './known.js'

const NOBODY = {
  user: null,
  connections: [],
  consents: { storage: false, adult: false },
  onboarded: false,
  needsConsent: [],
  notices: [],
  stop: null,
}

/**
 * The front page can arrive already drawn (src/front.jsx). It was drawn with this answer from /api/me: a visitor
 * without a session, on a site that has only the sample runner. React has to start from the same answer to take the
 * drawing over. It counts as old from the start, so /api/me is still asked, and what it says wins.
 */
export function assumeStranger(client) {
  client.setQueryData(keys.me, { ...NOBODY, demoAvailable: true, sampleOnly: true }, { updatedAt: 0 })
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
  noteRunner(null)
  client.setQueryData(keys.me, (me) => (me ? { ...me, ...NOBODY } : me))
  forgetRunner(client)
}

/**
 * The browser brought the page back from its memory (pageshow, persisted), or another tab saved a check-in or changed
 * who is signed in (tabs.js). Who is signed in may have changed, and the
 * answers may be from another day: the page waits for new ones and shows no old one meanwhile.
 */
export function returnToPage(client) {
  client.invalidateQueries({ queryKey: keys.me })
  client.resetQueries({ queryKey: keys.runner })
}

/** Another tab can log out or open a different runner. Nothing of the first one may stay on screen here. */
export async function fetchMe({ client, signal }) {
  const next = await request('/me', { signal })
  noteRunner(next.user)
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

/** A yes to the first question stops every page at once, before the account is asked again. */
const applyStop = (client, pain) => {
  const stop = pain?.status === 'stop' ? { headline: pain.headline, detail: pain.detail, count: pain.count, checkInIds: pain.checkInIds } : null
  // Not for nobody: a save that was still on its way when the runner signed out leaves nothing behind.
  if (!client.getQueryData(keys.me)?.user) return
  client.setQueryData(keys.me, (me) => ({ ...me, stop }))
  client.setQueryData(keys.stop, { stop })
}

export function applyCheckIn(client, { checkIn, pain }) {
  applyStop(client, pain)
  client.setQueryData(keys.checkIns, (list) =>
    list ? { checkIns: [checkIn, ...list.checkIns.filter((item) => item.id !== checkIn.id)], pain } : list,
  )
  if (checkIn.runId) client.setQueryData(keys.run(checkIn.runId), (data) => (data ? { ...data, checkIn } : data))
}

export function applyClearedCheckIn(client, { checkIn, pain }) {
  applyStop(client, pain)
  client.setQueryData(keys.checkIns, (list) =>
    list ? { checkIns: list.checkIns.map((item) => (item.id === checkIn.id ? checkIn : item)), pain } : list,
  )
}

export function applyRemovedCheckIn(client, id) {
  client.setQueryData(keys.checkIns, (list) =>
    list ? { ...list, checkIns: list.checkIns.filter((item) => item.id !== id) } : list,
  )
}

export function applyRun(client, { run }) {
  client.setQueryData(keys.run(run.id), (data) => (data ? { ...data, run } : data))
}
