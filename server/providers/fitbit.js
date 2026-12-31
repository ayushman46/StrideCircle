import { MAX_FILE_BYTES, MAX_SPEED, cleanPoints, gunzipIfNeeded, parseTcx, toRun, usableTrack } from '../import/index.js'
import { ProviderError } from './errors.js'
import { FORM_HEADERS, failFor, formBody, isOk, parseJson, withFileMemory } from './http.js'
import {
  DAY_MS, buildUrl, createPkce, emptyWebhook, expiresWithin, readTokens, refreshFailure, timeBudget, toNumber,
} from './util.js'

const API = 'https://health.googleapis.com/v4'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const BRAND = 'Fitbit'
const SCOPE = 'https://www.googleapis.com/auth/googlehealth'
const ACTIVITY = `${SCOPE}.activity_and_fitness.readonly`
const SLEEP = `${SCOPE}.sleep.readonly`
// The TCX export refuses to answer without this one. It is what gives real pauses, best efforts and
// a rough position for weather. A runner can leave it unticked and everything else still works.
// Average heart rate is part of the exercise itself, so the health-metrics scope is not needed.
const LOCATION = `${SCOPE}.location.readonly`
const PAGE_SIZE = 25 // the documented maximum for exercise and sleep
const MAX_PAGES = 40

const SPORTS = {
  RUNNING: 'run',
  TRACK_RUN: 'run',
  ULTRA_RUNNING: 'run',
  STROLLER_RUN: 'run',
  TRAIL_RUN: 'trail',
  SKYRUNNING: 'trail',
  TREADMILL: 'treadmill',
  INCLINE_RUN: 'treadmill',
}

const hasScope = (tokens, scope) => (tokens.scope ?? '').split(/\s+/).includes(scope)
const seconds = (duration) => toNumber(String(duration ?? '').replace(/s$/, ''))
/** A heart rate a living runner can have, or null. */
const heartRate = (value) => (toNumber(value) >= 30 && toNumber(value) <= 240 ? toNumber(value) : null)
/** Moving time, or null when it is no time at all or too short for the distance: -5 s, or 1 km in 20 s. */
const activeSeconds = (duration, metres) => {
  const active = seconds(duration)
  return active > 0 && metres / active <= MAX_SPEED ? active : null
}
const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : [])
const ms = (value) => {
  const time = Date.parse(value ?? '')
  return Number.isFinite(time) ? time : null
}

/** Explicit pauses in seconds from the start, or null when there are no pause or resume events to go on. */
function pausesFrom(exercise, startMs, endMs) {
  const events = list(exercise.exerciseEvents)
    .map((event) => ({ at: ms(event.eventTime), type: String(event.exerciseEventType) }))
    .filter((event) => event.at !== null)
    .sort((a, b) => a.at - b.at)
  const pauses = []
  let since = null
  for (const { at, type } of events) {
    if (/^(AUTO_)?PAUSE$/.test(type)) since ??= at
    else if (/^(AUTO_)?RESUME$/.test(type) && since !== null) {
      pauses.push({ startSec: Math.max(0, (since - startMs) / 1000), endSec: (Math.min(at, endMs) - startMs) / 1000 })
      since = null
    } else if (type === 'STOP' && since !== null) {
      since = Math.min(since, at)
    }
  }
  if (since !== null && since < endMs) pauses.push({ startSec: (since - startMs) / 1000, endSec: (endMs - startMs) / 1000 })
  const valid = pauses.filter((pause) => pause.endSec > pause.startSec)
  const active = seconds(exercise.activeDuration)
  const shown = valid.reduce((sum, pause) => sum + pause.endSec - pause.startSec, 0)
  const missing = active === null ? null : (endMs - startMs) / 1000 - active - shown
  // No events is only "no pauses" when the two clocks agree.
  if (!valid.length) return missing !== null && missing < 10 ? [] : null
  return missing !== null && missing >= 10 ? null : valid
}

const pausedIn = (pauses, from, to) => pauses.reduce(
  (sum, pause) => sum + Math.max(0, Math.min(pause.endSec, to) - Math.max(pause.startSec, from)), 0)

/** Uses the brand's own split boundaries as track points. Between them pace is assumed even. */
function fromSplits(exercise, startMs, endMs, pauses) {
  const parts = list(exercise.splits)
    .map((split) => ({
      from: ms(split.startTime),
      to: ms(split.endTime),
      active: activeSeconds(split.activeDuration, (toNumber(split.metricsSummary?.distanceMillimeters) ?? 0) / 1000),
      metres: (toNumber(split.metricsSummary?.distanceMillimeters) ?? 0) / 1000,
      hr: heartRate(split.metricsSummary?.averageHeartRateBeatsPerMinute),
    }))
    .filter((split) => split.from !== null && split.to > split.from && split.metres > 0)
    .sort((a, b) => a.from - b.from)
  if (!parts.length) return null
  let d = 0
  const raw = [{ t: 0, d: 0 }]
  for (const part of parts) {
    d += part.metres
    raw.push({ t: (part.to - startMs) / 1000, d })
  }
  const total = (toNumber(exercise.metricsSummary?.distanceMillimeters) ?? 0) / 1000
  const endSec = (endMs - startMs) / 1000
  if (total > d && endSec > raw.at(-1).t) raw.push({ t: endSec, d: total })
  const track = usableTrack(cleanPoints(raw), pauses)
  if (!track) return null

  // Splits are kilometres or miles. Mile splits say nothing exact about kilometres, so none are kept.
  const full = parts.filter((part) => Math.abs(part.metres - 1000) <= 20)
  const kilometres = full.length && full.every((part, i) => part === parts[i]) && parts.length - full.length <= 1
  const splits = !kilometres ? [] : full.map((part, i) => {
    const elapsed = (part.to - part.from) / 1000
    const paused = part.active !== null
      ? Math.max(0, elapsed - part.active)
      : pauses && pausedIn(pauses, (part.from - startMs) / 1000, (part.to - startMs) / 1000)
    return { km: i + 1, sec: Math.round(elapsed - (paused ?? 0)), pausedSec: paused === null ? null : Math.round(paused), avgHr: part.hr }
  })
  return { track, splits }
}

export function createFitbit({ http, env, now }) {
  const keys = () => {
    const id = env.GOOGLE_HEALTH_CLIENT_ID
    const secret = env.GOOGLE_HEALTH_CLIENT_SECRET
    if (!id || !secret) throw new ProviderError('denied', 'Fitbit is not set up yet')
    return { client_id: id, client_secret: secret }
  }
  const read = (path, tokens, options = {}) => http.request(`${API}${path}`, {
    headers: { Authorization: `Bearer ${tokens.accessToken}`, Accept: options.accept ?? 'application/json' },
    retry: true,
    maxBytes: options.maxBytes ?? 20 * 1024 * 1024,
  })

  const reasonOf = (result) => {
    try {
      return JSON.parse(result.body.toString('utf8')).error?.details?.find((detail) => detail.reason)?.reason ?? null
    } catch {
      return null
    }
  }

  function fail(result) {
    const reason = reasonOf(result)
    if (reason === 'ACCOUNT_NOT_LINKED') {
      return new ProviderError('denied', 'This Google account has no Fitbit or Google Health data. Sign in with the one your watch uses')
    }
    if (reason === 'MISSING_OAUTH_SCOPE') return new ProviderError('reconnect', 'Fitbit needs your permission to read activities')
    return failFor(result, BRAND)
  }

  const token = (fields) => http.request(TOKEN_URL, {
    method: 'POST', headers: FORM_HEADERS, body: formBody({ ...keys(), ...fields }),
  })

  /**
   * `reconcile` and not `list`: with a watch and Health Connect both in use, `list` returns the same run or
   * night once for each source. Google's workout and sleep guides both say to read this endpoint.
   */
  async function* pages(type, filter, tokens) {
    let pageToken = ''
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = new URLSearchParams({ pageSize: String(PAGE_SIZE), filter })
      if (pageToken) query.set('pageToken', pageToken)
      const result = await read(`/users/me/dataTypes/${type}/dataPoints:reconcile?${query}`, tokens)
      if (!isOk(result)) throw fail(result)
      const json = parseJson(result, BRAND)
      yield list(json.dataPoints)
      pageToken = json.nextPageToken
      if (!pageToken) return
    }
  }

  async function readTcx(id, tokens) {
    try {
      // Fetched and read in one go, so the file counts as in memory only for that long.
      return await withFileMemory(async () => {
        const result = await read(`/users/me/dataTypes/exercise/dataPoints/${encodeURIComponent(id)}:exportExerciseTcx?alt=media&partialData=true`,
          tokens, { accept: '*/*', maxBytes: MAX_FILE_BYTES })
        if (result.status === 401 || result.status === 429) throw failFor(result, BRAND)
        return isOk(result) ? parseTcx(gunzipIfNeeded(result.body).toString('utf8')) : null
      })
    } catch (error) {
      if (error.code === 'reconnect' || error.code === 'rate_limited') throw error
      return null // splits still give an answer
    }
  }

  async function buildRun({ id, exercise, sport }, tokens, fallbackOffsetMin) {
    const startMs = ms(exercise.interval.startTime)
    const endMs = ms(exercise.interval.endTime)
    if (startMs === null || endMs === null || endMs <= startMs) return null
    const offset = seconds(exercise.interval.startUtcOffset)
    const known = {
      sport,
      startAt: new Date(startMs).toISOString(),
      utcOffsetMin: offset === null ? undefined : Math.round(offset / 60),
    }
    const metrics = exercise.metricsSummary ?? {}
    const active = activeSeconds(exercise.activeDuration, (toNumber(metrics.distanceMillimeters) ?? 0) / 1000)
    const summary = {
      distanceM: (toNumber(metrics.distanceMillimeters) ?? 0) / 1000,
      elapsedSec: (endMs - startMs) / 1000,
      timerSec: active,
      elevationGainM: metrics.elevationGainMillimeters == null ? null : toNumber(metrics.elevationGainMillimeters) / 1000,
      avgHr: toNumber(metrics.averageHeartRateBeatsPerMinute),
      maxHr: null,
    }
    const common = { provider: 'fitbit', providerRunId: id, known, fallbackOffsetMin }

    if (hasScope(tokens, LOCATION)) {
      const parsed = await readTcx(id, tokens)
      if (parsed?.track) {
        // The file has no pause marks. The exercise has, measured from the exercise start.
        const shift = (Date.parse(parsed.startAt) - startMs) / 1000
        const pauses = pausesFrom(exercise, startMs, endMs)
          ?.map((pause) => ({ startSec: Math.max(0, pause.startSec - shift), endSec: pause.endSec - shift }))
          .filter((pause) => pause.endSec > pause.startSec) ?? null
        const run = toRun({
          ...common,
          known: { ...known, startAt: parsed.startAt },
          parsed: { ...parsed, track: { ...parsed.track, pauses }, summary: { ...summary, startLat: parsed.summary.startLat, startLon: parsed.summary.startLon } },
        })
        if (run) return run
      }
    }

    const pauses = pausesFrom(exercise, startMs, endMs)
    const built = fromSplits(exercise, startMs, endMs, pauses)
    const run = built && toRun({ ...common, parsed: { track: built.track, summary }, detail: 'splits' })
    if (!run) return toRun({ ...common, parsed: { track: null, summary } })
    // Kilometres the run is too short to hold were never kilometres. Nor can they add up to more time than the run moved:
    // without their own moving time they are by the clock.
    const fitting = (splits, timerSec) => (splits.length * 980 <= run.distanceM &&
      splits.reduce((sum, split) => sum + split.sec, 0) <= timerSec + splits.length ? splits : [])
    if (pauses) return { ...run, splits: fitting(built.splits, run.timerSec) }
    // There was a pause somewhere, or we cannot tell. Then no effort can be called nonstop.
    // The splits can end before the exercise does, and can add up to less than its total. The moving time has to
    // fit what the splits show.
    const rounded = active === null ? 0 : Math.round(Math.min(active, run.elapsedSec))
    const moving = rounded > 0 && run.distanceM / rounded <= MAX_SPEED ? rounded : null
    const timerSec = moving ?? run.elapsedSec
    return {
      ...run,
      timerSec,
      pausedSec: moving ? run.elapsedSec - timerSec : null,
      pauseCount: null,
      efforts: [],
      splits: fitting(built.splits, timerSec),
    }
  }

  return {
    id: 'fitbit',
    name: BRAND,
    sendsHistory: true,
    minSyncIntervalSec: 900,
    pushOnly: false,

    async startAuth({ redirectUri, state }) {
      const { client_id } = keys()
      const { verifier, challenge } = createPkce()
      return {
        url: buildUrl('https://accounts.google.com/o/oauth2/v2/auth', {
          response_type: 'code',
          client_id,
          redirect_uri: redirectUri,
          scope: [ACTIVITY, SLEEP, LOCATION].join(' '),
          state,
          access_type: 'offline',
          prompt: 'consent',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        }),
        secret: verifier,
      }
    },

    async finishAuth({ code, redirectUri, secret }) {
      const result = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: secret })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor, { ownSecret: true })
      const tokens = readTokens(parseJson(result, BRAND), now(), BRAND)
      if (!hasScope(tokens, ACTIVITY)) {
        throw new ProviderError('denied', 'We need permission to read your activities. Connect again and leave that box ticked')
      }
      const identity = await read('/users/me/identity', tokens)
      if (!isOk(identity)) throw fail(identity)
      const { healthUserId } = parseJson(identity, BRAND)
      if (!healthUserId) throw new ProviderError('temporary', 'Fitbit did not say which account this is')
      return {
        providerUserId: String(healthUserId),
        displayName: null,
        tokens,
        meta: { sleep: hasScope(tokens, SLEEP), location: hasScope(tokens, LOCATION) },
      }
    },

    async refresh({ tokens }) {
      if (!expiresWithin(tokens, now(), 5 * 60_000)) return null
      if (!tokens.refreshToken) throw new ProviderError('reconnect', 'Fitbit needs you to connect again')
      const result = await token({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor, { ownSecret: true })
      return readTokens(parseJson(result, BRAND), now(), BRAND, tokens)
    },

    async fetchRuns({ tokens, sinceIso, nowIso, knownIds = [], deadlineAt, utcOffsetMin = null }) {
      const known = new Set(knownIds)
      const budget = timeBudget(now, deadlineAt)
      const sinceMs = Date.parse(sinceIso)
      const nowMs = Date.parse(nowIso)
      // The filter works in the runner's local time, so ask for a day more and trim by real time below.
      const civil = new Date(sinceMs - DAY_MS).toISOString().slice(0, 19)
      const found = []
      const collect = async () => {
        for await (const points of pages('exercise', `exercise.interval.civil_start_time >= "${civil}"`, tokens)) {
          for (const { dataPointName, name, exercise } of points) {
            const id = String(dataPointName ?? name ?? '').split('/').at(-1)
            const sport = SPORTS[exercise?.exerciseType]
            const startMs = ms(exercise?.interval?.startTime)
            if (!id || !sport || startMs === null || startMs < sinceMs || startMs > nowMs || known.has(id)) continue
            found.push({ id, exercise, sport, startMs })
          }
        }
      }
      await budget.guard(collect())
      found.sort((a, b) => b.startMs - a.startMs)

      const runs = []
      for (const item of found) {
        if (budget.spent()) return { runs, partial: true }
        try {
          const run = await budget.guard(buildRun(item, tokens, utcOffsetMin))
          if (run) runs.push(run)
        } catch (error) {
          if (error.code === 'reconnect') throw error
          if (error.code !== 'rate_limited' && !error.outOfTime) continue
          if (!runs.length) throw error
          // With the wait the brand asked for, so that nobody calls it again before then.
          return { runs, partial: true, retryAfterSec: error.code === 'rate_limited' ? error.retryAfterSec : null }
        }
      }
      return { runs, partial: false }
    },

    async fetchSleep({ tokens, sinceIso }) {
      if (!hasScope(tokens, SLEEP)) return []
      const nights = new Map()
      for await (const points of pages('sleep', `sleep.interval.civil_end_time >= "${sinceIso.slice(0, 10)}"`, tokens)) {
        for (const { sleep } of points) {
          const minutes = toNumber(sleep?.summary?.minutesAsleep)
          const endMs = ms(sleep?.interval?.endTime)
          if (!(minutes > 0) || endMs === null || sleep.metadata?.nap) continue
          const date = new Date(endMs + (seconds(sleep.interval.endUtcOffset) ?? 0) * 1000).toISOString().slice(0, 10)
          const main = Boolean(sleep.metadata?.mainSleep ?? sleep.metadata?.main)
          const held = nights.get(date)
          if (!held || (main && !held.main) || (main === held.main && minutes > held.minutes)) nights.set(date, { date, minutes, main })
        }
      }
      return [...nights.values()].map(({ date, minutes }) => ({ date, minutes }))
    },

    async revoke({ tokens }) {
      const result = await http.request('https://oauth2.googleapis.com/revoke', {
        method: 'POST', headers: FORM_HEADERS, body: formBody({ token: tokens.refreshToken ?? tokens.accessToken }),
      })
      // 400 means the token is already dead, which is what we wanted.
      if (!isOk(result) && result.status !== 400) throw failFor(result, BRAND)
    },

    parseWebhook: emptyWebhook,
  }
}
