import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SESSION_COOKIE, signSession } from '../../server/lib/session.js'
import { createStore } from '../../server/store/index.js'
import { createSampleStore } from '../../server/store/sample.js'
import { makeRun } from './helpers/data.js'
import { BASE, createBrowser, createTestApp, NOW, send } from './helpers/app.js'

const SECRET = 's'.repeat(48)
const HOUR_MS = 3_600_000
const later = (hours) => new Date(Date.parse(NOW) + hours * HOUR_MS).toISOString()

/** One server instance. Every one has its own memory and shares only the secret with the others. */
const createInstance = (options = {}, at = NOW) => {
  const clock = { now: at }
  const store = createSampleStore({ now: () => new Date(clock.now), ...options })
  const app = createTestApp({
    store,
    now: () => new Date(clock.now),
    env: { STORE: 'sample', NODE_ENV: 'production', SESSION_SECRET: SECRET, TOKEN_ENCRYPTION_KEY: undefined, DEMO_MODE: undefined, CRON_SECRET: 'cron', GARMIN_WEBHOOK_SECRET: 'hook' },
  })
  return { ...app, clock }
}

/** The same browser, now answered by another instance. */
const moveTo = (app, browser) => {
  const moved = createBrowser(app)
  for (const [name, value] of browser.jar) moved.jar.set(name, value)
  return moved
}

describe('STORE=sample', () => {
  it('gives the same runner on an instance that never saw them', async () => {
    const [one, two] = [createInstance(), createInstance()]
    const first = createBrowser(one)
    assert.equal((await first.post('/demo')).status, 201)
    const second = moveTo(two, first)
    const me = await second.me()
    assert.deepEqual(me, await first.me())
    assert.deepEqual([me.user.isDemo, me.onboarded, me.demoAvailable, me.sampleOnly], [true, true, true, true])

    const { runs } = (await first.get('/runs')).json
    assert.ok(runs.length > 10)
    const race = runs.find((run) => run.isRace)
    for (const path of ['/today', '/today?plannedKm=12', '/runs', `/runs/${runs[0].id}`, `/runs/${race.id}`, '/race?distanceM=5000', '/records', '/plan', '/checkins']) {
      const [a, b] = [await first.get(path), await second.get(path)]
      assert.equal(a.status, 200, path)
      assert.deepEqual(b.json, a.json, path)
    }
    assert.equal((await second.get('/race?distanceM=5000')).json.history.total, 1)
    assert.deepEqual((await second.get('/export')).json, (await first.get('/export')).json)
    assert.deepEqual([one.logs, two.logs, one.requests, two.requests], [[], [], [], []])
  })

  it('starts the sample runner\'s days where the visitor is, not where the server is', async () => {
    // 00:50 on 31 December in India. For the server it is still 19:20 on the 30th.
    const AT = '2026-12-30T19:20:00.000Z'
    const open = async (body, instance = createInstance({}, AT)) => {
      const browser = createBrowser(instance)
      assert.equal((await browser.post('/demo', body)).status, 201)
      return browser
    }
    const firstDay = async (browser) => (await browser.get('/plan')).json.plan.days[0].dateIso
    const india = await open({ utcOffsetMin: 330 })
    assert.equal(await firstDay(india), '2026-12-31') // was 2026-12-30
    const { runs } = (await india.get('/runs')).json
    assert.ok(runs.length > 10 && runs.every((run) => run.utcOffsetMin === 330 && run.startAt <= AT))
    assert.equal((await india.me()).user.profile.utcOffsetMin, 330)
    assert.equal((await india.get('/today')).json.safe.status, 'ok')
    assert.equal((await india.get('/race?distanceM=5000')).json.history.total, 1)
    // The runs are at the same hours of the visitor's day as they are for a visitor in UTC.
    const utc = await open(undefined)
    assert.equal(await firstDay(utc), '2026-12-30')
    const hours = (list, offsetMin) => list.map((run) => new Date(Date.parse(run.startAt) + offsetMin * 60_000).toISOString().slice(11, 16))
    assert.deepEqual(hours(runs, 330), hours((await utc.get('/runs')).json.runs, 0))

    // Another instance builds the same runner from the cookie alone, zone included.
    const elsewhere = moveTo(createInstance({}, AT), india)
    for (const path of ['/plan', '/today', '/runs', '/race?distanceM=5000', '/records', '/checkins', '/me']) {
      assert.deepEqual((await elsewhere.get(path)).json, (await india.get(path)).json, path)
    }
    // West of UTC it can still be the day before.
    const hawaii = await open({ utcOffsetMin: -600 }, createInstance({}, '2026-12-31T05:00:00.000Z'))
    assert.equal(await firstDay(hawaii), '2026-12-30')
    // Anything that is not a real zone is ignored, and the sample follows UTC as it did.
    for (const utcOffsetMin of [100000, -721, 5.5, '330', null, {}, 'Asia/Kolkata']) {
      assert.equal(await firstDay(await open({ utcOffsetMin })), '2026-12-30', JSON.stringify(utcOffsetMin))
    }
    // A zone the visitor did not sign cannot be put into the cookie afterwards.
    const [name, value] = [...india.jar][0]
    const forged = createBrowser(createInstance({}, AT))
    const [payload, signature] = value.split('.')
    const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), tz: 0 })).toString('base64url')
    forged.jar.set(name, `${changed}.${signature}`)
    assert.equal((await forged.me()).user, null)
  })

  it('builds one runner when a page asks for everything at once', async () => {
    const first = createBrowser(createInstance())
    await first.post('/demo')
    const second = moveTo(createInstance(), first)
    const answers = await Promise.all(['/runs', '/today', '/checkins', '/runs', '/export'].map((path) => second.get(path)))
    assert.deepEqual(answers.map((item) => item.status), [200, 200, 200, 200, 200])
    const counts = [answers[0].json.runs, answers[3].json.runs, answers[4].json.runs].map((runs) => runs.length)
    assert.equal(new Set(counts).size, 1)
    assert.ok(counts[0] > 10)
  })

  it('lets a visitor change things, on whichever instance answers', async () => {
    const instances = [createInstance(), createInstance()]
    const first = createBrowser(instances[0])
    await first.post('/demo')
    const second = moveTo(instances[1], first)
    const [run] = (await first.get('/runs')).json.runs
    for (const browser of [second, first]) {
      const added = await browser.post('/checkins', { runId: run.id, pain: 1, area: 'knee' })
      assert.equal(added.status, 201)
      const other = browser === first ? second : first
      assert.deepEqual((await other.delete(`/checkins/${added.json.checkIn.id}`)).json, { ok: true })
      assert.equal((await browser.put(`/runs/${run.id}`, { isRace: true, raceDistanceM: 5000 })).status, 200)
      assert.equal((await browser.put('/profile', { goalDistanceM: 21097.5 })).status, 200)
      assert.equal((await browser.put('/consents', { ai: true })).status, 200)
      assert.equal((await browser.post(`/runs/${run.id}/wording`)).json.reason, 'demo')
      assert.deepEqual((await browser.post('/sync')).json, { results: [] })
    }
    assert.deepEqual((await second.post('/logout')).json, { ok: true, everywhere: false })
    assert.equal((await second.me()).user, null)
    assert.deepEqual((await first.delete('/me', { confirm: 'DELETE' })).json, { ok: true, unconfirmed: [] })
    assert.equal((await first.get('/runs')).status, 401)
    assert.deepEqual(instances.flatMap((app) => app.logs), [])
  })

  it('ends after a day, with the same runs until then', async () => {
    const one = createInstance()
    const first = createBrowser(one)
    const { headers } = await first.post('/demo')
    assert.match(headers['set-cookie'], /Max-Age=86400; Secure$/)
    const { runs } = (await first.get('/runs')).json
    const next = await moveTo(createInstance({}, later(23)), first).get('/runs')
    assert.deepEqual(next.json.runs, runs)
    assert.equal(next.headers['set-cookie'], undefined)
    one.clock.now = later(25)
    assert.equal((await first.get('/runs')).status, 401)
    assert.equal((await moveTo(createInstance({}, later(25)), first).me()).user, null)
  })

  it('brings back only sessions it marked and signed itself', async () => {
    const uid = '00000000-0000-4000-8000-000000000001'
    const times = { iat: Date.parse(NOW), exp: Date.parse(later(5)) }
    const open = async (token) => {
      const browser = createBrowser(createInstance())
      browser.jar.set(SESSION_COOKIE, token)
      return (await browser.me()).user
    }
    assert.equal((await open(signSession({ uid, ...times, sample: true }, SECRET))).id, uid)
    assert.equal(await open(signSession({ uid, ...times }, SECRET)), null) // a real runner's cookie
    assert.equal(await open(signSession({ uid, ...times, sample: true }, 'z'.repeat(48))), null)
    // And with a real store, the mark is worth nothing.
    const real = createTestApp({ env: { SESSION_SECRET: SECRET } })
    const browser = createBrowser(real)
    browser.jar.set(SESSION_COOKIE, signSession({ uid, ...times, sample: true }, SECRET))
    assert.equal((await browser.me()).user, null)
    assert.equal((await browser.me()).sampleOnly, false)
  })

  it('refuses every way in for a real runner, and stores nothing', async () => {
    const app = createInstance()
    const writes = []
    for (const name of ['createUser', 'upsertConnection', 'updateConnection', 'upsertRuns', 'upsertSleep', 'addConsent', 'saveProviderClient', 'savePrediction']) {
      const real = app.store[name]
      app.store[name] = function record(...args) {
        writes.push(name)
        return real.apply(this, args)
      }
    }
    app.brands.garmin.provider.parseWebhook = () => assert.fail('a push was read')
    const browser = createBrowser(app)
    const { providers } = (await browser.get('/providers')).json
    assert.ok(providers.length && providers.every((item) => item.status === 'needs_setup' && item.note === 'Linking is not open yet.'))
    for (const brand of ['coros', 'polar', 'fitbit', 'garmin', 'nonsense']) {
      for (const headers of [{}, { 'sec-fetch-site': 'none' }, { 'sec-fetch-site': 'same-origin' }]) {
        const start = await browser.get(`/connect/${brand}/start?adult=1&storage=1`, { headers })
        assert.deepEqual([start.status, start.location, start.headers['set-cookie']], [302, '/connect?error=not_ready', undefined])
      }
      const back = await browser.get(`/connect/${brand}/callback?code=c&state=s`)
      assert.equal(back.location, '/connect?error=not_ready')
    }
    const push = await send(app.handler, 'POST', '/api/webhooks/garmin/hook', { body: { runs: [{ providerUserId: 'x', run: makeRun() }] } })
    assert.equal(push.status, 404)
    const cron = await send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer cron' } })
    assert.deepEqual(cron.json, { synced: 0, failed: 0, skipped: 0, demosDeleted: 0 })
    assert.equal((await browser.post('/sync')).status, 401)
    assert.deepEqual(writes, [])
    assert.deepEqual(Object.values(app.brands).flatMap((brand) => brand.calls), [])
    assert.deepEqual(app.requests, [])
  })

  it('refuses real data in the store itself, whatever a route does', async () => {
    const store = createSampleStore()
    const refused = { code: 'sample_only' }
    await assert.rejects(store.createUser({ displayName: 'Real', isDemo: false }), refused)
    await assert.rejects(store.createUser({}), refused)
    const { id } = await store.createUser({ isDemo: true })
    await assert.rejects(store.upsertConnection({ userId: id, provider: 'coros', providerUserId: 'c', tokens: 't' }), refused)
    await assert.rejects(store.upsertRuns(id, [makeRun()]), refused)
    await assert.rejects(store.saveProviderClient('coros', 'v'), refused)
    assert.deepEqual(await store.listRuns(id), [])
  })

  it('holds a limited number of runners, and brings an old one back when it returns', async () => {
    const app = createInstance({ maxRunners: 3 })
    const browsers = []
    for (let i = 0; i < 5; i += 1) {
      browsers.push(createBrowser(app))
      await browsers[i].post('/demo')
      await browsers[0].me() // keeps coming back, so it is never the one to go
    }
    const ids = browsers.map((browser) => JSON.parse(Buffer.from(browser.jar.get(SESSION_COOKIE).split('.')[0], 'base64url')).uid)
    const held = async () => (await Promise.all(ids.map(async (id) => (await app.store.listRuns(id)).length > 0))).map(Number)
    assert.deepEqual(await held(), [1, 0, 0, 1, 1])
    assert.ok((await browsers[1].get('/runs')).json.runs.length > 10)
    assert.equal((await held()).reduce((a, b) => a + b), 3)

    app.clock.now = later(24.5)
    await createBrowser(app).post('/demo')
    assert.deepEqual(await held(), [0, 0, 0, 0, 0])
  })

  it('does not let one visitor fill the memory', async () => {
    const app = createInstance({ maxAdded: 30 })
    const browser = createBrowser(app)
    await browser.post('/demo')
    const before = (await browser.get('/checkins')).json.checkIns.length
    for (let i = 0; i < 100; i += 1) {
      if (i % 20 === 0) app.clock.now = later(i / 20) // stays under the limit on writing
      assert.equal((await browser.post('/checkins', { pain: 1, area: 'knee', note: 'x'.repeat(500) })).status, 201)
      assert.ok([200, 429].includes((await browser.put('/consents', { ai: i % 2 === 0 })).status))
    }
    const { checkIns } = (await browser.get('/checkins')).json
    assert.ok(checkIns.length >= before && checkIns.length <= 30)
    assert.deepEqual(app.logs, [])
  })

  it('is chosen by name only', () => {
    assert.ok(createStore({ STORE: 'sample', NODE_ENV: 'production' }))
    assert.throws(() => createStore({ NODE_ENV: 'production' }), /Set STORE=supabase in production/)
  })

  it('runs as the real Vercel function in production with two settings', { timeout: 30_000 }, async (t) => {
    const code = `
      import { createServer } from 'node:http'
      const { default: handler } = await import('./api/index.js')
      createServer(handler).listen(0, '127.0.0.1', function () { console.log(this.address().port) })
    `
    const launch = async () => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        env: { PATH: process.env.PATH, NODE_ENV: 'production', VERCEL: '1', STORE: 'sample', SESSION_SECRET: SECRET, APP_BASE_URL: BASE },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      t.after(() => child.kill())
      const [port] = await once(child.stdout, 'data')
      return `http://127.0.0.1:${String(port).trim()}/api`
    }
    const [one, two] = await Promise.all([launch(), launch()])
    const demo = await fetch(`${one}/demo`, { method: 'POST', headers: { origin: BASE } })
    assert.equal(demo.status, 201)
    const headers = { cookie: demo.headers.get('set-cookie').split(';')[0] }
    const read = async (base, path) => (await fetch(`${base}${path}`, { headers })).json()
    const { runs } = await read(one, '/runs')
    assert.deepEqual((await read(two, '/runs')).runs, runs)
    assert.equal((await read(two, `/runs/${runs[3].id}`)).run.id, runs[3].id)
    assert.equal((await read(two, '/me')).sampleOnly, true)
    const start = await fetch(`${two}/connect/coros/start?adult=1&storage=1`, { headers, redirect: 'manual' })
    assert.equal(start.headers.get('location'), '/connect?error=not_ready')
  })
})
