import { createHash } from 'node:crypto'
import { gunzipIfNeeded, parseFit, toRun, MAX_FILE_BYTES } from '../import/index.js'
import {
  nameSaysRun, readActivities, readInlineFile, readLinks, readSleep, runKind,
} from './coros-parse.js'
import { ProviderError } from './errors.js'
import { FORM_HEADERS, failFor, formBody, isOk, openFileJob, parseJson } from './http.js'
import { createMcpClient, isCorosUrl, FILE_TOOLS } from './mcp.js'
import {
  DAY_MS, buildUrl, createPkce, emptyWebhook, expiresWithin, isPublicHttpsUrl, readTokens, refreshFailure,
  resolveUrl, timeBudget,
} from './util.js'

const MCP_URL = 'https://mcp.coros.com/mcp'
const SCOPES = 'openid mcp.tools offline_access'
const BRAND = 'COROS'
// COROS allows 50 files per person in 24 hours. One sync takes at most 40, which leaves a first day room for a
// second look. The caller books the files before a sync and passes what it may use as `maxFiles`.
const MAX_FILES_PER_SYNC = 40
const MAX_FILES_PER_DAY = 50
const SLEEP_BUDGET_MS = 7_500
const RECORDS_PER_QUERY = 20 // the documented default; no maximum is documented
// COROS returns the original id when an app registers again, so doing that now and then costs nothing. If
// COROS ever forgets this app, linking repairs itself instead of failing for everybody.
const CLIENT_ID_MAX_AGE_MS = 30 * DAY_MS

const day = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')
const clientKey = (issuer, redirectUri) => `coros:${issuer}:${redirectUri}`

const trusted = (value) => {
  if (!isCorosUrl(value)) throw new ProviderError('denied', 'COROS sent us to an address we do not trust')
  return value
}

/** Weeks from newest to oldest. The newest leaves endDate out: COROS then uses today in the runner's own time zone. */
export function weekWindows(sinceIso, nowIso) {
  const since = Date.parse(sinceIso) - DAY_MS // a day of slack for time zones
  const windows = []
  let end = Date.parse(nowIso)
  let first = true
  // Compared as dates, because that is all COROS is asked for. Comparing times could skip the oldest date.
  while (first || day(end) >= day(since)) {
    const start = Math.max(end - 6 * DAY_MS, Math.min(since, end))
    windows.push({ startMs: start, endMs: end, args: first ? { startDate: day(start) } : { startDate: day(start), endDate: day(end) } })
    end = start - DAY_MS
    first = false
  }
  return windows
}

/**
 * Counts what one sync asks COROS's tools for, at the moment it asks. `usage` belongs to the caller, who can stop
 * waiting at any time and still has to know: `files` asked for, and whether a tool was `polled`, which is false
 * only when none of the requests got as far as a tool. After `isOver` nothing more is asked.
 */
const createMeter = ({ usage, maxFiles, isOver }) => {
  let polls = 0
  Object.assign(usage, { files: 0, polled: false })
  return {
    ask(tool) {
      if (isOver()) return Object.assign(new ProviderError('temporary', 'Ran out of time'), { outOfTime: true })
      if (FILE_TOOLS.has(tool)) {
        if (usage.files >= maxFiles) return new ProviderError('temporary', 'No files are left for today')
        usage.files += 1
      }
      polls += 1
      usage.polled = true
      return null
    },
    // A file stays counted: COROS may have counted it before it failed.
    missed() {
      polls -= 1
      usage.polled = polls > 0
    },
  }
}

export function createCoros({ http, now }) {
  async function getJson(url) {
    const result = await http.request(trusted(url), { headers: { Accept: 'application/json' }, retry: true })
    if (!isOk(result)) throw failFor(result, BRAND)
    return parseJson(result, BRAND)
  }

  /** 401 -> resource metadata -> authorization server metadata, as in the COROS developer guide. */
  async function discover() {
    const client = createMcpClient({ http, url: MCP_URL })
    const result = await client.open()
    if (result.status !== 401) throw failFor(result, BRAND)
    const hint = (result.headers.get('www-authenticate') ?? '').match(/resource_metadata="?([^",\s]+)"?/i)?.[1]
    const resource = await getJson(hint ?? new URL('/.well-known/oauth-protected-resource/mcp', client.url).toString())
    const issuer = trusted(resource.authorization_servers?.[0])
    const server = await getJson(new URL('/.well-known/oauth-authorization-server', issuer).toString())
    if (server.issuer !== issuer) throw new ProviderError('denied', 'COROS sign-in details do not match')
    if (!server.code_challenge_methods_supported?.includes('S256')) {
      throw new ProviderError('denied', 'COROS sign-in does not support the protection we need')
    }
    return {
      issuer,
      resource: trusted(resource.resource ?? client.url),
      mcpUrl: client.url,
      authorizationEndpoint: trusted(server.authorization_endpoint),
      tokenEndpoint: trusted(server.token_endpoint),
      registrationEndpoint: trusted(server.registration_endpoint),
      revocationEndpoint: server.revocation_endpoint ? trusted(server.revocation_endpoint) : null,
      userinfoEndpoint: server.userinfo_endpoint ? trusted(server.userinfo_endpoint) : null,
    }
  }

  async function getClientId(server, redirectUri, store) {
    const saved = await store.getProviderClient(clientKey(server.issuer, redirectUri))
    if (saved?.clientId && now() - Date.parse(saved.registeredAt) < CLIENT_ID_MAX_AGE_MS) return saved.clientId
    try {
      const clientId = await register(server, redirectUri)
      await store.saveProviderClient(clientKey(server.issuer, redirectUri), {
        clientId, registeredAt: new Date(now()).toISOString(),
      })
      return clientId
    } catch (error) {
      if (saved?.clientId) return saved.clientId
      throw error
    }
  }

  async function register(server, redirectUri) {
    const result = await http.request(server.registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Stride Circle',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPES,
      }),
    })
    if (!isOk(result)) throw failFor(result, BRAND)
    const clientId = parseJson(result, BRAND).client_id
    if (!clientId) throw new ProviderError('temporary', 'COROS did not register this app')
    return clientId
  }

  function readClaims(idToken, { issuer, clientId }) {
    // The token came straight from the token endpoint over TLS, so OpenID Connect allows
    // skipping the signature check (Core 3.1.3.7). Issuer and audience are still checked.
    try {
      const claims = JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8'))
      const audience = [claims.aud].flat()
      const forUs = audience.includes(clientId) && (audience.length === 1 || claims.azp === clientId)
      return claims.iss === issuer && forUs ? claims : null
    } catch {
      return null
    }
  }

  /** `<issuer host>:<subject>`. A subject is only unique at the server that issued it, and COROS runs one per region. */
  async function findUserId(json, tokens, session) {
    const claims = json.id_token ? readClaims(json.id_token, session) : null
    // A token made by another server or for another app is a refusal, not a reason to ask elsewhere.
    if (json.id_token && !claims) throw new ProviderError('denied', 'COROS sign-in details do not match')
    let subject = claims?.sub
    if (!subject && session.userinfoEndpoint) {
      const result = await http.request(trusted(session.userinfoEndpoint), {
        headers: { Authorization: `Bearer ${tokens.accessToken}`, Accept: 'application/json' }, retry: true,
      })
      if (isOk(result)) subject = parseJson(result, BRAND).sub
    }
    // Without a steady id, signing in again would quietly create a second account.
    if (!subject) throw new ProviderError('denied', 'COROS did not say which account this is')
    subject = String(subject)
    // The subject could be an email address. Keep a fingerprint instead of the address.
    const id = subject.includes('@')
      ? createHash('sha256').update(`coros:${subject.toLowerCase()}`).digest('hex').slice(0, 32)
      : subject
    return `${new URL(trusted(session.issuer)).host}:${id}`
  }

  async function downloadFit(link) {
    let url = link
    for (let hop = 0; hop < 4; hop += 1) {
      if (!isPublicHttpsUrl(url)) return null
      // No Authorization header: the link itself is the permission. COROS does not document which hosts it uses,
      // so any public host is allowed, and `publicOnly` checks the address that is really connected to.
      const result = await http.request(url, {
        headers: { Accept: '*/*' }, retry: true, maxBytes: MAX_FILE_BYTES, publicOnly: true,
      })
      if (isOk(result)) return result.body
      // Busy is not the same as missing: the run must be asked for again.
      if (result.status >= 500 || result.status === 429) throw failFor(result, BRAND)
      const location = result.headers.get('location')
      if (result.status < 300 || result.status >= 400 || !location) return null
      url = resolveUrl(location, url)
    }
    return null
  }

  async function getFit(client, { labelId, sportType }, hasFilesLeft) {
    const reply = await client.callTool('queryActivityFitFileDownloadUrls', { labelId, sportType })
    const inline = readInlineFile(reply)
    if (inline) return inline
    const link = readLinks(reply).find(isPublicHttpsUrl)
    if (link) return downloadFit(link)
    if (!hasFilesLeft()) return null
    const direct = await client.callTool('downloadActivityFitFiles', { labelId, sportType })
    const file = readInlineFile(direct)
    if (file) return file
    const other = readLinks(direct).find(isPublicHttpsUrl)
    return other ? downloadFit(other) : null
  }

  /** Lists one window. A full page may be hiding more, so it is split until it is not full or is one day. */
  async function listActivities(client, window) {
    const reply = await client.callTool('querySportRecords', { ...window.args, limit: RECORDS_PER_QUERY })
    const { activities, unreadable } = readActivities(reply)
    if (unreadable) throw new ProviderError('temporary', 'COROS changed its activity list and we could not read it')
    if (activities.length < RECORDS_PER_QUERY) return { activities, full: false }
    const days = Math.round((window.endMs - window.startMs) / DAY_MS)
    if (days < 1) return { activities, full: true }
    const middle = window.startMs + Math.floor(days / 2) * DAY_MS
    const newerStart = middle + DAY_MS
    const newer = await listActivities(client, {
      startMs: newerStart,
      endMs: window.endMs,
      args: { startDate: day(newerStart), ...(window.args.endDate ? { endDate: window.args.endDate } : {}) },
    })
    const older = await listActivities(client, {
      startMs: window.startMs, endMs: middle, args: { startDate: day(window.startMs), endDate: day(middle) },
    })
    return { activities: [...newer.activities, ...older.activities], full: newer.full || older.full }
  }

  const connect = ({ tokens, meta }, meter) =>
    createMcpClient({ http, url: trusted(meta?.mcpUrl ?? MCP_URL), accessToken: tokens.accessToken, meter })

  return {
    id: 'coros',
    name: BRAND,
    sendsHistory: true,
    minSyncIntervalSec: 3600,
    // "Poll at most once an hour" is about the account, so it also holds after a failure and after linking again.
    strictInterval: true,
    filesPerDay: MAX_FILES_PER_DAY,
    filesPerSync: MAX_FILES_PER_SYNC,
    pushOnly: false,

    async startAuth({ redirectUri, state, store }) {
      const server = await discover()
      const clientId = await getClientId(server, redirectUri, store)
      const { verifier, challenge } = createPkce()
      const { issuer, resource, mcpUrl, tokenEndpoint, revocationEndpoint, userinfoEndpoint } = server
      return {
        url: buildUrl(server.authorizationEndpoint, {
          response_type: 'code',
          client_id: clientId,
          redirect_uri: redirectUri,
          scope: SCOPES,
          state,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          resource,
        }),
        secret: JSON.stringify({ verifier, clientId, issuer, resource, mcpUrl, tokenEndpoint, revocationEndpoint, userinfoEndpoint }),
      }
    },

    async finishAuth({ code, redirectUri, secret }) {
      const session = JSON.parse(secret)
      const result = await http.request(trusted(session.tokenEndpoint), {
        method: 'POST',
        headers: FORM_HEADERS,
        body: formBody({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: session.clientId,
          code_verifier: session.verifier,
          resource: session.resource,
        }),
      })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor)
      const json = parseJson(result, BRAND)
      const tokens = readTokens(json, now(), BRAND)
      const providerUserId = await findUserId(json, tokens, session)
      const meta = {
        clientId: session.clientId,
        issuer: session.issuer,
        tokenEndpoint: session.tokenEndpoint,
        revocationEndpoint: session.revocationEndpoint,
        mcpUrl: session.mcpUrl,
      }
      // Ask the general address again with the token: only now does COROS know the account's region.
      try {
        const client = connect({ tokens, meta: { mcpUrl: MCP_URL } })
        // A few seconds at most: a slow answer here must not cost the runner the whole sign-in.
        const opened = await timeBudget(now, now() + 6_000).guard(client.open())
        if (isOk(opened)) meta.mcpUrl = client.url
      } catch (error) {
        if (error.code !== 'temporary') throw error
      }
      return { providerUserId, displayName: null, tokens, meta }
    },

    async refresh({ tokens, meta }) {
      if (!expiresWithin(tokens, now(), DAY_MS)) return null
      if (!tokens.refreshToken) throw new ProviderError('reconnect', 'COROS needs you to connect again')
      // Never retried: the old refresh token may already be used up.
      const result = await http.request(trusted(meta.tokenEndpoint), {
        method: 'POST',
        headers: FORM_HEADERS,
        body: formBody({ grant_type: 'refresh_token', client_id: meta.clientId, refresh_token: tokens.refreshToken }),
      })
      if (!isOk(result)) throw refreshFailure(result, BRAND, failFor)
      return readTokens(parseJson(result, BRAND), now(), BRAND, tokens)
    },

    /**
     * `maxFiles` is how many files this sync may ask for. The answer says how many it did (`filesUsed`, also on an
     * error), and `fileLimit` when that allowance is what stopped it. `usage` holds the same while it works, see
     * createMeter, and nothing more is asked once `signal` is aborted or this has answered.
     */
    async fetchRuns({
      tokens, meta, sinceIso, nowIso, knownIds = [], deadlineAt, utcOffsetMin = null, maxFiles: allowed = MAX_FILES_PER_SYNC,
      usage = {}, signal,
    }) {
      let over = false
      const maxFiles = Math.max(0, Math.min(MAX_FILES_PER_SYNC, allowed))
      const hasFilesLeft = () => usage.files < maxFiles
      const client = connect({ tokens, meta }, createMeter({ usage, maxFiles, isOver: () => over || Boolean(signal?.aborted) }))
      const known = new Set(knownIds)
      const budget = timeBudget(now, deadlineAt)
      const sinceMs = Date.parse(sinceIso)
      const cutShort = (extra = {}) => ({ runs, partial: true, filesUsed: usage.files, ...extra })
      const runs = []
      const handled = new Set()
      const runTypes = new Set()
      const otherTypes = new Set()
      let partial = false
      let failures = 0
      let refused = 0
      let filesRead = 0
      let fileJob = null // counts the file being read against what all syncs may hold in memory, see http.js

      try {
        for (const window of weekWindows(sinceIso, nowIso)) {
          if (budget.spent()) return cutShort()
          const { activities, full } = await budget.guard(listActivities(client, window))
          partial ||= full
          activities.sort((a, b) => (b.startMs ?? 0) - (a.startMs ?? 0))
          for (const activity of activities) {
            const { labelId, sportType, sportName, startMs } = activity
            if (handled.has(labelId) || known.has(labelId)) continue
            handled.add(labelId)
            if (startMs !== null && startMs < sinceMs) continue
            if (nameSaysRun(sportName) === false) continue
            // COROS does not document its sport codes. A code whose file was not a run is skipped
            // for the rest of this sync, so a week of rides costs one file and not seven.
            if (otherTypes.has(sportType) && !runTypes.has(sportType)) continue
            if (!hasFilesLeft()) return cutShort({ fileLimit: true })
            if (budget.spent()) return cutShort()
            let file
            fileJob?.release()
            fileJob = openFileJob()
            try {
              file = await budget.guard(fileJob.run(() => getFit(client, activity, hasFilesLeft)))
              failures = 0
            } catch (error) {
              if (error.code !== 'temporary' || error.outOfTime) throw error
              // COROS answered that this activity has no file. However many of those there are,
              // they must not block the runs behind them.
              if (error.refusedByTool) refused += 1
              else {
                failures += 1
                if (failures >= 3) throw error
                partial = true
              }
            }
            if (!file) continue
            filesRead += 1
            let run
            try {
              const parsed = parseFit(gunzipIfNeeded(file))
              // A file can lack the message that names the sport. Then the name in the list decides.
              const sport = parsed.sport ?? (parsed.sportStated ? null : runKind(sportName))
              if (sport) runTypes.add(sportType)
              else if (parsed.sportStated) otherTypes.add(sportType)
              // A watch that lost its date writes the wrong day into the file. COROS lists the run with a start of its
              // own. More than a day apart is no time zone, so then the listed start is used, unless that one lies
              // in the future. Closer than that, the file's stays: it is the watch's own second.
              const listed = startMs !== null && startMs <= Date.parse(nowIso) + DAY_MS
              const fileIsOff = listed && !(Math.abs(Date.parse(parsed.startAt) - startMs) <= DAY_MS)
              const startAt = fileIsOff ? new Date(startMs).toISOString() : undefined
              run = toRun({
                provider: 'coros', providerRunId: labelId, parsed, known: { sport, startAt }, fallbackOffsetMin: utcOffsetMin,
              })
            } catch {
              continue // one broken file must not stop the rest
            }
            if (run && Date.parse(run.startAt) >= sinceMs) runs.push(run)
          }
        }
      } catch (error) {
        // Keep what we already have. The next sync carries on from there.
        if (!runs.length || error.code === 'reconnect' || error.code === 'denied') throw Object.assign(error, { filesUsed: usage.files })
        // With the wait COROS asked for, so that nobody calls it again before then.
        return cutShort({ retryAfterSec: error.code === 'rate_limited' ? error.retryAfterSec : null })
      } finally {
        over = true
        fileJob?.release()
      }
      // Nothing but refusals looks like a changed tool, so this period is asked for again next time.
      return { runs, partial: partial || (refused >= 3 && filesRead === 0), filesUsed: usage.files }
    },

    async fetchSleep({ tokens, meta, sinceIso, nowIso, deadlineAt }) {
      const client = connect({ tokens, meta })
      // Sleep is a bonus: it gets a few seconds, newest nights first.
      const budget = timeBudget(now, Math.min(deadlineAt ?? Infinity, now() + SLEEP_BUDGET_MS))
      const nights = new Map()
      // From 10:00 UTC on it can already be tomorrow where the runner is, up to 14 hours ahead. `days`
      // then has to reach one day further back to meet the next window.
      const recentDays = Date.parse(nowIso) % DAY_MS > 10 * 3_600_000 ? 8 : 7
      for (const { args } of weekWindows(sinceIso, nowIso)) {
        if (budget.spent()) break
        // Unlike activities, a lone startDate means that single day here. `days` counts back
        // from today in the runner's own time zone.
        try {
          const reply = await budget.guard(client.callTool('querySleepOverview', args.endDate ? args : { days: recentDays }))
          for (const night of readSleep(reply)) nights.set(night.date, night)
        } catch (error) {
          if (!nights.size) throw error
          break
        }
      }
      const firstDay = sinceIso.slice(0, 10)
      return [...nights.values()].filter((night) => night.date >= firstDay).sort((a, b) => a.date.localeCompare(b.date))
    },

    async revoke({ tokens, meta }) {
      if (!meta?.revocationEndpoint) return
      const result = await http.request(trusted(meta.revocationEndpoint), {
        method: 'POST',
        headers: FORM_HEADERS,
        body: formBody({
          token: tokens.refreshToken ?? tokens.accessToken,
          token_type_hint: tokens.refreshToken ? 'refresh_token' : 'access_token',
          client_id: meta.clientId,
        }),
      })
      // 400 means the token was dead already, which is what we wanted. 401 can also mean COROS no longer knows this
      // app, and then the token may still work: that is not a confirmation, so the runner is told to check.
      if (!isOk(result) && result.status !== 400) throw failFor(result, BRAND)
    },

    parseWebhook: emptyWebhook,
  }
}
