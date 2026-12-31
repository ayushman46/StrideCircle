import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { weekWindows } from '../../server/providers/coros.js'
import { createProviders } from '../../server/providers/index.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, SPORT, fakeFetch, instantSleep, json, makeFit, memoryStore } from './helpers.js'

const US = 'https://mcpus.coros.com'
const DAY = 86_400_000
const TOKENS = { accessToken: 'access-secret', refreshToken: 'refresh-secret', expiresAt: null, scope: null }
const META = { clientId: 'client-1', mcpUrl: `${US}/mcp`, tokenEndpoint: `${US}/oauth2/token`, revocationEndpoint: `${US}/oauth2/revoke` }
const text = (words, extra = {}) => ({ content: [{ type: 'text', text: words }], ...extra })
const ago = (days) => new Date(NOW - days * DAY).toISOString()
const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`

/** COROS after sign-in: `tools` answers tool calls, `files` holds Responses by path, `on` can answer anything first. */
function coros({ tools = {}, files = {}, on, now = () => NOW } = {}) {
  const toolCalls = []
  const fake = fakeFetch((call) => {
    const special = on?.(call)
    if (special) return special
    if (call.path !== '/mcp') return files[call.path]?.() ?? new Response('', { status: 404 })
    const { id, method, params } = call.json()
    if (id === undefined) return new Response(null, { status: 202 })
    if (method === 'initialize') return json({ id, result: { protocolVersion: '2025-11-25' } })
    toolCalls.push([params.name, params.arguments])
    const result = tools[params.name]?.(params.arguments) ?? text('0 records')
    return result instanceof Response ? result : json({ id, result })
  })
  const provider = createProviders({ fetchImpl: fake.fetchImpl, env: {}, now, sleep: instantSleep }).getProvider('coros')
  return { ...fake, toolCalls, provider }
}

/** Runs are { id, type, start, name, file }. `file` is a Response maker, 'refuse' or left out for a normal run. */
function withRuns(runs, more = {}) {
  const files = Object.fromEntries(runs.map((run) => [`/${run.id}.fit`, typeof run.file === 'function' ? run.file : () => new Response(makeFit({ start: run.start, seconds: 30, ...run.fit }))]))
  return coros({
    files,
    ...more,
    tools: {
      querySportRecords: ({ startDate, endDate = '99999999', limit }) => {
        const inside = runs.filter(({ start }) => {
          const date = start.slice(0, 10).replaceAll('-', '')
          return date >= startDate && date <= endDate
        })
        return { structuredContent: inside.slice(0, limit).map((run) => ({ labelId: run.id, sportType: run.type ?? 100, sportName: run.name, startTime: run.hidden ? undefined : run.start })), content: [] }
      },
      queryActivityFitFileDownloadUrls: ({ labelId }) => (runs.find((run) => run.id === labelId).file === 'refuse'
        ? text('No file', { isError: true })
        : text(`https://files.coros-cdn.com/${labelId}.fit`)),
      ...more.tools,
    },
  })
}
const sync = ({ provider }, extra = {}) => provider.fetchRuns({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: NOW_ISO, ...extra })
const ids = ({ runs }) => runs.map((run) => run.providerRunId)
const down = () => new Response('', { status: 500 })

describe('signing in', () => {
  const METADATA = {
    issuer: US, authorization_endpoint: `${US}/a`, token_endpoint: `${US}/t`, registration_endpoint: `${US}/r`,
    revocation_endpoint: `${US}/v`, userinfo_endpoint: `${US}/u`, code_challenge_methods_supported: ['plain', 'S256'],
  }
  /** The sign-in part of COROS. `metadata` and `resource` change what it says about itself. */
  function signIn({ metadata = {}, resource = {}, hint = true, on } = {}) {
    return coros({ on: (call) => {
      const special = on?.(call)
      if (special) return special
      if (call.path === '/mcp' && !call.auth) return new Response('', { status: 401, headers: hint ? { 'WWW-Authenticate': `Bearer realm="x", resource_metadata="${US}/meta"` } : {} })
      if (call.path === '/meta' || call.path === '/.well-known/oauth-protected-resource/mcp') return json({ resource: `${US}/mcp`, authorization_servers: [US], ...resource })
      if (call.path === '/.well-known/oauth-authorization-server') return json({ ...METADATA, ...metadata })
      if (call.path === '/r') return json({ client_id: 'client-1' })
      if (call.path === '/t') return json({ access_token: 'access-secret', expires_in: 60, id_token: idToken({ iss: US, aud: 'client-1', sub: '7' }) })
      return null
    } })
  }
  const start = (server, store = memoryStore()) => server.provider.startAuth({ redirectUri: REDIRECT, state: 's', store })
  const finish = async (server, change = {}) => {
    const { secret } = await start(server)
    return server.provider.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: JSON.stringify({ ...JSON.parse(secret), ...change }) })
  }

  test('the way to sign in is found with and without a hint', async () => {
    for (const hint of [true, false]) {
      const server = signIn({ hint })
      const { url, secret } = await start(server)
      assert.equal(new URL(url).searchParams.get('response_type'), 'code')
      assert.equal(new URL(url).searchParams.get('redirect_uri'), REDIRECT)
      const { verifier, ...rest } = JSON.parse(secret)
      assert.equal(verifier.length, 64)
      assert.deepEqual(rest, { clientId: 'client-1', issuer: US, resource: `${US}/mcp`, mcpUrl: 'https://mcp.coros.com/mcp', tokenEndpoint: `${US}/t`, revocationEndpoint: `${US}/v`, userinfoEndpoint: `${US}/u` })
      assert.equal(server.calls[1].path, hint ? '/meta' : '/.well-known/oauth-protected-resource/mcp')
      assert.deepEqual(server.calls.find((call) => call.path === '/r').json(), {
        client_name: 'Stride Circle', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'openid mcp.tools offline_access',
      })
    }
    const bare = JSON.parse((await start(signIn({ metadata: { revocation_endpoint: undefined, userinfo_endpoint: undefined } }))).secret)
    assert.deepEqual([bare.revocationEndpoint, bare.userinfoEndpoint], [null, null])
  })

  test('sign-in details that do not add up, or point elsewhere, are refused', async () => {
    const evil = 'https://evil.example/x'
    for (const setup of [
      { metadata: { issuer: 'https://mcpeu.coros.com' } }, { metadata: { code_challenge_methods_supported: ['plain'] } }, { metadata: { code_challenge_methods_supported: undefined } },
      ...['authorization_endpoint', 'token_endpoint', 'registration_endpoint', 'revocation_endpoint', 'userinfo_endpoint'].map((name) => ({ metadata: { [name]: evil } })),
      { resource: { resource: evil } }, { resource: { authorization_servers: [evil] } }, { resource: { authorization_servers: undefined } },
    ]) {
      const server = signIn(setup)
      await assert.rejects(start(server), { code: 'denied' }, JSON.stringify(setup))
      assert.ok(!server.calls.some((call) => call.path === '/r' || call.host === 'evil.example'))
    }
    // An answer without a sign-in demand is not the COROS we know.
    await assert.rejects(start(coros()), { code: 'temporary' })
    await assert.rejects(start(signIn({ on: (call) => (call.path === '/meta' ? new Response('', { status: 404 }) : null) })), { code: 'temporary' })
  })

  test('a failed registration is not saved, a saved one is used for 30 days', async () => {
    for (const [answer, code] of [[() => new Response('', { status: 403 }), 'denied'], [() => json({}), 'temporary']]) {
      const store = memoryStore()
      const server = signIn({ on: (call) => (call.path === '/r' ? answer() : null) })
      await assert.rejects(start(server, store), { code })
      assert.equal(store.clients.size, 0)
      assert.equal(server.calls.filter((call) => call.path === '/r').length, 1)
    }
    const KEY = `coros:${US}:${REDIRECT}`
    const failing = (call) => (call.path === '/r' ? new Response('', { status: 500 }) : null)
    const withSaved = async (saved, on) => {
      const store = memoryStore()
      store.clients.set(KEY, saved)
      const server = signIn({ on })
      const clientId = new URL((await start(server, store)).url).searchParams.get('client_id')
      return [clientId, server.calls.filter((call) => call.path === '/r').length, store.clients.get(KEY)]
    }
    const kept = (days, extraMs = 0) => ({ clientId: 'kept-1', registeredAt: new Date(NOW - days * DAY + extraMs).toISOString() })
    assert.deepEqual(await withSaved(kept(0)), ['kept-1', 0, kept(0)])
    assert.deepEqual(await withSaved(kept(30, 1)), ['kept-1', 0, kept(30, 1)])
    // From 30 days on, and for one saved before we kept the date, COROS is asked again: it may have forgotten this app.
    const fresh = { clientId: 'client-1', registeredAt: NOW_ISO }
    assert.deepEqual(await withSaved(kept(30)), ['client-1', 1, fresh])
    assert.deepEqual(await withSaved({ clientId: 'kept-1' }), ['client-1', 1, fresh])
    // If COROS does not answer then, the saved one is still the best we have, and it stays saved as it was.
    assert.deepEqual(await withSaved(kept(40), failing), ['kept-1', 1, kept(40)])
    await assert.rejects(start(signIn({ on: failing }), memoryStore()), { code: 'temporary' })
  })

  test('after sign-in COROS says which region the account is in', async () => {
    const region = (answer) => signIn({ on: (call) => (call.host === 'mcp.coros.com' && call.auth ? answer() : null) })
    const moved = (to) => () => new Response(null, { status: 307, headers: { Location: to } })
    const account = await finish(region(moved('https://mcpeu.coros.com/mcp')))
    assert.deepEqual(account.meta, { clientId: 'client-1', issuer: US, tokenEndpoint: `${US}/t`, revocationEndpoint: `${US}/v`, mcpUrl: 'https://mcpeu.coros.com/mcp' })
    assert.deepEqual([account.providerUserId, account.displayName], ['mcpus.coros.com:7', null])
    for (const answer of [down, () => new Response('', { status: 403 }), () => { throw new Error('down') }]) assert.equal((await finish(region(answer), { mcpUrl: `${US}/mcp` })).meta.mcpUrl, `${US}/mcp`)
    await assert.rejects(finish(region(moved('https://evil.example/mcp'))), { code: 'denied' })
  })

  test('an expired code, a foreign token address and a missing account end the sign-in', async () => {
    const token = (answer) => signIn({ on: (call) => (call.path === '/t' ? answer() : null) })
    await assert.rejects(finish(token(() => new Response('{}', { status: 400 }))), { code: 'reconnect' })
    const server = signIn()
    await assert.rejects(finish(server, { tokenEndpoint: 'https://evil.example/t' }), { code: 'denied' })
    assert.ok(!server.calls.some((call) => call.host === 'evil.example'))
    const bare = () => json({ access_token: 'access-secret' })
    await assert.rejects(finish(token(bare), { userinfoEndpoint: 'https://evil.example/u' }), { code: 'denied' })
    await assert.rejects(finish(token(bare)), { code: 'denied' })
    await assert.rejects(finish(token(bare), { userinfoEndpoint: null }), { code: 'denied' })
    await assert.rejects(finish(token(() => json({ access_token: 'a', id_token: 'nonsense' }))), { code: 'denied' })
    const info = signIn({ on: (call) => (call.path === '/t' ? bare() : call.path === '/u' ? json({ sub: 8 }) : null) })
    assert.equal((await finish(info)).providerUserId, 'mcpus.coros.com:8')
    assert.equal(info.calls.find((call) => call.path === '/u').auth, 'Bearer access-secret')
  })

  test('an email address is one account however it is written', async () => {
    const id = async (sub) => (await finish(signIn({ on: (call) => (call.path === '/t' ? json({ access_token: 'a', id_token: idToken({ iss: US, aud: 'client-1', sub }) }) : null) }))).providerUserId
    assert.equal(await id('Runner@Example.org'), await id('runner@example.org'))
  })

  test('sign-in details are asked for again when COROS was busy, a code and a registration are not', async () => {
    const seen = new Set()
    const busyOnce = signIn({ on: (call) => {
      if (['/mcp', '/r', '/t'].includes(call.path) || seen.has(call.path)) return null
      seen.add(call.path)
      return new Response('', { status: 503 })
    } })
    await start(busyOnce)
    assert.deepEqual([...seen], ['/meta', '/.well-known/oauth-authorization-server'])
    for (const path of ['/r', '/t']) {
      const server = signIn({ on: (call) => (call.path === path ? new Response('', { status: 503 }) : null) })
      await assert.rejects(finish(server), { code: 'temporary' })
      assert.equal(server.calls.filter((call) => call.path === path).length, 1)
    }
  })

  test('tokens are renewed from a day before they end, and not without a refresh token', async () => {
    const server = coros({ on: () => json({ access_token: 'new' }) })
    const refresh = (ms, tokens = {}) => server.provider.refresh({ tokens: { ...TOKENS, expiresAt: new Date(NOW + ms).toISOString(), ...tokens }, meta: META })
    assert.equal(await refresh(DAY + 1), null)
    assert.deepEqual([(await refresh(DAY)).accessToken, (await refresh(DAY)).refreshToken], ['new', 'refresh-secret'])
    await assert.rejects(refresh(0, { refreshToken: null }), { code: 'reconnect' })
    await assert.rejects(server.provider.refresh({ tokens: { ...TOKENS, expiresAt: NOW_ISO }, meta: { ...META, tokenEndpoint: 'https://evil.example/' } }), { code: 'denied' })
    assert.ok(server.calls.every((call) => call.host === 'mcpus.coros.com'))
  })

  test('disconnecting tells COROS once, and a dead token is fine, but a refusal is not a confirmation', async () => {
    const revoke = async (status, { tokens = TOKENS, meta = META } = {}) => {
      const server = coros({ on: () => new Response('', { status }) })
      await server.provider.revoke({ tokens, meta })
      return server.calls.map((call) => call.form())
    }
    for (const status of [200, 400]) assert.equal((await revoke(status)).length, 1)
    // 401 may mean COROS no longer knows this app, and then the token could still work.
    await assert.rejects(revoke(401), { code: 'reconnect' })
    await assert.rejects(revoke(403), { code: 'denied' })
    await assert.rejects(revoke(500), { code: 'temporary' })
    await assert.rejects(revoke(200, { meta: { ...META, revocationEndpoint: 'https://evil.example/' } }), { code: 'denied' })
    assert.deepEqual(await revoke(200, { tokens: { ...TOKENS, refreshToken: null } }), [{ token: 'access-secret', token_type_hint: 'access_token', client_id: 'client-1' }])
    assert.deepEqual([await revoke(200, { meta: { ...META, revocationEndpoint: null } }), await revoke(200, { meta: null })], [[], []])
  })
})

describe('which runs are brought in', () => {
  test('nothing from before the start, by the list or by the file', async () => {
    const start = new Date(NOW - 20 * DAY).toISOString()
    const before = new Date(NOW - 20 * DAY - 60_000).toISOString()
    const server = withRuns([{ id: 'edge', start }, { id: 'listed-old', start: before }, { id: 'file-old', start: before, hidden: true }])
    assert.deepEqual(ids(await sync(server)), ['edge'])
    assert.ok(!server.toolCalls.some(([, args]) => args.labelId === 'listed-old'), 'no file is spent on it')
    assert.ok(server.toolCalls.some(([, args]) => args.labelId === 'file-old'))
  })

  test('a code that once was a run is always asked for, one that was not is asked for once', async () => {
    const ride = { sport: SPORT.cycling }
    const server = withRuns([
      { id: 'mix-1', type: 1, start: ago(1) }, { id: 'mix-2', type: 1, start: ago(2), fit: ride }, { id: 'mix-3', type: 1, start: ago(3) },
      { id: 'ride-1', type: 2, start: ago(4), fit: ride }, { id: 'ride-2', type: 2, start: ago(5) }, { id: 'swim-1', type: 3, start: ago(6), name: 'Swim' },
    ])
    const result = await sync(server)
    assert.deepEqual([ids(result), result.partial], [['mix-1', 'mix-3'], false])
    assert.deepEqual(server.toolCalls.filter(([, args]) => args.labelId).map(([, args]) => args.labelId), ['mix-1', 'mix-2', 'mix-3', 'ride-1'])
    assert.deepEqual(server.toolCalls.find(([, args]) => args.labelId)[1], { labelId: 'mix-1', sportType: 1 })
  })

  test('the newest runs come first, runs without a time last', async () => {
    const server = withRuns([{ id: 'none', start: ago(1), hidden: true }, { id: 'older', start: ago(2) }, { id: 'newer', start: ago(1) }])
    assert.deepEqual(ids(await sync(server)), ['newer', 'older', 'none'])
  })

  test('a day with a full page may hide runs, and that is said', async () => {
    const same = (count) => Array.from({ length: count }, (_, i) => ({ id: `run-${i}`, start: ago(2), type: 9, name: 'Ride' }))
    assert.equal((await sync(withRuns(same(19)))).partial, false)
    const server = withRuns(same(20))
    assert.equal((await sync(server)).partial, true)
    const asked = server.toolCalls.map(([, { startDate, endDate }]) => [startDate, endDate])
    assert.ok(asked.some(([from, to]) => from === '20261228' && to === '20261228'))
    assert.ok(asked.every(([from, to]) => to === undefined || from <= to))
    assert.ok(asked.slice(0, 2).every(([, to]) => to === undefined), 'the newest part stays open-ended')
  })

  test('a run that is listed twice is fetched once', async () => {
    const server = withRuns([{ id: 'run-1', start: ago(1) }], { tools: { querySportRecords: () => ({ structuredContent: [{ labelId: 'run-1', sportType: 100 }] }) } })
    assert.deepEqual(ids(await sync(server)), ['run-1'])
    assert.equal(server.toolCalls.filter(([name]) => name !== 'querySportRecords').length, 1)
  })

  test('weeks meet without a gap or an overlap', () => {
    assert.deepEqual(weekWindows(ago(14), NOW_ISO).map(({ args }) => args), [
      { startDate: '20261224' }, { startDate: '20261217', endDate: '20261223' }, { startDate: '20261215', endDate: '20261216' },
    ])
    assert.deepEqual(weekWindows(NOW_ISO, NOW_ISO).map(({ args }) => args), [{ startDate: '20261229' }])
    assert.deepEqual(weekWindows(ago(-3), NOW_ISO).length, 1)
  })
})

describe('when COROS struggles', () => {
  const list = (...files) => files.map((file, i) => ({ id: `run-${i + 1}`, start: ago(i + 1), file }))

  test('a missing file is final, a busy one is asked for again', async () => {
    const one = async (file) => {
      const { runs, partial } = await sync(withRuns(list(file, undefined)))
      return [runs.length, partial]
    }
    assert.deepEqual(await one(() => new Response('', { status: 404 })), [1, false])
    assert.deepEqual(await one(down), [1, true])
    assert.deepEqual(await one(() => { throw new Error('down') }), [1, true])
    assert.deepEqual(await one('refuse'), [1, false])
  })

  test('three failures in a row end the sync, a success in between starts the count again', async () => {
    const broken = withRuns(list(down, down, down, undefined))
    await assert.rejects(sync(broken), { code: 'temporary' })
    assert.ok(!broken.toolCalls.some(([, args]) => args.labelId === 'run-4'))
    assert.deepEqual(await sync(withRuns(list(undefined, down, down, down, undefined))).then((r) => [ids(r), r.partial]), [['run-1'], true])
    assert.deepEqual(await sync(withRuns(list(down, down, undefined, down, down, undefined))).then((r) => [ids(r), r.partial]), [['run-3', 'run-6'], true])
  })

  test('two refusals are two activities without a file, three and nothing else is suspicious', async () => {
    const partial = async (...files) => (await sync(withRuns(list(...files)))).partial
    assert.deepEqual([await partial('refuse', 'refuse'), await partial('refuse', 'refuse', 'refuse'), await partial('refuse', 'refuse', 'refuse', () => new Response('junk'))], [false, true, false])
  })

  test('a lost permission is never hidden behind the runs already read', async () => {
    for (const [status, code] of [[401, 'reconnect'], [403, 'denied']]) {
      let asked = 0
      const server = withRuns(list(undefined, undefined), { tools: {
        queryActivityFitFileDownloadUrls: ({ labelId }) => ((asked += 1) > 1 ? new Response('', { status }) : text(`https://files.coros-cdn.com/${labelId}.fit`)),
      } })
      await assert.rejects(sync(server), { code })
    }
  })

  test('time is kept, in the list and in a file that does not come', async () => {
    let clock = NOW
    const slow = withRuns([], { now: () => clock, tools: { querySportRecords: () => {
      clock += 20_000
      return text('0 records')
    } } })
    assert.deepEqual(await sync(slow, { deadlineAt: NOW + 30_000 }), { runs: [], partial: true, filesUsed: 0 })
    assert.equal(slow.toolCalls.length, 1)

    const late = () => new Promise((resolve) => { setTimeout(() => resolve(new Response('', { status: 404 })), 600) })
    const hanging = withRuns(list(undefined, late), { now: Date.now })
    assert.deepEqual(await sync(hanging, { deadlineAt: Date.now() + 500 }).then((r) => [ids(r), r.partial, r.filesUsed, r.fileLimit]), [['run-1'], true, 2, undefined])
  })

  test('a large file is still read', async () => {
    const { runs, partial } = await sync(withRuns(list(() => new Response(Buffer.alloc(6 * 1024 * 1024)), undefined)))
    assert.deepEqual([runs.length, partial], [1, false], 'it is not a run, which is an answer; too large to read would be a failure')
  })

  test('a file sent at once needs no link, and the limit holds in the middle of a run', async () => {
    const blob = makeFit({ start: ago(1), seconds: 30 }).toString('base64')
    const inline = withRuns(list(undefined), { tools: { queryActivityFitFileDownloadUrls: () => ({ content: [{ type: 'resource', resource: { blob } }] }) } })
    assert.equal((await sync(inline)).runs.length, 1)
    assert.equal(inline.toolCalls.filter(([name]) => name === 'downloadActivityFitFiles').length, 0)
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `run-${i}`, start: ago(i / 5) }))
    const odd = withRuns(many, { tools: {
      queryActivityFitFileDownloadUrls: ({ labelId }) => text(labelId === 'run-0' ? 'https://files.coros-cdn.com/run-0.fit' : 'no link'),
      downloadActivityFitFiles: ({ labelId }) => text(`https://files.coros-cdn.com/${labelId}.fit`),
    } })
    const cut = await sync(odd)
    assert.deepEqual([cut.runs.length, cut.partial, cut.filesUsed, cut.fileLimit], [20, true, 40, true])
    const files = odd.toolCalls.filter(([name]) => name !== 'querySportRecords')
    assert.equal(files.length, 40)
    assert.deepEqual(files.find(([name]) => name === 'downloadActivityFitFiles')[1], { labelId: 'run-1', sportType: 100 })
  })

  test('the second tool counts as a file too', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `run-${i}`, start: ago(i / 5) }))
    const server = withRuns(many, { tools: {
      queryActivityFitFileDownloadUrls: () => text('no link'),
      downloadActivityFitFiles: ({ labelId }) => text(`https://files.coros-cdn.com/${labelId}.fit`),
    } })
    const { runs, partial, filesUsed, fileLimit } = await sync(server)
    assert.deepEqual([runs.length, partial, filesUsed, fileLimit], [20, true, 40, true])
    assert.equal(server.toolCalls.filter(([name]) => name !== 'querySportRecords').length, 40)
    const nothing = withRuns(list(undefined), { tools: { queryActivityFitFileDownloadUrls: () => text('no link'), downloadActivityFitFiles: () => text('nor here') } })
    assert.deepEqual(await sync(nothing), { runs: [], partial: false, filesUsed: 2 })
  })

  test('file links may move a few times, never to an address of our own', async () => {
    const move = (to) => () => new Response(null, { status: 302, headers: to ? { Location: to } : {} })
    const get = async (files) => {
      const server = withRuns([{ id: 'run-1', start: ago(1), file: files.shift() }], { on: (call) => (/^\/hop/.test(call.path) ? files.shift()() : null) })
      return { count: (await sync(server)).runs.length, calls: server.calls }
    }
    const fit = () => new Response(makeFit({ start: ago(1), seconds: 30 }))
    const three = await get([move('/hop1'), move('/hop2'), move('https://cdn.other.org/hop3'), fit])
    assert.equal(three.count, 1)
    assert.ok(three.calls.filter((call) => call.path !== '/mcp').every((call) => call.auth === null && call.headers.get('accept') === '*/*'))
    assert.equal((await get([move('/hop1'), move('/hop2'), move('/hop3'), move('/hop4'), fit])).count, 0)
    assert.equal((await get([move('https://10.0.0.1/hop1'), fit])).count, 0)
    assert.equal((await get([move(null), fit])).count, 0)
  })
})

describe('sleep', () => {
  const nights = (...rows) => ({ structuredContent: rows.map(([date, sleepMinutes]) => ({ date, sleepMinutes })), content: [] })
  const sleep = ({ provider }, extra = {}) => provider.fetchSleep({ tokens: TOKENS, meta: META, sinceIso: SINCE_ISO, nowIso: NOW_ISO, ...extra })

  test('nights are in order and none is from before the start', async () => {
    const server = coros({ tools: { querySleepOverview: ({ days }) => (days ? nights(['2026-12-29', 420], ['2026-12-28', 410]) : nights(['2026-12-10', 400], ['2026-12-09', 390])) } })
    assert.deepEqual((await sleep(server)).map((night) => night.date), ['2026-12-10', '2026-12-28', '2026-12-29'])
  })
  test('a failure later on keeps the nights already read, a failure at first is a failure', async () => {
    const half = coros({ tools: { querySleepOverview: ({ days }) => (days ? nights(['2026-12-29', 420]) : text('sorry', { isError: true })) } })
    assert.deepEqual(await sleep(half), [{ date: '2026-12-29', minutes: 420 }])
    assert.equal(half.toolCalls.length, 2)
    await assert.rejects(sleep(coros({ tools: { querySleepOverview: () => text('sorry', { isError: true }) } })), { code: 'temporary' })
  })
  test('one more day is asked for once it can be tomorrow somewhere', async () => {
    const days = async (time) => {
      const server = coros()
      await sleep(server, { nowIso: `2026-12-29T${time}Z` })
      return server.toolCalls[0][1].days
    }
    assert.deepEqual([await days('10:00:00.000'), await days('10:00:00.001'), await days('00:00:00.000')], [7, 8, 7])
  })
  test('it takes a few seconds at most', async () => {
    let clock = NOW
    const server = coros({ now: () => clock, tools: { querySleepOverview: () => {
      clock += 4_500
      return nights(['2026-12-29', 420])
    } } })
    await sleep(server)
    assert.equal(server.toolCalls.length, 1)
    const none = coros()
    await sleep(none, { deadlineAt: NOW })
    assert.equal(none.toolCalls.length, 0)
  })
})
