import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createStore } from '../../server/store/index.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { makeRun } from './helpers/data.js'
import { onPostgres, postgresStore } from '../support/postgres/client.js'
import { FASTEST_KM_SEC } from '../../shared/engine/util.js'

const NOW = '2026-12-30T10:00:00.000Z'
const NOBODY = '00000000-0000-4000-8000-000000000000'

const drivers = {
  memory: (now) => createMemoryStore({ now }),
  supabase: (now) => createSupabaseStore({ getClient: () => createFakeSupabase({ now }) }),
}
// npm run test:postgres adds the same driver on a real Postgres, each store on a database of its own.
if (onPostgres) drivers.postgres = (now) => postgresStore({ now })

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
      const claimed = await store.getConnection(ann.id, id)
      assert.deepEqual([claimed.syncClaimedAt, claimed.syncFreeAt], ['2026-12-30T11:00:00.000Z', '2026-12-30T12:00:00.000Z'])
    })

    it('lets a sync that failed be tried again sooner, and a brand that asked for a pause later', async () => {
      const { store, ann } = await setup()
      const { id } = await link(store, ann)
      assert.equal(await store.claimSync(id, NOW, 3600), true)
      await store.updateConnection(id, { syncFreeAt: '2026-12-30T10:05:00.000Z', syncFailures: 1, syncRetryAt: '2026-12-30T11:00:00.000Z' })
      assert.equal(await store.claimSync(id, '2026-12-30T10:04:59.000Z', 3600), false)
      assert.equal(await store.claimSync(id, '2026-12-30T10:05:00.000Z', 3600), true)
      await store.updateConnection(id, { syncFreeAt: '2026-12-31T10:00:00.000Z' })
      assert.equal(await store.claimSync(id, '2026-12-30T20:00:00.000Z', 60), false)
      const held = await store.getConnection(ann.id, id)
      assert.deepEqual([held.syncFailures, held.syncRetryAt], [1, '2026-12-30T11:00:00.000Z'])
    })

    it('lines active connections up by when they were last brought up to date, whatever was tried since', async () => {
      const { store, ann, ben } = await setup()
      const cat = await store.createUser({ displayName: 'Cat' })
      const a = await link(store, ann)
      const b = await link(store, ben)
      const c = await link(store, ben, { provider: 'polar' })
      const d = await link(store, cat)
      const ids = async (options) => (await store.listActiveConnections({ limit: 10, ...options })).map((item) => item.id)
      const fresh = [a.id, b.id, d.id].sort()
      await store.updateConnection(c.id, { status: 'reconnect' })
      assert.deepEqual(await ids(), fresh) // never brought up to date: all in front, in a steady order
      // A sync that only started, or failed, moves nobody.
      await store.claimSync(a.id, NOW, 60)
      await store.updateConnection(b.id, { syncFailures: 2, syncRetryAt: '2026-12-30T12:00:00.000Z', syncFreeAt: '2026-12-30T10:05:00.000Z' })
      assert.deepEqual(await ids(), fresh)
      await store.updateConnection(a.id, { caughtUpAt: '2026-12-30T10:00:00.000Z' })
      await store.updateConnection(d.id, { caughtUpAt: '2026-12-29T10:00:00.000Z' })
      assert.deepEqual(await ids(), [b.id, d.id, a.id])
      // The nightly job leaves a link that failed alone until its wait is over.
      assert.deepEqual(await ids({ dueAt: '2026-12-30T11:59:59.000Z' }), [d.id, a.id])
      assert.deepEqual(await ids({ dueAt: '2026-12-30T12:00:00.000Z' }), [b.id, d.id, a.id])
      assert.equal((await store.listActiveConnections({ limit: 1 })).length, 1)
      // The job reads on from where the links it could not move end.
      assert.deepEqual(await ids({ offset: 1 }), [d.id, a.id])
      assert.deepEqual(await ids({ offset: 1, limit: 1 }), [d.id])
      assert.deepEqual(await ids({ offset: 1, dueAt: '2026-12-30T11:59:59.000Z' }), [a.id])
      assert.deepEqual(await ids({ offset: 3 }), [])
      // No tokens in the line: whoever syncs a link reads it again after claiming it.
      const [first] = await store.listActiveConnections({ limit: 1 })
      assert.deepEqual(Object.keys(first).sort(), [
        'caughtUpAt', 'id', 'lastSyncAt', 'linkId', 'provider', 'providerUserId', 'status', 'syncClaimedAt', 'syncFailures', 'syncFreeAt',
        'syncRetryAt', 'syncedTo', 'userId',
      ])
    })

    it('starts a link that is made again with a clean slate', async () => {
      const { store, ann } = await setup()
      const { id } = await link(store, ann)
      await store.claimSync(id, NOW, 3600)
      await store.updateConnection(id, {
        status: 'reconnect', syncFailures: 3, syncRetryAt: '2027-01-02T10:00:00.000Z', caughtUpAt: NOW, lastSyncAt: NOW, syncedTo: NOW,
      })
      assert.equal(await store.claimSync(id, '2026-12-30T10:01:00.000Z', 3600), false)
      const again = await link(store, ann)
      assert.equal(again.id, id)
      assert.deepEqual(
        [again.status, again.syncClaimedAt, again.syncFreeAt, again.syncFailures, again.syncRetryAt, again.caughtUpAt],
        ['active', null, null, 0, null, null],
      )
      assert.deepEqual([again.lastSyncAt, again.syncedTo], [NOW, NOW]) // what was fetched stays fetched
      assert.equal(await store.claimSync(id, '2026-12-30T10:01:00.000Z', 3600), true)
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
        linkId: left.linkId, coarseIds: [], syncClaimedAt: null, syncFreeAt: null, syncFailures: 0, syncRetryAt: null,
        lastSyncAt: null, syncedTo: null, caughtUpAt: null, createdAt: NOW,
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
      assert.deepEqual(checkIn, { id: checkIn.id, userId: ann.id, runId: run.id, at: NOW, pain: 2, area: 'shin', side: 'left', effort: 6, note: 'Tight', clearedAt: null })
      assert.equal((await store.listCheckIns(ann.id)).length, 2)
      assert.equal((await store.listCheckIns(ann.id, { sinceIso: '2026-12-15T00:00:00.000Z' })).length, 1)
      // One place alone, however old: a chest check-in is read whatever its date.
      await store.addCheckIn({ userId: ann.id, at: '2025-06-01T08:00:00.000Z', pain: 1, area: 'chest' })
      assert.deepEqual((await store.listCheckIns(ann.id, { beforeIso: '2026-12-15T00:00:00.000Z', area: 'chest' })).map((item) => item.at), ['2025-06-01T08:00:00.000Z'])
      // Cleared by a doctor, the runner says: the time is kept, the first one stays, and nobody else can set it.
      const [chest] = await store.listCheckIns(ann.id, { area: 'chest' })
      assert.equal(chest.clearedAt, null)
      assert.equal(await store.clearCheckIn(ben.id, chest.id, NOW), null)
      assert.deepEqual(await store.clearCheckIn(ann.id, chest.id, '2026-12-20T09:00:00.000Z'), { ...chest, clearedAt: '2026-12-20T09:00:00.000Z' })
      assert.equal((await store.clearCheckIn(ann.id, chest.id, NOW)).clearedAt, '2026-12-20T09:00:00.000Z')
      assert.equal((await store.listCheckIns(ann.id, { area: 'chest' }))[0].clearedAt, '2026-12-20T09:00:00.000Z')
      assert.equal(await store.clearCheckIn(ann.id, '00000000-0000-4000-8000-00000000abcd', NOW), null)
      assert.equal(await store.deleteCheckIn(ann.id, chest.id), true)
      await store.deleteRunsByProvider(ann.id, 'coros')
      assert.equal((await store.listCheckIns(ann.id))[0].runId, null)
      assert.equal(await store.deleteCheckIn(ben.id, checkIn.id), false)
      assert.equal(await store.deleteCheckIn(ann.id, checkIn.id), true)
    })

    it('lists the runs of a period, a page of them, or all of them in outline', async () => {
      const { store, ann, ben } = await setup()
      const day = (n) => `2026-12-${String(n).padStart(2, '0')}T06:00:00.000Z`
      const splits = [{ km: 1, sec: 330, pausedSec: 0, avgHr: 140 }, { km: 2, sec: 124.9 }, { km: 3, sec: 125 }, { km: 4, sec: 90, avgHr: 150 }]
      await store.upsertRuns(ann.id, [1, 2, 3, 4, 5, 6].map((n) => makeRun({ providerRunId: `r${n}`, startAt: day(n), splits })))
      await store.upsertRuns(ben.id, [makeRun({ providerRunId: 'b1', startAt: day(3) })])
      const ids = async (options) => (await store.listRuns(ann.id, options)).map((run) => run.providerRunId)
      assert.deepEqual(await ids({ sinceIso: day(2), beforeIso: day(5) }), ['r4', 'r3', 'r2']) // from, and up to but not with
      assert.deepEqual(await ids({ beforeIso: day(3) }), ['r2', 'r1'])
      assert.deepEqual(await ids({ beforeIso: day(5), limit: 2 }), ['r4', 'r3'])
      assert.deepEqual(await ids({ limit: 0 }), [])
      assert.deepEqual(await ids({ sinceIso: day(7) }), [])
      const [full] = await store.listRuns(ann.id, { limit: 1 })
      const [outline] = await store.listRuns(ann.id, { limit: 1, outline: true })
      // The outline has what tells a run from a bike ride and one copy of a run from another, and the fastest stretches.
      assert.deepEqual(outline.splits, [{ km: 2, sec: 124.9 }, { km: 4, sec: 90, avgHr: 150 }])
      const { name, pauseCount, maxHr, startLat, startLon, weather, sleepMin, splits: all, ...kept } = full
      assert.deepEqual({ ...outline, splits: null }, { ...kept, splits: null })
      assert.equal(all.length, 4)
      assert.deepEqual([name, pauseCount, maxHr, startLat, startLon, weather, sleepMin].length, 7)
      assert.equal((await store.listRuns(ann.id, { outline: true })).length, 6)
    })

    it('uses the same 125 seconds for a kilometre nobody can run as the engine does', async () => {
      const { store, ann } = await setup()
      const splits = Array.from({ length: 40 }, (_, i) => ({ km: i + 1, sec: 105 + i }))
      await store.upsertRuns(ann.id, [makeRun({ splits })])
      const [outline] = await store.listRuns(ann.id, { outline: true })
      assert.deepEqual(outline.splits, splits.filter((split) => split.sec < FASTEST_KM_SEC))
      assert.equal(outline.splits.length, 20)
    })

    it('lists the races with the other brand\'s copy of each, and no other run', async () => {
      const { store, ann, ben } = await setup()
      const at = (time) => `2026-12-${time}.000Z`
      await store.upsertRuns(ann.id, [
        makeRun({ providerRunId: 'race', startAt: at('10T06:00:00') }),
        makeRun({ providerRunId: 'copy', provider: 'polar', startAt: at('10T06:02:00') }),
        makeRun({ providerRunId: 'edge', provider: 'polar', startAt: at('10T05:54:00') }),
        makeRun({ providerRunId: 'far', provider: 'polar', startAt: at('10T06:06:01') }),
        makeRun({ providerRunId: 'easy', startAt: at('12T06:00:00') }),
        makeRun({ providerRunId: 'race2', provider: 'polar', startAt: at('20T06:00:00') }),
      ])
      await store.upsertRuns(ben.id, [makeRun({ providerRunId: 'bens', startAt: at('10T06:01:00') })])
      assert.deepEqual(await store.listRaceRuns(ann.id), [])
      const runs = await store.listRuns(ann.id)
      for (const name of ['race', 'race2']) {
        await store.updateRun(ann.id, runs.find((run) => run.providerRunId === name).id, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
      }
      const found = await store.listRaceRuns(ann.id)
      assert.deepEqual(found.map((run) => run.providerRunId), ['race2', 'copy', 'race', 'edge'])
      assert.deepEqual(found[2], (await store.listRuns(ann.id)).find((run) => run.providerRunId === 'race'))
      assert.deepEqual(await store.listRaceRuns(ben.id), [])
    })

    it('gives the check-in that is there when the same one comes again within a minute', async () => {
      let clock = NOW
      const { store, ann, ben } = await setup(() => new Date(clock))
      await store.upsertRuns(ann.id, [makeRun()])
      const [run] = await store.listRuns(ann.id)
      const answers = { userId: ann.id, runId: run.id, at: NOW, pain: 2, area: 'shin', side: 'left', effort: 6, note: 'Tight' }
      const first = await store.addCheckIn(answers)
      assert.deepEqual(await store.addCheckIn(answers), first)
      // A phone that sends its own clock, a few seconds on.
      assert.deepEqual(await store.addCheckIn({ ...answers, at: '2026-12-30T10:00:40.000Z' }), first)
      const count = async (user = ann) => (await store.listCheckIns(user.id)).length
      assert.equal(await count(), 1)
      // Anything that differs is another check-in.
      const others = [
        { pain: 1 }, { area: 'calf' }, { side: 'right' }, { effort: 7 }, { note: 'Tighter' }, { note: null }, { runId: null },
        { at: '2026-12-30T09:58:59.000Z' }, { userId: ben.id, runId: null },
      ]
      for (const change of others) assert.notEqual((await store.addCheckIn({ ...answers, ...change })).id, first.id)
      assert.deepEqual([await count(), await count(ben)], [9, 1])
      // After a minute the same answers are a new check-in: a runner can feel the same two days running.
      const again = await store.addCheckIn(answers)
      clock = '2026-12-30T10:00:59.000Z'
      assert.equal((await store.addCheckIn(answers)).id, again.id)
      clock = '2026-12-30T10:01:01.000Z'
      const second = await store.addCheckIn(answers)
      assert.notEqual(second.id, again.id)
      assert.equal(await count(), 11)
      // A deleted one does not come back as an answer.
      await store.deleteCheckIn(ann.id, second.id)
      await store.deleteCheckIn(ann.id, again.id)
      assert.notEqual((await store.addCheckIn(answers)).id, second.id)
      assert.equal(await count(), 10)
    })

    it('saves the same answers again when something came in between: only the newest one, still standing, can be repeated', async () => {
      let clock = Date.parse(NOW)
      const { store, ann } = await setup(() => new Date(clock))
      const say = async (answers) => {
        clock += 5000
        return store.addCheckIn({ userId: ann.id, at: new Date(clock).toISOString(), ...answers })
      }
      const chest = { pain: 0, area: 'chest' }
      const first = await say(chest)
      assert.equal((await say(chest)).id, first.id, 'a double tap')
      await store.clearCheckIn(ann.id, first.id, new Date(clock).toISOString())
      const second = await say(chest)
      assert.notEqual(second.id, first.id, 'a yes after a doctor cleared the first is a new yes')
      assert.equal(second.clearedAt, null)
      assert.equal((await say(chest)).id, second.id)

      const sore = await say({ pain: 2, area: 'knee' })
      await say({ pain: 0 })
      const soreAgain = await say({ pain: 2, area: 'knee' })
      assert.notEqual(soreAgain.id, sore.id, 'sore, none, sore')
      assert.equal((await say({ pain: 2, area: 'knee' })).id, soreAgain.id)
      assert.equal((await store.listCheckIns(ann.id)).length, 5)

      // All within one instant, where no clock can tell which came last.
      const at = new Date(clock).toISOString()
      for (const pain of [1, 0, 1, 1]) await store.addCheckIn({ userId: ann.id, at, pain })
      assert.equal((await store.listCheckIns(ann.id)).length, 8)
    })

    it('gives the check-in saved last when the same answers fit two of them', async () => {
      let clock = NOW
      const { store, ann } = await setup(() => new Date(clock))
      const answers = { userId: ann.id, pain: 1, area: 'calf', side: 'left', effort: 4, note: null }
      const first = await store.addCheckIn({ ...answers, at: '2026-12-30T10:00:00.000Z' })
      clock = '2026-12-30T10:00:10.000Z'
      const second = await store.addCheckIn({ ...answers, at: '2026-12-30T10:01:30.000Z' }) // 90 seconds on: another one
      assert.notEqual(second.id, first.id)
      clock = '2026-12-30T10:00:20.000Z'
      // Within a minute of both. Every store has to name the same one, or a retry shows a different check-in.
      assert.equal((await store.addCheckIn({ ...answers, at: '2026-12-30T10:00:45.000Z' })).id, second.id)
      assert.equal((await store.listCheckIns(ann.id)).length, 2)
    })

    it('saves one check-in when the same one arrives several times at once', async () => {
      const { store, ann } = await setup()
      const answers = { userId: ann.id, at: NOW, pain: 1, area: 'knee', side: 'both', effort: 3, note: null }
      const saved = await Promise.all(Array.from({ length: 6 }, () => store.addCheckIn(answers)))
      assert.equal(new Set(saved.map((item) => item.id)).size, 1)
      assert.equal((await store.listCheckIns(ann.id)).length, 1)
    })

    it('stops at the most check-ins a runner may keep, for that runner only', async () => {
      let clock = Date.parse(NOW)
      const { store, ann, ben } = await setup(() => new Date(clock))
      const add = (user, pain, options) => store.addCheckIn({ userId: user.id, at: new Date(clock).toISOString(), pain }, options)
      const first = await add(ann, 0, { max: 3 })
      await add(ann, 1, { max: 3 })
      const third = await add(ann, 2, { max: 3 })
      await assert.rejects(add(ann, 3, { max: 3 }), { code: 'full' })
      assert.deepEqual(await add(ann, 2, { max: 3 }), third) // sent again, it is still answered
      assert.ok(await add(ben, 3, { max: 3 }))
      assert.ok(await add(ann, 3, { max: 4 }))
      await store.deleteCheckIn(ann.id, first.id)
      clock += 120_000
      assert.ok(await add(ann, 3, { max: 4 }))
      assert.equal((await store.listCheckIns(ann.id)).length, 4)
      await assert.rejects(store.addCheckIn({ userId: NOBODY, at: NOW, pain: 0 }, { max: 3 }), { code: 'missing_user' })
    })

    it('lists the check-ins of a period, or those made on certain runs', async () => {
      const { store, ann, ben } = await setup()
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'r1' }), makeRun({ providerRunId: 'r2', startAt: '2026-12-20T06:00:00.000Z' })])
      const [r1, r2] = await store.listRuns(ann.id)
      const day = (n) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`
      for (const [n, runId] of [[1, r2.id], [5, null], [10, r1.id], [15, r1.id], [20, null]]) {
        await store.addCheckIn({ userId: ann.id, runId, at: day(n), pain: 0, effort: Math.ceil(n / 5) + 1 })
      }
      await store.addCheckIn({ userId: ben.id, at: day(10), pain: 0 })
      const days = async (options) => (await store.listCheckIns(ann.id, options)).map((item) => Number(item.at.slice(8, 10)))
      assert.deepEqual(await days({ sinceIso: day(5), beforeIso: day(15) }), [10, 5])
      assert.deepEqual(await days({ beforeIso: day(5) }), [1])
      assert.deepEqual(await days({ runIds: [r1.id] }), [15, 10])
      assert.deepEqual(await days({ runIds: [r1.id, r2.id, NOBODY] }), [15, 10, 1])
      assert.deepEqual(await days({ runIds: [r1.id, r2.id], sinceIso: day(10) }), [15, 10])
      assert.deepEqual(await days({ runIds: [] }), [])
      const many = Array.from({ length: 250 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
      assert.deepEqual(await days({ runIds: [r2.id, ...many, r1.id] }), [15, 10, 1])
    })

    it('counts several at once, and looks at a count without starting one', async () => {
      let clock = NOW
      const store = create(() => new Date(clock))
      assert.equal(await store.getHits(['files-1', 'files-2'], clock), 0)
      assert.equal(await store.deleteLimitsBefore('2027-12-30T10:00:00.000Z'), 0) // looking left nothing behind
      assert.equal(await store.countHit('files-1', 3600, 7), 7)
      assert.equal(await store.countHit('files-1', 3600, 5), 12)
      assert.equal(await store.countHit('files-2', 7200, 30), 30)
      assert.equal(await store.countHit('other', 7200), 1)
      assert.equal(await store.getHits(['files-1', 'files-2', 'files-3'], clock), 42)
      clock = '2026-12-30T11:00:00.000Z'
      assert.equal(await store.getHits(['files-1', 'files-2'], clock), 30) // the first hour is over
      assert.equal(await store.countHit('files-1', 3600, 4), 4)
      assert.equal(await store.getHits(['files-1'], clock), 4)
    })

    it('saves a race range only when it differs from the one saved last, however often that is', async () => {
      const { store, ann } = await setup()
      const save = (madeAt, midSec, { distanceM = 5000, basis = { kind: 'effort', sec: 1500.5 }, confidence = 'low', ...more } = {}) =>
        store.savePrediction({ userId: ann.id, distanceM, madeAt, lowSec: midSec - 20, midSec, highSec: midSec + 30, basis, confidence, ...more })
      assert.equal(await save('2026-12-30T06:00:00.000Z', 1500), true)
      assert.equal(await save('2026-12-30T07:00:00.000Z', 1500), false) // the same again
      assert.equal(await save('2026-12-30T08:00:00.000Z', 1500, { basis: { sec: 1500.5, kind: 'effort' } }), false) // key order is no difference
      assert.equal(await save('2026-12-30T18:00:00.000Z', 1400), true) // a second one on the same day
      assert.equal(await save('2026-12-30T18:00:00.000Z', 3100, { distanceM: 10000 }), true)
      assert.equal(await save('2026-12-30T19:00:00.000Z', 1400, { confidence: 'medium' }), true)
      assert.equal(await save('2026-12-30T20:00:00.000Z', 1400, { confidence: 'medium', basis: { kind: 'race' } }), true)
      assert.equal(await save('2026-12-30T21:00:00.000Z', 1400, { confidence: 'medium', basis: { kind: 'race' }, highSec: 1431 }), true)
      assert.equal(await save('2026-12-30T22:00:00.000Z', 1500), true) // back to an earlier range is a change too
      assert.equal(await save('2026-12-30T23:00:00.000Z', 1500, { confidence: null, basis: null }), true)
      assert.equal(await save('2026-12-30T23:30:00.000Z', 1500, { confidence: null, basis: null }), false)
      const list = await store.listPredictions(ann.id)
      assert.deepEqual(list.filter((item) => item.distanceM === 5000).map((item) => item.madeAt.slice(11, 13)), ['23', '22', '21', '20', '19', '18', '06'])
      const first = list.at(-1)
      assert.deepEqual(first, {
        id: first.id, userId: ann.id, distanceM: 5000, madeAt: '2026-12-30T06:00:00.000Z', lowSec: 1480, midSec: 1500, highSec: 1530,
        confidence: 'low', basis: { kind: 'effort', sec: 1500.5 },
      })
    })

    it('lets a range nobody saw move a little without a new row, and saves any change in one that was seen', async () => {
      const { store, ann } = await setup()
      const save = (hour, [lowSec, midSec, highSec], slack, basis = { kind: 'effort' }) =>
        store.savePrediction(
          { userId: ann.id, distanceM: 5000, madeAt: `2026-12-30T${hour}:00:00.000Z`, lowSec, midSec, highSec, basis, confidence: 'low' },
          slack === undefined ? undefined : { slack },
        )
      assert.equal(await save('01', [1400, 1500, 1600], 0.005), true)
      // Half a percent of 1500 is 7.5 seconds: 7 is within it, 8 is not. Measured from the row that is saved, so
      // a second a night cannot creep past it unnoticed.
      assert.equal(await save('02', [1393, 1500, 1607], 0.005), false)
      assert.equal(await save('03', [1400, 1493, 1600], 0.005), false)
      assert.equal(await save('04', [1392, 1500, 1600], 0.005), true)
      assert.equal(await save('05', [1392, 1500, 1608], 0.005), true)
      assert.equal(await save('06', [1392, 1508, 1608], 0.005), true)
      assert.equal(await save('07', [1392, 1508, 1608], 0.005, { kind: 'race' }), true) // what it rests on is never "a little"
      assert.equal(await save('08', [1392, 1508, 1609], 0), true)
      assert.equal(await save('09', [1392, 1508, 1610]), true) // no slack unless asked for
      assert.equal(await save('10', [1392, 1508, 1610], 0), false)
      assert.equal((await store.listPredictions(ann.id)).length, 7)
    })

    it('finds the last range saved before each race, and nothing else', async () => {
      const { store, ann, ben } = await setup()
      const save = (userId, day, midSec, distanceM = 5000) =>
        store.savePrediction({ userId, distanceM, madeAt: `2026-12-${day}T06:00:00.000Z`, lowSec: midSec - 20, midSec, highSec: midSec + 30, basis: null })
      for (const [day, midSec] of [['01', 1500], ['05', 1510], ['10', 1520], ['20', 1530]]) await save(ann.id, day, midSec)
      await save(ann.id, '03', 3100, 10000)
      await save(ann.id, '04', 1600, 5040) // within 1% of 5 km
      await save(ann.id, '06', 1700, 5060) // not within 1%
      await save(ben.id, '09', 1900)
      const before = async (...races) => (await store.listRangesBefore(ann.id, races)).map((item) => item.midSec)
      assert.deepEqual(await before({ startAt: '2026-12-10T05:59:59.000Z', distanceM: 5000 }), [1510])
      assert.deepEqual(await before({ startAt: '2026-12-10T06:00:00.000Z', distanceM: 5000 }), [1510]) // made at the start is not before it
      assert.deepEqual(await before({ startAt: '2026-12-10T06:00:00.001Z', distanceM: 5000 }), [1520])
      assert.deepEqual(await before({ startAt: '2026-12-04T12:00:00.000Z', distanceM: 5000 }), [1600])
      assert.deepEqual(await before({ startAt: '2026-12-01T06:00:00.000Z', distanceM: 5000 }), [])
      assert.deepEqual(await before({ startAt: '2026-12-25T06:00:00.000Z', distanceM: 21097.5 }), [])
      assert.deepEqual(await before({ startAt: '2026-12-25T06:00:00.000Z', distanceM: 0 }), [])
      assert.deepEqual(await before(), [])
      // Newest first, and one row once however many races it is the last range for.
      const races = [
        { startAt: '2026-12-25T06:00:00.000Z', distanceM: 5000 }, { startAt: '2026-12-26T06:00:00.000Z', distanceM: 5010 },
        { startAt: '2026-12-02T06:00:00.000Z', distanceM: 5000 }, { startAt: '2026-12-25T06:00:00.000Z', distanceM: 10000 },
      ]
      assert.deepEqual(await before(...races), [1530, 3100, 1500])
      const many = Array.from({ length: 250 }, (_, i) => ({ startAt: `2026-12-${String(2 + (i % 27)).padStart(2, '0')}T12:00:00.000Z`, distanceM: 5000 }))
      assert.deepEqual(await before(...many), [1530, 1520, 1510, 1600, 1500])
      assert.deepEqual(Object.keys((await store.listRangesBefore(ann.id, races))[0]).sort(), Object.keys((await store.listPredictions(ann.id))[0]).sort())
    })

    it('passes over a range without a fast or a slow end, on the race page as in the public figure', async () => {
      const { store, ann } = await setup()
      const save = (day, lowSec, highSec) =>
        store.savePrediction({ userId: ann.id, distanceM: 5000, madeAt: `2026-12-${day}T06:00:00.000Z`, lowSec, midSec: 1500, highSec, basis: null })
      await save('01', 1450, 1550)
      await save('05', 0, 1550)
      await save('06', 1450, 0)
      await save('07', -5, 1550)
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'race', startAt: '2026-12-20T08:00:00.000Z' })])
      const [run] = await store.listRuns(ann.id)
      await store.updateRun(ann.id, run.id, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
      const found = await store.listRangesBefore(ann.id, [{ startAt: run.startAt, distanceM: 5000 }])
      assert.deepEqual(found.map((item) => [item.madeAt, item.lowSec, item.highSec]), [['2026-12-01T06:00:00.000Z', 1450, 1550]])
      assert.deepEqual(await store.accuracySummary(), { races: 1, inside: 1, runners: 1 })
    })

    it('goes by the same range on the race page and in the public figure when two were saved at the same moment', async () => {
      const { store } = await setup()
      // Two ranges for distances within 1% of the race, saved in one instant: one holds the race time, one does not.
      const madeAt = '2026-12-19T06:00:00.000Z'
      let expected = 0
      for (let n = 0; n < 12; n += 1) {
        const user = await store.createUser({ displayName: `Runner ${n}`, isDemo: false })
        await store.savePrediction({ userId: user.id, distanceM: 5000, madeAt, lowSec: 1450, midSec: 1500, highSec: 1550, basis: null })
        await store.savePrediction({ userId: user.id, distanceM: 5040, madeAt, lowSec: 1600, midSec: 1650, highSec: 1700, basis: null })
        await store.upsertRuns(user.id, [makeRun({ providerRunId: `race${n}`, startAt: '2026-12-20T08:00:00.000Z', distanceM: 5020 })])
        const [run] = await store.listRuns(user.id)
        await store.updateRun(user.id, run.id, { isRace: true, raceDistanceM: 5020, officialTimeSec: 1500 })
        const shown = await store.listRangesBefore(user.id, [{ startAt: run.startAt, distanceM: 5020 }])
        assert.equal(shown.length, 1)
        // The lower id of the two, which is also the first of the two in the list of all ranges.
        const both = await store.listPredictions(user.id)
        assert.equal(shown[0].id, both[0].id)
        assert.ok(both[0].id < both[1].id)
        expected += shown[0].lowSec === 1450 ? 1 : 0
      }
      assert.deepEqual(await store.accuracySummary(), { races: 12, inside: expected, runners: 12 })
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
        await store.addConsent({ userId: ann.id, kind: 'storage', granted, version: 'v1', at: NOW })
      }
      assert.deepEqual((await store.listConsents(ann.id)).map((item) => item.granted), [true, false, true])
      assert.deepEqual((await store.listConsents(ann.id))[0], { userId: ann.id, kind: 'storage', granted: true, version: 'v1', at: NOW })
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
        await store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: 'v1', at: NOW })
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

    // What follows was found by running one random sequence of calls against the memory store and a real Postgres.
    it('reads a time as a moment, however it is written, and gives it back one way', async () => {
      const { store, ann } = await setup()
      await store.upsertRuns(ann.id, [
        makeRun({ providerRunId: 'early', startAt: '2026-10-25T02:30:00+02:00' }), // 00:30 UTC
        makeRun({ providerRunId: 'late', startAt: '2026-10-25T01:30:00Z' }),
      ])
      const ids = async (options) => (await store.listRuns(ann.id, options)).map((run) => run.providerRunId)
      assert.deepEqual((await store.listRuns(ann.id)).map((run) => run.startAt), ['2026-10-25T01:30:00.000Z', '2026-10-25T00:30:00.000Z'])
      // As text, 01:00+01:00 comes after 00:30Z. As a moment it is midnight, half an hour before it.
      assert.deepEqual(await ids({ sinceIso: '2026-10-25T01:00:00+01:00', beforeIso: '2026-10-25T02:30:00+01:00' }), ['early'])
      assert.deepEqual(await ids({ sinceIso: '2026-10-25T02:00:00+01:00' }), ['late'])
      assert.deepEqual(await ids({ beforeIso: '2026-10-25T02:30:00+02:00' }), [])

      const checkIn = await store.addCheckIn({ userId: ann.id, at: '2026-10-25T07:00:00+05:30', pain: 1 })
      assert.equal(checkIn.at, '2026-10-25T01:30:00.000Z')
      assert.equal((await store.listCheckIns(ann.id, { sinceIso: '2026-10-25T03:00:00+02:00' })).length, 1)
      assert.equal((await store.listCheckIns(ann.id, { beforeIso: '2026-10-25T03:30:00+02:00' })).length, 0)
      await store.endSessions(ann.id, '2026-10-25T07:00:00+05:30')
      assert.equal((await store.getUser(ann.id)).sessionsValidFrom, '2026-10-25T01:30:00.000Z')
      const consent = await store.addConsent({ userId: ann.id, kind: 'storage', granted: true, version: 'v1', at: '2026-10-25T07:00:00+05:30' })
      assert.equal(consent.at, '2026-10-25T01:30:00.000Z')
    })

    it('gives the link back when there is nothing to change', async () => {
      const { store, ann } = await setup()
      const linked = await link(store, ann)
      assert.deepEqual(await store.updateConnection(linked.id, {}), linked)
      assert.deepEqual(await store.updateConnection(linked.id, {}, { linkId: linked.linkId }), linked)
      assert.equal(await store.updateConnection(linked.id, {}, { linkId: NOBODY }), null)
      assert.equal(await store.updateConnection(NOBODY, {}), null)
      await store.unlinkConnection(ann.id, linked.id)
      assert.equal(await store.updateConnection(linked.id, {}), null)
    })

    it('treats a runner who is gone the same way in every store', async () => {
      const { store, ann } = await setup()
      // Nothing to save asks nothing.
      assert.deepEqual(await store.upsertRuns(NOBODY, []), { added: 0, updated: 0 })
      assert.deepEqual(await store.upsertSleep(NOBODY, 'coros', []), [])
      await assert.rejects(store.upsertRuns(NOBODY, [makeRun()]), { code: 'missing_user' })
      await assert.rejects(store.upsertSleep(NOBODY, 'coros', [{ date: '2026-12-29', minutes: 400 }]), { code: 'missing_user' })
      // Who holds the brand account is looked at first.
      await link(store, ann)
      await assert.rejects(link(store, { id: NOBODY, displayName: 'Ann' }), { code: 'already_linked' })
      await assert.rejects(link(store, { id: NOBODY, displayName: 'Nobody' }), { code: 'missing_user' })
    })

    it('lists links made in the same instant in one order', async () => {
      const { store, ann } = await setup()
      for (const [provider, account] of [['polar', 'p'], ['coros', 'z'], ['fitbit', 'f'], ['coros', 'a']]) {
        const other = provider === 'coros' && account === 'z' ? ann : (await store.createUser({ displayName: 'x' }))
        await store.upsertConnection({ userId: other.id, provider, providerUserId: `held-${account}`, tokens: 'sealed' })
        if (other !== ann) await store.deleteUser(other.id)
        if (provider !== 'coros' || account !== 'z') await store.upsertConnection({ userId: ann.id, provider, providerUserId: account, tokens: 'sealed' })
      }
      assert.deepEqual(
        (await store.listConnections(ann.id)).map((item) => `${item.provider}:${item.providerUserId}`),
        ['coros:a', 'coros:held-z', 'fitbit:f', 'polar:p'],
      )
    })

    // The small stand-in in helpers/fake-supabase.js knows the schema's lists and ranges, not what a column type can hold.
    const knowsTypes = name !== 'supabase'
    it('refuses what the database cannot hold, and stores nothing of that batch', async () => {
      const { store, ann } = await setup()
      const run = (fields) => store.upsertRuns(ann.id, [makeRun({ providerRunId: 'fine' }), makeRun({ providerRunId: 'odd', ...fields })])
      const checkIn = (fields) => store.addCheckIn({ userId: ann.id, at: NOW, pain: 1, ...fields })
      const refused = {
        'an unknown sport': () => run({ sport: 'bike' }),
        'an unknown level of detail': () => run({ detail: 'everything' }),
        'pain out of range': () => checkIn({ pain: 4 }),
        'effort out of range': () => checkIn({ effort: 11 }),
        'an unknown side': () => checkIn({ side: 'front' }),
        'a night longer than a day': () => store.upsertSleep(ann.id, 'coros', [{ date: '2026-12-29', minutes: 1441 }]),
        'an unknown brand': () => store.upsertConnection({ userId: ann.id, provider: 'strava', providerUserId: 'x', tokens: 'sealed' }),
        'an unknown consent': () => store.addConsent({ userId: ann.id, kind: 'marketing', granted: true, version: 'v1', at: NOW }),
        ...(knowsTypes && {
          'half a second in a whole-number column': () => run({ elapsedSec: 1500.5 }),
          'a number too large for its column': () => run({ timerSec: 2 ** 31 }),
          'a distance that is not a number': () => run({ distanceM: NaN }),
          'a zero character in a name': () => run({ name: 'a\u0000b' }),
          'half an emoji in a name': () => run({ name: 'cut \ud83d' }),
          'half an emoji inside JSON': () => run({ weather: { words: 'cut \ud83d' } }),
          'a year no database reads': () => run({ startAt: '+275000-01-01T00:00:00.000Z' }),
          'a note of 501 characters': () => checkIn({ note: 'x'.repeat(501) }),
          'a zero character in a note': () => checkIn({ note: 'a\u0000b' }),
          'an id that is not one': () => store.getUser('not-an-id'),
          'a run id that is not one': () => store.getRun(ann.id, '17'),
          'no meta at all': () => store.upsertConnection({ userId: ann.id, provider: 'coros', providerUserId: 'x', tokens: 'sealed', meta: null }),
          'a date that is not one': () => store.upsertSleep(ann.id, 'coros', [{ date: '2026-02-30', minutes: 400 }]),
          'a time that is not one': () => store.listRuns(ann.id, { sinceIso: 'half past nine' }),
          'a display name with a zero character': () => store.nameUser(ann.id, 'a\u0000b'),
        }),
      }
      for (const [what, attempt] of Object.entries(refused)) await assert.rejects(attempt(), { code: 'database' }, what)
      assert.deepEqual(await store.listRuns(ann.id), [])
      assert.deepEqual(await store.listCheckIns(ann.id), [])
      assert.deepEqual(await store.listSleep(ann.id), [])
      assert.deepEqual(await store.listConnections(ann.id), [])

      // What it can hold: an emoji is one character, and a number that JSON cannot carry arrives as nothing.
      const note = '\u{1F3C3}'.repeat(500)
      assert.equal((await checkIn({ note })).note, note)
      if (!knowsTypes) return
      await store.upsertRuns(ann.id, [makeRun({ providerRunId: 'kept', elevationGainM: NaN, startLat: -0, weather: { tempC: Infinity, wind: undefined } })])
      const [kept] = await store.listRuns(ann.id)
      assert.deepEqual([kept.elevationGainM, Object.is(kept.startLat, 0), kept.weather], [null, true, { tempC: null }])
    })

    it('fails a check-in on a run that is not there, and reading a notice that is not there', async () => {
      const { store, ann } = await setup()
      await assert.rejects(store.addCheckIn({ userId: ann.id, runId: NOBODY, at: NOW, pain: 1 }), { code: 'missing_user' })
      await assert.rejects(store.markNoticeRead(ann.id, NOBODY, NOW), { code: 'missing_user' })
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
    assert.match(sent[0].url, /or=\(sync_free_at\.is\.null,sync_free_at\.lte\."2026-12-30T10:00:00\.000Z"\)/)
    assert.deepEqual(JSON.parse(sent[0].body), { sync_claimed_at: NOW, sync_free_at: '2026-12-30T11:00:00.000Z' })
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
      assert.throws(() => createStore({ ...production }), /Set STORE=neon in production/)
      assert.throws(() => createStore({ ...production, STORE: 'memory', ...keys }), /Set STORE=neon in production/)
      assert.ok(createStore({ ...production, STORE: 'supabase', ...keys }))
    }
  })

  it('refuses unknown names and missing keys', () => {
    assert.throws(() => createStore({ STORE: 'postgres' }), /memory, neon or supabase/)
    for (const DATABASE_URL of [undefined, '', 'neon', 'https://db.example/x', 'postgresql://db.example/x', 'postgresql://me:pw@db.example']) {
      assert.throws(() => createStore({ STORE: 'neon', DATABASE_URL }), (error) => /DATABASE_URL/.test(error.message) && !/example|pw/.test(error.message))
    }
    assert.ok(createStore({ STORE: 'neon', DATABASE_URL: 'postgresql://me:pw@db.example/stride?sslmode=require' }))
    assert.throws(() => createStore({ STORE: 'supabase' }), /SUPABASE_URL/)
  })
})
