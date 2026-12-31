import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { weekWindows } from '../../server/providers/coros.js'
import { readActivities, readInlineFile, readLinks, readSleep } from '../../server/providers/coros-parse.js'
import { ALLOWED_TOOLS, createMcpClient } from '../../server/providers/mcp.js'
import { createHttp } from '../../server/providers/http.js'
import { isPublicHttpsUrl } from '../../server/providers/util.js'
import {
  NOW, NOW_ISO, REDIRECT, SINCE_ISO, SPORT, effort, fakeFetch, instantSleep, json, makeFit, memoryStore,
} from './helpers.js'
import { fileId, fitFile, fitTime, record, timerEvent } from './watch-files.js'

const US = 'https://mcpus.coros.com'
const EU = 'https://mcpeu.coros.com'
const META = {
  clientId: 'client-1', issuer: US, tokenEndpoint: `${US}/oauth2/token`, revocationEndpoint: `${US}/oauth2/revoke`, mcpUrl: `${US}/mcp`,
}
const TOKENS = { accessToken: 'access-secret', refreshToken: 'refresh-secret', expiresAt: '2027-01-29T10:00:00.000Z', scope: 'openid' }
const unix = (iso) => Date.parse(iso) / 1000

const text = (value, extra = {}) => ({ content: [{ type: 'text', text: value }], ...extra })
const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`

/** Text in the documented style, with the ids the docs say are returned. */
const listing = (activities) => `Sport Records — range (${activities.length} records)\n\n` + activities.map((a, i) =>
  `${i + 1}. ${a.name ?? 'Sport'}(${a.type}) — ${a.start.slice(0, 10)}\n   Duration: 25:00 | Distance: 4.50 km\n` +
  `   Average Pace: 5:33 /km\n   labelId: ${a.id} | sportType: ${a.type} | startTimestamp: ${unix(a.start)}`).join('\n\n')

/**
 * A stand-in COROS. `activities` are listed by date and served as FIT files.
 * `redirectTo` makes the general address send callers on to a regional one.
 */
function corosServer({ activities = [], sse = false, redirectTo = US, list = listing, tools = {}, sleep = 'Sleep Overview', auth = `Bearer ${TOKENS.accessToken}`, onRequest } = {}) {
  const toolCalls = []
  const reply = (id, result, headers = {}) => {
    if (!sse) return json({ jsonrpc: '2.0', id, result }, 200, headers)
    const events = [
      ': keep-alive', 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}',
      `id: 7\r\nevent: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}`,
    ].join('\n\n') + '\n\n'
    // The stream stays open, as real servers may do. The client must not wait for it to close.
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < events.length; i += 50) controller.enqueue(new TextEncoder().encode(events.slice(i, i + 50)))
      },
    })
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream', ...headers } })
  }
  const fake = fakeFetch((call, calls) => {
    const special = onRequest?.(call, calls)
    if (special) return special
    if (call.host === 'files.coros-cdn.com') {
      const activity = activities.find((a) => call.path === `/${a.id}.fit`)
      return activity ? new Response(activity.file ?? makeFit({ start: activity.start, ...activity.fit })) : new Response('', { status: 404 })
    }
    if (call.url === 'https://mcp.coros.com/mcp' && redirectTo) {
      return new Response(null, { status: 307, headers: { Location: `${redirectTo}/mcp` } })
    }
    if (call.path === '/.well-known/oauth-protected-resource/mcp') {
      return json({ resource: `https://${call.host}/mcp`, authorization_servers: [`https://${call.host}`] })
    }
    if (call.path === '/.well-known/oauth-authorization-server') {
      const base = `https://${call.host}`
      return json({
        issuer: base, authorization_endpoint: `${base}/oauth2/authorize`, token_endpoint: `${base}/oauth2/token`,
        revocation_endpoint: `${base}/oauth2/revoke`, registration_endpoint: `${base}/connect/register`,
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (call.path === '/connect/register') return json({ client_id: 'client-1' }, 201)
    if (call.path === '/oauth2/token') {
      return json({
        access_token: 'access-secret', refresh_token: 'refresh-secret', expires_in: 2_592_000, scope: 'openid mcp.tools offline_access',
        id_token: idToken({ iss: `https://${call.host}`, aud: 'client-1', sub: '900123' }),
      })
    }
    if (call.path === '/oauth2/revoke') return new Response('')
    if (call.path !== '/mcp') return null
    if (call.auth !== auth) {
      return new Response('', {
        status: 401,
        headers: { 'WWW-Authenticate': `Bearer resource_metadata="https://${call.host}/.well-known/oauth-protected-resource/mcp"` },
      })
    }
    const message = call.json()
    if (message.method === 'initialize') {
      return reply(message.id, { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: {} }, { 'Mcp-Session-Id': 'session-1' })
    }
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 })
    const { name, arguments: args } = message.params
    toolCalls.push({ name, args })
    if (tools[name]) {
      const result = tools[name](args)
      return result instanceof Response ? result : reply(message.id, result)
    }
    if (name === 'querySportRecords') {
      const from = args.startDate
      const to = args.endDate ?? '99999999'
      const inside = activities.filter((a) => {
        const date = a.start.slice(0, 10).replaceAll('-', '')
        return date >= from && date <= to
      }).sort((a, b) => b.start.localeCompare(a.start)).slice(0, args.limit)
      return reply(message.id, inside.length ? text(list(inside)) : text('Sport Records (0 records)'))
    }
    if (name === 'queryActivityFitFileDownloadUrls') {
      return reply(message.id, text(`1 file\n${args.labelId}.fit: https://files.coros-cdn.com/${args.labelId}.fit?sig=abc`))
    }
    if (name === 'querySleepOverview') return reply(message.id, text(sleep))
    return null
  })
  return { ...fake, toolCalls }
}

const provider = (server) => createProviders({ fetchImpl: server.fetchImpl, env: {}, now: () => NOW, sleep: instantSleep }).getProvider('coros')
const sync = (server, extra = {}) => provider(server).fetchRuns({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: new Set(), ...extra })
const daysAgo = (days, hour = '06') => `${new Date(NOW - days * 86_400_000).toISOString().slice(0, 10)}T${hour}:00:00Z`

test('connecting follows the regional redirect, registers once and uses PKCE', async () => {
  const server = corosServer({ redirectTo: EU })
  const store = memoryStore()
  const coros = provider(server)
  const started = await coros.startAuth({ redirectUri: REDIRECT, state: 'state-1', store })
  const url = new URL(started.url)
  assert.equal(url.origin + url.pathname, `${EU}/oauth2/authorize`)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('scope'), 'openid mcp.tools offline_access')
  assert.equal(url.searchParams.get('resource'), `${EU}/mcp`)
  assert.equal(url.searchParams.get('state'), 'state-1')
  assert.equal(url.searchParams.get('client_id'), 'client-1')
  assert.doesNotMatch(started.url, new RegExp(JSON.parse(started.secret).verifier))

  const registration = server.calls.find((call) => call.path === '/connect/register').json()
  assert.equal(registration.token_endpoint_auth_method, 'none')
  assert.deepEqual(registration.redirect_uris, [REDIRECT])
  assert.deepEqual([...store.clients], [[`coros:${EU}:${REDIRECT}`, { clientId: 'client-1', registeredAt: NOW_ISO }]])
  await coros.startAuth({ redirectUri: REDIRECT, state: 'state-2', store })
  assert.equal(server.calls.filter((call) => call.path === '/connect/register').length, 1)

  const account = await coros.finishAuth({ code: 'code-1', redirectUri: REDIRECT, secret: started.secret, store })
  assert.equal(account.providerUserId, 'mcpeu.coros.com:900123')
  assert.equal(account.tokens.accessToken, 'access-secret')
  assert.equal(account.tokens.refreshToken, 'refresh-secret')
  assert.equal(account.meta.mcpUrl, `${EU}/mcp`)
  const form = server.calls.find((call) => call.path === '/oauth2/token').form()
  assert.equal(form.code_verifier, JSON.parse(started.secret).verifier)
  assert.equal(form.resource, `${EU}/mcp`)
  assert.equal(form.client_secret, undefined)
})

test('an email address as account id is stored as a fingerprint, and no id is an error', async () => {
  const finish = async (claims) => {
    const server = corosServer({
      onRequest: (call) => (call.path === '/oauth2/token' ? json({ access_token: 'access-secret', expires_in: 60, id_token: claims && idToken(claims) }) : null),
    })
    const coros = provider(server)
    const { secret } = await coros.startAuth({ redirectUri: REDIRECT, state: 's', store: memoryStore() })
    return coros.finishAuth({ code: 'c', redirectUri: REDIRECT, secret })
  }
  const { providerUserId } = await finish({ iss: US, aud: 'client-1', sub: 'runner@example.org' })
  assert.match(providerUserId, /^mcpus\.coros\.com:[0-9a-f]{32}$/)
  await assert.rejects(finish(null), { code: 'denied' })
  await assert.rejects(finish({ iss: 'https://evil.example', aud: 'client-1', sub: '1' }), { code: 'denied' })
})

for (const sse of [false, true]) {
  test(`a sync reads runs through FIT files (${sse ? 'event stream' : 'JSON'} replies)`, async () => {
    const server = corosServer({
      sse,
      activities: [
        { id: '472000000000000001', type: 100, start: daysAgo(2), fit: { seconds: 2200, pauses: [[600, 1057]] } },
        { id: '472000000000000002', type: 9807, start: daysAgo(10), fit: { sport: SPORT.cycling } },
        { id: '472000000000000003', type: 9807, start: daysAgo(11), fit: { sport: SPORT.cycling } },
        { id: '472000000000000004', type: 200, name: 'Road Bike', start: daysAgo(12) },
        { id: '472000000000000005', type: 100, start: daysAgo(13) },
      ],
    })
    const { runs, partial } = await sync(server)
    assert.equal(partial, false)
    assert.deepEqual(runs.map((run) => run.providerRunId), ['472000000000000001', '472000000000000005'])
    assert.equal(runs[0].pausedSec, 457)
    assert.equal(runs[0].provider, 'coros')
    assert.equal(runs[0].sport, 'run')
    assert.equal(runs[0].utcOffsetMin, 330)
    assert.ok(effort(runs[0], 5000).watchPausedSec === 457)
    // The second ride with the same code and the named ride cost no files.
    assert.equal(server.toolCalls.filter((call) => call.name === 'queryActivityFitFileDownloadUrls').length, 3)
    const later = server.calls.filter((call) => call.method === 'POST').at(-1)
    assert.equal(later.headers.get('mcp-session-id'), 'session-1')
    assert.equal(later.headers.get('mcp-protocol-version'), '2025-11-25')
  })
}

test('a watch with a wrong clock gets the start COROS lists, and a right clock keeps its own', async () => {
  const hoursOff = new Date(Date.parse(daysAgo(3)) + 5 * 3_600_000).toISOString()
  const server = corosServer({
    activities: [
      // The watch lost its date: the file says 2019. Before, this run fell out as older than the sync asked for.
      { id: '472000000000000011', type: 100, start: daysAgo(2), fit: { start: '2019-03-01T06:00:00Z' } },
      // Hours apart can be a time zone in the list. The file was there, so its time stays.
      { id: '472000000000000012', type: 100, start: daysAgo(3), fit: { start: hoursOff } },
      // Two days ahead is no time zone.
      { id: '472000000000000013', type: 100, start: daysAgo(6), fit: { start: daysAgo(4) } },
    ],
  })
  const { runs } = await sync(server)
  assert.deepEqual(runs.map((run) => [run.providerRunId.slice(-2), run.startAt]), [
    ['11', new Date(daysAgo(2)).toISOString()], ['12', hoursOff], ['13', new Date(daysAgo(6)).toISOString()],
  ])
})

test('weeks are asked for one at a time and full weeks are split', async () => {
  const many = Array.from({ length: 24 }, (_, i) => ({ id: `run${100 + i}`, type: 100, start: daysAgo(8 + (i % 6), String(i % 20).padStart(2, '0')), fit: { seconds: 30 } }))
  const server = corosServer({ activities: many })
  const { runs, partial } = await sync(server)
  assert.equal(runs.length, 24)
  assert.equal(partial, false)
  const queries = server.toolCalls.filter((call) => call.name === 'querySportRecords').map((call) => call.args)
  assert.deepEqual(queries[0], { startDate: '20261224', limit: 20 })
  assert.deepEqual(queries[1], { startDate: '20261217', endDate: '20261223', limit: 20 })
  assert.deepEqual(queries.slice(2, 4), [
    { startDate: '20261221', endDate: '20261223', limit: 20 }, { startDate: '20261217', endDate: '20261220', limit: 20 },
  ])
})

test('known runs are not downloaded again', async () => {
  const server = corosServer({ activities: [{ id: 'known-1', type: 100, start: daysAgo(1) }, { id: 'fresh-1', type: 100, start: daysAgo(2) }] })
  for (const knownIds of [new Set(['known-1']), ['known-1']]) {
    const { runs } = await sync(server, { knownIds })
    assert.deepEqual(runs.map((run) => run.providerRunId), ['fresh-1'])
  }
  assert.ok(!server.toolCalls.some((call) => call.args.labelId === 'known-1'))
})

test('a sync stops at 40 files, newest first, and says it is partial', async () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ id: `run-${i}`, type: 100, start: daysAgo(Math.floor(i / 3), String(20 - (i % 3)).padStart(2, '0')), fit: { seconds: 30 } }))
    .filter((a) => Date.parse(a.start) < NOW)
  const server = corosServer({ activities: many })
  const { runs, partial } = await sync(server)
  assert.equal(partial, true)
  assert.equal(runs.length, 40)
  const starts = runs.map((run) => run.startAt)
  assert.deepEqual(starts, [...starts].sort().reverse())
  assert.equal(server.toolCalls.filter((call) => call.name.includes('Fit')).length, 40)
})

test('a file limit at COROS keeps the runs already read', async () => {
  let files = 0
  const activities = [1, 2, 3].map((n) => ({ id: `run-${n}`, type: 100, start: daysAgo(n) }))
  const server = corosServer({
    activities,
    tools: {
      queryActivityFitFileDownloadUrls: ({ labelId }) => {
        files += 1
        return files > 1 ? text('Daily download limit reached', { isError: true }) : text(`https://files.coros-cdn.com/${labelId}.fit`)
      },
    },
  })
  const { runs, partial, filesUsed } = await sync(server)
  assert.equal(runs.length, 1)
  assert.equal(partial, true)
  assert.equal(filesUsed, 2)
})

test('a slow-down part way comes back with the wait COROS asked for', async () => {
  let files = 0
  const activities = [1, 2, 3].map((n) => ({ id: `run-${n}`, type: 100, start: daysAgo(n) }))
  const server = corosServer({
    activities,
    tools: {
      queryActivityFitFileDownloadUrls: ({ labelId }) => ((files += 1) > 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '1800' } })
        : text(`https://files.coros-cdn.com/${labelId}.fit`)),
    },
  })
  const answer = await sync(server)
  // Before, the wait was dropped, and the next sync of anybody called COROS again at once.
  assert.deepEqual([answer.runs.length, answer.partial, answer.retryAfterSec], [1, true, 1800])
  // With nothing read yet the error itself carries it, as before, and now also how many files were asked for.
  files = 1
  await assert.rejects(sync(server), (error) => error.code === 'rate_limited' && error.retryAfterSec === 1800 && error.filesUsed === 1)
})

test('a sync asks for no more files than the day has left, and says when that is why it stopped', async () => {
  const activities = Array.from({ length: 12 }, (_, i) => ({ id: `run-${i}`, type: 100, start: daysAgo(i + 1), fit: { seconds: 30 } }))
  const asked = (server) => server.toolCalls.filter((call) => call.name.includes('Fit')).length
  for (const [maxFiles, read, fileLimit] of [[5, 5, true], [0, 0, true], [12, 12, undefined], [1000, 12, undefined], [-3, 0, true]]) {
    const server = corosServer({ activities })
    const answer = await sync(server, { maxFiles })
    assert.deepEqual([answer.runs.length, answer.filesUsed, asked(server), answer.fileLimit], [read, read, read, fileLimit], String(maxFiles))
    assert.equal(answer.partial, read < 12)
  }
  // The most one sync takes stays 40, whatever the caller says is left.
  const many = Array.from({ length: 50 }, (_, i) => ({ id: `run-${i}`, type: 100, start: daysAgo(1 + Math.floor(i / 3), String(20 - (i % 3)).padStart(2, '0')), fit: { seconds: 30 } }))
  const server = corosServer({ activities: many })
  const answer = await sync(server, { maxFiles: 1000 })
  assert.deepEqual([answer.filesUsed, asked(server), answer.fileLimit, answer.partial], [40, 40, true, true])
  // With nothing new to fetch, an empty allowance stops nothing.
  const known = corosServer({ activities })
  assert.deepEqual(await sync(known, { maxFiles: 0, knownIds: activities.map((a) => a.id) }), { runs: [], partial: false, filesUsed: 0 })
  assert.equal(provider(known).filesPerDay, 50) // what COROS gives one person in 24 hours
})

test('every request for a file counts, a repeated one too, and none goes out beyond the allowance', async () => {
  const activities = Array.from({ length: 4 }, (_, i) => ({ id: `run-${i}`, type: 100, start: daysAgo(i + 1), fit: { seconds: 30 } }))
  const isFile = (call) => call.path === '/mcp' && String(call.body).includes('queryActivityFitFileDownloadUrls')
  // The first try of each file fails at the server, the second works.
  const flaky = () => {
    let requests = 0
    const server = corosServer({ activities, onRequest: (call) => (isFile(call) && ++requests % 2 ? new Response('', { status: 503 }) : null) })
    return { server, requests: () => requests }
  }
  for (const [maxFiles, used, read] of [[8, 8, 4], [4, 4, 2], [3, 3, 1], [1, 1, 0]]) {
    const { server, requests } = flaky()
    const usage = {}
    const answer = await sync(server, { maxFiles, usage }).catch((error) => error)
    assert.deepEqual([usage.files, requests(), answer.filesUsed], [used, used, used], String(maxFiles))
    assert.equal(answer.runs?.length ?? 0, read)
    assert.equal(usage.polled, true)
  }
})

test('says while it works whether COROS’s tools were reached', async () => {
  const refused = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } })
  const isTool = (call) => call.path === '/mcp' && String(call.body).includes('tools/call')
  /** What each request for a tool gets, one after the other: the second is our own repeat of the first. */
  const inTurn = (...answers) => {
    let asked = 0
    return (call) => isTool(call) && answers[Math.min(asked++, answers.length - 1)]()
  }
  const down = () => new Response('', { status: 503 })
  const cut = () => { throw refused('ECONNRESET') }
  const noConnection = () => { throw refused('ECONNREFUSED') }
  const cases = [
    [false, noConnection],
    [false, inTurn(noConnection)],
    [false, inTurn(noConnection, down)],
    // One that may have been served is enough, whichever of the two it was.
    [true, inTurn(cut, down)],
    [true, inTurn(down, cut)],
    [true, inTurn(cut, noConnection)],
    [false, () => new Response('', { status: 503 })],
    [false, (call) => isTool(call) && new Response('', { status: 401 })],
    [false, (call) => isTool(call) && new Response('', { status: 502 })],
    [false, (call) => isTool(call) && new Response(null, { status: 307, headers: { Location: 'https://elsewhere.example/mcp' } })],
    [true, (call) => { if (isTool(call)) throw refused('ECONNRESET') }],
    [true, (call) => isTool(call) && new Response('this is not an answer')],
    [true, () => null],
  ]
  for (const [i, [polled, onRequest]] of cases.entries()) {
    const usage = {}
    await sync(corosServer({ activities: [], onRequest: (call) => onRequest(call) || null }), { usage }).catch(() => {})
    assert.deepEqual([usage.polled, usage.files], [polled, 0], String(i))
  }
})

test('asks for nothing more once it has answered, even when an answer it no longer waits for comes in', async () => {
  let late
  const server = corosServer({
    activities: [{ id: 'run-0', type: 100, start: daysAgo(1), fit: { seconds: 30 } }],
    tools: { queryActivityFitFileDownloadUrls: () => text('No links available'), downloadActivityFitFiles: () => text('None') },
  })
  // The answer to the first request for a file comes after the time is up. It would lead to a second request.
  const slowly = async (url, init) => {
    const answer = await server.fetchImpl(url, init)
    if (String(init?.body).includes('queryActivityFitFileDownloadUrls')) await new Promise((resolve) => (late = resolve))
    return answer
  }
  const usage = {}
  await sync({ ...server, fetchImpl: slowly }, { usage, deadlineAt: NOW + 50 }).catch(() => {})
  assert.equal(usage.files, 1)
  late()
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(usage.files, 1)
  assert.ok(!server.toolCalls.some((call) => call.name === 'downloadActivityFitFiles'))
})

test('a repeat can be stopped, and then the first answer or failure stands', async () => {
  const seen = []
  const ask = (first) => {
    let requests = 0
    const http = createHttp({ fetchImpl: async () => (requests += 1, first()), sleep: instantSleep })
    return http.request('https://mcp.coros.com/mcp', { retry: true, onRetry: (told) => (seen.push(told), false) })
      .then((result) => [requests, result.status], (error) => [requests, error.code, error.unreached])
  }
  const failing = (code) => () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code } }) }
  assert.deepEqual(await ask(() => new Response('', { status: 503 })), [1, 503])
  assert.deepEqual(await ask(failing('ENOTFOUND')), [1, 'temporary', true])
  assert.deepEqual(await ask(failing('ECONNRESET')), [1, 'temporary', false])
  assert.deepEqual(seen, [{ missed: true }, { missed: true }, { missed: false }])
})

test('asks for nothing more once the caller has stopped waiting', async () => {
  const activities = Array.from({ length: 5 }, (_, i) => ({ id: `run-${i}`, type: 100, start: daysAgo(i + 1), fit: { seconds: 30 } }))
  const stop = new AbortController()
  const server = corosServer({ activities, onRequest: (call) => (call.path === '/run-1.fit' && stop.abort(), null) })
  const usage = {}
  const answer = await sync(server, { usage, signal: stop.signal })
  assert.deepEqual([usage.files, answer.filesUsed, answer.partial, answer.runs.length], [2, 2, true, 2])
  assert.equal(server.toolCalls.filter((call) => call.name.includes('Fit')).length, 2)
})

test('broken and missing files are skipped, and the rest still arrive', async () => {
  const activities = [
    { id: 'broken', type: 100, start: daysAgo(1), file: Buffer.from('this is not a FIT file') },
    { id: 'refused', type: 100, start: daysAgo(2) },
    { id: 'good', type: 100, start: daysAgo(3) },
  ]
  const server = corosServer({
    activities,
    tools: {
      queryActivityFitFileDownloadUrls: ({ labelId }) => (labelId === 'refused'
        ? text('No file for this activity', { isError: true })
        : text(`https://files.coros-cdn.com/${labelId}.fit`)),
    },
  })
  const { runs, partial } = await sync(server)
  assert.deepEqual(runs.map((run) => run.providerRunId), ['good'])
  assert.equal(partial, false)
})

test('a file sent inside the reply is used when there is no link', async () => {
  const server = corosServer({
    activities: [{ id: 'inline', type: 100, start: daysAgo(1) }],
    tools: {
      queryActivityFitFileDownloadUrls: () => text('No links available'),
      downloadActivityFitFiles: () => ({ content: [{ type: 'resource', resource: { uri: 'file:///inline.fit', blob: makeFit({ start: daysAgo(1) }).toString('base64') } }] }),
    },
  })
  assert.equal((await sync(server)).runs[0].distanceM, 4500)
})

test('the sync returns what it has before the server gives up on it', async () => {
  let clock = NOW
  const server = corosServer({
    activities: [1, 2, 3, 4].map((n) => ({ id: `run-${n}`, type: 100, start: daysAgo(n) })),
    onRequest: (call) => {
      if (call.host === 'files.coros-cdn.com') clock += 10_000
      return null
    },
  })
  const coros = createProviders({ fetchImpl: server.fetchImpl, env: {}, now: () => clock, sleep: instantSleep }).getProvider('coros')
  const { runs, partial } = await coros.fetchRuns({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: [], deadlineAt: NOW + 30_000 })
  assert.equal(partial, true)
  assert.equal(runs.length, 2)
})

test('the activity list is understood in several formats', () => {
  const rows = [{ labelId: '472000000000000123', sportType: 100 }, { labelId: '472000000000000124', sportType: 102 }]
  const expected = rows.map((row) => [row.labelId, row.sportType])
  const formats = {
    'structured content': { structuredContent: { records: rows.map((row) => ({ ...row, startTimestamp: 1_798_600_000 })) }, content: [] },
    'JSON text with bare long numbers': text('{"data":[{"labelId":472000000000000123,"sportType":100},{"labelId":472000000000000124,"sportType":102}]}'),
    'fenced JSON': text('Here you go:\n```json\n[{"label_id":"472000000000000123","sport_type":100},{"label_id":"472000000000000124","sport_type":102}]\n```'),
    'one line each': text('Found 2 activities\nRun, 5 km, labelId=472000000000000123, sportType=100\nTrail, 9 km, labelId=472000000000000124, sportType=102'),
    'Markdown': text('### 1. Run (100) — 2026-12-01\n- **Label ID:** `472000000000000123`\n- **Sport Type:** 100\n\n### 2. Trail (102) — 2026-12-02\n- **Label ID:** `472000000000000124`\n- **Sport Type:** 102'),
    'code only in the heading': text('1. Run(100) — 2026-12-01\n   labelId: 472000000000000123\n2. Trail(102) — 2026-12-02\n   labelId: 472000000000000124'),
    'table': text('| Date | Sport | Label ID | Sport Type |\n|---|---|---|---|\n| 2026-12-01 | Run | 472000000000000123 | 100 |\n| 2026-12-02 | Trail | 472000000000000124 | 102 |'),
  }
  for (const [name, reply] of Object.entries(formats)) {
    const { activities, unreadable } = readActivities(reply)
    assert.deepEqual(activities.map((a) => [a.labelId, a.sportType]), expected, name)
    assert.equal(unreadable, false, name)
  }
  assert.deepEqual(readActivities(text('Sport Records — (0 records)')), { activities: [], unreadable: false })
})

test('a listing that cannot be read is an error, not an empty week', async () => {
  const server = corosServer({ activities: [{ id: 'run-1', type: 100, start: daysAgo(1) }], list: () => 'Sport Records (1 records)\n\n1. Run — 2026-12-29\n   Duration: 25:00' })
  await assert.rejects(sync(server), { code: 'temporary' })
})

test('sleep is read from the documented text and from JSON', async () => {
  const sleep = `Sleep Overview\n\n2026-12-28\nSleep Score: 91\nDaily Sleep: 8h 27min (incl. naps)\nMain Sleep (asleep): 7h 57min\nMain Sleep Window: 2026-12-28 00:28 - 2026-12-28 08:30\nNaps Total: 30 min\n\n2026-12-29\nMain Sleep (asleep): 45 min\n\n2026-12-01\nMain Sleep (asleep): 6h`
  const server = corosServer({ sleep })
  const nights = await provider(server).fetchSleep({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: NOW_ISO })
  assert.deepEqual(nights, [{ date: '2026-12-28', minutes: 477 }, { date: '2026-12-29', minutes: 45 }])
  assert.deepEqual(server.toolCalls[0].args, { days: 7 })
  assert.deepEqual(server.toolCalls[1].args, { startDate: '20261217', endDate: '20261223' })
  assert.deepEqual(readSleep({ structuredContent: { days: [{ date: '20261228', mainSleepMinutes: 400 }, { date: '2026-12-29', mainSleep: '7h 5min' }, { date: '2026-12-30', mainSleep: 400 }] } }),
    [{ date: '2026-12-28', minutes: 400 }, { date: '2026-12-29', minutes: 425 }])
})

test('refresh swaps both tokens, happens only near expiry and is never repeated', async () => {
  let answer = () => json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 2_592_000 })
  const server = corosServer({ onRequest: (call) => (call.path === '/oauth2/token' ? answer() : null) })
  const coros = provider(server)
  assert.equal(await coros.refresh({ tokens: TOKENS, meta: META }), null)
  assert.equal(server.calls.length, 0)
  const old = { ...TOKENS, expiresAt: new Date(NOW + 3_600_000).toISOString() }
  const renewed = await coros.refresh({ tokens: old, meta: META })
  assert.equal(renewed.accessToken, 'new-access')
  assert.equal(renewed.refreshToken, 'new-refresh')
  assert.equal(renewed.expiresAt, new Date(NOW + 2_592_000_000).toISOString())
  assert.deepEqual(server.calls[0].form(), { grant_type: 'refresh_token', client_id: 'client-1', refresh_token: 'refresh-secret' })

  answer = () => new Response('refresh-secret is bad', { status: 503 })
  await assert.rejects(coros.refresh({ tokens: old, meta: META }), (error) => error.code === 'temporary' && !/secret/.test(error.message))
  assert.equal(server.calls.length, 2)
  answer = () => json({ error: 'invalid_grant' }, 400)
  await assert.rejects(coros.refresh({ tokens: old, meta: META }), { code: 'reconnect' })
  assert.equal(server.calls.length, 3)
})

test('disconnecting revokes the refresh token', async () => {
  const server = corosServer()
  await provider(server).revoke({ tokens: TOKENS, meta: META })
  assert.deepEqual(server.calls[0].form(), { token: 'refresh-secret', token_type_hint: 'refresh_token', client_id: 'client-1' })
})

test('a token COROS no longer knows counts as revoked, a refused app does not', async () => {
  const answering = (status) => corosServer({ onRequest: (call) => (call.path === '/oauth2/revoke' ? json({ error: 'x' }, status) : null) })
  await provider(answering(400)).revoke({ tokens: TOKENS, meta: META })
  // 401 says who we are was not accepted. The token may still open the runner's account, so this is no confirmation.
  // Before, it was taken as done.
  const refused = answering(401)
  await assert.rejects(provider(refused).revoke({ tokens: TOKENS, meta: META }), (error) => error.code === 'reconnect' && !/secret/.test(error.message))
  assert.equal(refused.calls.length, 1)
  await assert.rejects(provider(answering(403)).revoke({ tokens: TOKENS, meta: META }), { code: 'denied' })
  await assert.rejects(provider(answering(503)).revoke({ tokens: TOKENS, meta: META }), { code: 'temporary' })
})

test('a write tool cannot be called, and nothing is sent', async () => {
  const server = corosServer()
  const client = createMcpClient({ http: createHttp({ fetchImpl: server.fetchImpl }), url: `${US}/mcp`, accessToken: 'access-secret' })
  for (const name of ['saveWeight', 'uploadActivityFile', 'createWorkout', 'queryProfile', 'QuerySportRecords', '__proto__', undefined]) {
    await assert.rejects(client.callTool(name, {}), { code: 'denied' })
  }
  assert.equal(server.calls.length, 0)
  assert.deepEqual([...ALLOWED_TOOLS], ['querySportRecords', 'queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles', 'querySleepOverview'])
  assert.throws(() => ALLOWED_TOOLS.push('saveWeight'), TypeError)
})

test('the token goes only to coros.com, never to a file host or another redirect target', async () => {
  const server = corosServer({ activities: [{ id: 'run-1', type: 100, start: daysAgo(1) }] })
  await sync(server, { meta: { ...META, mcpUrl: 'https://mcp.coros.com/mcp' } })
  assert.ok(server.calls.some((call) => call.host === 'mcp.coros.com' && call.auth))
  assert.ok(server.calls.some((call) => call.host === 'mcpus.coros.com' && call.auth))
  assert.ok(server.calls.some((call) => call.host === 'files.coros-cdn.com'))
  for (const call of server.calls) {
    assert.equal(call.redirect, 'manual')
    if (!call.host.endsWith('.coros.com')) assert.equal(call.auth, null)
  }

  for (const target of ['https://coros.com.evil.example', 'http://mcpus.coros.com', 'https://evilcoros.com', 'https://mcpus.coros.com:8443']) {
    const trap = corosServer({ redirectTo: target })
    await assert.rejects(sync(trap, { meta: { ...META, mcpUrl: 'https://mcp.coros.com/mcp' } }), { code: 'denied' })
    assert.deepEqual([...new Set(trap.calls.map((call) => call.host))], ['mcp.coros.com'])
  }
})

test('file links to private, local or literal addresses are never opened', async () => {
  const bad = ['http://files.example.org/a.fit', 'https://127.0.0.1/a.fit', 'https://2130706433/a.fit', 'https://[::1]/a.fit', 'https://localhost/a.fit',
    'https://10.0.0.8/a.fit', 'https://metadata.google.internal/a.fit', 'https://intranet/a.fit', 'https://user:pass@files.example.org/a.fit', 'https://files.example.org:8080/a.fit', 'file:///etc/passwd']
  for (const url of bad) assert.equal(isPublicHttpsUrl(url), false, url)
  assert.equal(isPublicHttpsUrl('https://files.coros-cdn.com/a.fit'), true)

  const server = corosServer({
    activities: [{ id: 'run-1', type: 100, start: daysAgo(1) }],
    onRequest: (call) => (call.host === 'files.coros-cdn.com' ? new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest' } }) : null),
  })
  assert.deepEqual((await sync(server)).runs, [])
  assert.ok(!server.calls.some((call) => call.host === '169.254.169.254'))
})

test('download links are found in text and JSON, FIT files first', () => {
  assert.deepEqual(readLinks(text('See https://help.coros.com/x. File: https://cdn.example.org/a.fit?x=1&y=2, done')),
    ['https://cdn.example.org/a.fit?x=1&y=2', 'https://help.coros.com/x'])
  assert.deepEqual(readLinks({ structuredContent: { files: [{ fileName: 'a.fit', downloadUrl: 'https://cdn.example.org/a.fit' }] } }), ['https://cdn.example.org/a.fit'])
})

test('failures use our error codes and never repeat what COROS said', async () => {
  const failing = (status) => corosServer({ onRequest: (call) => (call.path === '/mcp' ? new Response('access-secret leaked', { status }) : null) })
  for (const [status, code, calls] of [[401, 'reconnect', 1], [403, 'denied', 1], [429, 'rate_limited', 2], [500, 'temporary', 2]]) {
    const server = failing(status)
    await assert.rejects(sync(server), (error) => error.name === 'ProviderError' && error.code === code && !/secret|leaked/.test(error.message))
    assert.equal(server.calls.length, calls)
  }
})

test('a lost session is opened again once', async () => {
  let lost = true
  const server = corosServer({
    onRequest: (call) => {
      if (call.path !== '/mcp' || call.json().method !== 'tools/call' || !lost) return null
      lost = false
      return new Response('', { status: 404 })
    },
  })
  assert.deepEqual(await sync(server), { runs: [], partial: false, filesUsed: 0 })
  assert.equal(server.calls.filter((call) => call.path === '/mcp' && call.json().method === 'initialize').length, 2)
})

test('a server without initialize still works', async () => {
  const server = corosServer({
    activities: [{ id: 'run-1', type: 100, start: daysAgo(1) }],
    onRequest: (call) => (call.path === '/mcp' && call.json().method === 'initialize'
      ? json({ jsonrpc: '2.0', id: call.json().id, error: { code: -32601, message: 'Method not found' } })
      : null),
  })
  assert.equal((await sync(server)).runs.length, 1)
})

test('without a local time in the file the usual offset of the runner is used', async () => {
  const server = corosServer({ activities: [{ id: 'run-1', type: 100, start: daysAgo(1), fit: { offsetMin: null } }] })
  assert.equal((await sync(server)).runs[0].utcOffsetMin, 300)
  assert.equal((await sync(server, { utcOffsetMin: 330 })).runs[0].utcOffsetMin, 330)
})

test('every date from the day before the start is asked for', () => {
  const minute = 60_000
  for (const back of [6 * 86_400_000 - minute, 6 * 86_400_000, 13 * 86_400_000 - minute, 3 * 86_400_000]) {
    const windows = weekWindows(new Date(NOW - back).toISOString(), NOW_ISO)
    const wanted = new Date(NOW - back - 86_400_000).toISOString().slice(0, 10).replaceAll('-', '')
    assert.equal(windows.at(-1).args.startDate, wanted)
    for (const { args } of windows.slice(1)) assert.ok(args.startDate <= args.endDate)
  }
})

test('activities without a file never block the runs behind them', async () => {
  const activities = [1, 2, 3, 4, 5].map((n) => ({ id: `run-${n}`, type: 100, start: daysAgo(n) }))
  const refuse = (ids) => corosServer({
    activities,
    tools: {
      queryActivityFitFileDownloadUrls: ({ labelId }) => (ids.includes(labelId)
        ? text('No file for this activity', { isError: true })
        : text(`https://files.coros-cdn.com/${labelId}.fit`)),
    },
  })
  const some = await sync(refuse(['run-1', 'run-2', 'run-3']))
  assert.deepEqual(some.runs.map((run) => run.providerRunId), ['run-4', 'run-5'])
  assert.equal(some.partial, false)
  // When every file is refused the tool itself may have changed, so nothing is marked as done.
  // Asking counts towards the day's files at COROS whether or not a file came back.
  assert.deepEqual(await sync(refuse(activities.map((a) => a.id))), { runs: [], partial: true, filesUsed: 5 })
})

test('a busy or misdirected file host costs one run, not the sync', async () => {
  const server = (answer) => corosServer({
    activities: [{ id: 'good-1', type: 100, start: daysAgo(1) }, { id: 'bad-1', type: 100, start: daysAgo(2) }, { id: 'good-2', type: 100, start: daysAgo(3) }],
    onRequest: (call) => (call.path === '/bad-1.fit' ? answer() : null),
  })
  const lost = await sync(server(() => new Response(null, { status: 302, headers: { Location: 'https://' } })))
  assert.deepEqual(lost.runs.map((run) => run.providerRunId), ['good-1', 'good-2'])
  const busy = await sync(server(() => new Response('', { status: 429 })))
  assert.equal(busy.partial, true, 'the run is asked for again next time')
})

test('sleep has no missing night when it is already tomorrow for the runner', async () => {
  const server = corosServer()
  await provider(server).fetchSleep({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: '2026-12-29T20:00:00.000Z' })
  assert.deepEqual(server.toolCalls[0].args, { days: 8 })
  assert.equal(server.toolCalls[1].args.endDate, '20261222')
})

test('an unreadable redirect from COROS is a passing fault, not a reason to connect again', async () => {
  const broken = corosServer({ onRequest: (call) => (call.path === '/mcp' ? new Response(null, { status: 307, headers: { Location: 'https://' } }) : null) })
  await assert.rejects(sync(broken), { name: 'ProviderError', code: 'temporary' })
})

test('the same subject from two regional sign-in servers is two different accounts', async () => {
  const connect = async (redirectTo, sub) => {
    const server = corosServer({
      redirectTo,
      onRequest: (call) => (call.path === '/oauth2/token'
        ? json({ access_token: 'access-secret', expires_in: 60, id_token: idToken({ iss: `https://${call.host}`, aud: 'client-1', sub }) })
        : null),
    })
    const coros = provider(server)
    const { secret } = await coros.startAuth({ redirectUri: REDIRECT, state: 's', store: memoryStore() })
    return (await coros.finishAuth({ code: 'c', redirectUri: REDIRECT, secret })).providerUserId
  }
  assert.equal(await connect(US, '900123'), 'mcpus.coros.com:900123')
  assert.equal(await connect(EU, '900123'), 'mcpeu.coros.com:900123')
  assert.equal(await connect(EU, '900123'), await connect(EU, '900123'), 'signing in again finds the same account')
  assert.notEqual(await connect(US, 'runner@example.org'), await connect(EU, 'runner@example.org'))
})

test('an id token from another server or for another app is refused, even when user info would answer', async () => {
  let asked = 0
  const finish = async (claims) => {
    const server = corosServer({
      onRequest: (call) => {
        if (call.path === '/oauth2/token') return json({ access_token: 'access-secret', expires_in: 60, ...(claims && { id_token: idToken(claims) }) })
        if (call.path === '/userinfo') return (asked += 1) && json({ sub: '900123' })
        return null
      },
    })
    const coros = provider(server)
    const { secret } = await coros.startAuth({ redirectUri: REDIRECT, state: 's', store: memoryStore() })
    const session = { ...JSON.parse(secret), userinfoEndpoint: `${US}/userinfo` }
    return coros.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: JSON.stringify(session) })
  }
  for (const claims of [
    { iss: EU, aud: 'client-1', sub: '1' }, { iss: US, aud: 'client-2', sub: '1' }, { iss: US, aud: ['client-1', 'client-2'], azp: 'client-2', sub: '1' },
  ]) await assert.rejects(finish(claims), { code: 'denied' })
  assert.equal(asked, 0)
  assert.equal((await finish(null)).providerUserId, 'mcpus.coros.com:900123')
  assert.equal((await finish({ iss: US, aud: ['client-1', 'client-2'], azp: 'client-1', sub: '7' })).providerUserId, 'mcpus.coros.com:7')
})

test('an old registration is renewed, and kept when renewing fails', async () => {
  const start = async (saved, fail) => {
    const server = corosServer({
      onRequest: (call) => (call.path !== '/connect/register' ? null : fail ? json({}, 500) : json({ client_id: 'client-2' }, 201)),
    })
    const store = memoryStore()
    store.clients.set(`coros:${US}:${REDIRECT}`, saved)
    const { url } = await provider(server).startAuth({ redirectUri: REDIRECT, state: 's', store })
    return new URL(url).searchParams.get('client_id')
  }
  const days = (count) => new Date(NOW - count * 86_400_000).toISOString()
  assert.equal(await start({ clientId: 'client-1', registeredAt: days(3) }), 'client-1')
  assert.equal(await start({ clientId: 'client-1', registeredAt: days(40) }), 'client-2', 'COROS may have forgotten the first one')
  assert.equal(await start({ clientId: 'client-1' }), 'client-2')
  assert.equal(await start({ clientId: 'client-1', registeredAt: days(40) }, true), 'client-1')
})

test('a file sent as base64 inside JSON or plain text is found, other long text is not taken for a file', async () => {
  const file = makeFit({ start: daysAgo(1) }).toString('base64')
  for (const reply of [
    text(JSON.stringify({ fileName: 'inline.fit', data: file })), text(file),
    { content: [], structuredContent: { files: [{ content: file }] } },
  ]) {
    const server = corosServer({
      activities: [{ id: 'inline', type: 100, start: daysAgo(1) }],
      tools: { queryActivityFitFileDownloadUrls: () => text('No links available'), downloadActivityFitFiles: () => reply },
    })
    assert.equal((await sync(server)).runs[0]?.distanceM, 4500)
  }
  assert.equal(readInlineFile(text(JSON.stringify({ note: 'A'.repeat(400) }))), null)
  assert.equal(readInlineFile(text('No FIT file is available for this activity, please try again later')), null)
})

test('a file that names no sport is a run when the list calls it one, and one cut short costs only itself', async () => {
  const from = fitTime(daysAgo(1))
  const silent = fitFile([fileId(from), timerEvent(from, 'start'), ...Array.from({ length: 601 }, (_, sec) => record(from + sec, { d: sec * 4 }))])
  const server = corosServer({ activities: [
    { id: 'silent-run', type: 101, name: 'Indoor Run', start: daysAgo(1), file: silent },
    { id: 'silent-unknown', type: 101, start: daysAgo(2), file: silent },
    { id: 'cut-short', type: 100, start: daysAgo(3), file: makeFit({ start: daysAgo(3) }).subarray(0, 9000) },
    { id: 'whole', type: 100, start: daysAgo(4) },
  ] })
  const { runs, partial } = await sync(server)
  assert.deepEqual(runs.map((run) => [run.providerRunId, run.sport, run.distanceM]), [['silent-run', 'treadmill', 2400], ['whole', 'run', 4500]])
  assert.equal(partial, false)
})
