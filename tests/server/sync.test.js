import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { LIMITS } from '../../server/app.js'
import { CONSENT_VERSION } from '../../server/lib/consents.js'
import { sealTokens, unsealTokens } from '../../server/lib/crypto.js'
import { readEncryptionKey } from '../../server/lib/config.js'
import { NIGHT, runNight } from '../../server/lib/sync.js'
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

  it('lets the runner try again five minutes after a sync that failed, where it used to be an hour', async () => {
    const app = createTestApp()
    app.brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    const browser = await signedIn(app) // the first sync, right after linking, fails
    assert.equal((await browser.get('/runs')).json.runs.length, 0)
    app.brands.coros.state.fail = null
    const at = async (minutes) => {
      app.clock.now = new Date(Date.parse(NOW) + minutes * 60_000).toISOString()
      return statuses(await browser.post('/sync'))[0].slice(1)
    }
    assert.deepEqual(await at(4), ['too_soon', 0])
    assert.deepEqual(await at(5), ['ok', 1])
    // A sync that worked is followed by the brand's full hour.
    assert.deepEqual(await at(64), ['too_soon', 0])
    assert.deepEqual(await at(65), ['ok', 0])
    // A failure later on is treated the same: five minutes, and again after each one.
    app.brands.coros.state.fail = { fetchSleep: providerError('temporary'), fetchRuns: new TypeError('broke') }
    assert.deepEqual(await at(125), ['error', 0])
    assert.deepEqual(await at(129), ['too_soon', 0])
    assert.deepEqual(await at(130), ['error', 0])
    app.brands.coros.state.fail = null
    assert.deepEqual(await at(134), ['too_soon', 0])
    assert.deepEqual(await at(135), ['ok', 0])
    assert.equal((await connectionOf(app, browser)).syncFailures, 0)
  })

  it('keeps the brand\'s pause when the brand had answered and it was our own saving that failed', async () => {
    // COROS allows one poll an hour. A poll it served counts, also when we then failed to keep what it sent:
    // trying again after five minutes, as after a failure of the brand, was a second poll in that hour.
    const app = createTestApp()
    const browser = await signedIn(app)
    const { upsertRuns } = app.store
    const at = async (minutes) => {
      app.clock.now = new Date(Date.parse(LATER) + minutes * 60_000).toISOString()
      return statuses(await browser.post('/sync'))[0][1]
    }
    app.brands.coros.state.runs = [makeRun(), makeRun({ providerRunId: 'second', startAt: '2026-12-30T11:00:00.000Z' })]
    app.store.upsertRuns = async () => {
      throw Object.assign(new Error('database'), { code: 'database' })
    }
    const polls = () => app.brands.coros.named('fetchRuns').length
    const before = polls()
    assert.equal(await at(0), 'error')
    app.store.upsertRuns = upsertRuns
    assert.equal(polls(), before + 1)
    assert.deepEqual([await at(5), await at(30), await at(59)], ['too_soon', 'too_soon', 'too_soon'])
    assert.equal(polls(), before + 1)
    // It still counts as a failure: the nightly job waits before it tries this link again.
    const link = await connectionOf(app, browser)
    assert.deepEqual([link.syncFailures, link.syncRetryAt], [1, '2026-12-30T17:00:00.000Z'])
    assert.equal(await at(60), 'ok')
    assert.equal((await browser.get('/runs')).json.runs.length, 2)
  })

  it('keeps the brand\'s own pause after it asked us to slow down, however the sync ended', async () => {
    const app = createTestApp()
    app.brands.coros.state.fail = { fetchRuns: providerError('rate_limited', { retryAfterSec: 1800 }) }
    const browser = await signedIn(app)
    app.brands.coros.state.fail = null
    const at = async (minutes) => {
      app.clock.now = new Date(Date.parse(NOW) + minutes * 60_000).toISOString()
      return statuses(await browser.post('/sync'))[0][1]
    }
    assert.deepEqual([await at(5), await at(29), await at(59)], ['too_soon', 'too_soon', 'too_soon'])
    assert.equal(app.brands.coros.named('fetchRuns').length, 1)
    assert.equal(await at(60), 'ok')
  })

  it('brings in the runs it missed as soon as the runner links again', async () => {
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]) {
      const app = createTestApp({ store })
      const browser = await signedIn(app)
      // The brand ends the link. We find out at the next sync, which takes the hour's claim and fails.
      app.clock.now = LATER
      app.brands.coros.state.fail = { fetchRuns: providerError('reconnect') }
      assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'reconnect', 0]])
      // Two minutes later the runner links again. Before, the old claim made this first sync "too soon".
      app.clock.now = '2026-12-30T12:02:00.000Z'
      app.brands.coros.state.fail = null
      app.brands.coros.state.runs = [makeRun(), makeRun({ providerRunId: 'missed', startAt: '2026-12-30T07:00:00.000Z' })]
      await browser.link()
      assert.deepEqual((await browser.get('/runs')).json.runs.map((run) => run.startAt), ['2026-12-30T07:00:00.000Z', makeRun().startAt])
      const link = await connectionOf(app, browser)
      assert.deepEqual([link.status, link.lastSyncAt, link.syncFailures, link.syncRetryAt], ['active', '2026-12-30T12:02:00.000Z', 0, null])
      // The same holds for a link that had failed and was being left alone.
      app.clock.now = '2026-12-30T14:00:00.000Z'
      app.brands.coros.state.fail = { fetchRuns: providerError('temporary') }
      await browser.post('/sync')
      assert.equal((await connectionOf(app, browser)).syncFailures, 1)
      app.brands.coros.state.fail = null
      app.brands.coros.state.runs = [makeRun({ providerRunId: 'later', startAt: '2026-12-30T13:00:00.000Z' })]
      app.clock.now = '2026-12-30T14:01:00.000Z'
      await browser.link()
      assert.equal((await browser.get('/runs')).json.runs.length, 3)
      assert.equal((await connectionOf(app, browser)).syncFailures, 0)
    }
  })

  it('keeps to the number of files a brand hands out in a day, and tells the runner that more will come', async () => {
    const app = createTestApp()
    const { provider, named } = app.brands.coros
    provider.filesPerDay = 45
    // A stand-in that reads one file per run, at most 40 a sync and never more than it is allowed.
    const waiting = Array.from({ length: 100 }, (_, n) => makeRun({
      providerRunId: `r${n}`, startAt: new Date(Date.parse('2026-12-29T06:00:00.000Z') - n * 86_400_000).toISOString(),
    })).filter((run) => run.startAt > '2026-10-02')
    provider.fetchRuns = async (args) => {
      app.brands.coros.calls.push({ name: 'fetchRuns', ...args })
      const wanted = waiting.filter((run) => !args.knownIds.includes(run.providerRunId))
      const runs = wanted.slice(0, Math.min(40, args.maxFiles))
      return { runs, partial: runs.length < wanted.length, fileLimit: runs.length < wanted.length || undefined, filesUsed: runs.length }
    }
    const browser = await signedIn(app, { runs: [] })
    const count = async () => (await app.store.listRuns((await browser.me()).user.id)).length
    assert.equal(named('fetchRuns')[0].maxFiles, 45)
    assert.equal(await count(), 40)
    assert.equal((await browser.me()).connections[0].moreToCome, true) // what the page can show after linking
    const at = async (iso) => {
      app.clock.now = iso
      const [result] = (await browser.post('/sync')).json.results
      return [result.status, result.added, result.moreToCome, named('fetchRuns').at(-1).maxFiles]
    }
    // An hour later only 5 of the day's 45 are left, and after those none until a day has passed.
    assert.deepEqual(await at('2026-12-30T11:00:00.000Z'), ['ok', 5, true, 5])
    assert.equal((await browser.post('/sync')).json.results[0].status, 'too_soon')
    assert.deepEqual(await at('2026-12-30T12:00:00.000Z'), ['ok', 0, true, 0])
    // Hours are counted whole, so the first 40 stay on the books for 24 to 25 hours.
    assert.deepEqual(await at('2026-12-31T10:30:00.000Z'), ['ok', 0, true, 0])
    app.clock.now = '2026-12-31T11:30:00.000Z'
    const [next] = (await browser.post('/sync')).json.results
    assert.deepEqual([next.status, next.added, next.moreToCome], ['ok', 40, true])
    assert.match(next.message, /^Some runs are still to come\. This brand lets us fetch only so many a day/)
    assert.equal(named('fetchRuns').at(-1).maxFiles, 40) // the 5 from 11:00 yesterday still count
    assert.equal(await count(), 85)
    assert.deepEqual(await at('2026-12-31T12:30:00.000Z'), ['ok', 4, false, 5])
    assert.equal((await browser.me()).connections[0].moreToCome, false)
  })

  it('counts the files of a sync that failed too', async () => {
    const app = createTestApp()
    const { provider, named } = app.brands.coros
    const browser = await signedIn(app)
    provider.filesPerDay = 45
    provider.fetchRuns = async (args) => {
      app.brands.coros.calls.push({ name: 'fetchRuns', ...args })
      throw Object.assign(providerError('temporary'), { filesUsed: 12 })
    }
    app.clock.now = LATER
    assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'error', 0]])
    app.clock.now = '2026-12-30T12:05:00.000Z'
    await browser.post('/sync')
    assert.deepEqual(named('fetchRuns').slice(-2).map((call) => call.maxFiles), [45, 33])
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

  it('saves a race range per distance, and again only when it has changed', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    const saved = await app.store.listPredictions(user.id)
    assert.deepEqual(saved.map((item) => item.distanceM).sort((a, b) => a - b), [5000, 10000, 21097.5])
    assert.ok(saved.every((item) => item.madeAt === NOW && Number.isInteger(item.midSec) && item.lowSec < item.highSec))
    // Night after night the runner jogs, and nothing changes but the best run getting older, which widens each
    // range by a second or so. Before, that was three more rows a night: 30 after ten nights and 135 after 45.
    const sleep = async (from, to) => {
      for (let night = from; night <= to; night += 1) {
        const day = new Date(Date.parse(NOW) + night * 86_400_000).toISOString()
        app.clock.now = day
        app.brands.coros.state.runs = [makeRun({ providerRunId: `jog-${night}`, startAt: `${day.slice(0, 10)}T06:00:00.000Z`, efforts: [] })]
        assert.deepEqual(statuses(await browser.post('/sync')), [['coros', 'ok', 1]])
      }
      return (await app.store.listPredictions(user.id)).length
    }
    assert.equal(await sleep(1, 10), 6) // once more each, when the third run in a row made the 5 km effort look hard
    const rows = await sleep(11, 45)
    assert.ok(rows > 6 && rows <= 15, String(rows)) // and then only once a range has moved by half a percent
    // A faster run changes what every range rests on.
    app.brands.coros.state.runs = [makeRun({
      providerRunId: 'fast', startAt: '2027-02-13T06:00:00.000Z', efforts: [{ distanceM: 5000, nonstopSec: 1400, watchSec: 1400, watchPausedSec: 0 }],
    })]
    app.clock.now = '2027-02-13T12:00:00.000Z'
    await browser.post('/sync')
    const after = await app.store.listPredictions(user.id)
    assert.equal(after.length, rows + 3)
    assert.deepEqual(after.slice(0, 3).map((item) => [item.madeAt, item.basis.sec]), Array(3).fill(['2027-02-13T12:00:00.000Z', 1400]))
  })

  it('saves the range a runner looks at whenever it differs at all, and only for the distances we keep', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    const rows = async (distanceM = 5000) => (await app.store.listPredictions(user.id)).filter((item) => item.distanceM === distanceM)
    const look = async (query = '?distanceM=5000') => (await browser.get(`/race${query}`)).json.race
    const first = await look()
    assert.equal((await rows()).length, 1) // the one the first sync saved is what the page shows
    app.clock.now = '2027-01-04T10:00:00.000Z'
    const later = await look()
    assert.notDeepEqual([later.lowSec, later.highSec], [first.lowSec, first.highSec]) // a few seconds wider
    const [newest, ...older] = await rows()
    assert.equal(older.length, 1)
    assert.deepEqual(
      [newest.madeAt, newest.lowSec, newest.midSec, newest.highSec, newest.confidence, newest.basis],
      ['2027-01-04T10:00:00.000Z', later.lowSec, later.midSec, later.highSec, later.confidence, later.basis],
    )
    for (let i = 0; i < 5; i += 1) await look()
    assert.equal((await rows()).length, 2)
    // Any distance can be asked for. Only the four everybody races and the runner's own goal are kept.
    for (const distanceM of [1000, 5001, 7000, 15000, 30000]) assert.equal((await look(`?distanceM=${distanceM}`)).distanceM, distanceM)
    assert.equal((await app.store.listPredictions(user.id)).length, 4)
    await browser.put('/profile', { goalDistanceM: 15000 })
    assert.equal((await rows(15000)).length, 1)
    assert.equal((await look('')).distanceM, 15000)
    assert.equal((await rows(15000)).length, 1)
    // A page that cannot save still answers.
    app.store.savePrediction = async () => { throw new Error('database') }
    app.clock.now = '2027-01-09T10:00:00.000Z'
    assert.equal((await look()).status, 'ok')
    assert.deepEqual(app.logs.map((entry) => entry.where), ['predictions'])
  })

  it('checks a race against the range the runner saw before it, not the first one of that day', async () => {
    let app
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase({ now: () => new Date(app.clock.now) }) })]) {
      app = createTestApp({ store })
      const browser = await signedIn(app)
      const morning = (await browser.get('/race?distanceM=5000')).json.race
      // In the evening the runner tells us about a race from ten days ago, and the page shows a faster range.
      app.clock.now = '2026-12-30T18:00:00.000Z'
      assert.equal((await browser.put('/profile', { declaredRace: { distanceM: 5000, timeSec: 1230, date: '2026-12-20' } })).status, 200)
      const shown = (await browser.get('/race?distanceM=5000')).json.race
      assert.ok(shown.highSec < morning.lowSec, 'the two ranges do not even overlap')
      // The next morning they race, inside what the page said.
      const sec = Math.round((shown.midSec + shown.highSec) / 2)
      app.clock.now = '2026-12-31T12:00:00.000Z'
      app.brands.coros.state.runs = [makeRun({
        providerRunId: 'race', startAt: '2026-12-31T06:00:00.000Z', distanceM: 5010, elapsedSec: sec, timerSec: sec, pausedSec: 0, efforts: [], splits: [],
      })]
      await browser.post('/sync')
      const race = (await browser.get('/runs')).json.runs[0]
      assert.equal((await browser.put(`/runs/${race.id}`, { isRace: true, raceDistanceM: 5000, officialTimeSec: sec })).status, 200)
      const { history } = (await browser.get('/race?distanceM=5000')).json
      assert.deepEqual(
        history.items.map((item) => [item.raceRunId, item.lowSec, item.highSec, item.inside]),
        [[race.id, shown.lowSec, shown.highSec, true]],
      )
      assert.deepEqual((await app.store.accuracySummary()), { races: 1, inside: 1, runners: 1 })
    }
  })

  it('shows the history of every race there is, from only the ranges it needs', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [] })
    const { user } = await browser.me()
    const day = (n, hour = '06') => new Date(Date.parse(`2024-01-01T${hour}:00:00.000Z`) + n * 86_400_000).toISOString()
    // Three years of runs: a race every 100 days, the second one recorded by two watches.
    const runs = Array.from({ length: 1000 }, (_, n) => makeRun({ providerRunId: `r${n}`, startAt: day(n) }))
    runs.push(makeRun({ provider: 'polar', providerRunId: 'copy', startAt: new Date(Date.parse(day(200)) + 60_000).toISOString(), detail: 'summary', efforts: [], splits: [] }))
    await app.store.upsertRuns(user.id, runs)
    const stored = await app.store.listRuns(user.id)
    const idOf = (name) => stored.find((run) => run.providerRunId === name).id
    for (const n of [100, 300, 500, 700, 900]) await app.store.updateRun(user.id, idOf(`r${n}`), { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
    await app.store.updateRun(user.id, idOf('copy'), { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 }) // marked on the copy that is dropped
    for (let n = 0; n < 1000; n += 1) {
      await app.store.savePrediction({ userId: user.id, distanceM: 5000, madeAt: day(n, '01'), lowSec: 1400, midSec: 1450 + (n % 97), highSec: 1600, basis: null })
    }
    const reads = { runs: 0, ranges: 0 }
    for (const name of ['listRuns', 'listRaceRuns', 'listRangesBefore', 'listPredictions']) {
      const real = app.store[name]
      app.store[name] = async (...args) => {
        const rows = await real.apply(app.store, args)
        reads[name === 'listRuns' || name === 'listRaceRuns' ? 'runs' : 'ranges'] += rows.length
        return rows
      }
    }
    const { history } = (await browser.get('/race?distanceM=5000')).json
    assert.deepEqual(history.items.map((item) => item.date), [900, 700, 500, 300, 200, 100].map((n) => day(n)))
    assert.deepEqual(history.items.map((item) => item.raceRunId)[4], idOf('r200'))
    assert.deepEqual(history.items.map((item) => item.lowSec), Array(6).fill(1400))
    // Before, this page read 1,001 runs and 1,000 ranges.
    assert.ok(reads.runs < 220, `${reads.runs} runs`)
    assert.equal(reads.ranges, 6)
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

describe('the lanes of the nightly job', () => {
  /** Runs links whose work ends when the test says so, and notes how many of each brand were at work. */
  const night = (links) => {
    const running = []
    const started = []
    const done = runNight(links, (link) => new Promise((resolve, reject) => {
      started.push(link.id)
      running.push({ link, end: (error) => (running.splice(running.findIndex((item) => item.link === link), 1), error ? reject(error) : resolve()) })
    }))
    const of = (brand) => running.filter(({ link }) => link.provider === brand)
    const settle = () => new Promise((resolve) => setImmediate(resolve))
    return { running, started, done, of, settle }
  }
  const links = (provider, count, fields = {}) => Array.from({ length: count }, (_, i) => ({ id: `${provider}-${i}`, provider, ...fields }))

  it('gives a brand no more than its share while others wait, and never more than its ceiling', async () => {
    assert.ok(NIGHT.brandShare >= NIGHT.lanes / 4 && NIGHT.brandShare <= NIGHT.lanes / 2)
    assert.ok(NIGHT.brandLanes > NIGHT.brandShare && NIGHT.brandLanes < NIGHT.lanes)
    // The brand with 200 links is first in line with all of them.
    const { running, of, settle, done, started } = night([...links('coros', 200), ...links('polar', 30)])
    assert.deepEqual([of('coros').length, of('polar').length], [20, 20])
    while (running.length) {
      running[0].end()
      await settle()
      const waiting = 30 - started.filter((id) => id.startsWith('polar')).length
      assert.ok(of('coros').length <= (waiting ? 20 : 30), `${of('coros').length} with ${waiting} waiting`)
      assert.ok(running.length <= 40)
      // No lane stands still that a brand could use.
      const left = 200 - started.filter((id) => id.startsWith('coros')).length
      if (!waiting && left) assert.equal(of('coros').length, Math.min(30, 40 - of('polar').length))
    }
    await done
    assert.equal(new Set(started).size, 230)
  })

  it('holds a brand that is alone to the ceiling, and lets three brands fill every lane', () => {
    assert.equal(night(links('coros', 100)).running.length, 30)
    const three = night([...links('coros', 100), ...links('polar', 100), ...links('fitbit', 100)])
    assert.equal(three.running.length, 40)
    assert.ok(['coros', 'polar', 'fitbit'].every((brand) => three.of(brand).length <= 20))
  })

  it('takes the brands in the order of the line, and within each brand every fifth turn is for a link that failed', () => {
    const failing = links('coros', 10, { syncFailures: 1 }).map((link) => ({ ...link, id: `again-${link.id}` }))
    // All that failed are of one brand, and they are oldest. Its other runners still get four turns in five.
    const { started } = night([...failing, ...links('coros', 40), ...links('polar', 40)])
    const ofCoros = started.filter((id) => id.includes('coros'))
    assert.deepEqual(ofCoros.slice(0, 10), [
      'coros-0', 'coros-1', 'coros-2', 'coros-3', 'again-coros-0', 'coros-4', 'coros-5', 'coros-6', 'coros-7', 'again-coros-1',
    ])
    const mixed = night([...links('coros', 3), ...links('polar', 2), ...links('coros', 5).slice(3)])
    assert.deepEqual(mixed.started, ['coros-0', 'coros-1', 'coros-2', 'polar-0', 'polar-1', 'coros-3', 'coros-4'])
  })

  it('ends at once with nothing to do, and passes on an error of the work', async () => {
    await runNight([], assert.fail)
    const { running, done } = night(links('coros', 2))
    running[0].end(new Error('ours'))
    await assert.rejects(done, /ours/)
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
  const { maxDuration } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).functions['api/index.js']
  const nights = async (t, count, slow, runners = 100, { brandOf = () => 'coros', answer = () => ({ runs: [makeRun()] }) } = {}) => {
    const seconds = []
    const first = Date.parse('2026-12-31T01:30:00.000Z')
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: first })
    const now = () => new Date()
    const store = createMemoryStore({ now })
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, store, now })
    for (let i = 0; i < runners; i += 1) {
      const { id } = await store.createUser({})
      await store.addConsent({ userId: id, kind: 'storage', granted: true, version: CONSENT_VERSION, at: NOW })
      const brand = brandOf(i)
      const tokens = sealTokens({ accessToken: 'a' }, readEncryptionKey(app.env), brand, `r${i}`)
      await store.upsertConnection({ userId: id, provider: brand, providerUserId: `r${i}`, tokens, meta: { account: `r${i}` } })
    }
    const tried = []
    for (const brand of ['coros', 'polar']) {
      app.brands[brand].provider.fetchRuns = async ({ meta }) => {
        const night = tried.length - 1
        tried.at(-1).push(meta.account)
        await new Promise((resolve) => setTimeout(resolve, slow(night, meta.account) * 1000))
        return answer(night, meta.account)
      }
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
      const took = Date.now() - startedAt
      assert.ok(took <= LIMITS.nightMs + 5000 && took < maxDuration * 1000 - 30_000, `night ${night} took ${took} ms`)
      totals.push((await answer).json)
      seconds.push(took / 1000)
    }
    return { tried, totals, seconds }
  }

  const number = (account) => Number(account.slice(1))
  // Half the runners of each brand. One brand alone may not have all the lanes, see NIGHT.brandLanes.
  const twoBrands = { brandOf: (i) => (i % 2 ? 'polar' : 'coros') }

  it('reaches 100 runners in one night at 4 seconds each', async (t) => {
    const { tried, totals } = await nights(t, 1, () => 4)
    assert.equal(new Set(tried[0]).size, 100)
    assert.deepEqual([totals[0].synced, totals[0].skipped], [100, 0])
  })

  it('reaches 560 runners of two brands in one night at 15 seconds each, where it used to reach 45', async (t) => {
    const { tried, totals } = await nights(t, 1, () => 15, 560, twoBrands)
    assert.equal(new Set(tried[0]).size, 560)
    assert.deepEqual(totals[0], { synced: 560, failed: 0, skipped: 0, demosDeleted: 0 })
  })

  it('takes turns when there is too little time: nobody is second before everybody was first', async (t) => {
    const { tried, totals } = await nights(t, 4, (night, account) => 16 + (number(account) % 7) * 2, 1000, twoBrands)
    const order = tried.flat()
    // Counted for each brand: with lanes of its own, one brand can begin its second round a moment before the other.
    for (const half of [0, 1]) {
      const ofBrand = order.filter((account) => number(account) % 2 === half)
      assert.equal(new Set(ofBrand.slice(0, 500)).size, 500)
      assert.equal(new Set(ofBrand.slice(500)).size, ofBrand.length - 500) // and the second round has no third turns
    }
    const perNight = Math.min(...tried.map((list) => list.length))
    assert.ok(perNight >= 380, String(perNight))
    const waits = [...new Set(order)].map((account) => {
      const on = tried.flatMap((list, night) => (list.includes(account) ? [night] : []))
      return Math.max(on[0] + 1, ...on.slice(1).map((night, i) => night - on[i]))
    })
    assert.ok(Math.max(...waits) <= Math.ceil(1000 / perNight))
    assert.ok(totals.every((total) => total.synced + total.failed + total.skipped === 1000))
    // Nothing was started that could not finish: running out of time is never counted as a brand's failure.
    assert.ok(totals.every((total) => total.failed === 0))
  })

  it('still reaches everybody within 3 nights when every brand hangs, and wastes little time on it', async (t) => {
    const { tried, totals, seconds } = await nights(t, 3, () => 1000, 100, twoBrands)
    assert.equal(new Set(tried.flat()).size, 100)
    assert.ok(totals.every((total) => total.synced === 0))
    // Once nothing has worked eight times in a row the brand is left alone, so a night costs one sync's wait.
    assert.ok(seconds.every((took) => took < 45), String(seconds))
  })

  it('does not let runners whose brand always hangs hold up the others', async (t) => {
    const hangs = (account) => number(account) < 20
    const { tried, totals } = await nights(t, 3, (night, account) => (hangs(account) ? 1000 : 3))
    for (const list of tried) assert.equal(list.filter((account) => !hangs(account)).length, 80)
    assert.deepEqual(totals.map((total) => total.synced), [80, 80, 80])
  })

  it('does not let a brand that is down keep the runners of other brands waiting', async (t) => {
    // 400 runners of a brand that hangs would take 400 x 30 s, more than the night has in all its lanes.
    const brandOf = (i) => (i < 400 ? 'coros' : 'polar')
    const { tried, totals, seconds } = await nights(t, 2, (night, account) => (number(account) < 400 ? 1000 : 3), 450, { brandOf })
    for (const [night, list] of tried.entries()) {
      assert.equal(list.filter((account) => number(account) >= 400).length, 50, `night ${night}`)
      assert.ok(list.length <= 50 + 2 * 40, `night ${night} tried ${list.length}`)
    }
    assert.deepEqual(totals.map((total) => total.synced), [50, 50])
    assert.ok(seconds.every((took) => took < 100), String(seconds))
  })

  it('reads on past the runners of a brand that is down when they fill all it reads at a time', async (t) => {
    // 100 runners of a brand that hangs, 30 of one that works, and a job that reads 20 links at a time: the first
    // 20 in the line are mostly the brand that is down, and they stay there. It used to stop after them, night
    // after night, so most runners of the other brand were never reached.
    const { links } = NIGHT
    NIGHT.links = 20
    try {
      const brandOf = (i) => (i < 100 ? 'coros' : 'polar')
      const { tried, totals, seconds } = await nights(t, 3, (night, account) => (number(account) < 100 ? 1000 : 3), 130, { brandOf })
      for (const [night, list] of tried.entries()) {
        assert.equal(new Set(list.filter((account) => number(account) >= 100)).size, 30, `night ${night}`)
        assert.equal(list.length, new Set(list).size, `night ${night}: nobody twice`)
      }
      assert.deepEqual(totals.map((total) => total.synced), [30, 30, 30])
      assert.ok(seconds.every((took) => took < 100), String(seconds))
    } finally {
      NIGHT.links = links
    }
  })

  it('stops reading the line at its end, and after ten reads', async () => {
    const { links } = NIGHT
    NIGHT.links = 3
    try {
      const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' } })
      for (let i = 0; i < 40; i += 1) {
        if (i % 20 === 0) app.clock.now = i ? '2026-12-30T10:30:00.000Z' : '2026-12-30T10:00:00.000Z' // stays under the limit on linking
        await signedIn(app, { account: `runner-${i}` })
      }
      const { listActiveConnections } = app.store
      const reads = []
      app.store.listActiveConnections = async (options) => {
        reads.push(options.offset)
        return listActiveConnections.call(app.store, options)
      }
      // Every link synced when it was made, less than the brand's hour ago, so all of them stay in place.
      app.clock.now = '2026-12-30T10:55:00.000Z'
      assert.deepEqual((await cron(app)).json, { synced: 0, failed: 0, skipped: 30, demosDeleted: 0 })
      assert.deepEqual(reads, [0, 3, 6, 9, 12, 15, 18, 21, 24, 27])
      // The next day all 40 are due, 30 at a time. Those that finish go to the back of the line, so the second
      // read is full again: the last 10 and 20 it has seen. The third finds nobody new, and that is the end.
      reads.length = 0
      app.clock.now = '2026-12-31T11:10:00.000Z'
      NIGHT.links = 30
      assert.deepEqual((await cron(app)).json, { synced: 40, failed: 0, skipped: 0, demosDeleted: 0 })
      assert.deepEqual(reads, [0, 0, 0])
      // Fewer than it reads at a time: one read.
      reads.length = 0
      app.clock.now = '2027-01-01T11:10:00.000Z'
      NIGHT.links = 41
      assert.deepEqual((await cron(app)).json, { synced: 40, failed: 0, skipped: 0, demosDeleted: 0 })
      assert.deepEqual(reads, [0])
    } finally {
      NIGHT.links = links
    }
  })

  it('keeps the place of a runner whose sync failed or was cut short, where it used to send them to the back', async (t) => {
    // Too many for one night, so there is a line: at 20 seconds each a night reaches 440 of 1,400.
    const unlucky = { fails: null, cutShort: null }
    const answer = (night, account) => {
      if (night === 0 && account === unlucky.fails) throw providerError('temporary')
      return { runs: [makeRun()], partial: night === 0 && account === unlucky.cutShort }
    }
    const slow = (night, account) => {
      // The first two of the first night, whoever they are.
      if (night === 0 && unlucky.fails === null) unlucky.fails = account
      else if (night === 0 && unlucky.cutShort === null) unlucky.cutShort = account
      return 20
    }
    const { tried } = await nights(t, 3, slow, 1400, { answer, ...twoBrands })
    const turns = (account) => tried.flatMap((list, night) => (list.includes(account) ? [night] : []))
    // Night two starts with those night one never reached. Both are among its first few all the same.
    assert.equal(tried[1].indexOf(unlucky.cutShort), 0)
    // Within each brand every fifth turn goes to a link that failed.
    const ofItsBrand = tried[1].filter((account) => number(account) % 2 === number(unlucky.fails) % 2)
    assert.equal(ofItsBrand.indexOf(unlucky.fails), 4)
    assert.deepEqual([turns(unlucky.cutShort), turns(unlucky.fails)], [[0, 1], [0, 1]])
    // Everybody else waits their turn: nobody else is tried twice while others have not been tried once.
    const others = [...new Set(tried.flat())].filter((account) => account !== unlucky.fails && account !== unlucky.cutShort)
    assert.ok(others.length >= 1300, String(others.length))
    assert.ok(others.every((account) => turns(account).length === 1))
  })

  it('tries a link that never works less and less often, and at once when it works again', async (t) => {
    const dead = new Set(['r3', 'r7'])
    let mended = false
    const answer = (night, account) => {
      if (dead.has(account) && !mended) throw providerError('temporary')
      return { runs: [makeRun()] }
    }
    const { tried, totals } = await nights(t, 11, (night) => ((mended = night >= 8), 2), 30, { answer })
    const turns = (account) => tried.flatMap((list, night) => (list.includes(account) ? [night] : []))
    // 5 hours, 10 and 20 are over by the next night. Then 40 hours, and from there on 70. Mended, it is back every night.
    assert.deepEqual(turns('r3'), [0, 1, 2, 3, 5, 8, 9, 10])
    assert.deepEqual(turns('r7'), [0, 1, 2, 3, 5, 8, 9, 10])
    assert.deepEqual(turns('r1'), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    assert.deepEqual(totals.map((total) => [total.synced, total.failed]), [
      [28, 2], [28, 2], [28, 2], [28, 2], [28, 0], [28, 2], [28, 0], [28, 0], [30, 0], [30, 0], [30, 0],
    ])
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

  it('answers in time when the database no longer saves, counts those links as failed, and leaves them their place', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-31T01:30:00.000Z') })
    const now = () => new Date()
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, now, store: createMemoryStore({ now }) })
    for (let i = 0; i < 3; i += 1) await signedIn(app, { account: `runner-${i}`, brand: i ? 'polar' : 'coros', runs: [] })
    t.mock.timers.tick(86_400_000)
    // The clean-up before the syncs takes 20 seconds, and that counts too. Then one link's runs are never saved.
    const { deleteLimitsBefore, upsertRuns } = app.store
    app.store.deleteLimitsBefore = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 20_000))
      return deleteLimitsBefore(...args)
    }
    for (const brand of ['coros', 'polar']) app.brands[brand].state.runs = [makeRun({ providerRunId: `${brand}-new` })]
    const stuck = (await app.store.listActiveConnections({ limit: 10 })).find((link) => link.provider === 'coros')
    app.store.upsertRuns = (userId, ...args) => (userId === stuck.userId ? new Promise(() => {}) : upsertRuns(userId, ...args))
    const from = Date.now()
    let answer = null
    cron(app).then((response) => (answer = response))
    while (!answer) {
      for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve))
      if (!answer) t.mock.timers.tick(500)
      assert.ok(Date.now() - from < 300_000, 'the host would have ended it')
    }
    assert.ok(Date.now() - from <= LIMITS.nightMs + LIMITS.nightSaveMs)
    assert.deepEqual([answer.status, answer.json.synced, answer.json.failed, answer.json.skipped], [200, 2, 1, 0])
    assert.ok(app.logs.some((entry) => JSON.stringify(entry).includes('nightly saves')))
    const after = await app.store.getConnection(stuck.userId, stuck.id)
    assert.deepEqual([after.caughtUpAt, after.syncedTo], [stuck.caughtUpAt, stuck.syncedTo])
  })

  it('stops starting work when time is nearly up or a brand stays silent', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'cron-secret' }, limits: { nightMs: 90 } })
    for (let i = 0; i < 60; i += 1) {
      if (i % 20 === 0) app.clock.now = `2026-12-30T1${i / 20}:00:00.000Z` // stays under the limit on linking
      await signedIn(app, { account: `runner-${i}` })
    }
    app.clock.now = '2026-12-31T10:00:00.000Z'
    app.brands.coros.state.hang = 'fetchRuns'
    const { synced, failed, skipped } = (await cron(app)).json
    assert.equal(synced, 0)
    assert.equal(failed + skipped, 60)
    // The 30 of one brand that began at once, and the few that began before the eighth of them had given up.
    assert.ok(failed >= 30 && failed <= 38, String(failed))
  })
})
