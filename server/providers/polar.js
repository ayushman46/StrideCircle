import {
  MAX_FILE_BYTES, cleanPoints, gunzipIfNeeded, parseFit, parseTcx, toRun, usableTrack,
} from '../import/index.js'
import { ProviderError } from './errors.js'
import { FORM_HEADERS, failFor, formBody, isOk, parseJson, withFileMemory } from './http.js'
import { buildUrl, emptyWebhook, readTokens, refreshFailure, timeBudget, toNumber } from './util.js'

const API = 'https://www.polaraccesslink.com/v3'
const BRAND = 'Polar'

// Every running sport in the AccessLink "Detailed sport info values" list, except water running.
const SPORTS = {
  RUNNING: 'run',
  JOGGING: 'run',
  ROAD_RUNNING: 'run',
  TRACK_AND_FIELD_RUNNING: 'run',
  ULTRARUNNING_RUNNING: 'run',
  DUATHLON_RUNNING: 'run',
  TRIATHLON_RUNNING: 'run',
  TRAIL_RUNNING: 'trail',
  CROSS_COUNTRY_RUNNING: 'trail',
  OBSTACLE_COURSE_RACING: 'run', // Polar's own FIT files call it running, sub-sport obstacle
  OFFROADDUATHLON_RUNNING: 'trail',
  OFFROADTRIATHLON_RUNNING: 'trail',
  TREADMILL_RUNNING: 'treadmill',
}

const SAMPLE = { heartRate: 0, speed: 1, altitude: 3, distance: 10 }

export function polarSport(exercise) {
  const detailed = exercise.detailed_sport_info ?? exercise['detailed-sport-info']
  return detailed ? SPORTS[detailed] ?? null : exercise.sport === 'RUNNING' ? 'run' : null
}

export function isoDurationSec(text) {
  const match = /^P(?:(\d+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/.exec(text ?? '')
  if (!match) return null
  const [days, hours, minutes, rest] = match.slice(1).map((part) => Number(part ?? 0))
  const seconds = days * 86_400 + hours * 3600 + minutes * 60 + rest
  return seconds > 0 ? seconds : null
}

/** start_time is the runner's local time without an offset. The offset is in minutes. */
function startOf(exercise, fallbackOffsetMin) {
  // An offset that is no time zone is left out. It once made a date that cannot be written, which ended the whole sync.
  const offset = [toNumber(exercise.start_time_utc_offset), fallbackOffsetMin].find((min) => Number.isFinite(min) && Math.abs(min) <= 14 * 60) ?? 0
  const local = Date.parse(`${String(exercise.start_time).replace(/Z$/, '')}Z`)
  return Number.isFinite(local) ? { startAt: new Date(local - offset * 60_000).toISOString(), utcOffsetMin: offset } : null
}

function trackFromSamples(samples) {
  const read = (type) => {
    const sample = (samples ?? []).find((item) => toNumber(item['sample-type'] ?? item.sample_type) === type)
    const rate = toNumber(sample?.['recording-rate'] ?? sample?.recording_rate)
    if (!sample || !(rate > 0) || typeof sample.data !== 'string') return null
    return { rate, values: sample.data.split(',').map((value) => toNumber(value.trim() === 'null' ? null : value)) }
  }
  const at = (series, sec) => (series ? series.values[Math.round(sec / series.rate)] ?? null : null)
  const heartRate = read(SAMPLE.heartRate)
  const altitude = read(SAMPLE.altitude)
  let distance = read(SAMPLE.distance)
  const speed = read(SAMPLE.speed)
  if (!distance && speed) {
    let metres = 0
    distance = {
      rate: speed.rate,
      values: speed.values.map((kmh, i) => (metres += i === 0 ? 0 : ((kmh ?? 0) / 3.6) * speed.rate)),
    }
  }
  if (!distance) return null
  return usableTrack(cleanPoints(distance.values.map((d, i) => {
    const t = i * distance.rate
    return { t, d, alt: at(altitude, t), hr: at(heartRate, t) }
    // The samples are the watch's own clock. Time spent standing is on it, so none of it may be hidden.
  })), [])
}

/** Polar samples have no clock of their own, so they cannot show whether the watch was paused. */
function withoutPauses(run) {
  if (!run) return null
  return {
    ...run,
    pausedSec: null,
    pauseCount: null,
    efforts: run.efforts.map((effort) => ({ ...effort, nonstopSec: null, watchPausedSec: null })),
    splits: run.splits.map((split) => ({ ...split, pausedSec: null })),
  }
}

export function createPolar({ http, env, now }) {
  const keys = () => {
    if (!env.POLAR_CLIENT_ID || !env.POLAR_CLIENT_SECRET) throw new ProviderError('denied', 'Polar is not set up yet')
    return { id: env.POLAR_CLIENT_ID, secret: env.POLAR_CLIENT_SECRET }
  }
  const read = (path, tokens, options = {}) => http.request(`${API}${path}`, {
    headers: { Authorization: `Bearer ${tokens.accessToken}`, Accept: 'application/json', ...options.headers },
    retry: true,
    maxBytes: options.maxBytes,
  })

  /**
   * FIT first because it can hold timer events, then TCX. `parsed` is null when neither is available, and
   * `later` is true when that is only because Polar was not answering.
   */
  async function readFile(exercise, tokens) {
    const id = encodeURIComponent(exercise.id)
    const kinds = [
      ['fit', '*/*', (bytes) => parseFit(gunzipIfNeeded(bytes))],
      ['tcx', 'application/vnd.garmin.tcx+xml', (bytes) => parseTcx(gunzipIfNeeded(bytes).toString('utf8'))],
    ]
    let later = false
    for (const [kind, accept, parse] of kinds) {
      try {
        // Fetched and read in one go, so the file counts as in memory only for that long.
        const { result, parsed } = await withFileMemory(async () => {
          const reply = await read(`/exercises/${id}/${kind}`, tokens, { maxBytes: MAX_FILE_BYTES, headers: { Accept: accept } })
          return { result: { status: reply.status, headers: reply.headers }, parsed: isOk(reply) ? parse(reply.body) : null }
        })
        if (result.status === 401 || result.status === 429) throw failFor(result, BRAND)
        if (result.status >= 500) later = true
        if (!isOk(result)) continue
        if (parsed.track) return { parsed, later: false }
      } catch (error) {
        if (error.code === 'reconnect' || error.code === 'rate_limited') throw error
        if (error.code === 'temporary') later = true
      }
    }
    return { parsed: null, later }
  }

  return {
    id: 'polar',
    name: BRAND,
    sendsHistory: false,
    minSyncIntervalSec: 900,
    pushOnly: false,

    async startAuth({ redirectUri, state }) {
      const { id } = keys()
      return {
        url: buildUrl('https://flow.polar.com/oauth2/authorization', {
          response_type: 'code', client_id: id, redirect_uri: redirectUri, scope: 'accesslink.read_all', state,
        }),
        secret: null, // Polar documents no PKCE. The client secret protects the exchange.
      }
    },

    async finishAuth({ code, redirectUri }) {
      const { id, secret } = keys()
      const result = await http.request('https://polarremote.com/v2/oauth2/token', {
        method: 'POST',
        headers: {
          ...FORM_HEADERS,
          Accept: 'application/json;charset=UTF-8',
          Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        },
        body: formBody({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor, { ownSecret: true })
      const json = parseJson(result, BRAND)
      if (!json.x_user_id) throw new ProviderError('temporary', 'Polar did not say which account this is')
      const providerUserId = String(json.x_user_id)
      // Polar says these tokens do not expire unless revoked, and there is no refresh token.
      const tokens = { ...readTokens(json, now(), BRAND), expiresAt: null }
      const registered = await http.request(`${API}/users`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json',
        },
        body: JSON.stringify({ 'member-id': `stride-circle-${providerUserId}` }),
      })
      if (registered.status === 403) {
        throw new ProviderError('denied', 'Polar needs you to accept its data consents in Polar Flow first')
      }
      // 409 means this runner is already registered with us.
      if (!isOk(registered) && registered.status !== 409) throw failFor(registered, BRAND)
      const firstName = registered.status === 200 ? parseJson(registered, BRAND)['first-name'] : null
      return { providerUserId, displayName: firstName || null, tokens, meta: { polarUserId: providerUserId } }
    },

    async refresh() {
      return null
    },

    async fetchRuns({ tokens, sinceIso, nowIso, knownIds = [], deadlineAt, utcOffsetMin = null }) {
      const known = new Set(knownIds)
      const budget = timeBudget(now, deadlineAt)
      const result = await budget.guard(
        read('/exercises?samples=true&zones=false&route=false', tokens, { maxBytes: 30 * 1024 * 1024 }),
      )
      if (result.status === 204) return { runs: [], partial: false }
      if (!isOk(result)) throw failFor(result, BRAND)
      const listed = parseJson(result, BRAND)
      const since = new Date(sinceIso).toISOString()
      // A watch that was offline for days uploads old runs. Those count by when they reached Polar.
      const isNew = (exercise, start) => start.startAt >= since || Date.parse(exercise.upload_time) >= Date.parse(since)
      const exercises = (Array.isArray(listed) ? listed : [])
        .map((exercise) => ({ exercise, sport: exercise?.id ? polarSport(exercise) : null, start: startOf(exercise ?? {}, utcOffsetMin) }))
        .filter(({ exercise, sport, start }) => sport && start && !known.has(String(exercise.id)) &&
          isNew(exercise, start) && start.startAt <= new Date(nowIso).toISOString())
        .sort((a, b) => b.start.startAt.localeCompare(a.start.startAt))

      const runs = []
      for (const { exercise, sport, start } of exercises) {
        if (budget.spent()) return { runs, partial: true }
        const common = { provider: 'polar', providerRunId: exercise.id, known: { ...start, sport } }
        const summary = {
          distanceM: toNumber(exercise.distance),
          elapsedSec: null,
          timerSec: isoDurationSec(exercise.duration),
          avgHr: toNumber(exercise.heart_rate?.average),
          maxHr: toNumber(exercise.heart_rate?.maximum),
        }
        try {
          const { parsed, later } = await budget.guard(readFile(exercise, tokens))
          const run = parsed
            ? toRun({ ...common, parsed })
            // 'splits' leaves room for the file, which knows about pauses, to replace this copy later.
            : withoutPauses(toRun({
              ...common, parsed: { track: trackFromSamples(exercise.samples), summary }, detail: later ? 'splits' : 'samples',
            }))
          if (run) runs.push(run)
        } catch (error) {
          if (error.code === 'reconnect') throw error
          if (error.code !== 'rate_limited' && !error.outOfTime) continue
          if (!runs.length) throw error
          // With the wait Polar asked for, so that nobody calls it again before then.
          return { runs, partial: true, retryAfterSec: error.code === 'rate_limited' ? error.retryAfterSec : null }
        }
      }
      return { runs, partial: false }
    },

    async fetchSleep({ tokens, sinceIso }) {
      const result = await read('/users/sleep', tokens)
      if (result.status === 204 || result.status === 404) return []
      if (!isOk(result)) throw failFor(result, BRAND)
      const seconds = (night) => ['light_sleep', 'deep_sleep', 'rem_sleep', 'unrecognized_sleep_stage']
        .reduce((sum, field) => sum + (toNumber(night[field]) ?? 0), 0)
      return (parseJson(result, BRAND).nights ?? [])
        .map((night) => ({
          // The end time carries the runner's own offset, so its date is the local wake-up date.
          date: String(night.sleep_end_time ?? night.date ?? '').slice(0, 10),
          minutes: Math.round(seconds(night) / 60),
        }))
        .filter((night) => /^\d{4}-\d\d-\d\d$/.test(night.date) && night.minutes > 0 && night.date >= sinceIso.slice(0, 10))
    },

    /** De-registering the user also cancels the access token. */
    async revoke({ tokens, meta }) {
      const result = await http.request(`${API}/users/${encodeURIComponent(meta.polarUserId)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${tokens.accessToken}` },
      })
      if (!isOk(result) && result.status !== 401 && result.status !== 404) throw failFor(result, BRAND)
    },

    parseWebhook: emptyWebhook,
  }
}
