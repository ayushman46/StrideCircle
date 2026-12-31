import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { countAccuracy } from '../../server/store/accuracy.js'
import { StoreError } from '../../server/store/errors.js'
import { createStore, getStore } from '../../server/store/index.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { importableRun, mergeStoredRun } from '../../server/store/run-merge.js'
import { createServiceClient, createSupabaseStore } from '../../server/store/supabase.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { makeRun } from './helpers/data.js'

const NOW = '2026-12-30T10:00:00.000Z'
const NOBODY = '00000000-0000-4000-8000-000000000000'
const minutes = (count) => new Date(Date.parse(NOW) + count * 60_000).toISOString()

const drivers = {
  memory: (now) => createMemoryStore({ now }),
  supabase: (now) => createSupabaseStore({ getClient: () => createFakeSupabase({ now }) }),
}

for (const [name, create] of Object.entries(drivers)) {
  describe(`store details: ${name}`, () => {
    const setup = async () => {
      const clock = { now: NOW }
      const store = create(() => new Date(clock.now))
      const ann = await store.createUser({ displayName: 'Ann' })
      const link = (provider, fields = {}) =>
        store.upsertConnection({ userId: ann.id, provider, providerUserId: `${provider}-1`, tokens: 'sealed', meta: { region: 'eu' }, ...fields })
      return { clock, store, ann, link }
    }

    it('makes a nameless, real runner when nothing else is said', async () => {
      const { store } = await setup()
      const user = await store.createUser({})
      assert.deepEqual([user.displayName, user.isDemo], [null, false])
    })

    it('gives a new link every field, and a renewed one fresh details and a fresh link id', async () => {
      const { store, ann, link } = await setup()
      const first = await link('coros')
      assert.deepEqual(first, {
        id: first.id, userId: ann.id, provider: 'coros', providerUserId: 'coros-1', tokens: 'sealed', meta: { region: 'eu' }, status: 'active',
        linkId: first.linkId, coarseIds: [], syncClaimedAt: null, syncFreeAt: null, syncFailures: 0, syncRetryAt: null, lastSyncAt: null,
        syncedTo: null, caughtUpAt: null, createdAt: NOW,
      })
      await store.updateConnection(first.id, { coarseIds: ['a'], meta: { region: 'cn' } })
      const again = await link('coros', { meta: { region: 'us' } })
      assert.deepEqual([again.meta, again.coarseIds], [{ region: 'us' }, []])
      assert.ok(again.linkId && again.linkId !== first.linkId)
      const bare = await store.upsertConnection({ userId: ann.id, provider: 'polar', providerUserId: 'p', tokens: 'x' })
      assert.deepEqual(bare.meta, {})
    })

    it('lists links in the order they were made', async () => {
      const { clock, store, ann, link } = await setup()
      clock.now = minutes(5)
      await link('polar')
      clock.now = minutes(2)
      await link('fitbit')
      clock.now = minutes(9)
      await link('coros')
      assert.deepEqual((await store.listConnections(ann.id)).map((item) => item.provider), ['fitbit', 'polar', 'coros'])
    })

    it('makes an unlinked brand useless for a write that knew the old link id', async () => {
      const { store, ann, link } = await setup()
      const { id, linkId } = await link('coros')
      await store.unlinkConnection(ann.id, id)
      assert.notEqual((await store.findConnection('coros', 'coros-1')).linkId, linkId)
    })

    it('puts the link brought up to date longest ago first, and those never finished before all', async () => {
      const { store, link } = await setup()
      const ids = {}
      for (const [provider, doneAt] of [['coros', 7], ['polar', 3], ['garmin', null], ['fitbit', 5]]) {
        ids[provider] = (await link(provider)).id
        if (doneAt !== null) await store.updateConnection(ids[provider], { caughtUpAt: minutes(doneAt) })
      }
      const order = async (options) => (await store.listActiveConnections(options)).map((item) => item.provider)
      assert.deepEqual(await order(), ['garmin', 'polar', 'fitbit', 'coros'])
      assert.deepEqual(await order({ limit: 2 }), ['garmin', 'polar'])
    })

    it('writes down the time of a claim', async () => {
      const { store, link } = await setup()
      const { id } = await link('coros')
      await store.claimSync(id, NOW, 60)
      assert.equal((await store.findConnection('coros', 'coros-1')).syncClaimedAt, NOW)
    })

    it('loses only the runs it was asked to, and unhooks only their check-ins', async () => {
      const { store, ann } = await setup()
      const many = Array.from({ length: 205 }, (_, i) => makeRun({ providerRunId: `r${i}`, startAt: minutes(-i * 1000) }))
      await store.upsertRuns(ann.id, many)
      const runs = await store.listRuns(ann.id)
      assert.deepEqual([runs[0].raceDistanceM, runs[0].officialTimeSec], [null, null])
      for (const run of [runs[0], runs[1]]) await store.addCheckIn({ userId: ann.id, runId: run.id, at: run.startAt, pain: 0 })
      assert.equal(await store.deleteRuns(ann.id, runs.slice(1).map((run) => run.id)), 204)
      assert.deepEqual((await store.listCheckIns(ann.id)).map((item) => item.runId), [runs[0].id, null])
    })

    it('refuses to write anything for a runner who is gone', async () => {
      const { store } = await setup()
      const userId = NOBODY
      for (const write of [
        () => store.addCheckIn({ userId, at: NOW, pain: 1 }),
        () => store.addConsent({ userId, kind: 'storage', granted: true, version: 'v1', at: NOW }),
        () => store.savePrediction({ userId, distanceM: 5000, madeAt: NOW, lowSec: 1, midSec: 2, highSec: 3 }),
        () => store.upsertSleep(userId, 'coros', [{ date: '2026-12-29', minutes: 400 }]),
        () => store.markVisit(userId, '2026-12-29'),
      ]) {
        await assert.rejects(write, (error) => error instanceof StoreError && error.name === 'StoreError' && error.code === 'missing_user')
      }
    })

    it('answers in a fixed order: newest first for runs, check-ins and estimates, oldest first for days', async () => {
      const { store, ann } = await setup()
      const at = [minutes(20), minutes(50), minutes(10), minutes(40)]
      await store.upsertRuns(ann.id, at.map((startAt, i) => makeRun({ providerRunId: `r${i}`, startAt })))
      for (const time of at) await store.addCheckIn({ userId: ann.id, at: time, pain: 0 })
      for (const [i, madeAt] of at.entries()) await store.savePrediction({ userId: ann.id, distanceM: 5000 + i, madeAt, lowSec: 1, midSec: 2, highSec: 3, confidence: 'low' })
      const newest = [minutes(50), minutes(40), minutes(20), minutes(10)]
      assert.deepEqual((await store.listRuns(ann.id)).map((item) => item.startAt), newest)
      assert.deepEqual((await store.listCheckIns(ann.id)).map((item) => item.at), newest)
      const estimates = await store.listPredictions(ann.id)
      assert.deepEqual(estimates.map((item) => item.madeAt), newest)
      assert.deepEqual([estimates[0].userId, estimates[0].confidence, estimates[0].basis], [ann.id, 'low', null])
      const days = ['2026-12-20', '2026-12-05', '2026-12-29']
      await store.upsertSleep(ann.id, 'polar', [{ date: '2026-12-20', minutes: 100 }])
      await store.upsertSleep(ann.id, 'coros', days.map((date, i) => ({ date, minutes: 400 + i })))
      for (const day of days) await store.markVisit(ann.id, day)
      const nights = await store.listSleep(ann.id)
      assert.ok(nights.every((night) => night.id))
      assert.deepEqual(nights.map(({ provider, date, minutes: slept }) => [date, provider, slept]), [
        ['2026-12-05', 'coros', 401], ['2026-12-20', 'coros', 400], ['2026-12-20', 'polar', 100], ['2026-12-29', 'coros', 402],
      ])
      assert.deepEqual(await store.listVisits(ann.id), [...days].sort())
      await store.upsertRuns(ann.id, Array.from({ length: 5 }, (_, i) => makeRun({ providerRunId: `same${i}`, startAt: minutes(60) })))
      const tied = (await store.listRuns(ann.id)).slice(0, 5).map((run) => run.id)
      assert.deepEqual(tied, [...tied].sort())
    })

    it('hands out copies, so changing an answer changes nothing stored', async () => {
      const { store, ann } = await setup()
      await store.mergeProfile(ann.id, { pastInjuries: ['knee'] })
      const user = await store.getUser(ann.id)
      user.profile.pastInjuries.push('hip')
      await store.upsertRuns(ann.id, [makeRun()])
      const [run] = await store.listRuns(ann.id)
      run.splits.length = 0
      assert.deepEqual((await store.getUser(ann.id)).profile, { pastInjuries: ['knee'] })
      assert.equal((await store.getRun(ann.id, run.id)).splits.length, 1)
    })

    it('changes only the fields a caller may change', async () => {
      const { store, ann, link } = await setup()
      const { id } = await link('coros')
      const changed = await store.updateConnection(id, { userId: NOBODY, provider: 'polar', providerUserId: 'other', status: 'reconnect' })
      assert.deepEqual([changed.userId, changed.provider, changed.providerUserId, changed.status], [ann.id, 'coros', 'coros-1', 'reconnect'])
      assert.equal((await store.mergeProfile(ann.id, { isDemo: true, displayName: 'Anna' })).isDemo, false)
      assert.equal((await store.getUser(ann.id)).displayName, 'Ann')
      await store.upsertRuns(ann.id, [makeRun()])
      const [run] = await store.listRuns(ann.id)
      assert.deepEqual(await store.updateRun(ann.id, run.id, { userId: NOBODY, provider: 'polar', weather: { tempC: 1 }, sleepMin: 5 }), { ...run, weather: { tempC: 1 }, sleepMin: 5 })
    })

    it('finishes clearing old samples before it answers', async () => {
      const { clock, store } = await setup()
      const demos = [await store.createUser({ isDemo: true }), await store.createUser({ isDemo: true })]
      clock.now = minutes(60)
      const edge = await store.createUser({ isDemo: true })
      assert.equal(await store.deleteDemoUsersBefore(minutes(60)), 2)
      assert.deepEqual([await store.getUser(demos[0].id), await store.getUser(demos[1].id)], [null, null])
      assert.ok(await store.getUser(edge.id))
    })

    it('reads long lists of check-ins to the end', async () => {
      const { store, ann } = await setup()
      for (let i = 0; i < 1003; i += 1) await store.addCheckIn({ userId: ann.id, at: minutes(-2 * i), pain: 0 })
      const all = await store.listCheckIns(ann.id)
      assert.equal(new Set(all.map((item) => item.id)).size, 1003)
    })
    it('changes and deletes one row at a time, never its neighbours', async () => {
      const { store, ann, link } = await setup()
      const ben = await store.createUser({ displayName: 'Ben' })
      const [coros, polar, fitbit] = [await link('coros'), await link('polar'), await link('fitbit')]
      const bens = await store.upsertConnection({ userId: ben.id, provider: 'coros', providerUserId: 'ben-1', tokens: 'his' })
      const statuses = async () => (await store.listConnections(ann.id, { includeUnlinked: true })).map((item) => [item.provider, item.status]).sort()

      assert.equal((await store.findConnection('coros', 'ben-1')).userId, ben.id)
      assert.equal((await store.getConnection(ann.id, polar.id)).provider, 'polar')
      assert.equal(await store.claimSync(coros.id, NOW, 60), true)
      assert.equal((await store.getConnection(ann.id, polar.id)).syncClaimedAt, null)
      assert.equal(await store.unlinkConnection(ann.id, polar.id), true)
      assert.deepEqual(await statuses(), [['coros', 'active'], ['fitbit', 'active'], ['polar', 'unlinked']])
      assert.equal(await store.deleteConnection(ann.id, fitbit.id), true)
      assert.deepEqual(await statuses(), [['coros', 'active'], ['polar', 'unlinked']])
      assert.equal((await store.getConnection(ben.id, bens.id)).tokens, 'his')

      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'a' }), makeRun({ providerRunId: 'b' }), makeRun({ providerRunId: 'c', provider: 'polar' })])
      const runs = await store.listRuns(ann.id)
      const byId = (id) => runs.find((run) => run.providerRunId === id)
      assert.equal((await store.getRun(ann.id, byId('b').id)).providerRunId, 'b')
      assert.equal((await store.updateRun(ann.id, byId('b').id, { isRace: true })).providerRunId, 'b')
      assert.deepEqual((await store.listRuns(ann.id)).filter((run) => run.isRace).map((run) => run.providerRunId), ['b'])
      assert.deepEqual(await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'a', name: 'New name' })]), { added: 0, updated: 1 })
      assert.deepEqual((await store.listRuns(ann.id)).map((run) => run.name).sort(), ['New name', 'Run', 'Run'])
      assert.equal(await store.deleteRunsByProvider(ann.id, 'polar'), 1)

      const pains = [1, 2, 3]
      const checkIns = []
      for (const pain of pains) checkIns.push(await store.addCheckIn({ userId: ann.id, at: minutes(pain), pain }))
      assert.equal(await store.deleteCheckIn(ann.id, checkIns[1].id), true)
      assert.deepEqual((await store.listCheckIns(ann.id)).map((item) => item.pain), [3, 1])
      await store.saveProviderClient('one', { clientId: '1' })
      await store.saveProviderClient('two', { clientId: '2' })
      assert.deepEqual([await store.getProviderClient('one'), await store.getProviderClient('two')], [{ clientId: '1' }, { clientId: '2' }])
    })

    it('counts races against the estimates of the runner who ran them', async () => {
      const { store, ann } = await setup()
      const ben = await store.createUser({})
      for (const [user, time] of [[ann, 1500], [ben, 1500]]) {
        await store.upsertRuns(user.id, [makeRun({ providerRunId: 'race' }), makeRun({ providerRunId: 'plain' })])
        const run = (await store.listRuns(user.id)).find((item) => item.providerRunId === 'race')
        await store.updateRun(user.id, run.id, { isRace: true, raceDistanceM: 5000, officialTimeSec: time })
      }
      await store.savePrediction({ userId: ann.id, distanceM: 5000, madeAt: '2026-11-01T10:00:00.000Z', lowSec: 1450, midSec: 1500, highSec: 1550 })
      assert.deepEqual(await store.accuracySummary(), { races: 1, inside: 1, runners: 1 })
    })
  })
}

describe('an import that meets a stored run', () => {
  const stored = (fields) => ({ ...importableRun(makeRun(fields)) })

  it('fills only gaps when its detail is poorer, and wins when it is equal or richer', () => {
    const splits = stored({ detail: 'splits', avgHr: null, splits: [{ km: 1, sec: 330 }] })
    const summary = mergeStoredRun(splits, makeRun({ detail: 'summary', name: 'Other', avgHr: 150, splits: [], distanceM: 1 }))
    assert.deepEqual([summary.name, summary.avgHr, summary.distanceM, summary.detail, summary.splits.length], ['Run', 150, 8000, 'splits', 1])
    const equal = mergeStoredRun(splits, makeRun({ detail: 'splits', name: 'Other', distanceM: 8100, splits: [{ km: 1, sec: 331 }] }))
    assert.deepEqual([equal.name, equal.distanceM, equal.splits[0].sec], ['Other', 8100, 331])
    assert.equal(mergeStoredRun(stored({ detail: 'odd' }), makeRun({ detail: 'summary', name: 'Other' })).name, 'Other')
  })

  it('counts nothing as changed when only the order of fields differs', () => {
    const weather = { tempC: 5, humidity: 60 }
    assert.equal(mergeStoredRun(stored({ weather }), makeRun({ weather: { humidity: 60, tempC: 5 } })), null)
    assert.ok(mergeStoredRun(stored({ weather }), makeRun({ weather: { humidity: 61, tempC: 5 } })))
    assert.ok(mergeStoredRun(stored(), makeRun({ splits: [{ km: 2, sec: 330, pausedSec: 0, avgHr: 140 }] })))
  })

  it('has every field, whatever the brand left out', () => {
    assert.deepEqual(importableRun({ startAt: '2026-12-29T06:00:00+01:00', distanceM: 5000, elapsedSec: 1800, isRace: true }), {
      startAt: '2026-12-29T05:00:00.000Z', utcOffsetMin: 0, name: 'Run', sport: 'run', distanceM: 5000, elapsedSec: 1800, timerSec: null,
      pausedSec: null, pauseCount: null, elevationGainM: null, avgHr: null, maxHr: null, startLat: null, startLon: null, efforts: [],
      splits: [], detail: 'summary', weather: null, sleepMin: null,
    })
  })
})

describe('the public figure', () => {
  const races = [makeRun({ id: 'r', startAt: NOW, isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })]
  const estimate = { distanceM: 5000, madeAt: minutes(-1000), lowSec: 1450, highSec: 1550 }

  it('counts no estimate that was worked out afterwards', () => {
    assert.deepEqual(countAccuracy([{ races, predictions: [estimate] }]), { races: 1, inside: 1, runners: 1 })
    assert.deepEqual(countAccuracy([{ races, predictions: [{ ...estimate, reconstructed: true }] }]), { races: 0, inside: 0, runners: 0 })
    assert.deepEqual(countAccuracy([{ races, predictions: [] }, { races: [], predictions: [estimate] }]), { races: 0, inside: 0, runners: 0 })
  })
})

describe('the database driver', () => {
  /** A client that records every call and answers with what the test says. */
  const recording = (answer) => {
    const calls = []
    const chain = new Proxy({}, {
      get: (_, key) => {
        if (key === 'then') return (resolve, reject) => Promise.resolve(answer(calls)).then(resolve, reject)
        return (...args) => {
          calls.push([key, ...args])
          return chain
        }
      },
    })
    const client = {
      from: (table) => (calls.push(['from', table]), chain),
      rpc: (name, args) => (calls.push(['rpc', name, args]), chain),
    }
    return { calls, store: createSupabaseStore({ getClient: () => client }) }
  }

  it('tells a missing runner from a broken database, by code only', async () => {
    for (const [code, expected, text] of [['23503', 'missing_user', '23503'], ['42P01', 'database', '42P01'], [undefined, 'database', 'unknown']]) {
      const { store } = recording(() => ({ data: null, error: { code, message: 'private' } }))
      for (const write of [
        () => store.addCheckIn({ userId: NOBODY, at: NOW, pain: 1 }),
        () => store.upsertConnection({ userId: NOBODY, provider: 'coros', providerUserId: 'x', tokens: 'x' }),
      ]) {
        await assert.rejects(write, { code: expected, message: `Store error: ${expected} (${text})` })
      }
    }
    assert.equal(new StoreError('already_linked').message, 'Store error: already_linked')
  })

  it('names the runner in every query for private rows', async () => {
    const { calls, store } = recording(() => ({ data: [], error: null }))
    for (const ask of [
      () => store.listRuns(NOBODY), () => store.listCheckIns(NOBODY), () => store.listConsents(NOBODY), () => store.listSleep(NOBODY),
      () => store.listVisits(NOBODY), () => store.listPredictions(NOBODY), () => store.listConnections(NOBODY),
      () => store.listConnections(NOBODY, { includeUnlinked: true }), () => store.deleteRuns(NOBODY, ['x']),
      () => store.deleteRunsByProvider(NOBODY, 'coros'), () => store.deleteCheckIn(NOBODY, 'x'), () => store.deleteConnection(NOBODY, 'x'),
      () => store.unlinkConnection(NOBODY, 'x'), () => store.getConnection(NOBODY, 'x'), () => store.getRun(NOBODY, 'x'),
      () => store.updateRun(NOBODY, 'x', {}),
    ]) {
      calls.length = 0
      await ask()
      assert.ok(calls.some(([method, ...args]) => method === 'eq' && args.join() === `user_id,${NOBODY}`), String(ask))
    }
    for (const ask of [() => store.listRaceRuns(NOBODY), () => store.listRangesBefore(NOBODY, [{ startAt: NOW, distanceM: 5000 }])]) {
      calls.length = 0
      await ask()
      assert.equal(calls.find(([method]) => method === 'rpc')[2].p_user_id, NOBODY, String(ask))
    }
  })

  it('writes before it answers, and passes on a refusal', async () => {
    const { store } = recording(() => ({ data: null, error: { code: '57014' } }))
    for (const write of [
      () => store.addConsent({ userId: NOBODY, kind: 'storage', granted: false, version: 'v1', at: NOW }),
      () => store.upsertSleep(NOBODY, 'coros', [{ date: '2026-12-29', minutes: 400 }]),
      () => store.markVisit(NOBODY, '2026-12-29'),
      () => store.saveProviderClient('key', {}),
      () => store.deleteUser(NOBODY),
    ]) {
      await assert.rejects(write, { code: 'database' })
    }
  })

  it('merges again with a run that another import wrote a moment ago', async () => {
    const poorer = { detail: 'splits', provider_run_id: 'r1', id: 'x', name: 'Run', efforts: [], splits: [] }
    const steps = []
    const store = createSupabaseStore({
      getClient: () => ({
        from: () => {
          let method = null
          const chain = new Proxy({}, {
            get: (_, key) => {
              if (key === 'then') {
                steps.push(method)
                // First look: nothing there. The insert then meets a run that was not there before.
                const data = method === 'update' ? [{ id: 'x' }] : method === 'upsert' || steps.length === 1 ? [] : [poorer]
                return (resolve) => resolve({ data, error: null })
              }
              return () => {
                method ??= key
                return chain
              }
            },
          })
          return chain
        },
      }),
    })
    assert.deepEqual(await store.upsertRuns(NOBODY, [makeRun({ providerRunId: 'r1' })]), { added: 0, updated: 1 })
    assert.deepEqual(steps, ['select', 'upsert', 'select', 'update'])
  })

  it('writes nothing when there are no nights', async () => {
    const { calls, store } = recording(() => ({ data: [], error: null }))
    assert.deepEqual(await store.upsertSleep(NOBODY, 'coros', []), [])
    assert.deepEqual(calls, [])
  })

  it('makes its client once, at the first question', async () => {
    let made = 0
    const fake = createFakeSupabase()
    const store = createSupabaseStore({ getClient: () => { made += 1; return fake } })
    assert.equal(made, 0)
    await store.getUser(NOBODY)
    await store.getUser(NOBODY)
    assert.equal(made, 1)
  })

  it('does not start without its address and key', () => {
    const keys = { SUPABASE_URL: 'http://localhost:1', SUPABASE_SERVICE_ROLE_KEY: 'x' }
    for (const missing of Object.keys(keys)) {
      assert.throws(() => createServiceClient({ ...keys, [missing]: '' }), /needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/)
      assert.throws(() => createStore({ ...keys, STORE: 'supabase', [missing]: '' }), /needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/)
    }
    assert.ok(createServiceClient(keys).from)
    assert.throws(() => createStore({ NODE_ENV: 'production', STORE: 'postgres' }), /in production/)
  })

  it('is one store for the whole process', () => {
    const store = getStore({})
    assert.ok(store.createUser)
    assert.equal(getStore({ STORE: 'nonsense' }), store)
  })
})
