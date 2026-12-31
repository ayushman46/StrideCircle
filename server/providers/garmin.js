import { cleanPoints, roundPosition, toRun, usableTrack } from '../import/index.js'
import { ProviderError } from './errors.js'
import { FORM_HEADERS, failFor, formBody, isOk, parseJson } from './http.js'
import {
  buildUrl, createPkce, expiresWithin, readTokens, refreshFailure, toNumber,
} from './util.js'

const API = 'https://apis.garmin.com/wellness-api/rest/user'
const TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token'
const BRAND = 'Garmin'
const MAX_ITEMS = 2_000
const ACTIVITY_PERMISSION = 'ACTIVITY_EXPORT'

// CHECK BEFORE LAUNCH: Garmin shows the Activity and Health API documents to approved developers only.
// The field names and activity types below come from public descriptions, not from those documents.
// Compare every name in this file with the approved-developer docs once access is granted. Until
// then missing fields are tolerated: a push we cannot read adds nothing and breaks nothing.
const SPORTS = {
  RUNNING: 'run',
  STREET_RUNNING: 'run',
  TRACK_RUNNING: 'run',
  ULTRA_RUN: 'run',
  OBSTACLE_RUN: 'run',
  TRAIL_RUNNING: 'trail',
  TREADMILL_RUNNING: 'treadmill',
  INDOOR_RUNNING: 'treadmill',
  VIRTUAL_RUN: 'treadmill',
}

const MAX_ID_LENGTH = 200
/** An account id as text. Anything else a push can carry (an object, a list, a very long text) is no id: null. */
const accountId = (value) => {
  const text = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value) : ''
  return text && text.length <= MAX_ID_LENGTH ? text : null
}

const list = (value) => (Array.isArray(value) ? value.slice(0, MAX_ITEMS).filter((item) => item && typeof item === 'object') : [])

/** Pauses are where the wall clock moved on and the timer did not. */
function trackFrom(samples, startSec) {
  if (!Array.isArray(samples)) return null
  const rows = samples
    .filter((sample) => sample && typeof sample === 'object')
    .map((sample) => {
      const at = toNumber(sample.startTimeInSeconds)
      return {
        t: toNumber(sample.clockDurationInSeconds) ?? (at === null ? null : at - startSec),
        timer: toNumber(sample.timerDurationInSeconds),
        d: toNumber(sample.totalDistanceInMeters),
        alt: toNumber(sample.elevationInMeters),
        hr: toNumber(sample.heartRate ?? sample.heartrate),
      }
    })
    .filter((row) => row.t !== null && row.t >= 0)
    .sort((a, b) => a.t - b.t)
  let pauses = rows.length && rows.every((row) => row.timer !== null) ? [] : null
  if (pauses) {
    // Only a new largest gap between the clocks is a pause. Both are whole seconds, so rounding can
    // make the gap flicker by one second, and those flickers must not add up.
    let hidden = 0
    for (const row of rows) {
      const paused = row.t - row.timer - hidden
      if (paused < 1) continue
      pauses.push({ startSec: row.t - paused, endSec: row.t })
      hidden += paused
    }
    // Pauses only make sense while both clocks move forward.
    if (rows.some((row) => row.timer > row.t + 1)) pauses = null
  }
  return usableTrack(cleanPoints(rows), pauses)
}

function readActivity(item) {
  const summary = item.summary && typeof item.summary === 'object' ? item.summary : item
  const providerUserId = accountId(item.userId ?? summary.userId)
  // activityId is shared by the summary push and the detail push, so the two become one run.
  const id = item.activityId ?? summary.activityId ?? String(item.summaryId ?? summary.summaryId ?? '').replace(/-detail$/, '')
  const sport = SPORTS[summary.activityType]
  const startSec = toNumber(summary.startTimeInSeconds)
  if (!providerUserId || !id || !sport || !startSec) return null
  const samples = Array.isArray(item.samples) ? item.samples : null
  const track = trackFrom(samples, startSec)
  const offset = toNumber(summary.startTimeOffsetInSeconds)
  const located = samples?.find((sample) => toNumber(sample?.latitudeInDegree) !== null)
  const run = toRun({
    provider: 'garmin',
    providerRunId: id,
    known: {
      sport,
      startAt: new Date(startSec * 1000).toISOString(),
      utcOffsetMin: offset === null ? undefined : Math.round(offset / 60),
    },
    parsed: {
      track,
      summary: {
        distanceM: toNumber(summary.distanceInMeters),
        // The summary duration is taken as timer time. It says nothing about pauses.
        elapsedSec: null,
        timerSec: toNumber(summary.durationInSeconds),
        elevationGainM: toNumber(summary.totalElevationGainInMeters),
        avgHr: toNumber(summary.averageHeartRateInBeatsPerMinute),
        maxHr: toNumber(summary.maxHeartRateInBeatsPerMinute),
        ...roundPosition(
          toNumber(summary.startingLatitudeInDegree ?? located?.latitudeInDegree),
          toNumber(summary.startingLongitudeInDegree ?? located?.longitudeInDegree),
        ),
      },
    },
  })
  return run && { providerUserId, run }
}

function readSleep(item) {
  const total = toNumber(item.durationInSeconds)
  // Public descriptions disagree on the name of the REM field, so both are read.
  const rem = toNumber(item.remSleepInSeconds) ?? toNumber(item.remSleepDurationInSeconds) ?? 0
  const stages = ['deepSleepDurationInSeconds', 'lightSleepDurationInSeconds']
    .reduce((sum, field) => sum + (toNumber(item[field]) ?? 0), rem)
  const sec = stages || (total === null ? 0 : total - (toNumber(item.awakeDurationInSeconds) ?? 0))
  const providerUserId = accountId(item.userId)
  if (!providerUserId || !/^\d{4}-\d\d-\d\d$/.test(String(item.calendarDate ?? '')) || !(sec > 0)) return null
  return { providerUserId, date: String(item.calendarDate), minutes: Math.round(sec / 60) }
}

/**
 * One night per runner and date. Garmin sends a night again under the same summaryId when it has better
 * numbers, so then the last one counts. Different ids on one date are separate sleeps: the longest is the night.
 */
function readNights(items) {
  const byId = new Map()
  for (const [i, item] of list(items).entries()) {
    const night = readSleep(item)
    if (night) byId.set(`${night.providerUserId}:${night.date}:${item.summaryId ?? `no-id-${i}`}`, night)
  }
  const nights = new Map()
  for (const night of byId.values()) {
    const key = `${night.providerUserId}:${night.date}`
    if (!(nights.get(key)?.minutes >= night.minutes)) nights.set(key, night)
  }
  return [...nights.values()]
}

/** Whether Garmin may send us activities. null when the answer says nothing we can read. */
function allowsActivities(permissions) {
  if (Array.isArray(permissions)) return permissions.includes(ACTIVITY_PERMISSION)
  if (!permissions || typeof permissions !== 'object') return null
  if (typeof permissions[ACTIVITY_PERMISSION] === 'boolean') return permissions[ACTIVITY_PERMISSION]
  return 'permissions' in permissions ? allowsActivities(permissions.permissions) : null
}

/** Garmin's own example of this reply is a list inside braces, which is not JSON, so that form is read too. */
function readPermissions(text) {
  for (const candidate of [text, text.trim().slice(1, -1)]) {
    try {
      return allowsActivities(JSON.parse(candidate))
    } catch {
      // try the next form
    }
  }
  return null
}

/** One item we cannot read must not lose the rest of the push. */
function safely(work) {
  try {
    return work()
  } catch {
    return null
  }
}

export function parseGarminWebhook(body) {
  const pushed = body && typeof body === 'object' ? body : {}
  const runs = new Map()
  // Details last, so they replace the plain summary of the same run. A run the runner corrected or typed in
  // at Garmin Connect arrives as manuallyUpdatedActivities, in the same shape as activities.
  for (const item of [
    ...list(pushed.activities), ...list(pushed.manuallyUpdatedActivities), ...list(pushed.activityDetails),
  ]) {
    const read = safely(() => readActivity(item))
    if (!read) continue
    const key = `${read.providerUserId}:${read.run.providerRunId}`
    if (runs.get(key)?.run.detail !== 'samples' || read.run.detail === 'samples') runs.set(key, read)
  }
  const gone = list(pushed.deregistrations).map((item) => item.userId)
  // Without the activity permission Garmin sends nothing more, which is the same as disconnected.
  // Several changes by one runner can share a push, and only the last of them counts.
  const allowed = new Map()
  const changes = list([pushed.userPermissionsChange].flat())
  changes.sort((a, b) => (toNumber(a.changeTimeInSeconds) ?? 0) - (toNumber(b.changeTimeInSeconds) ?? 0))
  for (const item of changes) allowed.set(item.userId, allowsActivities(item.permissions))
  for (const [userId, activities] of allowed) if (activities === false) gone.push(userId)
  return {
    runs: [...runs.values()],
    sleep: readNights(pushed.sleeps),
    disconnected: [...new Set(gone.map(accountId).filter(Boolean))],
  }
}

export function createGarmin({ http, env, now }) {
  const keys = () => {
    if (!env.GARMIN_CLIENT_ID || !env.GARMIN_CLIENT_SECRET) {
      throw new ProviderError('denied', 'Garmin has not approved this app yet')
    }
    return { client_id: env.GARMIN_CLIENT_ID, client_secret: env.GARMIN_CLIENT_SECRET }
  }
  const token = (fields) => http.request(TOKEN_URL, {
    method: 'POST', headers: FORM_HEADERS, body: formBody({ ...keys(), ...fields }),
  })
  const auth = (tokens) => ({ Authorization: `Bearer ${tokens.accessToken}`, Accept: 'application/json' })
  const removeRegistration = (tokens) => http.request(`${API}/registration`, { method: 'DELETE', headers: auth(tokens) })

  /** Runners can untick permissions while connecting, and Garmin still completes the sign-in. */
  async function refusedActivities(tokens) {
    try {
      const result = await http.request(`${API}/permissions`, { headers: auth(tokens), retry: true })
      return isOk(result) && readPermissions(result.body.toString('utf8')) === false
    } catch {
      return false // this check may never cost anyone a sign-in that worked
    }
  }

  return {
    id: 'garmin',
    name: BRAND,
    sendsHistory: false,
    minSyncIntervalSec: 900,
    pushOnly: true,

    async startAuth({ redirectUri, state }) {
      const { client_id } = keys()
      const { verifier, challenge } = createPkce()
      return {
        url: buildUrl('https://connect.garmin.com/oauth2Confirm', {
          response_type: 'code',
          client_id,
          redirect_uri: redirectUri,
          state,
          code_challenge: challenge,
          code_challenge_method: 'S256',
        }),
        secret: verifier,
      }
    },

    async finishAuth({ code, redirectUri, secret }) {
      const result = await token({ grant_type: 'authorization_code', code, code_verifier: secret, redirect_uri: redirectUri })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor, { ownSecret: true })
      const tokens = readTokens(parseJson(result, BRAND), now(), BRAND)
      const user = await http.request(`${API}/id`, { headers: auth(tokens), retry: true })
      if (!isOk(user)) throw failFor(user, BRAND)
      const { userId } = parseJson(user, BRAND)
      if (!userId) throw new ProviderError('temporary', 'Garmin did not say which account this is')
      if (await refusedActivities(tokens)) {
        // Garmin counts this runner as linked. Undo that, because we are not keeping the link.
        await removeRegistration(tokens).catch(() => {})
        throw new ProviderError('denied', 'We need permission to read your activities. Connect again and leave that box ticked')
      }
      return { providerUserId: String(userId), displayName: null, tokens, meta: {} }
    },

    async refresh({ tokens }) {
      if (!expiresWithin(tokens, now(), 10 * 60_000)) return null
      if (!tokens.refreshToken) throw new ProviderError('reconnect', 'Garmin needs you to connect again')
      const result = await token({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor, { ownSecret: true })
      return readTokens(parseJson(result, BRAND), now(), BRAND, tokens)
    },

    /** Garmin pushes to our webhook. There is nothing to ask for. */
    async fetchRuns() {
      return { runs: [], partial: false }
    },

    async fetchSleep() {
      return []
    },

    async revoke({ tokens }) {
      const result = await removeRegistration(tokens)
      if (!isOk(result) && result.status !== 401 && result.status !== 404) throw failFor(result, BRAND)
    },

    /**
     * Whether Garmin itself, asked with the runner's own access, says they have left us or no longer let us read
     * activities. A push carries no proof of where it came from and no time, so "this runner left" in a push is only
     * a hint: an old one sent again, or one made up by somebody who knows the address, must not end a working link.
     * Both addresses are in Garmin's public OAuth2 PKCE guide. Throws when Garmin gives no clear answer.
     */
    async confirmGone({ tokens }) {
      // Refused outright: the access was taken away. Busy (429) and broken (5xx) are no answer at all.
      const refused = (result) => result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429
      const user = await http.request(`${API}/id`, { headers: auth(tokens), retry: true })
      if (refused(user)) return true
      if (!isOk(user)) throw failFor(user, BRAND)
      const allowed = await http.request(`${API}/permissions`, { headers: auth(tokens), retry: true })
      if (refused(allowed)) return true
      if (!isOk(allowed)) throw failFor(allowed, BRAND)
      return readPermissions(allowed.body.toString('utf8')) === false
    },

    parseWebhook: parseGarminWebhook,
  }
}
