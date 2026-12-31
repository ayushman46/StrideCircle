import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CONSENT_VERSION } from '../../server/lib/consents.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { explainRun, painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { createBrowser, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const ago = (days) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString()
const daysAgo = (days, fields = {}) => makeRun({ providerRunId: `d${days}`, startAt: ago(days), ...fields })
const plain = (value) => JSON.parse(JSON.stringify(value))
const databaseStore = () => createSupabaseStore({ getClient: () => createFakeSupabase() })

describe('answers use everything the runner told us', () => {
  /** What a route says must be exactly what the engine says for the same runner. */
  const compare = async (browser, app) => {
    const { user } = await browser.me()
    const { runs } = (await browser.get('/runs')).json
    const checkIns = await app.store.listCheckIns(user.id)
    const known = { runs, checkIns, profile: user.profile, nowIso: NOW }
    const today = (await browser.get('/today?plannedKm=9')).json
    assert.deepEqual(today.safe, plain(safeDistance({ ...known, plannedKm: 9 })))
    assert.deepEqual(today.weekly, plain(weeklyAction(known)))
    assert.deepEqual(today.pain, plain(painPattern(known)))
    assert.deepEqual(today.lastRun, { run: runs[0], explanation: plain(explainRun({ run: runs[0], runs, checkIns })), checkedIn: checkIns.some((item) => item.runId === runs[0].id) })
    assert.deepEqual((await browser.get('/plan')).json, { plan: plain(simplePlan(known)) })
    assert.deepEqual((await browser.get('/race?distanceM=21097.5')).json.race, plain(raceRange({ ...known, distanceM: 21097.5 })))
    assert.deepEqual((await browser.get('/checkins')).json, { checkIns, pain: plain(painPattern(known)) })
    return today
  }

  it('for a runner in pain', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [1, 3, 5, 8, 11, 14].map((days) => daysAgo(days)) })
    const [{ id }] = (await browser.get('/runs')).json.runs
    const added = await browser.post('/checkins', { pain: 3, area: 'shin', side: 'left', runId: id, effort: 9 })
    assert.equal(added.json.pain.status, 'see_physio')
    assert.ok(added.json.pain.runsBefore.length)
    const today = await compare(browser, app)
    assert.equal(today.safe.headline, 'Do not run today. Please see a physiotherapist first.')
    assert.doesNotMatch(JSON.stringify(today), /short and easy/)
    assert.equal(today.weekly.kind, 'see_physio')
    assert.ok((await browser.get('/plan')).json.plan.days.every((day) => day.kind === 'rest'))
  })

  it('for a runner with a goal, a race and an old injury in the profile', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: Array.from({ length: 13 }, (_, i) => daysAgo(1 + i * 2)) })
    await browser.put('/profile', {
      declaredLongestKm: 11, declaredLongestAt: '2026-12-20', goalDistanceM: 21097.5, pastInjuries: ['knee'],
      declaredRace: { distanceM: 10000, timeSec: 2900, date: '2026-12-10' },
    })
    const today = await compare(browser, app)
    assert.deepEqual([today.safe.basis, today.safe.limitKm, today.weekly.kind], ['declared', 12.1, 'stretch_long_run'])
    assert.match(today.safe.caveat, /past injury/)
    assert.equal((await browser.get('/race?distanceM=21097.5')).json.race.basis.kind, 'declared')
  })

  it('shows the latest of several syncs, and none before the first', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    app.clock.now = '2026-12-30T11:00:00.000Z'
    await browser.link('polar')
    app.clock.now = '2026-12-30T11:30:00.000Z'
    app.brands.garmin.state.runs = []
    await browser.link('garmin')
    assert.equal((await browser.get('/today')).json.sync.lastSyncAt, '2026-12-30T11:00:00.000Z')
    const [coros] = await app.store.listConnections(user.id)
    await app.store.updateConnection(coros.id, { lastSyncAt: '2026-12-30T11:20:00.000Z' })
    assert.equal((await browser.get('/today')).json.sync.lastSyncAt, '2026-12-30T11:20:00.000Z')
    const fresh = await signedIn(app, { brand: 'garmin', account: 'new', runs: [] })
    assert.equal((await fresh.get('/today')).json.sync.lastSyncAt, null)
  })
})

describe('ids that cannot be ids', () => {
  it('never reach the database, which would answer with an error', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    for (const name of ['deleteCheckIn', 'getConnection', 'getRun', 'updateRun', 'listRuns']) {
      app.store[name] = async () => { throw new Error('invalid input syntax for type uuid') }
    }
    assert.equal((await browser.delete('/checkins/not-an-id')).status, 404)
    assert.equal((await browser.delete('/connections/not-an-id')).status, 404)
    assert.equal((await browser.get('/runs/not-an-id')).status, 404)
  })
})

describe('limits', () => {
  it('last as long as they should, and no longer', async () => {
    const env = { GROQ_API_KEY: 'key' }
    const minutes = (count) => new Date(Date.parse(NOW) + count * 60_000).toISOString()
    const cases = [
      ['accuracy', 10, 60, (browser) => browser.get('/accuracy')],
      ['demo', 60, 10, (_, app) => createBrowser(app).post('/demo')],
      ['sync', 10, 10, (browser) => browser.post('/sync')],
      ['connect', 10, 30, async (_, app) => {
        const { location } = await createBrowser(app).get('/connect/coros/start?adult=1&storage=1')
        return { status: location.includes('too_many') ? 429 : 302 }
      }],
    ]
    for (const [name, lasts, max, ask] of cases) {
      const app = createTestApp({ env })
      const browser = name === 'sync' ? await signedIn(app) : createBrowser(app)
      for (let i = 0; i < max; i += 1) assert.notEqual((await ask(browser, app)).status, 429, name)
      app.clock.now = minutes(lasts - 0.1)
      assert.equal((await ask(browser, app)).status, 429, name)
      app.clock.now = minutes(lasts)
      assert.notEqual((await ask(browser, app)).status, 429, name)
    }
  })
})

describe('AI wording request', () => {
  const setup = async (answer, env = {}) => {
    const app = createTestApp({
      env: { GROQ_API_KEY: 'groq-key', ...env },
      fetchImpl: async (url) => (url.includes('groq') ? answer() : new Response('', { status: 503 })),
    })
    const browser = await signedIn(app, { runs: [1, 3, 5, 8].map((days) => daysAgo(days)) })
    await browser.put('/consents', { ai: true })
    const [{ id }] = (await browser.get('/runs')).json.runs
    const ask = async () => (await browser.post(`/runs/${id}/wording`)).json
    return { app, browser, id, ask, sent: () => app.requests.filter((item) => item.url.includes('groq')) }
  }
  const fine = (init) => Response.json({ choices: [{ message: { content: ' Fine. ' } }] }, init)

  it('carries the key, the rules and the finished facts', async () => {
    const { ask, sent, browser, id } = await setup(fine, { GROQ_MODEL: 'other-model' })
    assert.equal((await ask()).text, 'Fine.')
    const [{ init }] = sent()
    assert.equal(init.method, 'POST')
    assert.deepEqual(init.headers, { Authorization: 'Bearer groq-key', 'Content-Type': 'application/json' })
    assert.ok(init.signal instanceof AbortSignal)
    const { messages, ...options } = JSON.parse(init.body)
    // Nothing about thinking: other models refuse those fields.
    assert.deepEqual(options, { model: 'other-model', temperature: 0.2, max_completion_tokens: 1000 })
    assert.deepEqual(messages.map((item) => item.role), ['system', 'user'])
    assert.match(messages[0].content, /Do not add, change or work out any number\. Do not diagnose/)
    const { explanation } = (await browser.get(`/runs/${id}`)).json
    const facts = JSON.parse(messages[1].content)
    assert.deepEqual([facts.kind, facts.headline, facts.numbers], ['run', explanation.headline, explanation.numbers])
  })

  it('never shows the text of an answer that came with an error', async () => {
    const { ask } = await setup(() => fine({ status: 500 }))
    assert.equal((await ask()).reason, 'failed')
  })

  it('may be asked for again an hour later', async () => {
    const { ask, app } = await setup(fine)
    for (let i = 0; i < 20; i += 1) await ask()
    app.clock.now = '2026-12-30T10:59:59.000Z'
    assert.equal((await ask()).reason, 'busy')
    app.clock.now = '2026-12-30T11:00:00.000Z'
    assert.equal((await ask()).source, 'ai')
  })
})

describe('linking', () => {
  it('lists the brands with what the page needs, and nothing else', async () => {
    const listed = [{ id: 'coros', name: 'COROS', status: 'ready', note: 'A note', sendsHistory: true }]
    const app = createTestApp({ listProviders: () => [{ ...listed[0], clientSecret: 'private' }] })
    assert.deepEqual((await createBrowser(app).get('/providers')).json, { providers: listed })
  })

  it('comes back to the address in use when none is set', async () => {
    const app = createTestApp({ env: { APP_BASE_URL: '' } })
    const response = await send(app.handler, 'GET', '/api/connect/coros/start?adult=1&storage=1', {
      headers: { host: 'localhost:3000', 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(response.status, 302)
    assert.equal(app.brands.coros.named('startAuth')[0].redirectUri, 'http://localhost:3000/api/connect/coros/callback')
  })

  it('marks its cookie Secure in production', async () => {
    const app = createTestApp({ env: { NODE_ENV: 'production' } })
    const browser = createBrowser(app)
    const { headers } = await browser.get('/connect/coros/start?adult=1&storage=1')
    assert.match(headers['set-cookie'], /; Path=\/api\/connect; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/)
  })

  it('logs why a brand could not be reached, by code', async () => {
    const app = createTestApp()
    app.brands.coros.state.fail = { startAuth: providerError('temporary') }
    await createBrowser(app).get('/connect/coros/start?adult=1&storage=1')
    assert.deepEqual(app.logs, [{ where: 'connect start coros', name: 'ProviderError', code: 'temporary' }])
  })

  it('refuses a state in the very moment it runs out', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    const state = await browser.start()
    app.clock.now = '2026-12-30T10:10:00.000Z'
    assert.equal((await browser.get(`/connect/coros/callback?code=c&state=${state}`)).location, '/connect?error=state')
  })
})

describe('account', () => {
  it('saves a consent with its version before it answers', async () => {
    const app = createTestApp({ store: databaseStore() })
    const browser = await signedIn(app)
    assert.deepEqual((await browser.put('/consents', { ai: true })).json.consents, { storage: true, ai: true, adult: true })
    const { user } = await browser.me()
    const records = await app.store.listConsents(user.id)
    assert.ok(records.length === 3 && records.every((item) => item.version === CONSENT_VERSION))
  })

  it('says so when the account was deleted a moment ago', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.store.mergeProfile = async () => null
    assert.equal((await browser.put('/profile', { planWanted: true })).status, 404)
  })

  it('has removed the runs by the time it answers, and starts only the same brand again', async () => {
    const app = createTestApp({ store: databaseStore() })
    const browser = await signedIn(app, { account: 'one' })
    app.brands.coros.state.account = 'two'
    await browser.link('coros')
    await browser.link('polar')
    const { user, connections } = await browser.me()
    await browser.delete(`/connections/${connections[0].id}?runs=delete`)
    assert.deepEqual(await app.store.listRuns(user.id), [])
    const left = await app.store.listConnections(user.id)
    assert.deepEqual(left.map((item) => [item.provider, item.syncedTo]), [['coros', null], ['polar', left[1].lastSyncAt]])
    assert.ok(left[1].syncedTo)
  })

  it('exports each part in full, and leaves secrets out of lists too', async () => {
    const app = createTestApp()
    app.brands.coros.state.meta = { region: 'eu', accounts: [{ id: 1, apiKey: 'private' }], empty: null }
    const browser = await signedIn(app)
    const { user } = await browser.me()
    const { createdAt } = await app.store.getUser(user.id)
    const { json } = await browser.get('/export')
    assert.deepEqual([json.exportedAt, json.user], [NOW, { ...user, createdAt, loggedOutAt: null }])
    assert.deepEqual(json.connections, [{
      provider: 'coros', providerUserId: 'coros-account', status: 'active', meta: { region: 'eu', accounts: [{ id: 1 }], empty: null },
      createdAt: json.connections[0].createdAt, lastSyncAt: NOW, lastSyncStartedAt: NOW, fetchedUpTo: NOW, nightlyDoneAt: NOW,
      failedSyncsInARow: 0, nextNightlyTryAt: null, runIdsWithoutFullDetail: [],
    }])
    assert.ok(json.connections[0].createdAt)
    // Times that differ, so that none can stand in for another.
    const [before, later] = ['2026-12-30T09:00:00.000Z', '2026-12-30T12:00:00.000Z']
    await app.store.endSessions(user.id, before)
    app.brands.coros.state.partial = true
    app.clock.now = later
    await browser.post('/sync')
    const again = (await browser.get('/export')).json
    assert.equal(again.user.loggedOutAt, before)
    assert.deepEqual([again.connections[0].lastSyncAt, again.connections[0].fetchedUpTo], [later, NOW])
    assert.deepEqual(json.consents, ['adult', 'storage'].map((kind) => ({ kind, granted: true, version: CONSENT_VERSION, at: NOW })))
  })
})
