import { brandName } from './constants.js'
import { formatAgo } from './format.js'

// What the server says when a sync found everything. It goes without saying, so the page leaves it out.
const UP_TO_DATE = 'Up to date.'

/**
 * For a linked watch whose first sync stopped before the end, for example at the number of files a brand hands out
 * in a day. The first sentence is the server's own, as a sync says it; the nightly sync brings in the rest.
 */
export const MORE_TO_COME = 'Some runs are still to come. They arrive over the next few nights.'

const runs = (count) => (count === 1 ? '1 new run' : `${count} new runs`)

/** What one brand's sync came to, in a sentence. Whatever the server says about it is passed on as given. */
export function sayResult({ provider, status, added, message, moreToCome }) {
  const brand = brandName(provider)
  if (status !== 'ok') return `${brand}: ${message ?? 'we could not check for runs. Try again later.'}`
  const found = `${brand}: ${added > 0 ? runs(added) : 'no new runs'}.`
  const more = message && message !== UP_TO_DATE ? message : moreToCome ? MORE_TO_COME : null
  return more ? `${found} ${more}` : found
}

/** The one line under the name of a linked watch: whether it still works, and when we last asked it for runs. */
export function linkStatus(connection, nowMs) {
  if (connection.needsReconnect) return 'Needs linking again'
  return connection.lastSyncAt ? `Last checked ${formatAgo(connection.lastSyncAt, nowMs)}` : 'Nothing received yet'
}

/** The sentence about runs that have not arrived yet, or null when there is nothing to say. Never for a broken link. */
export const moreToCome = (connection) =>
  connection?.moreToCome === true && !connection.needsReconnect ? MORE_TO_COME : null
