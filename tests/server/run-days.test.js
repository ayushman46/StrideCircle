import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runDay } from '../../shared/engine/format.js'
import { localDay } from '../../server/lib/time.js'
import { createTestApp, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

// Wherever the API sends the start of a run it sends that run's offset with it, so every page can show the day on
// the runner's clock, and the same run has the same day everywhere.

// Half past one at night on 30 December in India, still the 29th in UTC.
const LONG = makeRun({ providerRunId: 'long', startAt: '2026-12-29T20:00:00.000Z', utcOffsetMin: 330, distanceM: 9000 })
// Half past midnight on 4 January on Kiritimati, 14 hours ahead: for anybody west of there it is still the 3rd.
const RACE = makeRun({
  providerRunId: 'race', startAt: '2027-01-03T10:30:00.000Z', utcOffsetMin: 840, distanceM: 5010,
  efforts: [
    { distanceM: 1000, nonstopSec: 280, watchSec: 280, watchPausedSec: 0 },
    { distanceM: 5000, nonstopSec: 1500, watchSec: 1500, watchPausedSec: 0 },
  ],
})
// Late on 1 January in Samoa, 11 hours behind, already the 2nd in UTC. Its watch file did not say where it was.
const EVENING = makeRun({ providerRunId: 'evening', startAt: '2027-01-02T10:20:00.000Z', utcOffsetMin: -660, distanceM: 6000, efforts: [] })
const NOWHERE = makeRun({ providerRunId: 'nowhere', startAt: '2027-01-01T23:30:00.000Z', utcOffsetMin: undefined, distanceM: 4000, efforts: [] })
const DAYS = { long: '2026-12-30', race: '2027-01-04', evening: '2027-01-01', nowhere: '2027-01-01' }

const runner = async () => {
  const app = createTestApp()
  const browser = await signedIn(app, { runs: [LONG] })
  app.clock.now = '2027-01-03T12:00:00.000Z'
  app.brands.coros.state.runs = [RACE, EVENING, NOWHERE]
  await browser.post('/sync')
  const { runs } = (await browser.get('/runs')).json
  const ids = Object.fromEntries(runs.map((run) => [run.providerRunId, run.id]))
  await browser.put(`/runs/${ids.race}`, { isRace: true, officialTimeSec: 1495 })
  await browser.post('/checkins', { pain: 1, area: 'calf', side: 'left' })
  return { app, browser, ids, names: Object.fromEntries(runs.map((run) => [run.id, run.providerRunId])) }
}

describe('the day of a run, on every page', () => {
  it('comes with each start the API sends, and is the same day wherever the run is named', async () => {
    const { browser, ids, names } = await runner()
    const get = async (path) => (await browser.get(path)).json
    const [list, one, today, records, race, checkIns] = await Promise.all([
      get('/runs'), get(`/runs/${ids.race}`), get('/today'), get('/records'), get('/race?distanceM=5000'), get('/checkins'),
    ])
    const best = Object.fromEntries(records.records.map((record) => [record.label, record]))
    // [where it was said, the run, its start, its offset]
    const said = [
      ...list.runs.map((run) => ['the list', run.id, run.startAt, run.utcOffsetMin]),
      ['the run page', one.run.id, one.run.startAt, one.run.utcOffsetMin],
      ['the last run on Today', today.lastRun.run.id, today.lastRun.run.startAt, today.lastRun.run.utcOffsetMin],
      ['the longest run on Today', today.safe.longestRunId, today.safe.longestAt, today.safe.longestUtcOffsetMin],
      ...today.pain.runsBefore.map((run) => ['before the pain, on Today', run.runId, run.startAt, run.utcOffsetMin]),
      ...checkIns.pain.runsBefore.map((run) => ['before the pain, on Check in', run.runId, run.startAt, run.utcOffsetMin]),
      ['the 5 km record', best['5 km'].nonstop.runId, best['5 km'].nonstop.startAt, best['5 km'].nonstop.utcOffsetMin],
      ['the 5 km on the watch', best['5 km'].watch.runId, best['5 km'].watch.startAt, best['5 km'].watch.utcOffsetMin],
      ['the 1 km record', best['1 km'].nonstop.runId, best['1 km'].nonstop.startAt, best['1 km'].nonstop.utcOffsetMin],
      ...race.history.items.map((item) => ['the race history', item.raceRunId, item.date, item.utcOffsetMin]),
      ['the run behind the range', race.race.basis.runId, race.race.basis.date, race.race.basis.utcOffsetMin],
    ]
    for (const [where, id, startAt, utcOffsetMin] of said) {
      assert.ok(Number.isInteger(utcOffsetMin), `${where} sends an offset`)
      assert.equal(runDay(startAt, utcOffsetMin), DAYS[names[id]], where)
    }
    const named = (where) => said.filter(([place]) => place.startsWith(where)).map(([, id]) => names[id]).sort()
    assert.deepEqual(named('the race history'), ['race'])
    assert.deepEqual(named('the 5 km'), ['race', 'race'])
    assert.deepEqual(named('the longest'), ['long'])
    assert.deepEqual(named('before the pain, on Today'), ['evening', 'long', 'nowhere', 'race'])
    assert.equal(names[one.run.id], 'race')
    // The sentences are written by the same rule.
    assert.match(`${today.safe.headline} ${today.safe.detail}`, /\b30 Dec\b/)
    assert.doesNotMatch(`${today.safe.headline} ${today.safe.detail}`, /\b29 Dec\b/)
  })

  it('stores 0 for a run whose watch file did not say, and sends that', async () => {
    const { browser, ids } = await runner()
    const { run } = (await browser.get(`/runs/${ids.nowhere}`)).json
    assert.equal(run.utcOffsetMin, 0)
    assert.equal(runDay(run.startAt, run.utcOffsetMin), '2027-01-01')
  })

  it('is written out in the download, beside the start in UTC', async () => {
    const { browser } = await runner()
    const { runs, predictions } = (await browser.get('/export')).json
    assert.deepEqual(
      Object.fromEntries(runs.map((run) => [run.providerRunId, run.localDay])),
      DAYS,
    )
    for (const run of runs) assert.equal(run.localDay, runDay(run.startAt, run.utcOffsetMin))
    const fromRuns = predictions.filter((item) => item.basis?.runId)
    assert.ok(fromRuns.length > 0)
    for (const { basis } of fromRuns) assert.ok(Number.isInteger(basis.utcOffsetMin), basis.date)
  })

  it('has one rule on the server too: the night before a run is found by the same day', () => {
    assert.equal(localDay(RACE.startAt, RACE.utcOffsetMin), '2027-01-04')
    assert.equal(localDay(EVENING.startAt, EVENING.utcOffsetMin), '2027-01-01')
    for (const missing of [undefined, null, NaN, 'x', 5000]) assert.equal(localDay(NOWHERE.startAt, missing), '2027-01-01')
  })

  it('does not move a day the runner typed in: a race or a longest run', async () => {
    const { browser } = await runner()
    const declared = { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2027-01-01' }, declaredLongestKm: 12, declaredLongestAt: '2026-12-31' }
    const { profile } = (await browser.put('/profile', declared)).json
    assert.equal(profile.declaredRace.date, '2027-01-01')
    assert.equal(profile.declaredLongestAt, '2026-12-31')
    const { safe } = (await browser.get('/today')).json
    assert.deepEqual([safe.basis, safe.longestAt, safe.longestUtcOffsetMin], ['declared', '2026-12-31', null])
    assert.match(`${safe.headline} ${safe.detail}`, /\b31 Dec\b/)
  })
})
