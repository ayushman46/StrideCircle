import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanNights, cleanRun } from '../../server/lib/run-shape.js'
import { loadRunner } from '../../server/lib/runner.js'
import { DAY_MS, eachLimit, localDay, withTimeout } from '../../server/lib/time.js'
import {
  isUtcOffset, isUuid, parseCheckIn, parseLimit, parsePlannedKm, parseProfilePatch, parseRaceDistance, parseRaceFields, readUtcOffset,
} from '../../server/lib/validate.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { NOW } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

const bad = { status: 400 }
const query = (text) => new URLSearchParams(text)

describe('a run from a brand', () => {
  const stored = (fields) => cleanRun(makeRun(fields), 'coros')

  it('keeps every figure the brand sent', () => {
    const run = makeRun({ sport: 'trail', name: ' Hill run ', detail: 'splits', sleepMin: 402, weather: { tempC: 5 } })
    const { isRace, raceDistanceM, officialTimeSec, ...rest } = run
    assert.deepEqual([isRace, raceDistanceM, officialTimeSec], [false, null, null])
    assert.deepEqual(cleanRun(run, 'coros'), { ...rest, name: 'Hill run' })
  })

  it('has a plain value for everything the brand left out', () => {
    const run = { providerRunId: 77, startAt: '2026-12-29T06:00:00+05:30', distanceM: 5000.5, timerSec: 1800.4 }
    assert.deepEqual(cleanRun(run, 'polar'), {
      provider: 'polar', providerRunId: '77', startAt: '2026-12-29T00:30:00.000Z', utcOffsetMin: 0, name: 'Run', sport: 'run',
      distanceM: 5000.5, elapsedSec: 1800, timerSec: 1800, pausedSec: null, pauseCount: null, elevationGainM: null, avgHr: null,
      maxHr: null, startLat: null, startLon: null, efforts: [], splits: [], detail: 'summary', weather: null, sleepMin: null,
    })
    assert.equal(stored({ timerSec: null }).timerSec, 2700)
  })

  it('keeps its weather, without the characters for which Postgres refuses a whole row', () => {
    const weather = { tempC: -3.5, sky: 'clear\u0000 \ud83d', 'win\u0000d': [{ from: '\udc00N' }, null, true, ' '], fine: '\ud83d\ude00' }
    assert.deepEqual(stored({ weather }).weather, {
      tempC: -3.5, sky: 'clear \ufffd', wind: [{ from: '\ufffdN' }, null, true, ' '], fine: '\ud83d\ude00',
    })
    assert.equal(stored({ weather: undefined }).weather, null)
  })

  it('is refused without an id, a start, a distance or a time', () => {
    for (const fields of [
      { providerRunId: undefined }, { providerRunId: null }, { providerRunId: ' \u0000' }, { startAt: null }, { distanceM: null },
      { distanceM: '8000' }, { distanceM: Infinity }, { distanceM: -1 }, { elapsedSec: 0 }, { elapsedSec: -5 }, { elapsedSec: null, timerSec: null },
    ]) {
      assert.equal(stored(fields), null, JSON.stringify(fields))
    }
    assert.ok(stored({ distanceM: 1, elapsedSec: 1 }))
  })

  it('has unknown sports, details, long names and broken lists put right', () => {
    const run = stored({ sport: 'bike', detail: 'everything', name: 'x'.repeat(200), efforts: 'none', splits: [null, 5, { km: 1, sec: NaN, extra: 1 }] })
    assert.deepEqual([run.sport, run.detail, run.name.length, run.efforts], ['run', 'summary', 120, []])
    assert.deepEqual(run.splits, [{ km: 1, sec: null, pausedSec: null, avgHr: null }])
  })

  it('loses a figure that does not fit its column, and never the run', () => {
    const run = stored({ avgHr: 2_147_483_648, maxHr: 2_147_483_647, pausedSec: NaN, elevationGainM: Infinity })
    assert.deepEqual([run.avgHr, run.maxHr, run.pausedSec, run.elevationGainM], [null, 2_147_483_647, null, null])
  })

  it('has a rough position or none at all, never half of one', () => {
    const place = (startLat, startLon) => {
      const run = stored({ startLat, startLon })
      return [run.startLat, run.startLon]
    }
    assert.deepEqual(place(12.97162, 77.54), [13, 77.5])
    assert.ok(Object.is(place(-0.01, 5)[0], 0))
    for (const [lat, lon] of [[null, 77.6], [12.9, null], ['12.9', 77.6]]) assert.deepEqual(place(lat, lon), [null, null])
  })
})

describe('nights from a brand', () => {
  it('need a real date and between 1 minute and 24 hours', () => {
    const night = (date, minutes) => ({ date, minutes })
    const good = [night('2026-12-29', 1440), night('2026-12-28', 400.6), night('2024-02-29', 1)]
    const wrong = [
      night('2026-12-27', 1441), night('2026-12-26', 0), night('2026-12-25', -5), night('2026-12-24', null), night('2026-12-23', '400'),
      night('2026-02-29', 400), night('2026-1-5', 400), night('2026-12-29T00:00', 400), night(undefined, 400), null,
    ]
    assert.deepEqual(cleanNights([...wrong, ...good]), [night('2026-12-29', 1440), night('2026-12-28', 401), night('2024-02-29', 1)])
    for (const nothing of [null, undefined, 'x', {}]) assert.deepEqual(cleanNights(nothing), [])
  })
})

describe('one run from several brands', () => {
  const load = async (runs, checkInOn) => {
    const store = createMemoryStore()
    const user = await store.createUser({ displayName: 'Ann' })
    await store.upsertRuns(user.id, runs)
    const stored = await store.listRuns(user.id)
    const idOf = (name) => stored.find((run) => run.providerRunId === name).id
    await store.addCheckIn({ userId: user.id, runId: checkInOn && idOf(checkInOn), at: NOW, pain: 1 })
    const runner = await loadRunner(store, user, NOW)
    return { runner, idOf, nameOf: (id) => stored.find((run) => run.id === id)?.providerRunId }
  }
  const poor = { detail: 'summary', efforts: [], splits: [] }
  const at = (time) => `2026-12-29T${time}.000Z`

  it('points a dropped copy to the run it matches, not to another run close by', async () => {
    // Two short repeats two minutes apart, each recorded by both watches.
    const { runner, nameOf, idOf } = await load([
      makeRun({ providerRunId: 'c1', startAt: at('06:00:00'), distanceM: 400, elapsedSec: 90, timerSec: 90 }),
      makeRun({ providerRunId: 'c2', startAt: at('06:02:00'), distanceM: 800, elapsedSec: 200, timerSec: 200 }),
      makeRun({ ...poor, provider: 'polar', providerRunId: 'p2', startAt: at('06:01:00'), distanceM: 805, elapsedSec: 200, timerSec: 200 }),
    ], 'p2')
    assert.deepEqual(runner.runs.map((run) => run.providerRunId).sort(), ['c1', 'c2'])
    assert.equal(nameOf(runner.keptId(idOf('p2'))), 'c2')
    assert.equal(nameOf(runner.checkIns[0].runId), 'c2')
  })

  it('leaves a run that was kept, and an unknown id, as they are', async () => {
    const { runner, idOf } = await load([makeRun({ providerRunId: 'c1' }), makeRun({ provider: 'polar', providerRunId: 'far', startAt: at('09:00:00') })], 'far')
    assert.equal(runner.runs.length, 2)
    for (const id of [idOf('c1'), idOf('far'), 'unknown', null]) assert.equal(runner.keptId(id), id)
    assert.equal(runner.checkIns[0].runId, idOf('far'))
    assert.deepEqual(runner.profile.pastInjuries, [])
  })

  it('still finds a copy whose length only matched a copy that was dropped as well', async () => {
    // 10.0 matches 10.4 and 10.4 matches 10.9, but 10.0 and 10.9 are more than 5% apart.
    const { runner, nameOf, idOf } = await load([
      makeRun({ ...poor, provider: 'coros', providerRunId: 'c', startAt: at('06:00:00'), distanceM: 10000 }),
      makeRun({ ...poor, provider: 'polar', providerRunId: 'p', startAt: at('06:00:10'), distanceM: 10400, detail: 'splits' }),
      makeRun({ provider: 'garmin', providerRunId: 'g', startAt: at('06:00:20'), distanceM: 10900 }),
    ], 'c')
    assert.deepEqual(runner.runs.map((run) => run.providerRunId), ['g'])
    assert.equal(nameOf(runner.keptId(idOf('c'))), 'g')
    assert.equal(nameOf(runner.keptId(idOf('p'))), 'g')
  })
})

describe('time helpers', () => {
  it('give the calendar day where the runner is', () => {
    assert.equal(localDay('2026-12-29T23:59:30.000Z', null), '2026-12-29')
    assert.equal(localDay('2026-12-29T18:30:00.000Z', 330), '2026-12-30')
    assert.equal(localDay('2026-12-29T18:29:59.000Z', 330), '2026-12-29')
  })

  it('stop waiting with a temporary error', async () => {
    await assert.rejects(withTimeout(new Promise(() => {}), 5), { name: 'DeadlineError', code: 'temporary' })
    await assert.rejects(withTimeout(new Promise(() => {}), -50), { code: 'temporary' })
    assert.equal(await withTimeout(Promise.resolve(5), 1000), 5)
  })

  it('run a list a few at a time, and to the end', async () => {
    let busy = 0
    let most = 0
    const seen = []
    await eachLimit([1, 2, 3, 4, 5], 2, async (item) => {
      busy += 1
      most = Math.max(most, busy)
      await new Promise((resolve) => setImmediate(resolve))
      seen.push(item)
      busy -= 1
    })
    assert.deepEqual([most, seen.sort(), busy], [2, [1, 2, 3, 4, 5], 0])
  })
})

describe('profile answers', () => {
  const parse = (body) => parseProfilePatch(body, NOW)

  it('takes the edges of every range and refuses one step past them', () => {
    const race = (fields) => ({ declaredRace: { distanceM: 5000, timeSec: 1500, date: '2026-12-01', ...fields } })
    for (const body of [
      { declaredLongestKm: 0.5 }, { declaredLongestKm: 250 }, { goalDistanceM: 1000 }, { goalDistanceM: 100_000 },
      race({ distanceM: 1000, timeSec: 131 }), race({ distanceM: 5000, timeSec: 717 }), race({ distanceM: 42_195, timeSec: 6874 }),
      race({ distanceM: 100_000, timeSec: 20_211 }), race({ distanceM: 100_000, timeSec: 172_800 }),
    ]) {
      const [[field, value]] = Object.entries(body)
      assert.deepEqual(parse(body)[field], value)
    }
    for (const body of [
      { declaredLongestKm: 0.49 }, { declaredLongestKm: 250.1 }, { goalDistanceM: 999 }, { goalDistanceM: 100_001 },
      race({ distanceM: 1000, timeSec: 130 }), race({ distanceM: 5000, timeSec: 716 }), race({ distanceM: 42_195, timeSec: 6873 }),
      race({ distanceM: 100_000, timeSec: 20_210 }), race({ distanceM: 100_000, timeSec: 172_801 }), { declaredRace: [] }, { declaredRace: 'x' },
      { declaredLongestKm: NaN }, { pastInjuries: ['knee', 'elbow'] },
    ]) {
      assert.throws(() => parse(body), bad, JSON.stringify(body))
    }
  })

  it('takes dates up to two years old and no later than tomorrow', () => {
    const date = (declaredLongestAt) => () => parse({ declaredLongestKm: 10, declaredLongestAt })
    const ago = (days) => new Date(Date.parse(NOW) - days * DAY_MS).toISOString()
    for (const good of [ago(730), ago(-1), '2026-12-31']) assert.equal(date(good)().declaredLongestAt, good)
    for (const wrong of [ago(730.001), ago(-1.001), '2026-11-31', '2026-13-01', 20261201, '1 Dec 2026']) assert.throws(date(wrong), bad)
    assert.throws(date('2027-02-01'), /cannot be in the future/)
    assert.throws(date('2020-02-01'), /too long ago/)
  })

  it('keeps the date the runner gave, and clears answers that are taken back', () => {
    assert.deepEqual(parse({ declaredLongestKm: 10, declaredLongestAt: '2026-12-05' }), { declaredLongestKm: 10, declaredLongestAt: '2026-12-05' })
    assert.deepEqual(parse({ declaredLongestKm: null, declaredLongestAt: '2026-12-05' }), { declaredLongestKm: null, declaredLongestAt: null })
    assert.deepEqual(parse({ declaredLongestKm: 10, declaredLongestAt: null }), { declaredLongestKm: 10, declaredLongestAt: null })
    assert.deepEqual(parse({ declaredRace: null, goalDistanceM: null, planWanted: false }), { declaredRace: null, goalDistanceM: null, planWanted: false })
    assert.deepEqual(parse({}), {})
  })
})

describe('a check-in', () => {
  const parse = (body) => parseCheckIn({ pain: 1, ...body }, NOW)

  it('keeps what was entered', () => {
    const runId = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
    assert.deepEqual(parse({ runId, at: '2026-12-29T08:00:00+05:30', area: 'knee', side: 'both', effort: 10, note: 'x'.repeat(500) }), {
      runId, at: '2026-12-29T02:30:00.000Z', pain: 1, area: 'knee', side: 'both', effort: 10, note: 'x'.repeat(500),
    })
    assert.deepEqual(parse({}), { runId: null, at: NOW, pain: 1, area: null, side: null, effort: null, note: null })
    assert.equal(parse({ effort: 1, pain: 3 }).effort, 1)
  })

  it('has no side without a sore area', () => {
    assert.equal(parse({ side: 'left' }).side, null)
    assert.equal(parse({ area: 'calf' }).side, null)
  })

  it('may be up to a year old', () => {
    assert.equal(parse({ at: '2025-12-30T10:00:00.000Z' }).at, '2025-12-30T10:00:00.000Z')
    assert.throws(() => parse({ at: '2025-12-30T09:59:59.000Z' }), bad)
  })
})

describe('race details', () => {
  const run = { distanceM: 5000, isRace: false, raceDistanceM: null, officialTimeSec: null }
  const parse = (body, fields) => parseRaceFields(body, { ...run, ...fields })

  it('fills in the usual distance within 5% of what the watch measured', () => {
    for (const [measured, meant] of [[1040, 1000], [1600, 1609.34], [5250, 5000], [4750, 5000], [10300, 10000], [21300, 21097.5], [42900, 42195]]) {
      assert.equal(parse({ isRace: true }, { distanceM: measured }).raceDistanceM, meant)
    }
    for (const distanceM of [5251, 4749, 8000]) assert.throws(() => parse({ isRace: true }, { distanceM }), /Tell us the race distance/)
  })

  it('keeps a saved distance and time, and drops the time when it is taken back', () => {
    const saved = { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 }
    assert.deepEqual(parse({}, saved), saved)
    assert.deepEqual(parse({ officialTimeSec: null }, saved), { ...saved, officialTimeSec: null })
    assert.deepEqual(parse({ isRace: false }, saved), { isRace: false, raceDistanceM: null, officialTimeSec: null })
    assert.deepEqual(parse({}), { isRace: false, raceDistanceM: null, officialTimeSec: null })
  })

  it('refuses times no one could run or that are not whole seconds', () => {
    const time = (officialTimeSec) => () => parse({ isRace: true, raceDistanceM: 5000, officialTimeSec })
    assert.equal(time(717)().officialTimeSec, 717)
    for (const value of [716, 59, 172_801, '1500', 1500.5]) assert.throws(time(value), bad)
  })
})

describe('values in an address', () => {
  it('fall back when they are left out and are checked when they are not', () => {
    assert.deepEqual([parseLimit(query('')), parseLimit(query('limit=')), parseLimit(query('limit=1')), parseLimit(query('limit=500'))], [50, 50, 1, 500])
    assert.throws(() => parseLimit(query('limit=501')), bad)
    assert.deepEqual([parsePlannedKm(query('')), parsePlannedKm(query('plannedKm=%20')), parsePlannedKm(query('plannedKm=0.1')), parsePlannedKm(query('plannedKm=300'))], [null, null, 0.1, 300])
    for (const value of ['0', '0.09', '300.1', 'x', 'Infinity']) assert.throws(() => parsePlannedKm(query(`plannedKm=${value}`)), bad)
    assert.deepEqual([parseRaceDistance(query(''), 5000), parseRaceDistance(query('distanceM=10000'), 5000)], [5000, 10000])
    assert.throws(() => parseRaceDistance(query('distanceM=999'), 5000), bad)
  })

  it('ignore a time zone that cannot be one', () => {
    const read = (value) => readUtcOffset(query(`utcOffsetMin=${value}`))
    assert.deepEqual([read('330'), read('-720'), read('840'), read('0')], [330, -720, 840, 0])
    for (const value of ['841', '-721', '5.5', '1e2', '', ' 5', '9999']) assert.equal(read(value), null)
    assert.equal(readUtcOffset(query('')), null)
    assert.deepEqual([isUtcOffset(840), isUtcOffset(-720), isUtcOffset(841), isUtcOffset(-721), isUtcOffset('0')], [true, true, false, false, false])
  })

  it('accept only a whole id', () => {
    const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
    assert.deepEqual([isUuid(id), isUuid(id.toUpperCase()), isUuid(`${id}0`), isUuid(`x${id}`), isUuid([id]), isUuid(null)], [true, true, false, false, false, false])
  })
})
