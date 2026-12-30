import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CONSENT_VERSION } from '../../server/lib/consents.js'
import { sealTokens, unsealTokens } from '../../server/lib/crypto.js'
import { readEncryptionKey } from '../../server/lib/config.js'
import { addWeather } from '../../server/lib/weather.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createBrowser, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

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
  it('asks for 90 days first, then for 14 days before the last sync', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 0]])
    const [first, second] = app.brands.coros.named('fetchRuns')
    assert.equal(first.sinceIso, '2026-10-01T10:00:00.000Z')
    assert.deepEqual(first.knownIds, [])
    assert.equal(second.sinceIso, '2026-12-16T10:00:00.000Z')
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

  it('finds a run that reaches the brand five days late, though syncs ran in between', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const uploaded = []
    app.brands.coros.provider.fetchRuns = async ({ sinceIso, knownIds }) => ({
      runs: uploaded.filter((run) => run.startAt >= sinceIso && !knownIds.includes(run.providerRunId)),
    })
    for (const day of ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']) {
      app.clock.now = `${day}T10:00:00.000Z`
      assert.equal((await browser.post('/sync')).json.results[0].status, 'ok')
    }
    uploaded.push(makeRun({ providerRunId: 'late', startAt: '2026-12-30T18:00:00.000Z' }))
    app.clock.now = '2027-01-05T10:00:00.000Z'
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 1]])
    app.clock.now = '2027-01-06T10:00:00.000Z'
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 0]])
  })

  it('knows runs older than the period asked for, which some brands list by upload time', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [makeRun({ providerRunId: 'old', startAt: '2026-11-20T06:00:00.000Z' })] })
    app.clock.now = LATER
    await browser.post('/sync')
    assert.deepEqual(app.brands.coros.named('fetchRuns')[1].knownIds, ['old'])
  })

  it('asks again for runs without full detail once per link, and not at every sync', async () => {
    const app = createTestApp()
    const coarse = [
      makeRun({ providerRunId: 'c1', detail: 'splits', startAt: '2026-12-01T06:00:00.000Z' }),
      makeRun({ providerRunId: 'c2', detail: 'summary', startAt: '2026-11-01T06:00:00.000Z' }),
      makeRun({ providerRunId: 'full', startAt: '2026-11-15T06:00:00.000Z' }),
    ]
    const browser = await signedIn(app, { runs: coarse })
    const last = () => app.brands.coros.named('fetchRuns').at(-1)
    app.clock.now = LATER
    await browser.post('/sync')
    assert.deepEqual([...last().knownIds].sort(), ['c1', 'c2', 'full'])

    // The runner links again and now allows location. The first try only gets halfway.
    app.clock.now = '2026-12-30T14:00:00.000Z'
    Object.assign(app.brands.coros.state, { runs: [makeRun({ providerRunId: 'c1', startAt: coarse[0].startAt })], partial: true })
    await browser.link()
    assert.equal(last().sinceIso, '2026-10-01T14:00:00.000Z')
    assert.deepEqual(last().knownIds, ['full'])
    app.clock.now = '2026-12-30T16:00:00.000Z'
    Object.assign(app.brands.coros.state, { runs: [coarse[1]], partial: true })
    await browser.post('/sync')
    assert.deepEqual([...last().knownIds].sort(), ['c1', 'full'])
    // c2 still has no more detail. It must not be fetched again, or older runs would never get their turn.
    app.clock.now = '2026-12-30T18:00:00.000Z'
    await browser.post('/sync')
    assert.deepEqual([...last().knownIds].sort(), ['c1', 'c2', 'full'])
    const { runs } = (await browser.get('/runs')).json
    assert.equal(runs.find((run) => run.providerRunId === 'c1').detail, 'samples')
  })

  it('gives the brand the time zone the runner is in', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    assert.equal(app.brands.coros.named('fetchRuns')[0].utcOffsetMin, null)
    await browser.put('/profile', { utcOffsetMin: 330 })
    app.clock.now = LATER
    await browser.post('/sync')
    assert.equal(app.brands.coros.named('fetchRuns')[1].utcOffsetMin, 330)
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

  it('keeps renewed tokens through a database hiccup, and when time ran out during the refresh', async () => {
    const app = createTestApp({ limits: { syncMs: 30 } })
    const browser = await signedIn(app)
    app.clock.now = LATER
    const renewed = { accessToken: 'second', refreshToken: 'rotated' }
    app.brands.coros.provider.refresh = async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
      return renewed
    }
    const { updateConnection } = app.store
    let hiccups = 2
    app.store.updateConnection = async (id, patch, ...rest) => {
      if (patch.tokens && hiccups-- > 0) throw new Error('database')
      return updateConnection.call(app.store, id, patch, ...rest)
    }
    await browser.post('/sync')
    assert.deepEqual(unsealTokens(await connectionOf(app, browser), readEncryptionKey(app.env)), renewed)
  })

  it('does not let a sync from an earlier link break a new one', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    let relinked = false
    app.brands.coros.provider.refresh = async () => {
      if (relinked) return null
      relinked = true
      await browser.link()
      throw providerError('reconnect')
    }
    await browser.post('/sync')
    const connection = await connectionOf(app, browser)
    assert.equal(connection.status, 'active')
    assert.equal(unsealTokens(connection, readEncryptionKey(app.env)).accessToken, 'access-token-value')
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
      ['2026-10-01T10:00:00.000Z', '2026-10-01T12:00:00.000Z', '2026-12-16T12:00:00.000Z'],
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

  it('does not bring runs back when the watch is unlinked while they are being saved', async () => {
    for (const [runs, left] of [['delete', []], ['keep', ['run-1']]]) {
      const app = createTestApp()
      const browser = await signedIn(app)
      const { id, userId } = await connectionOf(app, browser)
      app.clock.now = LATER
      app.brands.coros.state.runs = [makeRun({ name: 'Again' }), makeRun({ providerRunId: 'run-2', startAt: '2026-12-30T06:00:00.000Z' })]
      const { upsertRuns } = app.store
      app.store.upsertRuns = async (...args) => {
        assert.equal((await browser.delete(`/connections/${id}?runs=${runs}`)).status, 200)
        return upsertRuns.apply(app.store, args)
      }
      await browser.post('/sync')
      assert.deepEqual((await app.store.listRuns(userId)).map((run) => run.providerRunId), left)
      const [identity] = await app.store.listConnections(userId, { includeUnlinked: true })
      assert.deepEqual([identity.status, identity.tokens], ['unlinked', null])
    }
  })

  it('does not bring nights back when the watch is unlinked while they are being saved', async () => {
    for (const [runs, left] of [['delete', []], ['keep', ['2026-12-29']]]) {
      const app = createTestApp()
      app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 400 }]
      const browser = await signedIn(app)
      const { id, userId } = await connectionOf(app, browser)
      app.clock.now = LATER
      app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 410 }, { date: '2026-12-30', minutes: 420 }]
      const { upsertSleep } = app.store
      app.store.upsertSleep = async (...args) => {
        assert.equal((await browser.delete(`/connections/${id}?runs=${runs}`)).status, 200)
        return upsertSleep.apply(app.store, args)
      }
      await browser.post('/sync')
      assert.deepEqual((await app.store.listSleep(userId)).map((night) => night.date), left)
    }
  })

  it('keeps what another sync found while the weather was looked up', async () => {
    let meanwhile = async () => {}
    const app = createTestApp({
      fetchImpl: async () => {
        await meanwhile()
        return Response.json(hourly('2026-12-29'))
      },
    })
    const browser = await signedIn(app, { runs: [] })
    const { userId } = await connectionOf(app, browser)
    meanwhile = async () => {
      const [run] = await app.store.listRuns(userId)
      await app.store.updateRun(userId, run.id, { sleepMin: 415 })
    }
    app.brands.coros.state.runs = [makeRun()]
    app.clock.now = LATER
    await browser.post('/sync')
    const [run] = await app.store.listRuns(userId)
    assert.equal(run.sleepMin, 415)
    assert.ok(run.weather)
  })

  it('does not bring runs back when they are deleted during a weather lookup', async () => {
    let userId
    const app = createTestApp({
      fetchImpl: async () => {
        if (userId) await app.store.deleteRunsByProvider(userId, 'coros')
        return Response.json(hourly('2026-12-29', userId ? {} : { temperature_2m: [] }))
      },
    })
    const browser = await signedIn(app)
    userId = (await browser.me()).user.id
    app.clock.now = LATER
    await browser.post('/sync')
    assert.deepEqual(await app.store.listRuns(userId), [])
  })

  it('stores the good runs and nights when the brand sends values the database would refuse', async () => {
    const app = createTestApp({ store: createSupabaseStore({ getClient: () => createFakeSupabase() }) })
    app.brands.coros.state.sleep = [{ date: '2026-13-45', minutes: 400 }, { date: '2026-02-30', minutes: 400 }, { date: '2026-12-29', minutes: 410 }]
    const browser = await signedIn(app, {
      runs: [
        makeRun({ providerRunId: 'big', elapsedSec: 1e12, timerSec: 1e12 }),
        makeRun({ providerRunId: 'nul\u0000', name: 'Hill \ud83d run\u0000' }),
      ],
    })
    const { runs } = (await browser.get('/runs')).json
    assert.deepEqual(runs.map((run) => [run.providerRunId, run.name, run.sleepMin]), [['nul', 'Hill \ufffd run', 410]])
    assert.equal((await browser.me()).connections[0].lastSyncAt, NOW)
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

  it('takes the old and the new secret while one replaces the other', async () => {
    const { app, push } = await setup()
    app.env.GARMIN_WEBHOOK_SECRET = 'old-secret, new-secret,'
    for (const [secret, status] of [['old-secret', 200], ['new-secret', 200], ['hook-secret', 404], ['old-secret, new-secret,', 404], ['', 404], ['%20', 404]]) {
      assert.equal((await push({}, secret)).status, status, secret)
    }
    app.env.GARMIN_WEBHOOK_SECRET = 'new-secret'
    assert.equal((await push({}, 'old-secret')).status, 404)
    app.env.GARMIN_WEBHOOK_SECRET = ' , '
    assert.equal((await push({}, '')).status, 404)
  })

  it('never puts the secret in a log, whatever goes wrong', async () => {
    const { app, push } = await setup()
    const printed = []
    const real = { log: console.log, error: console.error, warn: console.warn }
    for (const name of Object.keys(real)) console[name] = (...args) => printed.push(args)
    try {
      app.brands.garmin.provider.parseWebhook = () => {
        throw new Error('cannot read /api/webhooks/garmin/hook-secret')
      }
      assert.equal((await push({})).status, 500)
      app.brands.garmin.provider.parseWebhook = (body) => ({ runs: [], sleep: [], disconnected: [], ...body })
      app.store.findConnection = async () => {
        throw new Error('hook-secret')
      }
      assert.equal((await push({ runs: [garminRun('g1')] })).status, 500)
      assert.equal((await push({}, 'wrong-secret')).status, 404)
      const broken = await send(app.handler, 'POST', '/api/webhooks/garmin/hook-secret', { raw: '{' })
      assert.equal(broken.status, 400)
      assert.equal(broken.text.includes('hook-secret'), false)
    } finally {
      Object.assign(console, real)
    }
    assert.ok(app.logs.length >= 2)
    assert.doesNotMatch(JSON.stringify([app.logs, printed]), /-secret/)
    assert.ok(app.logs.some((entry) => entry.where === 'POST /webhooks/garmin/:secret'))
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

  it('keeps the way back in after a disconnect, and stores nothing pushed after it', async () => {
    const { app, browser, push } = await setup()
    const { user } = await browser.me()
    await push({ disconnected: ['garmin-account'] })
    assert.equal((await push({ runs: [garminRun('g2')], sleep: [{ providerUserId: 'garmin-account', date: '2026-12-29', minutes: 405 }] })).status, 200)
    assert.deepEqual([await app.store.listRuns(user.id), await app.store.listSleep(user.id)], [[], []])
    const again = createBrowser(app)
    await again.link('garmin')
    assert.equal((await again.me()).user.id, user.id)
  })

  it('stores everybody else\'s runs when one runner\'s cannot be saved, and asks for the push again', async () => {
    const { app, push } = await setup()
    const other = await signedIn(app, { brand: 'garmin', account: 'other', runs: [] })
    const broken = (await app.store.findConnection('garmin', 'garmin-account')).userId
    const { upsertRuns } = app.store
    app.store.upsertRuns = async (userId, runs) => {
      if (userId === broken) throw new Error('secret-token')
      return upsertRuns.call(app.store, userId, runs)
    }
    const body = { runs: [garminRun('g1'), { ...garminRun('g2'), providerUserId: 'other' }] }
    assert.equal((await push(body)).status, 500)
    assert.equal((await other.get('/runs')).json.runs.length, 1)
    assert.doesNotMatch(JSON.stringify(app.logs), /secret-token/)
    app.store.upsertRuns = upsertRuns
    assert.equal((await push(body)).status, 200)
  })

  it('takes larger bodies than other routes, up to 4 MB', async () => {
    const { push } = await setup()
    assert.equal((await push({ filler: 'x'.repeat(1024 * 1024) })).status, 200)
    assert.equal((await push({ filler: 'x'.repeat(4 * 1024 * 1024) })).status, 413)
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

  /**
   * 100 runners against the real budgets, on a clock the test moves itself. `slow(night, account)` says how many
   * seconds a brand takes for one runner. Gives the accounts tried in each night, in order.
   */
  const nights = async (t, count, slow, runners = 100) => {
    const first = Date.parse('2026-12-31T01:30:00.000Z')
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: first })
    const now = () => new Date()
    const store = createMemoryStore({ now })
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, store, now })
    for (let i = 0; i < runners; i += 1) {
      const { id } = await store.createUser({})
      await store.addConsent({ userId: id, kind: 'storage', granted: true, version: CONSENT_VERSION, at: NOW })
      const tokens = sealTokens({ accessToken: 'a' }, readEncryptionKey(app.env), 'coros', `r${i}`)
      await store.upsertConnection({ userId: id, provider: 'coros', providerUserId: `r${i}`, tokens, meta: { account: `r${i}` } })
    }
    const tried = []
    app.brands.coros.provider.fetchRuns = async ({ meta }) => {
      tried.at(-1).push(meta.account)
      await new Promise((resolve) => setTimeout(resolve, slow(tried.length - 1, meta.account) * 1000))
      return { runs: [makeRun()] }
    }
    const totals = []
    for (let night = 0; night < count; night += 1) {
      const startedAt = first + night * 86_400_000
      t.mock.timers.setTime(startedAt)
      tried.push([])
      let done = false
      const answer = cron(app).finally(() => (done = true))
      while (!done) {
        for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve))
        if (!done) t.mock.timers.tick(100)
      }
      assert.ok(Date.now() - startedAt <= 50_000, `night ${night} took ${Date.now() - startedAt} ms`)
      totals.push((await answer).json)
    }
    return { tried, totals }
  }

  it('reaches 100 runners in one night at 4 seconds each', async (t) => {
    const { tried, totals } = await nights(t, 1, () => 4)
    assert.equal(new Set(tried[0]).size, 100)
    assert.deepEqual([totals[0].synced, totals[0].skipped], [100, 0])
  })

  it('takes turns when there is too little time: nobody is second before everybody was first', async (t) => {
    const { tried, totals } = await nights(t, 6, (night, account) => 4 + (Number(account.slice(1)) % 7) * 2, 200)
    const order = tried.flat()
    assert.equal(new Set(order.slice(0, 200)).size, 200)
    assert.equal(new Set(order.slice(200)).size, order.length - 200) // and the second round has no third turns
    assert.ok(order.length > 300 && order.length < 400)
    const perNight = Math.min(...tried.map((list) => list.length))
    const waits = [...new Set(order)].map((account) => {
      const on = tried.flatMap((list, night) => (list.includes(account) ? [night] : []))
      return Math.max(on[0] + 1, ...on.slice(1).map((night, i) => night - on[i]))
    })
    assert.ok(Math.max(...waits) <= Math.ceil(200 / perNight))
    assert.ok(totals.every((total) => total.synced + total.failed + total.skipped === 200))
  })

  it('still reaches everybody within 3 nights when every brand hangs', async (t) => {
    const { tried, totals } = await nights(t, 3, () => 1000)
    assert.deepEqual(tried.map((list) => list.length), [45, 45, 45])
    assert.equal(new Set(tried.flat().slice(0, 100)).size, 100)
    assert.ok(totals.every((total) => total.synced === 0))
  })

  it('does not let runners whose brand always hangs hold up the others', async (t) => {
    const hangs = (account) => Number(account.slice(1)) < 20
    const { tried } = await nights(t, 3, (night, account) => (hangs(account) ? 1000 : 3))
    // 20 hanging brands cost at most 20 x 15 s of the night's 15 x 32 s, so whoever waits is served the night after.
    for (const night of [0, 1]) {
      const reached = new Set([...tried[night], ...tried[night + 1]])
      assert.equal(reached.size, 100)
    }
    assert.ok(tried.every((list) => list.length >= 80))
  })

  it('renews the tokens of a brand that is never asked for runs', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
    const browser = await signedIn(app, { brand: 'garmin' })
    const { garmin } = app.brands
    const tokens = async () => unsealTokens(await connectionOf(app, browser), readEncryptionKey(app.env))
    app.clock.now = '2026-12-31T10:00:00.000Z'
    garmin.state.renewed = { accessToken: 'second', refreshToken: 'rotated' }
    assert.equal((await cron(app)).json.synced, 1)
    assert.deepEqual(await tokens(), garmin.state.renewed)
    assert.equal((await cron(app)).json.skipped, 1)
    assert.equal(garmin.named('refresh').length, 1) // two at once would use one refresh token twice

    app.clock.now = '2027-01-01T10:00:00.000Z'
    garmin.state.fail = { refresh: providerError('temporary') }
    assert.equal((await cron(app)).json.synced, 1)
    assert.equal((await browser.me()).connections[0].needsReconnect, false)
    app.clock.now = '2027-01-02T10:00:00.000Z'
    garmin.state.fail = { refresh: providerError('reconnect') }
    assert.equal((await cron(app)).json.failed, 1)
    assert.equal((await browser.me()).connections[0].needsReconnect, true)
  })

  it('renews tokens too while a runner has yet to agree to new wording', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
    const browser = await signedIn(app)
    const { user } = await browser.me()
    await app.store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: '2026-01-01', at: NOW })
    app.clock.now = '2026-12-31T10:00:00.000Z'
    app.brands.coros.state.renewed = { accessToken: 'second', refreshToken: 'rotated' }
    assert.equal((await cron(app)).json.skipped, 1)
    const { json } = await browser.delete(`/connections/${(await connectionOf(app, browser)).id}`)
    assert.deepEqual(json.unconfirmed, [])
    assert.equal(app.brands.coros.named('revoke')[0].tokens.accessToken, 'second')
    assert.equal(app.brands.coros.named('fetchRuns').length, 1)
  })

  it('leaves a brand alone for as long as it asked', async () => {
    for (const [brand, sharesLimit] of [['polar', true], ['coros', false]]) {
      const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
      const ann = await signedIn(app, { brand, account: 'ann' })
      const ben = await signedIn(app, { brand, account: 'ben' })
      const { state, calls } = app.brands[brand]
      const asked = async (act) => {
        const before = calls.length
        const answer = await act()
        return [calls.length - before, answer]
      }
      app.clock.now = LATER
      state.fail = { fetchRuns: providerError('rate_limited', { retryAfterSec: 6 * 3600 }) }
      await ann.post('/sync')
      state.fail = {}
      app.clock.now = new Date(Date.parse(LATER) + 5 * 3600_000).toISOString()
      const [none, { json }] = await asked(() => ann.post('/sync'))
      assert.equal(none, 0)
      assert.deepEqual([json.results[0].status, json.results[0].message], ['too_soon', 'The watch brand asked us to wait. Try again later.'])
      // Polar counts all our runners together, so nobody else may call it either.
      assert.equal((await asked(() => ben.post('/sync')))[0] > 0, !sharesLimit)
      const night = (await cron(app)).json
      assert.deepEqual([night.synced, night.failed, night.skipped], [0, 0, 2])
      const [atStart, { location }] = await asked(() => createBrowser(app).get(`/connect/${brand}/start?adult=1&storage=1`))
      assert.deepEqual([atStart, location === '/connect?error=temporary'], sharesLimit ? [0, true] : [1, false])
      app.clock.now = new Date(Date.parse(LATER) + 6 * 3600_000 + 1000).toISOString()
      assert.equal((await ann.post('/sync')).json.results[0].status, 'ok')
    }
  })

  it('hears a request to wait from every kind of answer, and never waits more than a day', async () => {
    const wait = { retryAfterSec: 1e9 }
    for (const change of [
      { fail: { fetchSleep: providerError('rate_limited', wait) } },
      { fail: { refresh: providerError('rate_limited', wait) } },
      { cutShort: true },
    ]) {
      const app = createTestApp()
      const browser = await signedIn(app, { brand: 'polar' })
      const { state, provider, named } = app.brands.polar
      app.clock.now = LATER
      Object.assign(state, change)
      const { fetchRuns } = provider
      if (change.cutShort) provider.fetchRuns = async () => ({ runs: [makeRun()], partial: true, ...wait })
      const nights = named('fetchSleep').length
      await browser.post('/sync')
      if (change.cutShort) assert.equal(named('fetchSleep').length, nights)
      Object.assign(state, { fail: {} })
      provider.fetchRuns = fetchRuns
      const at = async (ms) => {
        app.clock.now = new Date(Date.parse(LATER) + ms).toISOString()
        return (await browser.post('/sync')).json.results[0].status
      }
      assert.equal(await at(23 * 3600_000), 'too_soon')
      assert.equal(await at(24 * 3600_000), 'ok')
    }
  })

  it('does not ask a brand that wants a pause to end our access, and says so', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { brand: 'polar' })
    app.clock.now = LATER
    app.brands.polar.state.fail = { fetchRuns: providerError('rate_limited', { retryAfterSec: 900 }) }
    await browser.post('/sync')
    const { json } = await browser.delete(`/connections/${(await connectionOf(app, browser)).id}`)
    assert.deepEqual(json, { ok: true, unconfirmed: ['polar'] })
    assert.equal(app.brands.polar.named('revoke').length, 0)
  })

  it('stops starting work when time is nearly up', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, limits: { syncMs: 90 } })
    for (let i = 0; i < 60; i += 1) {
      if (i % 20 === 0) app.clock.now = `2026-12-30T1${i / 20}:00:00.000Z` // stays under the limit on linking
      await signedIn(app, { account: `runner-${i}` })
    }
    app.clock.now = '2026-12-31T10:00:00.000Z'
    app.brands.coros.state.hang = 'fetchRuns'
    const { synced, failed, skipped } = (await cron(app)).json
    assert.equal(synced, 0)
    assert.equal(failed + skipped, 60)
    assert.ok(failed >= 15 && failed <= 45, String(failed))
  })
})
