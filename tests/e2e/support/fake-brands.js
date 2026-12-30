import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { fitFile } from './runner.js'

/** Hosts the browser itself opens. Everything else a brand has is only called by our server. */
export const SIGN_IN_HOSTS = ['mcp.coros.com', 'mcpeu.coros.com', 'flow.polar.com']

const COROS_GENERAL = 'mcp.coros.com'
const COROS = 'mcpeu.coros.com' // the general address sends this runner to the European one
const COROS_FILES = 'files.coros-cdn.com'
const FILES_A_DAY = 50
const ALLOWED_TOOLS = ['querySportRecords', 'queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles', 'querySleepOverview']

const token = () => randomBytes(18).toString('base64url')
const compact = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')
const json = (body, status = 200, headers = {}) =>
  ({ status, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const empty = (status, headers = {}) => ({ status, headers, body: '' })
const redirect = (location, status = 302) => empty(status, { Location: location })
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** The brand's own sign-in page. The answer is posted and then redirected, as real OAuth servers do. */
const signInPage = (brand, query, error = '') => ({
  status: error ? 400 : 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
  body: `<!doctype html><html lang="en"><title>${brand} sign-in</title><h1>Fake ${brand}</h1>${error
    ? `<p>${escape(error)}</p>`
    : `<p>Stride Circle asks to read your data.</p><form method="post">${[...query].map(([name, value]) =>
      `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`).join('')}
      <button name="answer" value="yes">Allow</button> <button name="answer" value="no">Cancel</button></form>`}</html>`,
})

const answered = (form, code) => {
  const back = new URL(form.get('redirect_uri'))
  if (form.get('answer') === 'yes') back.searchParams.set('code', code)
  else back.searchParams.set('error', 'access_denied')
  back.searchParams.set('state', form.get('state'))
  return redirect(back.toString())
}

/**
 * Stand-ins for COROS, Polar, Open-Meteo and Groq, following each brand's published documents.
 * They are strict on purpose: a wrong PKCE verifier, a reused code or an old refresh token is refused.
 */
export function createFakeBrands() {
  let state

  const reset = () => {
    state = {
      now: () => Date.now(),
      unexpected: [],
      /** Set by a test to break one kind of call: return true and the brand answers 503. */
      breaks: () => false,
      calls: [],
      weatherCalls: [],
      aiCalls: [],
      aiReply: (facts) => facts.headline ?? '',
      coros: {
        account: 'runner-one', activities: new Map(), sleep: [], tokenLifetimeSec: 2_592_000, refuseRefresh: false,
        clients: new Map(), codes: new Map(), access: new Map(), refresh: new Map(), sessions: new Set(),
        files: 0, tools: [], revoked: [],
      },
      polar: {
        account: 10579, firstName: 'Robin', client: { id: 'polar-test-client', secret: 'polar-test-secret' },
        exercises: new Map(), codes: new Map(), access: new Map(), members: new Map(), removed: [],
      },
    }
  }
  reset()

  // ---- COROS ----

  const corosMetadata = (path) => {
    const base = `https://${COROS}`
    if (path === '/.well-known/oauth-protected-resource/mcp') {
      return json({
        resource: base, authorization_servers: [base], scopes_supported: ['openid', 'mcp.tools', 'offline_access'],
        bearer_methods_supported: ['header'],
      })
    }
    if (path !== '/.well-known/oauth-authorization-server') return null
    return json({
      issuer: base,
      authorization_endpoint: `${base}/oauth2/authorize`,
      token_endpoint: `${base}/oauth2/token`,
      revocation_endpoint: `${base}/oauth2/revoke`,
      registration_endpoint: `${base}/connect/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
    })
  }

  const corosTokens = (account, extra = {}) => {
    const access = token()
    const refresh = token()
    state.coros.access.set(access, account)
    state.coros.refresh.set(refresh, account)
    return json({
      access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: state.coros.tokenLifetimeSec,
      scope: 'openid mcp.tools offline_access', ...extra,
    })
  }

  const corosAuthorize = ({ method, query, form }) => {
    const asked = method === 'POST' ? form : query
    const client = state.coros.clients.get(asked.get('client_id'))
    const problem = !client ? 'unknown client'
      : !client.redirect_uris.includes(asked.get('redirect_uri')) ? 'unknown redirect address'
        : asked.get('code_challenge_method') !== 'S256' || !asked.get('code_challenge') ? 'PKCE is required'
          : asked.get('response_type') !== 'code' || !asked.get('state') ? 'bad request' : ''
    if (method === 'GET' || problem) return signInPage('COROS', query, problem)
    const code = token()
    state.coros.codes.set(code, {
      account: state.coros.account, clientId: asked.get('client_id'), redirectUri: asked.get('redirect_uri'),
      challenge: asked.get('code_challenge'),
    })
    return answered(asked, code)
  }

  const corosToken = ({ form }) => {
    const refused = json({ error: 'invalid_grant' }, 400)
    if (form.get('grant_type') === 'refresh_token') {
      const account = state.coros.refresh.get(form.get('refresh_token'))
      if (!account || state.coros.refuseRefresh || !state.coros.clients.has(form.get('client_id'))) return refused
      state.coros.refresh.delete(form.get('refresh_token')) // each refresh token works once
      return corosTokens(account)
    }
    const pending = state.coros.codes.get(form.get('code'))
    state.coros.codes.delete(form.get('code'))
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (!pending || pending.clientId !== form.get('client_id') || pending.redirectUri !== form.get('redirect_uri') ||
      pending.challenge !== challenge) return refused
    const claims = { iss: `https://${COROS}`, aud: pending.clientId, sub: pending.account }
    return corosTokens(pending.account, { id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig` })
  }

  const content = (text) => ({ content: [{ type: 'text', text }] })
  const clock = (sec) => new Date(sec * 1000).toISOString().slice(11, 19)

  const corosTools = {
    querySportRecords(account, { startDate, endDate, limit = 20 }) {
      const to = endDate ?? compact(state.now() + 14 * 3_600_000)
      const from = startDate ?? to
      const found = (state.coros.activities.get(account) ?? [])
        .filter(({ startAt }) => compact(Date.parse(startAt)) >= from && compact(Date.parse(startAt)) <= to)
        .sort((a, b) => b.startAt.localeCompare(a.startAt)).slice(0, limit)
      return content(`Sport Records — ${from} to ${to} (${found.length} records)\n\n${found.map((item, i) => {
        const start = Date.parse(item.startAt) / 1000
        const seconds = Math.round((item.km * 1000) / item.speed)
        return `${i + 1}. ${item.name}(${item.type}) — ${item.startAt.slice(0, 10)}\n` +
          `   Duration: ${clock(seconds)} | Distance: ${item.km.toFixed(2)} km\n` +
          `   labelId: ${item.id} | sportType: ${item.type} | startTimestamp: ${start} | endTimestamp: ${start + seconds}`
      }).join('\n\n')}`)
    },
    queryActivityFitFileDownloadUrls(account, { labelId }) {
      if (state.coros.files >= FILES_A_DAY) return { ...content('Daily file limit reached'), isError: true }
      if (!state.coros.activities.get(account)?.some(({ id }) => id === labelId)) return { ...content('Not found'), isError: true }
      state.coros.files += 1
      return content(`1 file\n${labelId}.fit: https://${COROS_FILES}/${labelId}.fit?sig=${token()}`)
    },
    querySleepOverview: () => content(`Sleep Overview\n\n${state.coros.sleep.map(({ date, hours, minutes }) =>
      `${date}\nSleep Score: 80\nDaily Sleep: ${hours}h ${minutes}min (incl. naps)\nMain Sleep (asleep): ${hours}h ${minutes}min\n` +
      'Awake Time: 5 min\nNaps Total: 0 min').join('\n\n')}`),
  }

  const corosMcp = ({ host, headers, text }) => {
    if (host === COROS_GENERAL) return redirect(`https://${COROS}/mcp`, 307)
    const account = state.coros.access.get((headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!account) {
      return empty(401, {
        'WWW-Authenticate': `Bearer resource_metadata="https://${COROS}/.well-known/oauth-protected-resource/mcp"`,
      })
    }
    const { id, method, params } = JSON.parse(text)
    // Real servers may answer as an event stream, so this one always does.
    const reply = (result, extra = {}) => ({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', ...extra },
      body: `: hello\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`,
    })
    if (method === 'initialize') {
      const session = token()
      state.coros.sessions.add(session)
      return reply({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }, { 'Mcp-Session-Id': session })
    }
    if (!state.coros.sessions.has(headers['mcp-session-id'])) return empty(404)
    if (method === 'notifications/initialized') return empty(202)
    if (method !== 'tools/call' || !ALLOWED_TOOLS.includes(params.name)) {
      state.unexpected.push(`COROS ${method} ${params?.name ?? ''}`)
      return empty(400)
    }
    state.coros.tools.push(params.name)
    return reply(corosTools[params.name](account, params.arguments ?? {}))
  }

  const coros = (call) => {
    const { host, path, method, form } = call
    if (host === COROS_FILES) {
      const item = [...state.coros.activities.values()].flat().find(({ id }) => path === `/${id}.fit`)
      return item ? { status: 200, headers: { 'Content-Type': 'application/octet-stream' }, body: fitFile(item) } : empty(404)
    }
    if (path === '/mcp') return corosMcp(call)
    if (path === '/oauth2/authorize') return corosAuthorize(call)
    if (path === '/oauth2/token' && method === 'POST') return corosToken(call)
    if (path === '/oauth2/revoke' && method === 'POST') {
      const gone = form.get('token')
      const account = state.coros.refresh.get(gone) ?? state.coros.access.get(gone)
      state.coros.revoked.push(account ?? 'unknown')
      for (const kind of [state.coros.refresh, state.coros.access]) for (const [key, owner] of kind) if (owner === account) kind.delete(key)
      return empty(200)
    }
    if (path === '/connect/register' && method === 'POST') {
      const id = token()
      state.coros.clients.set(id, JSON.parse(call.text))
      return json({ client_id: id }, 201)
    }
    return corosMetadata(path)
  }

  // ---- Polar ----

  const polar = (call) => {
    const { host, path, method, query, form, headers } = call
    const { client } = state.polar
    if (host === 'flow.polar.com' && path === '/oauth2/authorization') {
      const asked = method === 'POST' ? form : query
      const problem = asked.get('client_id') === client.id ? '' : 'unknown client'
      if (method === 'GET' || problem) return signInPage('Polar', query, problem)
      const code = token()
      state.polar.codes.set(code, { account: state.polar.account, redirectUri: asked.get('redirect_uri') })
      return answered(asked, code)
    }
    if (host === 'polarremote.com' && path === '/v2/oauth2/token') {
      const basic = `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString('base64')}`
      if (headers.authorization !== basic) return json({ error: 'invalid_client' }, 400)
      const pending = state.polar.codes.get(form.get('code'))
      state.polar.codes.delete(form.get('code'))
      if (!pending || pending.redirectUri !== form.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400)
      const access = token()
      state.polar.access.set(access, pending.account)
      return json({ access_token: access, token_type: 'bearer', expires_in: 31_535_999, x_user_id: pending.account })
    }
    if (host !== 'www.polaraccesslink.com') return null
    const account = state.polar.access.get((headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!account) return empty(401)
    if (path === '/v3/users' && method === 'POST') {
      if (state.polar.members.has(account)) return empty(409)
      state.polar.members.set(account, state.now())
      return json({ 'polar-user-id': account, 'member-id': JSON.parse(call.text)['member-id'], 'first-name': state.polar.firstName })
    }
    if (path === `/v3/users/${account}` && method === 'DELETE') {
      state.polar.members.delete(account)
      state.polar.removed.push(account)
      for (const [key, owner] of state.polar.access) if (owner === account) state.polar.access.delete(key)
      return empty(204)
    }
    if (path === '/v3/users/sleep') return empty(204)
    // Only what was uploaded after registering, and only for 30 days.
    const joined = state.polar.members.get(account)
    const items = (state.polar.exercises.get(account) ?? [])
      .filter(({ uploadedAt }) => joined !== undefined && uploadedAt >= joined && uploadedAt >= state.now() - 30 * 86_400_000)
    if (path === '/v3/exercises') {
      return items.length ? json(items.map((item) => ({
        id: item.id,
        upload_time: new Date(item.uploadedAt).toISOString(),
        start_time: new Date(Date.parse(item.startAt) + 3_600_000).toISOString().slice(0, 19),
        start_time_utc_offset: 60,
        duration: `PT${Math.round((item.km * 1000) / item.speed)}S`,
        distance: item.km * 1000,
        heart_rate: { average: 150, maximum: 160 },
        sport: 'RUNNING',
        detailed_sport_info: 'RUNNING',
        has_route: true,
      }))) : empty(204)
    }
    const file = path.match(/^\/v3\/exercises\/([^/]+)\/fit$/)
    const item = file && items.find(({ id }) => id === file[1])
    if (item) return { status: 200, headers: { 'Content-Type': '*/*' }, body: fitFile(item) }
    return /^\/v3\/exercises\/[^/]+\/tcx$/.test(path) ? empty(204) : null
  }

  // ---- weather and AI ----

  const weather = ({ query }) => {
    state.weatherCalls.push(Object.fromEntries(query))
    const hot = new Set([...state.coros.activities.values()].flat().filter((item) => item.hot).map((item) => item.startAt.slice(0, 10)))
    const time = []
    for (let ms = Date.parse(query.get('start_date')); ms < Date.parse(query.get('end_date')) + 86_400_000; ms += 3_600_000) {
      time.push(new Date(ms).toISOString().slice(0, 16))
    }
    const each = (cool, warm) => time.map((at) => (hot.has(at.slice(0, 10)) ? warm : cool))
    return json({
      hourly: {
        time, temperature_2m: each(13, 29), relative_humidity_2m: each(60, 55), dew_point_2m: each(6, 19), apparent_temperature: each(12, 31),
      },
    })
  }

  const ai = ({ text }) => {
    const { messages } = JSON.parse(text)
    const facts = JSON.parse(messages.at(-1).content)
    state.aiCalls.push(facts)
    return json({ choices: [{ message: { content: state.aiReply(facts) } }] })
  }

  const answer = (call) => {
    state.calls.push(`${call.method} ${call.host}${call.path}`)
    if (state.breaks(call)) return empty(503)
    if (call.host.endsWith('.coros.com') || call.host === COROS_FILES) return coros(call)
    if (/(^|\.)(polar\.com|polarremote\.com|polaraccesslink\.com)$/.test(call.host)) return polar(call)
    if (call.host === 'api.open-meteo.com' || call.host === 'archive-api.open-meteo.com') return weather(call)
    if (call.host === 'api.groq.com') return ai(call)
    return null
  }

  const serve = (toTarget) => async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString('utf8')
    const { host, url } = toTarget(req)
    const target = new URL(url, `https://${host}`)
    if (target.pathname === '/favicon.ico') return res.writeHead(204).end()
    let result
    try {
      result = answer({
        host, path: target.pathname, query: target.searchParams, method: req.method, headers: req.headers, text,
        form: new URLSearchParams(text),
      })
    } catch (error) {
      state.unexpected.push(`fake brand failed on ${req.method} ${host}${target.pathname}: ${error.message}`)
      result = empty(500)
    }
    if (!result) {
      state.unexpected.push(`${req.method} ${host}${target.pathname}`)
      result = empty(404)
    }
    res.writeHead(result.status, result.headers)
    res.end(result.body)
  }

  const listen = (server) => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })

  /** Two doors to the same brands: https for the browser, and plain http for our server's own calls. */
  async function start({ key, cert }) {
    const secure = createSecureServer({ key, cert }, serve((req) => ({ host: req.headers.host.split(':')[0], url: req.url })))
    const plain = createServer(serve((req) => {
      const [, host, rest] = req.url.match(/^\/([^/]+)(\/.*)$/)
      return { host, url: rest }
    }))
    const [securePort, plainPort] = await Promise.all([listen(secure), listen(plain)])
    return {
      get state() { return state },
      reset,
      securePort,
      /** Handed to the app as its fetch. No address it is given can leave this machine. */
      fetchImpl: (input, init) => {
        const { host, pathname, search } = new URL(input)
        return fetch(`http://127.0.0.1:${plainPort}/${host}${pathname}${search}`, init)
      },
      stop: () => Promise.all([secure, plain].map((server) => new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }))),
    }
  }

  return { start }
}
