import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { unsealTokens } from '../../server/lib/crypto.js'
import { readEncryptionKey } from '../../server/lib/config.js'
import { addWeather } from '../../server/lib/weather.js'
import { createBrowser, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

const LATER = '2026-12-30T12:00:00.000Z'
const statuses = (response) => response.json.results.map((item) => [item.provider, item.status, item.added])
const connectionOf = async (app, browser, index = 0) =>
  (await app.store.listConnections((await browser.me()).user.id))[index]

const hourly = (day, values = {}) => ({
  hourly: {
    time: Array.from({ length: 24 }, (_, hour) => `${day}T${String(hour).padStart(2, '0')}:00`),
    temperature_2m: Array.from({ length: 24 }, (_, hour) => hour),
    relative_humidity_2m: Array(24).fill(60),
    dew_point_2m: Array(24).fill(10),
    apparent_temperature: Array.from({ length: 24 }, (_, hour) => hour + 1),
    ...values,
  },
})

describe('sync', () => {
  it('asks for 90 days first, then for three days before the last sync', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 0]])
    const [first, second] = app.brands.coros.named('fetchRuns')
    assert.equal(first.sinceIso, '2026-10-01T10:00:00.000Z')
    assert.deepEqual(first.knownIds, [])
    assert.equal(second.sinceIso, '2026-12-27T10:00:00.000Z')
    assert.equal(second.nowIso, LATER)
    assert.deepEqual(second.knownIds, ['run-1'])
    assert.ok(second.deadlineAt > Date.now())
  })

  it('offers recent summaries again so better detail can replace them', async () => {
    const app = createTestApp()
    const summary = { detail: 'summary', efforts: [], splits: [] }
    const browser = await signedIn(app, {
      runs: [makeRun({ providerRunId: 'new', ...summary }), makeRun({ providerRunId: 'old', ...summary, startAt: '2026-12-26T18:00:00.000Z' })],
    })
    app.clock.now = LATER
    app.brands.coros.state.runs = [makeRun({ providerRunId: 'new' })]
    await browser.post('/sync')
    assert.deepEqual(app.brands.coros.named('fetchRuns')[1].knownIds, ['old'])
    assert.equal((await browser.get('/runs')).json.runs[0].detail, 'samples')
  })

  it('waits between syncs, and lets only one of several requests through', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'too_soon', 0]])
    app.clock.now = LATER
    const answers = await Promise.all([1, 2, 3].map(() => browser.post('/sync')))
    assert.deepEqual(answers.map((item) => item.json.results[0].status).sort(), ['ok', 'too_soon', 'too_soon'])
    assert.equal(app.brands.coros.named('fetchRuns').length, 2)
  })

  it('does not let one failing brand stop another', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    await browser.link('polar')
    app.clock.now = LATER
    app.brands.coros.state.fail = { fetchRuns: new TypeError('secret-token broke') }
    app.brands.polar.state.runs = [makeRun({ providerRunId: 'p', startAt: '2026-12-30T06:00:00.000Z' })]
    const response = await browser.post('/sync')
    assert.deepEqual(statuses(response), [['coros', 'error', 0], ['polar', 'ok', 1]])
    assert.doesNotMatch(response.text + JSON.stringify(app.logs), /secret-token/)
  })

  it('turns a dead link into reconnect, and linking again repairs it', async () => {
    for (const code of ['reconnect', 'denied']) {
      const app = createTestApp()
      const browser = await signedIn(app)
      app.clock.now = LATER
      app.brands.coros.state.fail = { refresh: providerError(code) }
      assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'reconnect', 0]])
      assert.equal((await browser.me()).connections[0].needsReconnect, true)
      app.brands.coros.state.fail = null
      assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'reconnect', 0]])
      await browser.link()
      const { connections } = await browser.me()
      assert.equal(connections.length, 1)
      assert.equal(connections[0].needsReconnect, false)
    }
  })

  it('keeps the link when the brand is only busy', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    app.brands.coros.state.fail = { fetchRuns: providerError('rate_limited') }
    const response = await browser.post('/sync')
    assert.deepEqual(statuses(response), [['coros', 'error', 0]])
    assert.match(response.json.results[0].message, /asked us to wait/)
    assert.equal((await browser.me()).connections[0].status, 'active')
    assert.equal((await browser.me()).connections[0].lastSyncAt, NOW)
  })

  it('saves renewed tokens before using them, even if the rest of the sync fails', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    app.brands.coros.state.renewed = { accessToken: 'second', refreshToken: 'rotated' }
    app.brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    await browser.post('/sync')
    assert.equal(app.brands.coros.named('fetchRuns')[1].tokens.accessToken, 'second')
    const connection = await connectionOf(app, browser)
    assert.deepEqual(unsealTokens(connection, readEncryptionKey(app.env)), app.brands.coros.state.renewed)
    assert.doesNotMatch(connection.tokens, /rotated/)
  })

  it('asks to reconnect when the stored tokens cannot be opened', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    await app.store.updateConnection((await connectionOf(app, browser)).id, { tokens: 'v1.broken' })
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'reconnect', 0]])
  })

  it('starts from the same place again after a partial sync', async () => {
    const app = createTestApp()
    app.brands.coros.state.partial = true
    const browser = await signedIn(app)
    app.clock.now = LATER
    app.brands.coros.state.partial = false
    await browser.post('/sync')
    app.clock.now = '2026-12-30T14:00:00.000Z'
    await browser.post('/sync')
    assert.deepEqual(
      app.brands.coros.named('fetchRuns').map((call) => call.sinceIso),
      ['2026-10-01T10:00:00.000Z', '2026-10-01T12:00:00.000Z', '2026-12-27T12:00:00.000Z'],
    )
  })

  it('stops waiting when time runs out, and says so', async () => {
    const app = createTestApp({ limits: { syncMs: 60 } })
    const browser = await signedIn(app)
    await browser.link('polar')
    app.clock.now = LATER
    app.brands.coros.state.hang = 'fetchRuns'
    const started = Date.now()
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'error', 0], ['polar', 'ok', 0]])
    assert.ok(Date.now() - started < 2000)
  })

  it('never overwrites a race the runner marked', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { id } = (await browser.get('/runs')).json.runs[0]
    await browser.put(`/runs/${id}`, { isRace: true, raceDistanceM: 10000, officialTimeSec: 2700 })
    app.clock.now = LATER
    app.brands.coros.state.runs = [makeRun({ name: 'Morning', isRace: false, raceDistanceM: null, officialTimeSec: null })]
    await browser.post('/sync')
    const { run } = (await browser.get(`/runs/${id}`)).json
    assert.deepEqual([run.name, run.isRace, run.raceDistanceM, run.officialTimeSec], ['Morning', true, 10000, 2700])
  })

  it('drops unusable runs, unknown fields and exact positions', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, {
      runs: [
        makeRun({ providerRunId: 'ok', startLat: 12.97162, startLon: 77.59456, points: [{ lat: 1 }], avgHr: 148.6, userId: 'x' }),
        makeRun({ providerRunId: 'no-distance', distanceM: 0 }),
        makeRun({ providerRunId: 'no-start', startAt: 'soon' }),
        makeRun({ providerRunId: '', distanceM: 5000 }),
        null,
      ],
    })
    const { runs } = (await browser.get('/runs')).json
    assert.equal(runs.length, 1)
    assert.deepEqual([runs[0].startLat, runs[0].startLon, runs[0].avgHr], [13, 77.6, 149])
    assert.equal(runs[0].points, undefined)
    assert.equal(runs[0].userId, (await browser.me()).user.id)
  })

  it('does not bring runs back when the watch is unlinked during a sync', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { id, userId } = await connectionOf(app, browser)
    app.clock.now = LATER
    app.brands.coros.provider.fetchSleep = async () => {
      await app.store.deleteConnection(userId, id)
      await app.store.deleteRunsByProvider(userId, 'coros')
      return []
    }
    await browser.post('/sync')
    assert.deepEqual(await app.store.listRuns(userId), [])
  })

  it('attaches the night that ended on the runner\'s own date', async () => {
    const app = createTestApp()
    // 20:00 UTC on the 28th is 01:30 on the 29th in India.
    const run = makeRun({ startAt: '2026-12-28T20:00:00.000Z', utcOffsetMin: 330 })
    app.brands.coros.state.sleep = [{ date: '2026-12-28', minutes: 300 }, { date: '2026-12-29', minutes: 420 }, { date: 'bad', minutes: 5 }]
    const browser = await signedIn(app, { runs: [run] })
    assert.equal((await browser.get('/runs')).json.runs[0].sleepMin, 420)
  })

  it('adds sleep that arrives after the run, and shrugs when sleep fails', async () => {
    const app = createTestApp()
    app.brands.coros.state.fail = { fetchSleep: providerError('denied') }
    const browser = await signedIn(app)
    assert.equal((await browser.get('/runs')).json.runs[0].sleepMin, null)
    app.brands.coros.state.fail = null
    app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 410 }]
    app.clock.now = LATER
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 0]])
    assert.equal((await browser.get('/runs')).json.runs[0].sleepMin, 410)
  })

  it('saves one race prediction per distance and day', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    const saved = await app.store.listPredictions(user.id)
    assert.deepEqual(saved.map((item) => item.distanceM).sort((a, b) => a - b), [5000, 10000, 21097.5])
    assert.ok(saved.every((item) => item.madeAt === NOW && Number.isInteger(item.midSec) && item.lowSec < item.highSec))
    app.clock.now = LATER
    await browser.post('/sync')
    assert.equal((await app.store.listPredictions(user.id)).length, 3)
    app.clock.now = '2026-12-31T10:00:00.000Z'
    await browser.post('/sync')
    assert.equal((await app.store.listPredictions(user.id)).length, 6)
  })

  it('limits how often one runner can ask', async () => {
    const browser = await signedIn(createTestApp())
    for (let i = 0; i < 10; i += 1) assert.equal((await browser.post('/sync')).status, 200)
    const response = await browser.post('/sync')
    assert.equal(response.status, 429)
    assert.equal(response.headers['retry-after'], '300')
  })
})

describe('weather', () => {
  const options = (fetchImpl, env = {}) => ({ fetchImpl, env, nowMs: Date.parse(NOW) })

  it('is attached during a sync, with only a rough place and dates sent', async () => {
    const app = createTestApp({ fetchImpl: async () => Response.json(hourly('2026-12-29')) })
    const browser = await signedIn(app)
    const [run] = (await browser.get('/runs')).json.runs
    assert.deepEqual(run.weather, { tempC: 6, humidity: 60, dewPointC: 10, apparentC: 7 })
    assert.equal(app.requests.length, 1)
    const url = new URL(app.requests[0].url)
    assert.equal(url.origin + url.pathname, 'https://api.open-meteo.com/v1/forecast')
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      latitude: '12.9', longitude: '77.6', start_date: '2026-12-29', end_date: '2026-12-29',
      hourly: 'temperature_2m,relative_humidity_2m,dew_point_2m,apparent_temperature', timezone: 'GMT',
    })
  })

  it('uses the archive for older runs, one request per place', async () => {
    const urls = []
    const runs = [
      makeRun({ providerRunId: '1', startAt: '2026-12-01T06:00:00.000Z' }),
      makeRun({ providerRunId: '2', startAt: '2026-12-03T06:00:00.000Z' }),
      makeRun({ providerRunId: '3', startAt: '2026-12-02T06:00:00.000Z', startLat: 0, startLon: 0 }),
      makeRun({ providerRunId: '4' }),
      makeRun({ providerRunId: '5', sport: 'treadmill' }),
      makeRun({ providerRunId: '6', startLat: null, startLon: null }),
      makeRun({ providerRunId: '7', weather: { tempC: 1 } }),
    ]
    const result = await addWeather(runs, options(async (url) => {
      urls.push(new URL(url))
      return Response.json(hourly(new URL(url).searchParams.get('start_date')))
    }, { OPEN_METEO_API_KEY: 'paid' }))
    assert.deepEqual(
      urls.map((url) => [url.host, url.searchParams.get('latitude'), url.searchParams.get('start_date'), url.searchParams.get('end_date'), url.searchParams.get('apikey')]).sort(),
      [
        ['customer-api.open-meteo.com', '12.9', '2026-12-29', '2026-12-29', 'paid'],
        ['customer-archive-api.open-meteo.com', '0', '2026-12-02', '2026-12-02', 'paid'],
        ['customer-archive-api.open-meteo.com', '12.9', '2026-12-01', '2026-12-03', 'paid'],
      ],
    )
    assert.deepEqual(result.map((run) => run.weather?.tempC ?? null), [6, null, 6, 6, null, null, 1])
  })

  it('handles a run that ends just before midnight', async () => {
    const run = makeRun({ startAt: '2026-12-29T23:30:00.000Z', elapsedSec: 1200 })
    const [result] = await addWeather([run], options(async () => Response.json(hourly('2026-12-29'))))
    assert.equal(result.weather.tempC, 23)
  })

  it('leaves weather empty on any failure', async () => {
    const failures = [
      async () => new Response('no', { status: 500 }),
      async () => new Response('not json'),
      async () => Response.json({}),
      async () => Response.json(hourly('2026-12-29', { temperature_2m: Array(24).fill(null) })),
      async () => { throw new TypeError('network') },
    ]
    for (const failing of failures) {
      const [run] = await addWeather([makeRun()], options(failing))
      assert.equal(run.weather ?? null, null)
    }
  })

  it('is tried again on the next sync', async () => {
    let up = false
    const app = createTestApp({ fetchImpl: async () => (up ? Response.json(hourly('2026-12-29')) : new Response('', { status: 500 })) })
    const browser = await signedIn(app)
    assert.equal((await browser.get('/runs')).json.runs[0].weather, null)
    up = true
    app.clock.now = LATER
    await browser.post('/sync')
    assert.equal((await browser.get('/runs')).json.runs[0].weather.tempC, 6)
  })
})

describe('garmin webhook', () => {
  const setup = async () => {
    const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: 'hook-secret' } })
    const browser = await signedIn(app, { brand: 'garmin', runs: [] })
    const push = (body, secret = 'hook-secret') => send(app.handler, 'POST', `/api/webhooks/garmin/${secret}`, { body })
    return { app, browser, push }
  }
  const garminRun = (providerRunId, fields) => ({ providerUserId: 'garmin-account', run: makeRun({ provider: 'garmin', providerRunId, ...fields }) })

  it('needs the right secret, whatever its length', async () => {
    const { app, browser, push } = await setup()
    for (const secret of ['wrong', 'hook-secreT', 'x'.repeat(200)]) {
      assert.equal((await push({ runs: [garminRun('g1')] }, secret)).status, 404)
    }
    assert.equal((await browser.get('/runs')).json.runs.length, 0)
    delete app.env.GARMIN_WEBHOOK_SECRET
    assert.equal((await push({}, 'undefined')).status, 404)
  })

  it('stores runs and sleep for known runners and ignores the rest', async () => {
    const { app, browser, push } = await setup()
    const response = await push({
      runs: [garminRun('g1'), { providerUserId: 'stranger', run: makeRun({ providerRunId: 'x' }) }],
      sleep: [{ providerUserId: 'garmin-account', date: '2026-12-29', minutes: 405 }],
    })
    assert.equal(response.status, 200)
    const { runs } = (await browser.get('/runs')).json
    assert.equal(runs.length, 1)
    assert.deepEqual([runs[0].provider, runs[0].sleepMin], ['garmin', 405])
    const { user } = await browser.me()
    assert.ok((await app.store.listPredictions(user.id)).length)
    assert.deepEqual(statuses(await browser.post('/sync')), [['garmin', 'push_only', 0]])
  })

  it('adds sleep that is pushed after the run', async () => {
    const { browser, push } = await setup()
    await push({ runs: [garminRun('g1')] })
    await push({ sleep: [{ providerUserId: 'garmin-account', date: '2026-12-29', minutes: 405 }] })
    assert.equal((await browser.get('/runs')).json.runs[0].sleepMin, 405)
  })

  it('removes the link when the runner disconnects at the brand', async () => {
    const { browser, push } = await setup()
    await push({ runs: [garminRun('g1')] })
    assert.equal((await push({ disconnected: ['garmin-account', 'stranger'] })).status, 200)
    assert.deepEqual((await browser.me()).connections, [])
    assert.equal((await browser.get('/runs')).json.runs.length, 1)
  })

  it('takes larger bodies than other routes, up to 5 MB', async () => {
    const { push } = await setup()
    assert.equal((await push({ filler: 'x'.repeat(1024 * 1024) })).status, 200)
    assert.equal((await push({ filler: 'x'.repeat(5 * 1024 * 1024) })).status, 413)
  })
})

describe('nightly sync', () => {
  const cron = (app, authorization = 'Bearer cron-secret') =>
    send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization } })

  it('needs its secret', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
    for (const value of [undefined, '', 'cron-secret', 'Bearer wrong', 'Bearer undefined']) {
      assert.equal((await cron(app, value === undefined ? null : value)).status, 401)
    }
    assert.equal((await cron(createTestApp(), 'Bearer undefined')).status, 401)
    assert.equal((await cron(app)).status, 200)
  })

  it('syncs every runner, carries on past failures and clears old samples', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
    await createBrowser(app).post('/demo')
    app.clock.now = '2026-12-31T09:00:00.000Z'
    const freshDemo = createBrowser(app)
    await freshDemo.post('/demo')
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    await ben.link('garmin')
    const broken = (await connectionOf(app, ann)).id
    await app.store.updateConnection(broken, { tokens: 'v1.broken' })
    app.clock.now = '2026-12-31T10:30:00.000Z'
    assert.deepEqual((await cron(app)).json, { synced: 2, failed: 1, skipped: 0, demosDeleted: 1 })
    assert.ok((await freshDemo.me()).user)
    assert.equal((await ann.me()).connections[0].needsReconnect, true)
    app.clock.now = '2026-12-31T10:40:00.000Z'
    assert.deepEqual((await cron(app)).json, { synced: 0, failed: 0, skipped: 2, demosDeleted: 0 })
  })

  it('stops starting work when time is nearly up', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, limits: { syncMs: 80 } })
    for (let i = 0; i < 8; i += 1) await signedIn(app, { account: `runner-${i}` })
    app.clock.now = '2026-12-31T10:00:00.000Z'
    app.brands.coros.state.hang = 'fetchRuns'
    const { failed, skipped } = (await cron(app)).json
    assert.equal(failed, 5)
    assert.equal(skipped, 3)
  })
})
