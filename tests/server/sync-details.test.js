import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { LIMITS } from '../../server/app.js'
import { sealTokens, unsealTokens } from '../../server/lib/crypto.js'
import { revokeAtBrand, storePushed, syncConnection, syncDue, syncUser } from '../../server/lib/sync.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createFakeProvider, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const KEY = Buffer.alloc(32, 7)
const LATER = '2026-12-30T12:00:00.000Z'
// COROS names the address to end access at when a runner links. Without it there is nobody to ask.
const META = { region: 'eu', revocationEndpoint: 'https://brand.example/revoke' }
const TOKENS = { accessToken: 'first', refreshToken: 'first-refresh' }
const databaseStore = (options) => createSupabaseStore({ getClient: () => createFakeSupabase(options) })

/** What the sync functions work with, without the HTTP side. */
const setup = async ({ limits = {}, store, fetchImpl } = {}) => {
  const clock = { now: NOW }
  const theStore = store ?? createMemoryStore({ now: () => new Date(clock.now) })
  const brands = {
    coros: createFakeProvider('coros'),
    polar: createFakeProvider('polar'),
    garmin: createFakeProvider('garmin', { pushOnly: true }),
  }
  const logs = []
  const requests = []
  const ctx = {
    env: {},
    config: { encryptionKey: KEY, sessionSecret: 'a-secret-for-tests-only' },
    store: theStore,
    getProvider: (id) => brands[id]?.provider ?? null,
    limits: { ...LIMITS, syncMs: 5000, revokeMs: 1000, pushMs: 5000, ...limits },
    nowMs: () => Date.parse(clock.now),
    nowIso: () => clock.now,
    fetchImpl: async (url) => {
      requests.push(new URL(url))
      return fetchImpl ? fetchImpl(new URL(url)) : new Response('{}', { status: 503 })
    },
    logError: (where, error) => logs.push([where, error?.code ?? error?.name]),
  }
  const user = await theStore.createUser({ displayName: 'Ann' })
  const link = (provider = 'coros', providerUserId = `${provider}-account`, owner = user) =>
    theStore.upsertConnection({
      userId: owner.id, provider, providerUserId, tokens: sealTokens(TOKENS, KEY, provider, providerUserId), meta: META,
    })
  const sync = async (connection, budgetMs = 5000) => {
    const row = connection ?? (await theStore.listConnections(user.id))[0]
    return syncConnection(ctx, row, { deadlineAt: Date.now() + budgetMs })
  }
  const linkOf = async (index = 0) => (await theStore.listConnections(user.id))[index]
  return { ctx, clock, store: theStore, brands, logs, requests, user, link, linkOf, sync }
}

const codes = (rows) => rows.map((run) => run.providerRunId).sort()

describe('what one sync asks the brand', () => {
  it('passes the tokens, the account details and the period to every call', async () => {
    const { link, sync, brands } = await setup()
    await link()
    await sync()
    const [refresh] = brands.coros.named('refresh')
    assert.deepEqual([refresh.tokens, refresh.meta, typeof refresh.store.getProviderClient], [TOKENS, META, 'function'])
    const [runs] = brands.coros.named('fetchRuns')
    const [sleep] = brands.coros.named('fetchSleep')
    for (const call of [runs, sleep]) {
      assert.deepEqual([call.tokens, call.meta, call.sinceIso, call.nowIso], [TOKENS, META, '2026-10-01T10:00:00.000Z', NOW])
    }
    // The brand module has to stop before we do, or what it already has is lost.
    assert.ok(runs.deadlineAt > Date.now() && runs.deadlineAt < sleep.deadlineAt - 200)
  })

  it('does not take another brand\'s run with the same id for one it already has', async () => {
    const { store, user, link, sync, brands } = await setup()
    await store.upsertRuns(user.id, [makeRun({ provider: 'polar', providerRunId: 'same' }), makeRun({ providerRunId: 'own' })])
    await link()
    await sync()
    assert.deepEqual(brands.coros.named('fetchRuns')[0].knownIds, ['own'])
  })

  it('does not wait for sleep longer than the time that is left', async () => {
    const { link, sync, brands } = await setup()
    await link()
    brands.coros.state.runs = [makeRun()]
    brands.coros.state.hang = 'fetchSleep'
    const started = Date.now()
    assert.deepEqual(await sync(null, 300), { provider: 'coros', status: 'ok', added: 1, message: 'Up to date.', moreToCome: false })
    assert.ok(Date.now() - started < 4000)
  })

  it('remembers which runs came without full detail, the last 1000 of them, and no others', async () => {
    const { link, linkOf, sync, brands } = await setup()
    await link()
    const at = (i) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 60_000).toISOString()
    brands.coros.state.runs = [
      ...Array.from({ length: 1003 }, (_, i) => makeRun({ providerRunId: `c${i}`, detail: 'summary', startAt: at(i) })),
      makeRun({ providerRunId: 'full' }),
    ]
    await sync()
    const { coarseIds } = await linkOf()
    assert.deepEqual([coarseIds.length, coarseIds[0], coarseIds.at(-1)], [1000, 'c3', 'c1002'])
  })
})

describe('what one sync answers', () => {
  it('says what happened in words', async () => {
    const { link, linkOf, clock, sync, brands, ctx } = await setup()
    await link()
    brands.coros.state.partial = true
    assert.match((await sync()).message, /still to come/)
    assert.match((await sync()).message, /a short while ago/)
    clock.now = LATER
    brands.coros.state.partial = false
    assert.equal((await sync()).message, 'Up to date.')
    clock.now = '2026-12-30T14:00:00.000Z'
    brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    assert.match((await sync()).message, /could not reach the watch brand/)
    clock.now = '2026-12-30T16:00:00.000Z'
    brands.coros.state.fail = { fetchRuns: providerError('reconnect') }
    assert.match((await sync()).message, /Connect the watch again/)
    assert.equal((await linkOf()).status, 'reconnect')
    await link('garmin')
    assert.match((await sync(await linkOf(1))).message, /arrive on their own/)
    const other = await link('polar')
    ctx.getProvider = () => null
    assert.deepEqual(await sync(other), {
      provider: 'polar', status: 'error', added: 0, message: 'We could not reach the watch brand. Try again later.',
    })
  })

  it('writes a failure in the log, by code only', async () => {
    const { link, sync, brands, logs } = await setup()
    await link()
    brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    await sync()
    assert.deepEqual(logs, [['sync coros', 'temporary']])
  })

  it('stays ok when only the weather or the race estimates cannot be saved', async () => {
    const { ctx, link, brands, store, user, logs } = await setup()
    await link()
    brands.coros.state.runs = [makeRun()]
    const { listSleep } = store
    store.listSleep = async () => { throw new Error('down') }
    store.savePrediction = async () => { throw new Error('down') }
    assert.deepEqual((await syncUser(ctx, user)).map((item) => [item.status, item.added]), [['ok', 1]])
    assert.deepEqual(logs.map(([where]) => where), ['enrich', 'predictions'])
    store.listSleep = listSleep
  })

  it('has everything saved before it answers, because the function may stop right after', async () => {
    const hours = Array.from({ length: 24 }, (_, hour) => `2026-12-29T${String(hour).padStart(2, '0')}:00`)
    const full = (value) => Array(24).fill(value)
    const { ctx, store, link, brands, user } = await setup({
      store: databaseStore(),
      fetchImpl: () => Response.json({
        hourly: { time: hours, temperature_2m: full(6), relative_humidity_2m: full(60), dew_point_2m: full(1), apparent_temperature: full(5) },
      }),
    })
    await link()
    brands.coros.state.runs = [makeRun()]
    const { updateRun, savePrediction } = store
    const slowly = (work) => async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return work.apply(store, args)
    }
    Object.assign(store, { updateRun: slowly(updateRun), savePrediction: slowly(savePrediction) })
    await syncUser(ctx, user)
    assert.equal((await store.listRuns(user.id))[0].weather.tempC, 6)
    const saved = await store.listPredictions(user.id)
    assert.equal(saved.length, 3)
    assert.ok(saved.every((item) => ['high', 'medium', 'low'].includes(item.confidence) && item.basis.kind === 'effort'))
  })

  it('uses a race the runner told us about for the saved estimates', async () => {
    const { ctx, store, link, user } = await setup()
    await store.mergeProfile(user.id, { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-12-01' } })
    await link()
    await syncUser(ctx, await store.getUser(user.id))
    const saved = await store.listPredictions(user.id)
    assert.equal(saved.find((item) => item.distanceM === 10000).midSec, 3000)
    assert.ok(saved.some((item) => item.distanceM === 42195))
  })

  it('saves no estimate when no brand could be reached', async () => {
    const { ctx, store, link, brands, user } = await setup()
    await store.upsertRuns(user.id, [makeRun()])
    await link()
    brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    await syncUser(ctx, user)
    assert.deepEqual(await store.listPredictions(user.id), [])
    await link('polar')
    await syncUser(ctx, user)
    assert.equal((await store.listPredictions(user.id)).length, 3)
  })

  it('looks up a run from three weeks ago in the weather archive', async () => {
    const { link, sync, brands, requests } = await setup()
    await link()
    brands.coros.state.runs = [makeRun({ startAt: '2026-12-08T06:00:00.000Z' }), makeRun({ providerRunId: '2', startAt: '2026-10-05T06:00:00.000Z' })]
    await sync()
    assert.deepEqual(requests.map((url) => [url.host, url.searchParams.get('start_date')]), [['archive-api.open-meteo.com', '2026-10-05']])
  })
})

describe('tokens', () => {
  it('gives up after three tries to save a renewed token, instead of trying for ever', async () => {
    const { store, link, sync, brands, logs } = await setup()
    await link()
    brands.coros.state.renewed = { accessToken: 'second' }
    const { updateConnection } = store
    let tries = 0
    store.updateConnection = async (id, patch, ...rest) => {
      if (!patch.tokens) return updateConnection.call(store, id, patch, ...rest)
      tries += 1
      if (tries > 10) return null
      throw new Error('database')
    }
    assert.equal((await sync()).status, 'error')
    assert.equal(tries, 3)
    assert.deepEqual(brands.coros.named('fetchRuns'), [])
    assert.equal(logs.length, 1)
  })

  it('never saves a token from an earlier link over the one from a new link', async () => {
    const { store, link, linkOf, sync, brands } = await setup()
    await link()
    brands.coros.provider.refresh = async () => {
      const newer = sealTokens({ accessToken: 'from the new link' }, KEY, 'coros', 'coros-account')
      await store.upsertConnection({ userId: (await linkOf()).userId, provider: 'coros', providerUserId: 'coros-account', tokens: newer, meta: {} })
      return { accessToken: 'from the old link' }
    }
    await sync()
    assert.equal(unsealTokens(await linkOf(), KEY).accessToken, 'from the new link')
  })

  it('marks the link that failed, even if it was made after this sync read the list', async () => {
    const { link, linkOf, sync, brands } = await setup()
    const old = await link()
    await link()
    brands.coros.state.fail = { refresh: providerError('reconnect') }
    assert.equal((await sync(old)).status, 'reconnect')
    assert.equal((await linkOf()).status, 'reconnect')
  })

  it('answers reconnect even when that cannot be written down', async () => {
    const { store, link, sync, brands } = await setup()
    await link()
    brands.coros.state.fail = { refresh: providerError('reconnect') }
    store.updateConnection = async () => { throw new Error('database') }
    assert.equal((await sync()).status, 'reconnect')
  })

  it('revokes with a renewed token, or with the stored one when it cannot be renewed', async () => {
    const { ctx, link, brands, logs } = await setup()
    const connection = await link()
    brands.coros.state.renewed = { accessToken: 'second' }
    assert.equal(await revokeAtBrand(ctx, connection), true)
    brands.coros.state.fail = { refresh: providerError('temporary') }
    assert.equal(await revokeAtBrand(ctx, connection), true)
    assert.deepEqual(brands.coros.named('revoke').map(({ tokens, meta }) => [tokens.accessToken, meta]), [['second', META], ['first', META]])
    assert.deepEqual(logs, [])
    for (const change of [{ tokens: 'v1.broken' }, { provider: 'gone' }, { meta: { region: 'eu' } }]) {
      assert.equal(await revokeAtBrand(ctx, { ...connection, ...change }), false)
    }
    assert.equal(brands.coros.named('revoke').length, 2)
    assert.deepEqual(logs, [])
    brands.coros.state.fail = { revoke: providerError('temporary') }
    assert.equal(await revokeAtBrand(ctx, connection), false)
    assert.deepEqual(logs, [['revoke coros', 'temporary']])
  })
})

describe('changes made while a sync is running', () => {
  it('keeps the runs when the runner linked the same watch again', async () => {
    const { store, user, link, linkOf, sync, brands } = await setup()
    await link()
    brands.coros.state.runs = [makeRun({ detail: 'summary' })]
    const { upsertRuns } = store
    store.upsertRuns = async (...args) => {
      await link()
      return upsertRuns.apply(store, args)
    }
    await sync()
    assert.deepEqual(codes(await store.listRuns(user.id)), ['run-1'])
    // The new link has not synced yet, so it must still start from its own beginning.
    const { syncedTo, lastSyncAt, coarseIds } = await linkOf()
    assert.deepEqual([syncedTo, lastSyncAt, coarseIds], [null, null, []])
  })

  it('takes out only the runs it added itself when the watch was unlinked', async () => {
    const { store, user, link, sync, brands } = await setup()
    const connection = await link()
    await store.upsertRuns(user.id, [makeRun({ providerRunId: 'before', startAt: '2026-12-20T06:00:00.000Z' })])
    brands.coros.state.runs = [
      makeRun({ providerRunId: 'new', startAt: '2026-12-29T06:00:00.000Z' }),
      makeRun({ providerRunId: 'before', name: 'Again', startAt: '2026-12-20T06:00:00.000Z' }),
    ]
    const { upsertRuns } = store
    store.upsertRuns = async (...args) => {
      await store.unlinkConnection(user.id, connection.id)
      const elsewhere = { provider: 'polar', startAt: '2026-12-29T06:00:00.000Z' }
      await upsertRuns.call(store, user.id, [
        makeRun({ ...elsewhere, providerRunId: 'new' }), makeRun({ providerRunId: 'by-another-sync' }),
      ])
      return upsertRuns.apply(store, args)
    }
    assert.deepEqual((await sync()).added, 0)
    assert.deepEqual((await store.listRuns(user.id)).map((run) => `${run.provider} ${run.providerRunId}`).sort(), [
      'coros before', 'coros by-another-sync', 'polar new',
    ])
  })
})

describe('the nightly job', () => {
  it('saves estimates for a brand that only pushes, once a night', async () => {
    const { ctx, clock, store, link, user } = await setup()
    await store.upsertRuns(user.id, [makeRun({ provider: 'garmin' })])
    await link('garmin')
    assert.deepEqual(await syncDue(ctx), { synced: 1, failed: 0, skipped: 0 })
    assert.equal((await store.listPredictions(user.id)).length, 3)
    // A faster run arrives, so the next estimates differ from those saved.
    const faster = { providerRunId: 'fast', timerSec: 2000, elapsedSec: 2000, pausedSec: 0, efforts: [{ distanceM: 5000, nonstopSec: 1200, watchSec: 1200, watchPausedSec: 0 }] }
    await store.upsertRuns(user.id, [makeRun({ provider: 'garmin', ...faster })])
    clock.now = '2026-12-30T21:59:00.000Z'
    assert.deepEqual(await syncDue(ctx), { synced: 0, failed: 0, skipped: 1 })
    assert.equal((await store.listPredictions(user.id)).length, 3)
    clock.now = '2026-12-31T09:00:00.000Z'
    assert.deepEqual(await syncDue(ctx), { synced: 1, failed: 0, skipped: 0 })
    assert.equal((await store.listPredictions(user.id)).length, 6)
  })

  it('goes on when one runner\'s estimates or queue place cannot be saved', async () => {
    const { ctx, store, link, logs } = await setup()
    await link('garmin', 'g')
    await link('coros')
    store.savePrediction = async () => { throw new Error('down') }
    const { claimSync } = store
    store.claimSync = async (id, ...rest) => {
      if ((await store.findConnection('garmin', 'g')).id === id) throw new Error('down')
      return claimSync.call(store, id, ...rest)
    }
    await store.upsertRuns((await store.findConnection('coros', 'coros-account')).userId, [makeRun()])
    assert.deepEqual(await syncDue(ctx), { synced: 1, failed: 0, skipped: 1 })
    assert.deepEqual(logs.map(([where]) => where), ['predictions'])
  })
})

describe('runs a brand pushes', () => {
  const push = (ctx, body) => storePushed(ctx, 'garmin', body)
  const pushed = (providerRunId, fields) => ({ providerUserId: 'garmin-account', run: makeRun({ provider: 'garmin', providerRunId, ...fields }) })

  it('are stored with the time of the push, without the unusable ones, and do not hide a link that needs repair', async () => {
    const { ctx, store, link, linkOf, user } = await setup({ store: databaseStore() })
    const { id } = await link('garmin')
    await store.updateConnection(id, { status: 'reconnect' })
    await push(ctx, { runs: [pushed('bad', { distanceM: 0 }), pushed('good')] })
    assert.deepEqual(codes(await store.listRuns(user.id)), ['good'])
    const { status, lastSyncAt, syncedTo } = await linkOf()
    assert.deepEqual([status, lastSyncAt, syncedTo], ['reconnect', NOW, NOW])
    assert.equal((await store.listPredictions(user.id)).length, 3)
  })

  it('get the sleep of nights on both sides, whatever the order they come in', async () => {
    const { ctx, store, link, user } = await setup()
    await link('garmin')
    await push(ctx, {
      runs: [pushed('late', { startAt: '2026-12-29T06:00:00.000Z' }), pushed('early', { startAt: '2026-12-20T06:00:00.000Z' })],
      sleep: [{ providerUserId: 'garmin-account', date: '2026-12-29', minutes: 400 }, { providerUserId: 'garmin-account', date: '2026-12-20', minutes: 420 }],
    })
    assert.deepEqual((await store.listRuns(user.id)).map((run) => run.sleepMin), [400, 420])
  })

  it('leave the account id behind after a disconnect, even when another brand is linked', async () => {
    const { ctx, store, link, user } = await setup()
    await link('garmin')
    await link('coros')
    await push(ctx, { disconnected: ['garmin-account'] })
    const row = await store.findConnection('garmin', 'garmin-account')
    assert.deepEqual([row.userId, row.status, row.tokens], [user.id, 'unlinked', null])
  })

  it('are asked for again when a disconnect could not be saved', async () => {
    const { ctx, store, link, logs } = await setup()
    await link('garmin')
    store.unlinkConnection = async () => { throw new Error('down') }
    await assert.rejects(push(ctx, { disconnected: ['garmin-account'] }), { code: 'push_incomplete' })
    assert.deepEqual(logs, [['push garmin', 'Error']])
  })

  it('are answered in time: weather and estimates wait when the time is up', async () => {
    const { ctx, store, link, user, requests, logs } = await setup({ limits: { pushMs: -1 } })
    await link('garmin')
    await push(ctx, { runs: [pushed('g1')] })
    assert.equal((await store.listRuns(user.id)).length, 1)
    assert.deepEqual([requests.length, (await store.listPredictions(user.id)).length], [0, 0])
    ctx.limits.pushMs = 5000
    store.savePrediction = async () => { throw new Error('down') }
    await push(ctx, { runs: [pushed('g2')] })
    assert.deepEqual(logs, [['push garmin', 'Error']])
  })

  it('answer with an error over HTTP when a disconnect could not be saved', async () => {
    const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: 'hook' } })
    await signedIn(app, { brand: 'garmin', runs: [] })
    app.store.unlinkConnection = async () => { throw new Error('down') }
    const response = await send(app.handler, 'POST', '/api/webhooks/garmin/hook', { body: { disconnected: ['garmin-account'] } })
    assert.equal(response.status, 500)
  })
})
