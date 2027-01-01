import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { oauthCookieName } from '../../server/lib/session.js'
import { BASE, createBrowser, createTestApp, NOW, providerError, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const OAUTH_COOKIE = oauthCookieName(false)

describe('linking a watch', () => {
  it('refuses to start without both consents, and calls no brand', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    for (const query of ['', '?adult=1', '?storage=1', '?adult=0&storage=1', '?adult=true&storage=true']) {
      const response = await browser.get(`/connect/coros/start${query}`)
      assert.deepEqual([response.status, response.location], [302, '/connect?error=consent'])
    }
    assert.equal(app.brands.coros.calls.length, 0)
    assert.equal(browser.jar.size, 0)
  })

  it('refuses a start sent from another site with the boxes already ticked', async () => {
    const app = createTestApp()
    const response = await createBrowser(app).get('/connect/coros/start?adult=1&storage=1', { headers: { 'sec-fetch-site': 'cross-site' } })
    assert.deepEqual([response.status, response.location], [302, '/connect?error=state'])
    assert.equal(app.brands.coros.calls.length, 0)
  })

  it('shows the boxes when the ready-ticked link comes from a chat or an email', async () => {
    const app = createTestApp()
    const start = (site) => createBrowser(app).get('/connect/coros/start?adult=1&storage=1', { headers: { 'sec-fetch-site': site } })
    assert.equal((await start('none')).location, '/connect')
    assert.equal((await start('same-site')).location, '/connect?error=state')
    assert.equal(app.brands.coros.calls.length, 0)
    assert.match((await start('same-origin')).location, /^https:\/\/brand\.example\//)
  })

  it('needs one of our own pages behind it when an older browser does not say where it came from', async () => {
    const app = createTestApp()
    const start = async (referer) => {
      const headers = { 'sec-fetch-site': undefined, ...(referer && { referer }) }
      return (await createBrowser(app).get('/connect/coros/start?adult=1&storage=1', { headers })).location
    }
    for (const referer of [undefined, '', 'nonsense', 'https://evil.example/', 'http://localhost:5173.evil.example/connect', 'https://evil.example/?http://localhost:5173/']) {
      assert.equal(await start(referer), '/connect', String(referer))
    }
    assert.equal(app.brands.coros.calls.length, 0)
    for (const referer of [`${BASE}/connect`, `${BASE}/`, 'http://localhost:8787/connect']) {
      assert.match(await start(referer), /^https:\/\/brand\.example\//, referer)
    }
  })

  it('sends somebody who tried too often back to the page, not to raw JSON', async () => {
    const app = createTestApp()
    const start = () => createBrowser(app).get('/connect/coros/start?adult=1&storage=1')
    for (let i = 0; i < 30; i += 1) await start()
    const response = await start()
    assert.deepEqual([response.status, response.location, response.text], [302, '/connect?error=too_many', undefined])
    assert.equal(app.brands.coros.named('startAuth').length, 30)
  })

  it('has the time zone from the connect link in time for the first sync', async () => {
    for (const [sent, used] of [['330', 330], ['-720', -720], ['0', 0], ['841', null], ['-721', null], ['5.5', null], ['x', null], ['', null]]) {
      const app = createTestApp()
      const browser = createBrowser(app)
      const { location } = await browser.get(`/connect/coros/start?adult=1&storage=1&utcOffsetMin=${sent}`)
      const state = new URL(location).searchParams.get('state')
      assert.equal((await browser.get(`/connect/coros/callback?code=c&state=${state}`)).location, '/welcome')
      assert.equal(app.brands.coros.named('fetchRuns')[0].utcOffsetMin, used, sent)
      const me = await browser.me()
      assert.equal(me.user.profile.utcOffsetMin ?? null, used)
      assert.equal(me.onboarded, false)
    }
  })

  it('cleans the name a brand sends, so an odd one cannot block sign-in', async () => {
    for (const [sent, kept] of [['A\u0000sha \ud83d', 'Asha \ufffd'], [' \u0000 ', null], [undefined, null]]) {
      const app = createTestApp()
      const { finishAuth } = app.brands.coros.provider
      app.brands.coros.provider.finishAuth = async (args) => ({ ...(await finishAuth(args)), displayName: sent })
      const browser = createBrowser(app)
      await browser.link()
      assert.equal((await browser.me()).user.displayName, kept)
    }
  })

  it('handles unknown brands, brands not ready and a brand that is down', async () => {
    const app = createTestApp({ listProviders: () => [{ id: 'polar', status: 'needs_setup' }, { id: 'coros', status: 'ready' }] })
    const browser = createBrowser(app)
    assert.equal((await browser.get('/connect/nike/start?adult=1&storage=1')).location, '/connect?error=not_ready')
    assert.equal((await browser.get('/connect/polar/start?adult=1&storage=1')).location, '/connect?error=not_ready')
    app.brands.coros.state.fail = { startAuth: providerError('temporary') }
    assert.equal((await browser.get('/connect/coros/start?adult=1&storage=1')).location, '/connect?error=temporary')
  })

  it('creates a runner, records consent, seals tokens and brings runs in', async () => {
    const app = createTestApp()
    app.brands.coros.state.runs = [makeRun({ providerRunId: 'a' }), makeRun({ providerRunId: 'b', startAt: '2026-12-20T06:00:00.000Z' })]
    const browser = createBrowser(app)
    const response = await browser.link()
    assert.equal(response.status, 302)
    assert.equal(response.location, '/welcome')
    assert.equal(browser.jar.has(OAUTH_COOKIE), false)

    const me = await browser.me()
    assert.equal(me.user.displayName, 'Asha')
    assert.equal(me.onboarded, false)
    assert.deepEqual(me.consents, { storage: true, adult: true })
    assert.equal(me.connections.length, 1)
    assert.deepEqual(Object.keys(me.connections[0]).sort(), ['id', 'lastSyncAt', 'moreToCome', 'needsReconnect', 'provider', 'status', 'wait'])
    assert.equal(me.connections[0].wait, null)
    assert.equal(me.connections[0].lastSyncAt, NOW)

    const consents = await app.store.listConsents(me.user.id)
    assert.deepEqual(consents.map((item) => [item.kind, item.granted, item.at]), [['adult', true, NOW], ['storage', true, NOW]])
    assert.ok(consents[0].version)

    const [connection] = await app.store.listConnections(me.user.id)
    assert.match(connection.tokens, /^v1\./)
    assert.doesNotMatch(JSON.stringify(connection), /access-token-value|refresh-token-value/)
    assert.doesNotMatch(JSON.stringify(await app.store.getProviderClient('coros')), /client-secret-value/)

    const [started] = app.brands.coros.named('startAuth')
    const [finished] = app.brands.coros.named('finishAuth')
    assert.equal(started.redirectUri, 'http://localhost:5173/api/connect/coros/callback')
    assert.equal(finished.redirectUri, started.redirectUri)
    assert.deepEqual(finished.secret, { verifier: 'verifier-value' })
    assert.deepEqual(await finished.store.getProviderClient('coros'), { clientId: 'cid', clientSecret: 'client-secret-value' })
    assert.equal((await browser.get('/runs')).json.runs.length, 2)
  })

  it('keeps the state cookie sealed, HttpOnly and limited to the connect path', async () => {
    const app = createTestApp()
    const response = await createBrowser(app).get('/connect/coros/start?adult=1&storage=1')
    const cookie = response.headers['set-cookie']
    assert.match(cookie, /^sc_oauth=v1\..*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/)
    assert.doesNotMatch(cookie, /verifier-value/)
  })

  it('records consent before any run is stored', async () => {
    const order = []
    const app = createTestApp()
    for (const name of ['addConsent', 'upsertConnection', 'upsertRuns']) {
      const original = app.store[name].bind(app.store)
      app.store[name] = (...args) => {
        order.push(name)
        return original(...args)
      }
    }
    await signedIn(app)
    assert.deepEqual(order.slice(0, 4), ['addConsent', 'addConsent', 'upsertConnection', 'upsertRuns'])
  })

  const refused = async (app, browser, path, code = 'state') => {
    const response = await browser.get(path)
    assert.equal(response.location, `/connect?error=${code}`)
    assert.equal((await browser.me()).user, null)
    return response
  }

  it('refuses a callback whose state is wrong, missing, for another brand or too old', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    await browser.start()
    await refused(app, browser, '/connect/coros/callback?code=c&state=wrong')
    await browser.start()
    await refused(app, browser, '/connect/coros/callback?code=c')
    const state = await browser.start()
    await refused(app, browser, `/connect/polar/callback?code=c&state=${state}`)
    const late = await browser.start()
    app.clock.now = '2026-12-30T10:10:01.000Z'
    await refused(app, browser, `/connect/coros/callback?code=c&state=${late}`)
    await refused(app, createBrowser(app), `/connect/coros/callback?code=c&state=${late}`)
    assert.equal(app.brands.coros.named('finishAuth').length, 0)
  })

  it('accepts each state once, even when the cookie is copied', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    const state = await browser.start()
    const copied = browser.jar.get(OAUTH_COOKIE)
    const path = `/connect/coros/callback?code=c&state=${state}`
    assert.equal((await browser.get(path)).location, '/welcome')
    const other = createBrowser(app)
    other.jar.set(OAUTH_COOKIE, copied)
    await refused(app, other, path)
    assert.equal(app.brands.coros.named('finishAuth').length, 1)
  })

  it('refuses to finish a link that was started by a different session', async () => {
    const app = createTestApp()
    const attacker = createBrowser(app)
    const state = await attacker.start()
    const victim = await signedIn(app, { account: 'victim' })
    victim.jar.set(OAUTH_COOKIE, attacker.jar.get(OAUTH_COOKIE))
    app.brands.coros.state.account = 'attacker'
    const response = await victim.get(`/connect/coros/callback?code=c&state=${state}`)
    assert.equal(response.location, '/connect?error=state')
    assert.equal((await victim.me()).connections.length, 1)
  })

  it('reports a refusal at the brand and failed exchanges without making a runner', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    let state = await browser.start()
    await refused(app, browser, `/connect/coros/callback?error=access_denied&state=${state}`, 'denied')
    for (const [failure, code] of [['denied', 'denied'], ['temporary', 'temporary'], ['reconnect', 'temporary']]) {
      app.brands.coros.state.fail = { finishAuth: providerError(failure) }
      state = await browser.start()
      await refused(app, browser, `/connect/coros/callback?code=c&state=${state}`, code)
    }
    assert.doesNotMatch(JSON.stringify(app.logs), /secret-token|code=|state=/)
  })

  it('still links when the first sync fails or hangs', async () => {
    for (const change of [{ fail: { fetchRuns: providerError('temporary') } }, { hang: 'fetchRuns' }]) {
      const app = createTestApp({ limits: { firstSyncMs: 60 } })
      Object.assign(app.brands.coros.state, change)
      const browser = createBrowser(app)
      assert.equal((await browser.link()).location, '/welcome')
      const me = await browser.me()
      assert.equal(me.connections[0].status, 'active')
      assert.equal(me.connections[0].lastSyncAt, null)
    }
  })
})

describe('who a brand account belongs to', () => {
  it('signs a known runner back in, to /today once the questions are answered', async () => {
    const app = createTestApp()
    const first = await signedIn(app)
    const { user } = await first.me()
    assert.equal((await createBrowser(app).link()).location, '/welcome')
    await first.put('/profile', {})
    assert.equal((await first.me()).onboarded, true)
    const again = createBrowser(app)
    assert.equal((await again.link()).location, '/today')
    const me = await again.me()
    assert.equal(me.user.id, user.id)
    assert.equal(me.connections.length, 1)
  })

  it('adds a second brand to the signed-in runner', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    await browser.link('polar')
    const me = await browser.me()
    assert.equal(me.user.id, user.id)
    assert.deepEqual(me.connections.map((item) => item.provider), ['coros', 'polar'])
  })

  it('never moves a brand account from one runner to another', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    const before = await ben.me()
    app.brands.coros.state.account = 'ann'
    assert.equal((await ben.link()).location, '/connect?error=already_linked')
    assert.deepEqual(await ben.me(), before)
    assert.equal((await ann.me()).connections.length, 1)
    assert.equal((await app.store.listConsents(before.user.id)).length, 2)
  })

  it('writes down the first name only after the consent', async () => {
    const app = createTestApp()
    const steps = []
    for (const name of ['createUser', 'addConsent', 'nameUser', 'upsertConnection']) {
      const act = app.store[name].bind(app.store)
      app.store[name] = (...args) => {
        steps.push(name === 'createUser' ? `createUser ${args[0].displayName ?? 'without a name'}` : name)
        return act(...args)
      }
    }
    const browser = await signedIn(app)
    assert.deepEqual(steps, ['createUser without a name', 'addConsent', 'addConsent', 'nameUser', 'upsertConnection'])
    assert.equal((await browser.me()).user.displayName, 'Asha')
    await browser.link()
    assert.equal(steps.filter((step) => step === 'nameUser').length, 1)
  })

  it('gives a demo visitor a fresh account of their own', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    await browser.post('/demo')
    const demo = await browser.me()
    assert.equal((await browser.link()).location, '/welcome')
    const me = await browser.me()
    assert.notEqual(me.user.id, demo.user.id)
    assert.equal(me.user.isDemo, false)
    assert.deepEqual(await app.store.listConnections(demo.user.id), [])
    assert.ok((await browser.get('/runs')).json.runs.every((run) => run.provider === 'coros'))
  })

  it('makes one runner when two sign-ins with a new account race', async () => {
    const now = () => new Date(NOW)
    const fake = createFakeSupabase({ now })
    const app = createTestApp({ store: createSupabaseStore({ getClient: () => fake }) })
    const [a, b] = [createBrowser(app), createBrowser(app)]
    const states = [await a.start(), await b.start()]
    const answers = await Promise.all([a, b].map((browser, i) => browser.get(`/connect/coros/callback?code=c&state=${states[i]}`)))
    assert.deepEqual(answers.map((item) => item.location), ['/welcome', '/welcome'])
    assert.equal((await a.me()).user.id, (await b.me()).user.id)
    assert.equal(fake.data.sc_users.length, 1)
    assert.equal(fake.data.sc_connections.length, 1)
  })
})

describe('INVITE_CODES', () => {
  const env = { INVITE_CODES: ' first-invite , second-invite' }
  const setup = (more = {}) => createTestApp({ env: { ...env, ...more } })

  it('lets nobody new in without a code, stores nothing and gives the access back', async () => {
    const app = setup()
    const browser = createBrowser(app)
    const { inviteOnly, invited } = await browser.me()
    assert.deepEqual([inviteOnly, invited], [true, false])
    let made = 0
    app.store.createUser = async () => { made += 1 }
    assert.equal((await browser.link()).location, '/connect?error=invite')
    assert.equal((await browser.link('polar')).location, '/connect?error=invite')
    assert.equal(made, 0)
    assert.equal(await app.store.findConnection('coros', 'coros-account'), null)
    assert.equal(app.brands.coros.named('revoke').length + app.brands.polar.named('revoke').length, 2)
    assert.equal((await browser.me()).user, null)
  })

  it('takes a code by POST, and never puts it in a cookie, an address or a log', async () => {
    const app = setup()
    const browser = createBrowser(app)
    for (const code of [undefined, null, 5, '', 'wrong-invite', 'first-invit', 'first-invite,second-invite', 'x'.repeat(5000)]) {
      const { status, json } = await browser.post('/invite', { code })
      assert.deepEqual([status, json.error.code], [400, 'bad_invite'], String(code).slice(0, 30))
    }
    assert.equal((await browser.me()).invited, false)
    const response = await browser.post('/invite', { code: ' second-invite ' })
    assert.deepEqual(response.json, { ok: true })
    assert.match(response.headers['set-cookie'], /^sc_invite=[^;]+; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=3600$/)
    const { inviteOnly, invited } = await browser.me()
    assert.deepEqual([inviteOnly, invited], [true, true])
    const start = await browser.get('/connect/coros/start?adult=1&storage=1')
    const state = new URL(start.location).searchParams.get('state')
    assert.equal((await browser.get(`/connect/coros/callback?code=c&state=${state}`)).location, '/welcome')
    assert.ok((await browser.me()).user)
    assert.equal(browser.jar.has('sc_invite'), false)
    assert.doesNotMatch(JSON.stringify([response.headers, start.headers, app.logs]), /second-invite/)
    assert.deepEqual(app.logs, [])
  })

  it('always lets people back in who have an account', async () => {
    const app = setup()
    const first = createBrowser(app)
    await first.post('/invite', { code: 'first-invite' })
    await first.link()
    const { user } = await first.me()
    await first.link('polar') // a second watch needs no code
    await first.post('/logout')
    app.clock.now = '2026-12-31T10:00:00.000Z'
    const again = createBrowser(app)
    assert.equal((await again.link()).location, '/welcome')
    assert.equal((await again.me()).user.id, user.id)
    assert.equal((await again.get('/export')).status, 200)
    assert.equal((await again.delete('/me', { confirm: 'DELETE' })).status, 200)
  })

  it('ends an invite after an hour, or when its code is taken out', async () => {
    const app = setup()
    const browser = createBrowser(app)
    await browser.post('/invite', { code: 'first-invite' })
    const later = createTestApp({ env: { ...app.env, INVITE_CODES: 'second-invite' } })
    const moved = createBrowser(later)
    for (const [name, value] of browser.jar) moved.jar.set(name, value)
    assert.equal((await moved.me()).invited, false)
    const state = await browser.start()
    for (const [name, value] of browser.jar) moved.jar.set(name, value)
    assert.equal((await moved.get(`/connect/coros/callback?code=c&state=${state}`)).location, '/connect?error=invite')
    app.clock.now = '2026-12-30T11:00:00.000Z'
    assert.equal((await browser.me()).invited, false)
    assert.equal((await browser.link()).location, '/connect?error=invite')
  })

  it('stops guessing after ten codes an hour, and is off when the setting is empty', async () => {
    const app = setup()
    for (let i = 0; i < 10; i += 1) assert.equal((await createBrowser(app).post('/invite', { code: `guess-number-${i}` })).status, 400)
    assert.equal((await createBrowser(app).post('/invite', { code: 'first-invite' })).status, 429)
    const open = createBrowser(createTestApp())
    assert.equal((await open.me()).inviteOnly, false)
    assert.equal((await open.post('/invite', { code: 'first-invite' })).status, 404)
    assert.throws(() => setup({ INVITE_CODES: ' , ' }), /INVITE_CODES is set but holds no code/)
    assert.throws(() => setup({ INVITE_CODES: 'long-enough,tiny' }), ({ message }) => /INVITE_CODES/.test(message) && !/tiny|enough/.test(message))
  })
})

describe('unlinking', () => {
  it('revokes at the brand first and keeps the runs by default', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { connections: [{ id }] } = await browser.me()
    assert.deepEqual((await browser.delete(`/connections/${id}`)).json, { ok: true, unconfirmed: [] })
    assert.equal(app.brands.coros.named('revoke')[0].tokens.accessToken, 'access-token-value')
    assert.deepEqual((await browser.me()).connections, [])
    assert.equal((await browser.get('/runs')).json.runs.length, 1)
  })

  it('says which brands did not confirm that our access ended', async () => {
    for (const change of [
      (coros) => { coros.state.fail = { revoke: providerError('temporary') } },
      (coros) => { coros.state.hang = 'revoke' },
      (coros) => { coros.state.meta = { region: 'eu' } }, // COROS named no address to ask at
    ]) {
      const app = createTestApp({ limits: { revokeMs: 30 } })
      const browser = createBrowser(app)
      if (change.toString().includes('meta')) change(app.brands.coros)
      await browser.link()
      await browser.link('polar')
      change(app.brands.coros)
      const { user, connections } = await browser.me()
      for (const { id, provider } of connections) {
        const unconfirmed = provider === 'coros' ? ['coros'] : []
        assert.deepEqual((await browser.delete(`/connections/${id}`)).json, { ok: true, unconfirmed })
      }
      const [coros] = await app.store.listConnections(user.id, { includeUnlinked: true })
      assert.equal(coros.tokens, null)
      await browser.link()
      await browser.link('polar')
      assert.deepEqual((await browser.delete('/me', { confirm: 'DELETE' })).json, { ok: true, unconfirmed: ['coros'] })
    }
  })

  it('counts tokens it cannot open as not confirmed', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { connections: [{ id }] } = await browser.me()
    await app.store.updateConnection(id, { tokens: 'broken' })
    assert.deepEqual((await browser.delete(`/connections/${id}`)).json, { ok: true, unconfirmed: ['coros'] })
  })

  it('gives back access it was granted for a watch that belongs to another account', async () => {
    const app = createTestApp()
    for (const brand of ['coros', 'polar']) {
      const ann = await signedIn(app, { brand, account: `${brand}-ann` })
      const ben = await signedIn(app, { brand, account: `${brand}-ben` })
      app.brands[brand].state.account = `${brand}-ann`
      const refused = async () => assert.equal((await ben.link(brand)).location, '/connect?error=already_linked')
      await refused()
      // Polar ends access for the whole watch account, which would cut Ann's working link.
      assert.equal(app.brands[brand].named('revoke').length, brand === 'coros' ? 1 : 0)
      const { connections: [{ id }] } = await ann.me()
      await ann.delete(`/connections/${id}`)
      const before = app.brands[brand].named('revoke').length
      await refused()
      assert.equal(app.brands[brand].named('revoke').length, before + 1)
      app.brands[brand].state.fail = { revoke: providerError('temporary') }
      await refused()
    }
    assert.deepEqual([...new Set(app.logs.map((entry) => entry.where))], ['revoke coros', 'revoke polar'])
  })

  it('deletes the runs of that brand when asked, even if the brand is down', async () => {
    const app = createTestApp({ limits: { revokeMs: 30 } })
    const browser = await signedIn(app)
    app.brands.polar.state.runs = [makeRun({ provider: 'polar', providerRunId: 'p', startAt: '2026-12-10T06:00:00.000Z' })]
    await browser.link('polar')
    app.brands.coros.state.hang = 'revoke'
    const coros = (await browser.me()).connections.find((item) => item.provider === 'coros')
    assert.equal((await browser.delete(`/connections/${coros.id}?runs=delete`)).status, 200)
    assert.deepEqual((await browser.get('/runs')).json.runs.map((run) => run.provider), ['polar'])
  })

  it('deletes the nights and race ranges of that brand too, and what other runs took from them', async () => {
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]) {
      const app = createTestApp({ store })
      const { coros, polar } = app.brands
      coros.state.sleep = [{ date: '2026-12-29', minutes: 400 }, { date: '2026-12-10', minutes: 430 }]
      const browser = await signedIn(app)
      polar.state.runs = [
        makeRun({ provider: 'polar', providerRunId: 'p1', startAt: '2026-12-10T06:00:00.000Z' }),
        makeRun({ provider: 'polar', providerRunId: 'p2', startAt: '2026-12-29T15:00:00.000Z' }),
        makeRun({ provider: 'polar', providerRunId: 'p3', startAt: '2026-12-20T06:00:00.000Z' }),
      ]
      polar.state.sleep = [{ date: '2026-12-29', minutes: 300 }, { date: '2026-12-20', minutes: 420 }]
      await browser.link('polar')
      const { user, connections } = await browser.me()
      const stored = async (list) => (await app.store[list](user.id)).map((row) => row.provider)
      const sleepOf = async () =>
        Object.fromEntries((await app.store.listRuns(user.id)).map((run) => [run.providerRunId, run.sleepMin]))
      assert.deepEqual(await sleepOf(), { 'run-1': 400, p1: 430, p2: 400, p3: 420 }) // two watches: the longest night counts
      const before = await app.store.listPredictions(user.id)
      const runs = new Map((await app.store.listRuns(user.id)).map((run) => [run.id, run.provider]))
      const restsOn = (brand) => (item) => runs.get(item.basis.runId) === brand
      assert.ok(before.some(restsOn('coros')) && before.every((item) => runs.has(item.basis.runId)))
      await app.store.savePrediction({ userId: user.id, distanceM: 5000, madeAt: '2026-12-29T08:00:00.000Z', lowSec: 1, midSec: 2, highSec: 3, basis: { kind: 'declared', runId: null } })

      const id = connections.find((item) => item.provider === 'coros').id
      assert.equal((await browser.delete(`/connections/${id}?runs=delete`)).status, 200)
      assert.deepEqual(await stored('listSleep'), ['polar', 'polar'])
      assert.deepEqual(await sleepOf(), { p1: null, p2: 300, p3: 420 })
      // Gone with the runs they were worked out from. Ranges from the other brand's runs, and from what the runner typed, stay.
      const after = await app.store.listPredictions(user.id)
      assert.deepEqual(after.map((item) => item.id).sort(), before.filter(restsOn('polar')).map((item) => item.id).concat(after.find((item) => item.basis.kind === 'declared').id).sort())
      const exported = (await browser.get('/export')).json
      assert.deepEqual(exported.sleep, [
        { provider: 'polar', date: '2026-12-20', minutes: 420 }, { provider: 'polar', date: '2026-12-29', minutes: 300 },
      ])
    }
  })

  it('keeps nights and race ranges when the runs are kept', async () => {
    const app = createTestApp()
    app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 400 }]
    const browser = await signedIn(app)
    const { user, connections: [{ id }] } = await browser.me()
    const ranges = (await app.store.listPredictions(user.id)).length
    await browser.delete(`/connections/${id}?runs=keep`)
    assert.equal((await app.store.listSleep(user.id)).length, 1)
    assert.ok(ranges)
    assert.equal((await app.store.listPredictions(user.id)).length, ranges)
  })

  it('can be tried again when deleting failed', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { connections: [{ id }] } = await browser.me()
    const { deleteRunsByProvider } = app.store
    app.store.deleteRunsByProvider = async () => {
      throw new Error('database away')
    }
    assert.equal((await browser.delete(`/connections/${id}?runs=delete`)).status, 500)
    app.store.deleteRunsByProvider = deleteRunsByProvider
    assert.equal((await browser.delete(`/connections/${id}?runs=delete`)).status, 200)
    assert.deepEqual((await browser.get('/runs')).json.runs, [])
  })

  it('lets a runner who unlinked their only watch back into the same account', async () => {
    for (const runs of ['keep', 'delete']) {
      const app = createTestApp()
      const browser = await signedIn(app)
      const { user, connections: [{ id }] } = await browser.me()
      await browser.delete(`/connections/${id}?runs=${runs}`)
      const [left] = await app.store.listConnections(user.id, { includeUnlinked: true })
      assert.deepEqual([left.providerUserId, left.status, left.tokens, left.meta], ['coros-account', 'unlinked', null, {}])
      assert.deepEqual((await browser.post('/sync')).json.results, [])
      assert.equal((await browser.delete(`/connections/${id}`)).status, 404)
      const exported = (await browser.get('/export')).json.connections
      assert.deepEqual(exported.map((item) => [item.providerUserId, item.status]), [['coros-account', 'unlinked']])

      const back = createBrowser(app)
      await back.link()
      const me = await back.me()
      assert.equal(me.user.id, user.id)
      assert.deepEqual(me.connections.map((item) => item.status), ['active'])
      assert.equal((await back.get('/runs')).json.runs.length, 1)
      assert.equal((await app.store.listConsents(user.id)).length, 4)
    }
  })

  it('removes the account id too when the runs go and another brand still leads back', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    await browser.link('polar')
    const { user, connections } = await browser.me()
    const [coros, polar] = connections
    await browser.delete(`/connections/${polar.id}?runs=keep`)
    await browser.delete(`/connections/${coros.id}?runs=delete`)
    const left = await app.store.listConnections(user.id, { includeUnlinked: true })
    assert.deepEqual(left.map((item) => [item.provider, item.status]), [['polar', 'unlinked']])
    const stranger = createBrowser(app)
    await stranger.link('coros')
    assert.notEqual((await stranger.me()).user.id, user.id)
  })

  it('leaves one way back when two watches are removed at the same moment', async () => {
    const app = createTestApp({ store: createSupabaseStore({ getClient: () => createFakeSupabase() }) })
    const browser = await signedIn(app)
    await browser.link('polar')
    const { user, connections } = await browser.me()
    const answers = await Promise.all(connections.map(({ id }) => browser.delete(`/connections/${id}?runs=delete`)))
    assert.deepEqual(answers.map((item) => item.status), [200, 200])
    const left = await app.store.listConnections(user.id, { includeUnlinked: true })
    assert.ok(left.length >= 1)
    assert.ok(left.every((item) => item.status === 'unlinked' && item.tokens === null))
  })

  it('never gives an unlinked watch to another runner', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const { connections: [{ id }] } = await ann.me()
    await ann.delete(`/connections/${id}`)
    const ben = await signedIn(app, { account: 'ben' })
    app.brands.coros.state.account = 'ann'
    assert.equal((await ben.link()).location, '/connect?error=already_linked')
    assert.equal((await ben.me()).connections.length, 1)
  })

  it('fetches a second account\'s runs again when the first account at that brand is removed', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { account: 'one' })
    app.brands.coros.state.account = 'two'
    await browser.link()
    const { user, connections } = await browser.me()
    await browser.delete(`/connections/${connections[0].id}?runs=delete`)
    const [left] = await app.store.listConnections(user.id)
    assert.deepEqual([left.providerUserId, left.syncedTo], ['two', null])
  })

  it('refuses other people\'s links, bad ids and bad choices', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    const { connections: [{ id }] } = await ann.me()
    assert.equal((await ben.delete(`/connections/${id}`)).status, 404)
    assert.equal((await ann.delete('/connections/not-an-id')).status, 404)
    assert.equal((await ann.delete(`/connections/${id}?runs=maybe`)).status, 400)
    assert.equal(app.brands.coros.named('revoke').length, 0)
    assert.equal((await ann.me()).connections.length, 1)
  })
})
