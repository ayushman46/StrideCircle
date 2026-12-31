// Found by attacking a local copy. Each test failed before its fix.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanRun } from '../../server/lib/run-shape.js'
import { addWeather } from '../../server/lib/weather.js'
import { createTestApp, NOW, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

const READS = 600 // in ten minutes
const BATCH = 20

/** Counts how often the limits ask the database. */
const countingStore = (app) => {
  const calls = []
  const countHit = app.store.countHit.bind(app.store)
  app.store.countHit = (key, windowSec, by) => {
    calls.push(by ?? 1)
    return countHit(key, windowSec, by)
  }
  return calls
}

describe('reads by one signed-in runner', () => {
  it('are limited, and cost the database one write for every twenty', async () => {
    const app = createTestApp()
    const runner = await signedIn(app)
    const other = await signedIn(app, { account: 'other', brand: 'polar' })
    const calls = countingStore(app)
    const statuses = []
    for (let i = 0; i < READS + 5; i += 1) statuses.push((await runner.get('/runs?limit=1')).status)
    assert.deepEqual([...new Set(statuses.slice(0, READS))], [200])
    assert.deepEqual([...new Set(statuses.slice(READS))], [429])
    assert.ok(calls.length <= READS / BATCH, `${calls.length} writes`)
    assert.equal((await runner.get('/today')).status, 429)
    // Nobody else is held up, and the runner can still leave or delete everything.
    assert.equal((await other.get('/runs')).status, 200)
    assert.equal((await runner.post('/logout')).status, 200)
  })

  it('are counted together on every server instance', async () => {
    const first = createTestApp()
    const second = createTestApp({ store: first.store, env: first.env })
    const runner = await signedIn(first)
    for (let i = 0; i < READS - 1; i += 1) await runner.get('/runs?limit=1')
    const cookie = [...runner.jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const statuses = []
    for (let i = 0; i < 2 * BATCH; i += 1) statuses.push((await send(second.handler, 'GET', '/api/runs?limit=1', { headers: { cookie } })).status)
    assert.equal(statuses.at(-1), 429)
    assert.ok(statuses.filter((status) => status === 200).length <= BATCH, 'at most one batch slips through on a new instance')
  })

  it('start afresh after ten minutes, and a day of ordinary use never comes near', async () => {
    const app = createTestApp()
    const runner = await signedIn(app)
    for (let i = 0; i < READS + 1; i += 1) await runner.get('/runs?limit=1')
    assert.equal((await runner.get('/runs')).status, 429)
    app.clock.now = new Date(Date.parse(NOW) + 10 * 60_000 + 1).toISOString()
    assert.equal((await runner.get('/runs')).status, 200)
    // Every page opened once a minute for ten minutes, each read tried three times.
    const pages = ['/me', '/today', '/runs', '/records', '/race', '/plan', '/checkins']
    const fresh = await signedIn(app, { account: 'steady', brand: 'polar' })
    const statuses = []
    for (let minute = 0; minute < 10; minute += 1) {
      for (const page of pages) for (let attempt = 0; attempt < 3; attempt += 1) statuses.push((await fresh.get(page)).status)
    }
    assert.deepEqual([...new Set(statuses)], [200])
  })

  it('keeps downloads of everything to ten an hour', async () => {
    const app = createTestApp()
    const runner = await signedIn(app)
    const statuses = []
    for (let i = 0; i < 12; i += 1) statuses.push((await runner.get('/export')).status)
    assert.deepEqual(statuses, [...Array(10).fill(200), 429, 429])
    assert.equal((await runner.get('/runs')).status, 200)
    app.clock.now = new Date(Date.parse(NOW) + 60 * 60_000 + 1).toISOString()
    assert.equal((await runner.get('/export')).status, 200)
  })
})

describe('a run dated in the future', () => {
  const nowMs = Date.parse(NOW)
  const at = (hours) => new Date(nowMs + hours * 3_600_000).toISOString()

  it('is not stored when it starts more than a day ahead', () => {
    assert.equal(cleanRun(makeRun({ startAt: at(25) }), 'coros', nowMs), null)
    assert.equal(cleanRun(makeRun({ startAt: '2099-01-01T00:00:00.000Z' }), 'coros', nowMs), null)
    // A watch whose clock or time zone is off by some hours still counts.
    assert.equal(cleanRun(makeRun({ startAt: at(23) }), 'coros', nowMs)?.startAt, at(23))
  })

  it('is not stored from a sync or from a push', async () => {
    const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: 'hook-secret-123456' } })
    const future = makeRun({ providerRunId: 'future', startAt: '2099-01-01T00:00:00.000Z' })
    const runner = await signedIn(app, { runs: [makeRun(), future] })
    assert.deepEqual((await runner.get('/runs')).json.runs.map((run) => run.providerRunId), ['run-1'])
    const pushed = await signedIn(app, { brand: 'garmin', account: 'g-1', runs: [] })
    const body = { runs: [{ providerUserId: 'g-1', run: { ...future, provider: 'garmin' } }, { providerUserId: 'g-1', run: makeRun({ provider: 'garmin' }) }] }
    assert.equal((await send(app.handler, 'POST', '/api/webhooks/garmin/hook-secret-123456', { body })).status, 200)
    assert.deepEqual((await pushed.get('/runs')).json.runs.map((run) => run.providerRunId), ['run-1'])
  })

  it('is neither the last run nor a record when it was stored before', async () => {
    const app = createTestApp()
    const runner = await signedIn(app)
    const { user } = await runner.me()
    await app.store.upsertRuns(user.id, [makeRun({
      providerRunId: 'future', startAt: '2099-01-01T00:00:00.000Z', distanceM: 21_100, elapsedSec: 5000, timerSec: 5000,
      efforts: [{ distanceM: 1000, nonstopSec: 200, watchSec: 200, watchPausedSec: 0 }],
    })])
    const today = (await runner.get('/today')).json
    assert.equal(today.lastRun.run.providerRunId, 'run-1')
    assert.equal(today.safe.longestKm, 8)
    assert.ok(!JSON.stringify((await runner.get('/records')).json).includes('2099'))
  })
})

/** A reply that never ends. `sent` counts what was read from it. */
const endless = (start = '{"hourly":{"time":["') => {
  const counter = { sent: 0 }
  const body = new ReadableStream({
    pull(controller) {
      const chunk = counter.sent ? Buffer.alloc(64 * 1024, 'x') : Buffer.from(start)
      counter.sent += chunk.length
      controller.enqueue(chunk)
    },
  }, { highWaterMark: 0 })
  return { counter, response: new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }) }
}

describe('replies with no end', () => {
  it('from the weather service are cut off, and the run stays without weather', async () => {
    const { counter, response } = endless()
    const [run] = await addWeather([{ ...makeRun(), weather: null }], { fetchImpl: async () => response, env: {}, nowMs: Date.parse(NOW) })
    assert.equal(run.weather, null)
    assert.ok(counter.sent <= 3 * 1024 * 1024, `${counter.sent} bytes read`)
  })

  it('from the AI are cut off, and the runner gets the text written by code', async () => {
    const { counter, response } = endless('{"choices":[{"message":{"content":"')
    const app = createTestApp({ env: { GROQ_API_KEY: 'key' }, fetchImpl: async (url) => (url.includes('groq') ? response : new Response('', { status: 503 })) })
    const runner = await signedIn(app)
    await runner.put('/consents', { ai: true })
    const [{ id }] = (await runner.get('/runs')).json.runs
    const { json } = await runner.post(`/runs/${id}/wording`)
    assert.deepEqual([json.source, json.reason], ['code', 'failed'])
    assert.ok(counter.sent <= 1024 * 1024, `${counter.sent} bytes read`)
  })
})

describe('the mark of the Runs list', () => {
  it('is refused, not an error on our side, when it names a moment past what the database can hold', async () => {
    const app = createTestApp()
    const runner = await signedIn(app)
    const [{ id }] = (await runner.get('/runs')).json.runs
    for (const ms of ['8640000000000000', '8639999999999999', '253402300799999', '253402214400001']) {
      const response = await runner.get(`/runs?cursor=${ms}_${id}`)
      assert.deepEqual([response.status, response.json.error.code], [400, 'bad_request'], ms)
    }
    assert.deepEqual(app.logs, [])
    // The start of the last day of the year 9999.
    assert.equal((await runner.get(`/runs?cursor=253402214400000_${id}`)).status, 200)
  })
})
