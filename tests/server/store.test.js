import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createStore } from '../../server/store/index.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { makeRun } from './helpers/data.js'

const NOW = '2026-12-30T10:00:00.000Z'
const NOBODY = '00000000-0000-4000-8000-000000000000'

const drivers = {
  memory: (now) => createMemoryStore({ now }),
  supabase: (now) => createSupabaseStore({ getClient: () => createFakeSupabase({ now }) }),
}

for (const [name, create] of Object.entries(drivers)) {
  describe(`store contract: ${name}`, () => {
    const setup = async (now = () => new Date(NOW)) => {
      const store = create(now)
      const [ann, ben] = [
        await store.createUser({ displayName: 'Ann', isDemo: false }),
        await store.createUser({ displayName: 'Ben', isDemo: false }),
      ]
      return { store, ann, ben }
    }
    const link = (store, user, extra = {}) =>
      store.upsertConnection({
        userId: user.id, provider: 'coros', providerUserId: `c-${user.displayName}`, tokens: 'sealed', meta: { region: 'eu' }, ...extra,
      })

    it('creates, reads and updates users', async () => {
      const { store, ann } = await setup()
      assert.deepEqual(ann, { id: ann.id, displayName: 'Ann', isDemo: false, profile: null, sessionsValidFrom: null, createdAt: NOW })
      const updated = await store.mergeProfile(ann.id, { planWanted: true })
      assert.deepEqual(updated.profile, { planWanted: true })
      assert.deepEqual(await store.getUser(ann.id), updated)
      assert.equal(await store.getUser(NOBODY), null)
      assert.equal(await store.mergeProfile(NOBODY, {}), null)
      await store.endSessions(ann.id, NOW)
      assert.equal((await store.getUser(ann.id)).sessionsValidFrom, NOW)
      await store.endSessions(NOBODY, NOW)
    })

    it('merges two profile saves made at the same moment', async () => {
      const { store, ann, ben } = await setup()
      const defaults = { planWanted: false, goalDistanceM: null, pastInjuries: [] }
      await Promise.all([
        store.mergeProfile(ann.id, { utcOffsetMin: 330 }),
        store.mergeProfile(ann.id, { goalDistanceM: 10000, planWanted: true }, defaults),
        store.mergeProfile(ann.id, { pastInjuries: ['knee'] }, defaults),
      ])
      assert.deepEqual((await store.getUser(ann.id)).profile, {
        utcOffsetMin: 330, goalDistanceM: 10000, planWanted: true, pastInjuries: ['knee'],
      })
      const cleared = await store.mergeProfile(ann.id, { goalDistanceM: null }, { goalDistanceM: 5000, extra: 1 })
      assert.deepEqual([cleared.profile.goalDistanceM, cleared.profile.extra, cleared.profile.planWanted], [null, 1, true])
      assert.equal((await store.getUser(ben.id)).profile, null)
    })

    it('counts requests for everybody at once, and starts again after the window', async () => {
      let clock = NOW
      const store = create(() => new Date(clock))
      const counts = await Promise.all(Array.from({ length: 20 }, () => store.countHit('a', 600)))
      assert.deepEqual(counts.sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1))
      assert.equal(await store.countHit('b', 60), 1)
      clock = '2026-12-30T10:09:59.000Z'
      assert.equal(await store.countHit('a', 600), 21) // asking again does not make the window longer
      assert.equal(await store.deleteLimitsBefore(clock), 1) // only b is over
      clock = '2026-12-30T10:10:00.000Z'
      assert.equal(await store.countHit('a', 600), 1)
      assert.equal(await store.countHit('a', 600), 2)
      assert.equal(await store.deleteLimitsBefore(clock), 0)
    })

    it('links a brand account once and never hands it to another runner', async () => {
      const { store, ann, ben } = await setup()
      const first = await link(store, ann)
      assert.equal(first.status, 'active')
      assert.equal(first.lastSyncAt, null)
      await store.updateConnection(first.id, { status: 'reconnect', lastSyncAt: NOW, syncedTo: NOW })
      const again = await link(store, ann, { tokens: 'sealed-2' })
      assert.equal(again.id, first.id)
      assert.equal(again.tokens, 'sealed-2')
      assert.equal(again.status, 'active')
      assert.equal(again.syncedTo, NOW)
      await assert.rejects(link(store, ben, { providerUserId: 'c-Ann' }), { code: 'already_linked' })
      assert.equal((await store.findConnection('coros', 'c-Ann')).userId, ann.id)
      assert.equal(await store.findConnection('polar', 'c-Ann'), null)
      await assert.rejects(link(store, { id: NOBODY, displayName: 'x' }), { code: 'missing_user' })
    })

    it('keeps connections private to their owner', async () => {
      const { store, ann, ben } = await setup()
      const connection = await link(store, ann)
      assert.equal(await store.getConnection(ben.id, connection.id), null)
      assert.equal(await store.deleteConnection(ben.id, connection.id), false)
      assert.equal((await store.listConnections(ann.id)).length, 1)
      assert.equal(await store.deleteConnection(ann.id, connection.id), true)
      assert.equal(await store.getConnection(ann.id, connection.id), null)
      assert.equal(await store.updateConnection(connection.id, { status: 'active' }), null)
    })

    it('lets one caller claim a sync, then makes the rest wait', async () => {
      const { store, ann } = await setup()
      const { id } = await link(store, ann)
      const claims = await Promise.all([1, 2, 3, 4].map(() => store.claimSync(id, NOW, 3600)))
      assert.equal(claims.filter(Boolean).length, 1)
      assert.equal(await store.claimSync(id, '2026-12-30T10:59:59.000Z', 3600), false)
      assert.equal(await store.claimSync(id, '2026-12-30T11:00:00.000Z', 3600), true)
      assert.equal(await store.claimSync(NOBODY, NOW, 3600), false)
    })

    it('lists active connections, longest waiting first', async () => {
      const { store, ann, ben } = await setup()
      const a = await link(store, ann)
      const b = await link(store, ben)
      const c = await link(store, ben, { provider: 'polar' })
      await store.claimSync(a.id, NOW, 60)
      await store.updateConnection(c.id, { status: 'reconnect' })
      assert.deepEqual((await store.listActiveConnections({ limit: 10 })).map((item) => item.id), [b.id, a.id])
      assert.equal((await store.listActiveConnections({ limit: 1 })).length, 1)
    })

    it('adds runs once, and never touches what the runner set', async () => {
      const { store, ann } = await setup()
      const run = makeRun({ providerRunId: 'r1', isRace: true, raceDistanceM: 5000 })
      assert.deepEqual(await store.upsertRuns(ann.id, [run]), { added: 1, updated: 0 })
      const [saved] = await store.listRuns(ann.id)
      assert.equal(saved.isRace, false)
      assert.equal(saved.userId, ann.id)
      await store.updateRun(ann.id, saved.id, { isRace: true, raceDistanceM: 10000, officialTimeSec: 2700 })
      assert.deepEqual(await store.upsertRuns(ann.id, [{ ...run, name: 'Renamed' }]), { added: 0, updated: 1 })
      const after = await store.getRun(ann.id, saved.id)
      assert.equal(after.name, 'Renamed')
      assert.deepEqual([after.isRace, after.raceDistanceM, after.officialTimeSec], [true, 10000, 2700])
      assert.deepEqual(await store.upsertRuns(ann.id, [{ ...run, name: 'Renamed' }]), { added: 0, updated: 0 })
    })

    it('does not replace richer detail with poorer, and fills gaps', async () => {
      const { store, ann } = await setup()
      const rich = makeRun({ providerRunId: 'r1', avgHr: 150, weather: null })
      await store.upsertRuns(ann.id, [rich])
      const weather = { tempC: 20, apparentC: 21, dewPointC: 12, humidity: 60 }
      await store.upsertRuns(ann.id, [
        makeRun({ providerRunId: 'r1', detail: 'summary', distanceM: 1, efforts: [], splits: [], avgHr: null, weather, sleepMin: 400 }),
      ])
      const [saved] = await store.listRuns(ann.id)
      assert.equal(saved.detail, 'samples')
      assert.equal(saved.distanceM, rich.distanceM)
      assert.equal(saved.avgHr, 150)
      assert.deepEqual(saved.efforts, rich.efforts)
      assert.deepEqual(saved.weather, weather)
      assert.equal(saved.sleepMin, 400)
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1', weather: null, sleepMin: null })])
      assert.deepEqual((await store.listRuns(ann.id))[0].weather, weather)
    })

    it('replaces a summary once the full detail arrives', async () => {
      const { store, ann } = await setup()
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1', detail: 'summary', efforts: [], splits: [], distanceM: 8000 })])
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1', distanceM: 8123.4 })])
      const [saved] = await store.listRuns(ann.id)
      assert.equal(saved.detail, 'samples')
      assert.equal(saved.distanceM, 8123.4)
      assert.ok(saved.efforts.length)
    })

    it('keeps the same run id from two brands or two runners apart', async () => {
      const { store, ann, ben } = await setup()
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1' }), makeRun({ providerRunId: 'r1', provider: 'polar' })])
      await store.upsertRuns(ben.id, [makeRun({ providerRunId: 'r1' })])
      assert.equal((await store.listRuns(ann.id)).length, 2)
      const [bens] = await store.listRuns(ben.id)
      assert.equal(await store.getRun(ann.id, bens.id), null)
      assert.equal(await store.updateRun(ann.id, bens.id, { isRace: true }), null)
      assert.equal(await store.deleteRunsByProvider(ann.id, 'polar'), 1)
      assert.equal((await store.listRuns(ann.id)).length, 1)
      assert.equal((await store.listRuns(ben.id)).length, 1)
    })

    it('keeps the richer copy when two imports of a new run race', async () => {
      const summary = makeRun({ providerRunId: 'r1', detail: 'summary', efforts: [], splits: [], distanceM: 1 })
      for (const pair of [[summary, makeRun({ providerRunId: 'r1' })], [makeRun({ providerRunId: 'r1' }), summary]]) {
        const { store, ann } = await setup()
        const results = await Promise.all(pair.map((run) => store.upsertRuns(ann.id, [run])))
        assert.equal(results[0].added + results[1].added, 1)
        const runs = await store.listRuns(ann.id)
        assert.equal(runs.length, 1)
        assert.deepEqual([runs[0].detail, runs[0].distanceM, runs[0].splits.length], ['samples', 8000, 1])
      }
    })

    it('loses nothing when two imports and an edit change one stored run at the same moment', async () => {
      const { store, ann } = await setup()
      const bare = makeRun({ providerRunId: 'r1', avgHr: null, maxHr: null, elevationGainM: null, weather: null, sleepMin: null })
      const weather = { tempC: 20, apparentC: 21, dewPointC: 12, humidity: 60 }
      await store.upsertRuns(ann.id, [bare])
      const [{ id }] = await store.listRuns(ann.id)
      await Promise.all([
        store.upsertRuns(ann.id, [{ ...bare, avgHr: 150 }]),
        store.upsertRuns(ann.id, [{ ...bare, maxHr: 181 }]),
        store.upsertRuns(ann.id, [{ ...bare, elevationGainM: 55 }]),
        store.updateRun(ann.id, id, { weather }),
        store.updateRun(ann.id, id, { sleepMin: 410 }),
        store.updateRun(ann.id, id, { isRace: true, raceDistanceM: 5000 }),
      ])
      const run = await store.getRun(ann.id, id)
      assert.deepEqual(
        [run.avgHr, run.maxHr, run.elevationGainM, run.weather, run.sleepMin, run.isRace, run.raceDistanceM],
        [150, 181, 55, weather, 410, true, 5000],
      )
      assert.equal('rev' in run, false)
    })

    it('keeps only the account id of an unlinked brand, until the runner links it again', async () => {
      const { store, ann, ben } = await setup()
      const linked = await link(store, ann)
      await store.updateConnection(linked.id, { lastSyncAt: NOW, syncedTo: NOW, coarseIds: ['r1'] })
      assert.equal(await store.unlinkConnection(ben.id, linked.id), false)
      assert.equal(await store.unlinkConnection(ann.id, linked.id), true)
      assert.equal(await store.unlinkConnection(ann.id, linked.id), false)
      assert.deepEqual(await store.listConnections(ann.id), [])
      assert.equal(await store.getConnection(ann.id, linked.id), null)
      assert.deepEqual(await store.listActiveConnections({ limit: 10 }), [])
      assert.equal(await store.claimSync(linked.id, NOW, 60), false)
      assert.equal(await store.updateConnection(linked.id, { status: 'active', tokens: 'late' }), null)
      const [left] = await store.listConnections(ann.id, { includeUnlinked: true })
      assert.deepEqual(left, {
        id: linked.id, userId: ann.id, provider: 'coros', providerUserId: 'c-Ann', status: 'unlinked', tokens: null, meta: {},
        linkId: left.linkId, coarseIds: [], syncClaimedAt: null, lastSyncAt: null, syncedTo: null, createdAt: NOW,
      })
      await assert.rejects(link(store, ben, { providerUserId: 'c-Ann' }), { code: 'already_linked' })
      const again = await link(store, ann)
      assert.deepEqual([again.id, again.status, again.tokens], [linked.id, 'active', 'sealed'])
    })

    it('ignores a write meant for an earlier link', async () => {
      const { store, ann } = await setup()
      const first = await link(store, ann)
      const second = await link(store, ann, { tokens: 'new' })
      assert.notEqual(first.linkId, second.linkId)
      assert.equal(await store.updateConnection(first.id, { tokens: 'old', status: 'reconnect' }, { linkId: first.linkId }), null)
      const now = await store.getConnection(ann.id, first.id)
      assert.deepEqual([now.tokens, now.status], ['new', 'active'])
      assert.equal((await store.updateConnection(first.id, { tokens: 'newer' }, { linkId: second.linkId })).tokens, 'newer')
    })

    it('deletes chosen runs of one runner only', async () => {
      const { store, ann, ben } = await setup()
      for (const user of [ann, ben]) await store.upsertRuns(user.id, [makeRun({ providerRunId: 'a' }), makeRun({ providerRunId: 'b' })])
      const ids = [...(await store.listRuns(ann.id)), ...(await store.listRuns(ben.id))]
        .filter((run) => run.providerRunId === 'a').map((run) => run.id)
      assert.equal(await store.deleteRuns(ann.id, ids), 1)
      assert.deepEqual((await store.listRuns(ann.id)).map((run) => run.providerRunId), ['b'])
      assert.equal((await store.listRuns(ben.id)).length, 2)
      assert.equal(await store.deleteRuns(ann.id, []), 0)
    })

    it('counts a run listed twice in one import once', async () => {
      const { store, ann } = await setup()
      const result = await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1' }), makeRun({ providerRunId: 'r1' })])
      assert.deepEqual(result, { added: 1, updated: 0 })
    })

    it('returns every run past the 1000-row page limit, newest first', async () => {
      const { store, ann } = await setup()
      const start = Date.parse('2020-01-01T00:00:00Z')
      const many = Array.from({ length: 1205 }, (_, i) =>
        makeRun({ providerRunId: `r${i}`, startAt: new Date(start + i * 86_400_000).toISOString(), efforts: [], splits: [] }),
      )
      assert.deepEqual(await store.upsertRuns(ann.id, many), { added: 1205, updated: 0 })
      const all = await store.listRuns(ann.id)
      assert.equal(new Set(all.map((run) => run.id)).size, 1205)
      assert.equal(all[0].providerRunId, 'r1204')
      assert.equal(all.at(-1).providerRunId, 'r0')
      assert.equal((await store.listRuns(ann.id, { limit: 3 })).length, 3)
      assert.equal((await store.listRuns(ann.id, { sinceIso: many[1200].startAt })).length, 5)
    })

    it('stores check-ins, and keeps them when their run goes', async () => {
      const { store, ann, ben } = await setup()
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1' })])
      const [run] = await store.listRuns(ann.id)
      const checkIn = await store.addCheckIn({ userId: ann.id, runId: run.id, at: NOW, pain: 2, area: 'shin', side: 'left', effort: 6, note: 'Tight' })
      await store.addCheckIn({ userId: ann.id, at: '2026-12-01T08:00:00.000Z', pain: 0 })
      assert.deepEqual(checkIn, { id: checkIn.id, userId: ann.id, runId: run.id, at: NOW, pain: 2, area: 'shin', side: 'left', effort: 6, note: 'Tight' })
      assert.equal((await store.listCheckIns(ann.id)).length, 2)
      assert.equal((await store.listCheckIns(ann.id, { sinceIso: '2026-12-15T00:00:00.000Z' })).length, 1)
      await store.deleteRunsByProvider(ann.id, 'coros')
      assert.equal((await store.listCheckIns(ann.id))[0].runId, null)
      assert.equal(await store.deleteCheckIn(ben.id, checkIn.id), false)
      assert.equal(await store.deleteCheckIn(ann.id, checkIn.id), true)
    })

    it('keeps the first prediction of a day', async () => {
      const { store, ann } = await setup()
      const save = (madeAt, midSec, distanceM = 5000) =>
        store.savePrediction({ userId: ann.id, distanceM, madeAt, lowSec: midSec - 20, midSec, highSec: midSec + 30, basis: { kind: 'effort' } })
      assert.equal(await save('2026-12-30T06:00:00.000Z', 1500), true)
      assert.equal(await save('2026-12-30T18:00:00.000Z', 1400), false)
      assert.equal(await save('2026-12-30T18:00:00.000Z', 3100, 10000), true)
      await save('2026-12-31T06:00:00.000Z', 1450)
      const list = await store.listPredictions(ann.id)
      assert.equal(list.length, 3)
      const morning = list.find((item) => item.day === '2026-12-30' && item.distanceM === 5000)
      assert.equal(morning.midSec, 1500)
      assert.equal(morning.madeAt, '2026-12-30T06:00:00.000Z')
      assert.deepEqual(morning.basis, { kind: 'effort' })
    })

    it('removes a race range with the run it was worked out from, and keeps the others', async () => {
      const { store, ann } = await setup()
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1' }), makeRun({ providerRunId: 'r2', provider: 'polar' })])
      const [coros, polar] = ['coros', 'polar'].map((name) => (run) => run.provider === name)
      const runs = await store.listRuns(ann.id)
      const save = (distanceM, basis) =>
        store.savePrediction({ userId: ann.id, distanceM, madeAt: NOW, lowSec: 1400, midSec: 1500, highSec: 1600, basis })
      assert.equal(await save(5000, { kind: 'effort', runId: runs.find(coros).id }), true)
      assert.equal(await save(10000, { kind: 'effort', runId: runs.find(polar).id }), true)
      assert.equal(await save(21097.5, { kind: 'declared', runId: null }), true)
      await store.deleteRunsByProvider(ann.id, 'coros')
      assert.deepEqual((await store.listPredictions(ann.id)).map((item) => item.distanceM).sort((a, b) => a - b), [10000, 21097.5])
      // Worked out just before the run was deleted, saved just after.
      assert.equal(await save(5000, { kind: 'effort', runId: runs.find(coros).id }), false)
      await assert.rejects(
        store.savePrediction({ userId: NOBODY, distanceM: 5000, madeAt: NOW, lowSec: 1, midSec: 2, highSec: 3, basis: { runId: runs.find(coros).id } }),
        { code: 'missing_user' },
      )
    })

    it('keeps every consent record in order', async () => {
      const { store, ann } = await setup()
      for (const granted of [true, false, true]) {
        await store.addConsent({ userId: ann.id, kind: 'ai', granted, version: 'v1', at: NOW })
      }
      assert.deepEqual((await store.listConsents(ann.id)).map((item) => item.granted), [true, false, true])
      assert.deepEqual((await store.listConsents(ann.id))[0], { userId: ann.id, kind: 'ai', granted: true, version: 'v1', at: NOW })
    })

    it('stores one sleep figure per brand and night, and one visit per day', async () => {
      const { store, ann, ben } = await setup()
      const ids = await store.upsertSleep(ann.id, 'coros', [{ date: '2026-12-28', minutes: 400 }, { date: '2026-12-29', minutes: 410 }])
      assert.deepEqual(await store.upsertSleep(ann.id, 'coros', [{ date: '2026-12-29', minutes: 430 }]), [ids[1]])
      assert.deepEqual(await store.upsertSleep(ann.id, 'coros', []), [])
      assert.deepEqual(await store.listSleep(ann.id, { sinceIso: '2026-12-29T00:00:00.000Z' }), [
        { id: ids[1], provider: 'coros', date: '2026-12-29', minutes: 430 },
      ])
      const [polar] = await store.upsertSleep(ann.id, 'polar', [{ date: '2026-12-28', minutes: 390 }])
      const [bens] = await store.upsertSleep(ben.id, 'coros', [{ date: '2026-12-28', minutes: 300 }])
      const left = async (user) => (await store.listSleep(user.id)).map((night) => `${night.date} ${night.provider} ${night.minutes}`)
      assert.deepEqual(await left(ann), ['2026-12-28 coros 400', '2026-12-28 polar 390', '2026-12-29 coros 430'])
      assert.equal(await store.deleteSleep(ann.id, [ids[1], bens]), 1)
      assert.equal(await store.deleteSleepByProvider(ann.id, 'coros'), 1)
      assert.deepEqual(await left(ann), ['2026-12-28 polar 390'])
      assert.deepEqual(await left(ben), ['2026-12-28 coros 300'])
      assert.equal(await store.deleteSleep(ann.id, [polar]), 1)
      assert.equal(await store.deleteSleep(ann.id, []), 0)
      await store.markVisit(ann.id, '2026-12-30')
      await store.markVisit(ann.id, '2026-12-30')
      assert.deepEqual(await store.listVisits(ann.id), ['2026-12-30'])
    })

    it('keeps brand client registrations', async () => {
      const { store } = await setup()
      assert.equal(await store.getProviderClient('coros'), null)
      await store.saveProviderClient('coros', 'one')
      await store.saveProviderClient('coros', 'two')
      assert.equal(await store.getProviderClient('coros'), 'two')
    })

    it('counts races against earlier predictions, without demo runners', async () => {
      const { store, ann } = await setup()
      const demo = await store.createUser({ displayName: 'Demo', isDemo: true })
      for (const user of [ann, demo]) {
        await store.upsertRuns(user.id, [
          makeRun({ providerRunId: 'hit', startAt: '2026-12-20T08:00:00.000Z' }),
          makeRun({ providerRunId: 'miss', startAt: '2026-12-27T08:00:00.000Z' }),
          makeRun({ providerRunId: 'early', startAt: '2026-11-01T08:00:00.000Z' }),
        ])
        await store.savePrediction({ userId: user.id, distanceM: 5000, madeAt: '2026-12-19T06:00:00.000Z', lowSec: 1450, midSec: 1500, highSec: 1550 })
        for (const run of await store.listRuns(user.id)) {
          const officialTimeSec = run.providerRunId === 'miss' ? 1700 : 1500
          await store.updateRun(user.id, run.id, { isRace: true, raceDistanceM: 5000, officialTimeSec })
        }
      }
      assert.deepEqual(await store.accuracySummary(), { races: 2, inside: 1, runners: 1 })
    })

    it('counts at most the latest three races of one runner', async () => {
      const { store, ann, ben } = await setup()
      for (const user of [ann, ben]) {
        await store.savePrediction({ userId: user.id, distanceM: 5000, madeAt: '2026-11-19T06:00:00.000Z', lowSec: 1450, midSec: 1500, highSec: 1550 })
      }
      const race = async (user, day, officialTimeSec) => {
        await store.upsertRuns(user.id, [makeRun({ providerRunId: `d${day}`, startAt: `2026-12-${day}T08:00:00.000Z` })])
        const run = (await store.listRuns(user.id)).find((item) => item.providerRunId === `d${day}`)
        await store.updateRun(user.id, run.id, { isRace: true, raceDistanceM: 5000, officialTimeSec })
      }
      for (const day of [10, 11, 12, 13, 14, 15, 16]) await race(ann, day, day < 14 ? 1500 : 1700)
      assert.deepEqual(await store.accuracySummary(), { races: 3, inside: 0, runners: 1 })
      await race(ben, 10, 1500)
      assert.deepEqual(await store.accuracySummary(), { races: 4, inside: 1, runners: 2 })
    })

    it('shows notices to everybody or to one runner, and remembers who has read them', async () => {
      const { store, ann, ben } = await setup()
      const all = await store.addNotice({ title: 'To all', body: 'One.', at: '2026-12-31T10:00:00.000Z' })
      const own = await store.addNotice({ userId: ann.id, title: 'To Ann', body: 'Two.', at: '2026-12-31T11:00:00.000Z' })
      assert.deepEqual(own, { id: own.id, title: 'To Ann', body: 'Two.', at: '2026-12-31T11:00:00.000Z', isPersonal: true, readAt: null })
      assert.deepEqual(await store.listNotices(ann.id), [own, all])
      assert.deepEqual(await store.listNotices(ben.id), [all])
      await store.markNoticeRead(ann.id, all.id, '2027-01-01T10:00:00.000Z')
      await store.markNoticeRead(ann.id, all.id, '2027-01-02T10:00:00.000Z')
      assert.deepEqual((await store.listNotices(ann.id)).map((item) => item.readAt), [null, '2027-01-01T10:00:00.000Z'])
      assert.equal((await store.listNotices(ben.id))[0].readAt, null)
      assert.equal((await store.addNotice({ title: 'Now', body: 'Three.' })).at, NOW)
      await assert.rejects(store.addNotice({ userId: NOBODY, title: 'x', body: 'x' }), { code: 'missing_user' })
      await assert.rejects(store.markNoticeRead(NOBODY, all.id, NOW), { code: 'missing_user' })
      await store.deleteUser(ann.id)
      assert.deepEqual((await store.listNotices(ben.id)).map((item) => item.title), ['To all', 'Now'])
    })

    it('remembers how long to wait, and clears it with the old limits', async () => {
      const { store } = await setup()
      assert.equal(await store.getWait('w'), null)
      await store.setWait('w', '2026-12-30T10:15:00.000Z')
      await store.setWait('w', '2026-12-31T10:00:00.000Z')
      assert.equal(await store.getWait('w'), '2026-12-31T10:00:00.000Z')
      await store.deleteLimitsBefore('2026-12-31T09:00:00.000Z')
      assert.ok(await store.getWait('w'))
      await store.deleteLimitsBefore('2026-12-31T11:00:00.000Z')
      assert.equal(await store.getWait('w'), null)
    })

    it('names a runner later', async () => {
      const { store, ben } = await setup()
      const { id } = await store.createUser({})
      await store.nameUser(id, 'Cleo')
      await store.nameUser(NOBODY, 'Nobody')
      assert.equal((await store.getUser(id)).displayName, 'Cleo')
      assert.equal((await store.getUser(ben.id)).displayName, 'Ben')
    })

    it('deletes everything about one runner and nothing about others', async () => {
      const { store, ann, ben } = await setup()
      for (const user of [ann, ben]) {
        await link(store, user)
        await store.upsertRuns(user.id, [makeRun({ providerRunId: 'r1' })])
        await store.addCheckIn({ userId: user.id, at: NOW, pain: 1 })
        await store.addConsent({ userId: user.id, kind: 'ai', granted: true, version: 'v1', at: NOW })
        await store.upsertSleep(user.id, 'coros', [{ date: '2026-12-29', minutes: 430 }])
        await store.markVisit(user.id, '2026-12-30')
        await store.savePrediction({ userId: user.id, distanceM: 5000, madeAt: NOW, lowSec: 1, midSec: 2, highSec: 3 })
      }
      const left = async (user) =>
        (
          await Promise.all([
            store.listConnections(user.id), store.listRuns(user.id), store.listCheckIns(user.id), store.listConsents(user.id),
            store.listSleep(user.id), store.listVisits(user.id), store.listPredictions(user.id),
          ])
        ).map((rows) => rows.length)
      assert.equal(await store.deleteUser(ann.id), true)
      assert.equal(await store.getUser(ann.id), null)
      assert.deepEqual(await left(ann), [0, 0, 0, 0, 0, 0, 0])
      assert.deepEqual(await left(ben), [1, 1, 1, 1, 1, 1, 1])
      assert.equal(await store.deleteUser(ann.id), false)
      await assert.rejects(store.upsertRuns(ann.id, [makeRun({ providerRunId: 'late' })]), { code: 'missing_user' })
    })

    it('clears out old demo runners only', async () => {
      let clock = '2026-12-28T10:00:00.000Z'
      const store = create(() => new Date(clock))
      const oldDemo = await store.createUser({ isDemo: true })
      const real = await store.createUser({ isDemo: false })
      clock = NOW
      const newDemo = await store.createUser({ isDemo: true })
      assert.equal(await store.deleteDemoUsersBefore('2026-12-29T10:00:00.000Z'), 1)
      assert.equal(await store.getUser(oldDemo.id), null)
      assert.ok(await store.getUser(real.id))
      assert.ok(await store.getUser(newDemo.id))
    })
  })
}

describe('supabase driver', () => {
  it('sends the claim as one conditional update and leaves race columns out of imports', async () => {
    const sent = []
    const client = createClient('http://localhost:1', 'test', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, init) => {
          sent.push({ url: decodeURIComponent(String(url)), method: init.method, body: init.body, headers: new Headers(init.headers) })
          const stored = init.method === 'POST' ? [{ provider_run_id: 'r1' }] : []
          return new Response(JSON.stringify(stored), { status: 200, headers: { 'Content-Type': 'application/json' } })
        },
      },
    })
    const store = createSupabaseStore({ getClient: () => client })
    assert.equal(await store.claimSync(NOBODY, NOW, 3600), false)
    assert.equal(sent[0].method, 'PATCH')
    assert.match(sent[0].url, /or=\(sync_claimed_at\.is\.null,sync_claimed_at\.lte\."2026-12-30T09:00:00\.000Z"\)/)
    await store.upsertRuns(NOBODY, [makeRun({ providerRunId: 'r1' })])
    const write = sent.findLast((item) => item.method === 'POST')
    assert.match(write.headers.get('prefer'), /resolution=(merge|ignore)-duplicates/)
    assert.doesNotMatch(write.url + write.body, /is_race|race_distance_m|official_time_sec/)
  })

  it('never passes database messages on', async () => {
    const reply = Promise.resolve({ data: null, error: { code: 'XX000', message: 'row (secret) broke' } })
    const chain = new Proxy({}, { get: (_, key) => (key === 'then' ? reply.then.bind(reply) : () => chain) })
    const store = createSupabaseStore({ getClient: () => ({ from: () => chain }) })
    await assert.rejects(store.getUser(NOBODY), (error) => error.code === 'database' && !/secret/.test(error.message))
  })
})

describe('choosing a store', () => {
  const keys = { SUPABASE_URL: 'http://localhost:1', SUPABASE_SERVICE_ROLE_KEY: 'x' }

  it('uses memory by default, even when Supabase keys are present', async () => {
    const store = createStore({ ...keys })
    const user = await store.createUser({ displayName: 'Local' })
    assert.equal((await store.getUser(user.id)).displayName, 'Local')
  })

  it('refuses the memory store in production', () => {
    for (const production of [{ NODE_ENV: 'production' }, { VERCEL_ENV: 'production' }]) {
      assert.throws(() => createStore({ ...production }), /Set STORE=supabase in production/)
      assert.throws(() => createStore({ ...production, STORE: 'memory', ...keys }), /Set STORE=supabase in production/)
      assert.ok(createStore({ ...production, STORE: 'supabase', ...keys }))
    }
  })

  it('refuses unknown names and missing keys', () => {
    assert.throws(() => createStore({ STORE: 'postgres' }), /memory or supabase/)
    assert.throws(() => createStore({ STORE: 'supabase' }), /SUPABASE_URL/)
  })
})
