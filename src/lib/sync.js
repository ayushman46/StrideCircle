import { brandName } from './constants.js'
import { formatAgo, formatDay } from './format.js'

// What the server says when a sync found everything. It goes without saying, so the page leaves it out.
const UP_TO_DATE = 'Up to date.'

/**
 * For a linked watch whose first sync stopped before the end, for example at the number of files a brand hands out
 * in a day. The first sentence is the server's own, as a sync says it; the nightly sync brings in the rest.
 */
export const MORE_TO_COME = 'Some runs are still to come. They arrive over the next few nights.'

const SOME_TO_COME = 'Some runs are still to come.'

const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }

/** A time on the viewer's clock, with its day when that is not today. `timeZone` is for the tests. */
export function clockTime(iso, nowMs, timeZone) {
  const time = formatDay(iso, CLOCK, timeZone)
  const day = (at) => formatDay(at, undefined, timeZone)
  if (day(iso) === day(new Date(nowMs).toISOString())) return time
  return `${time} on ${formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long' }, timeZone)}`
}

const WHY = {
  hourly: (brand) => `${brand} lets us check once an hour.`,
  files: (brand) => `${brand} lets us fetch only so many runs a day.`,
  asked: (brand) => `${brand} asked us to wait.`,
  unfinished: () => 'The last check did not finish.',
}

// By what the server says we hold of this watch. Runs are promised only where some are known to be missing.
const WHEN = {
  none: (time) => `Your runs should arrive after ${time}.`,
  some: (time) => `More runs should arrive after ${time}.`,
  all: (time) => `We can check for new runs again after ${time}.`,
}

/** Only from when on we may ask again. After a check that did not finish, no runs are promised. */
function sayWhen({ reason, until, runs }, nowMs, timeZone) {
  return WHEN[reason === 'unfinished' ? 'all' : runs](clockTime(until, nowMs, timeZone))
}

/** Why a brand's own limit makes us wait, and until when. Null when there is no such limit, or it is over. */
export function sayWait({ provider, wait } = {}, nowMs, timeZone) {
  if (!WHY[wait?.reason] || !WHEN[wait.runs] || !(Date.parse(wait.until) > nowMs)) return null
  return `${WHY[wait.reason](brandName(provider))} ${sayWhen(wait, nowMs, timeZone)}`
}

const AFTER = 20_000 // The brand's clock and ours may differ a little.
const SETTLE = 15_000
const GAP = 5 * 60_000

/**
 * In how many milliseconds an open page should check for runs by itself, or null when nothing holds a check back.
 * Never at once: a laptop that wakes up needs a moment to find its network. And never twice within five minutes,
 * whatever the server answers or the clocks say.
 */
export function nextCheckIn(connections, nowMs, lastMs = -Infinity) {
  const ends = connections
    .filter((connection) => connection.wait && !connection.needsReconnect)
    .map((connection) => Date.parse(connection.wait.until))
    .filter(Number.isFinite)
  return ends.length ? Math.max(Math.min(...ends) + AFTER - nowMs, lastMs + GAP - nowMs, SETTLE) : null
}

const runs = (count) => (count === 1 ? '1 new run' : `${count} new runs`)

/** What one brand's sync came to, in a sentence. Whatever the server says about it is passed on as given. */
export function sayResult({ provider, status, added, message, moreToCome, wait }, nowMs = Date.now(), timeZone) {
  const brand = brandName(provider)
  const waiting = sayWait({ provider, wait }, nowMs, timeZone)
  // The reason and the time say all that "a short while ago" does. With every run here, it is said as well.
  if (waiting && status === 'too_soon' && (wait.runs !== 'all' || wait.reason !== 'hourly')) return waiting
  if (waiting && status === 'too_soon') return `${brand}: ${message ?? 'we have just checked.'} ${waiting}`
  // The message has said what went wrong, and whether that was the brand or us. A second reason would blur it.
  if (waiting && status !== 'ok') return `${brand}: ${message ?? 'we could not check for runs.'} ${sayWhen(wait, nowMs, timeZone)}`
  if (status !== 'ok') return `${brand}: ${message ?? 'we could not check for runs. Try again later.'}`
  const found = `${brand}: ${added > 0 ? runs(added) : 'no new runs'}.`
  if (waiting && moreToCome) return `${found} ${SOME_TO_COME} ${waiting}`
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

/** The same for the pages that list the watches, with the reason and the time when a brand's own limit is behind it. */
export function runsToCome(connection, nowMs, timeZone) {
  if (!connection || connection.needsReconnect) return null
  const waiting = sayWait(connection, nowMs, timeZone)
  return waiting && connection.moreToCome ? `${SOME_TO_COME} ${waiting}` : waiting ?? moreToCome(connection)
}
