import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { isoDurationSec, polarSport } from '../../server/providers/polar.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, fakeFetch, instantSleep, json, makeFit, makeTcx } from './helpers.js'

const ENV = { POLAR_CLIENT_ID: 'polar-id', POLAR_CLIENT_SECRET: 'polar-secret' }
const TOKENS = { accessToken: 'polar-access', refreshToken: null, expiresAt: null, scope: null }
const make = (handler, { env = ENV, now = () => NOW } = {}) => {
  const fake = fakeFetch(handler)
  return { ...fake, polar: createProviders({ fetchImpl: fake.fetchImpl, env, now, sleep: instantSleep }).getProvider('polar') }
}
const exercise = (extra = {}) => ({ id: 'e1', start_time: '2026-12-20T11:30:00', start_time_utc_offset: 330, duration: 'PT25M', distance: 4500, detailed_sport_info: 'RUNNING', ...extra })
const missing = () => new Response('', { status: 404 })
const serve = (list, files = {}) => (call) => (call.path === '/v3/exercises' ? json(list) : files[call.path.split('/').slice(-2).join('/')]?.() ?? files[call.path.split('/').at(-1)]?.() ?? missing())
const ask = (polar, extra = {}) => polar.fetchRuns({ tokens: TOKENS, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, ...extra })
const only = async (extra, files, options) => (await ask(make(serve([exercise(extra)], files)).polar, options)).runs[0]
const ids = ({ runs }) => runs.map((run) => run.providerRunId)

test('durations are read in full or not at all', () => {
  assert.deepEqual(['PT1H2M3S', 'PT90M', 'PT1.5S', 'PT2H', 'PT0S', 'PT', '25:00', null].map(isoDurationSec), [3723, 5400, 1.5, 7200, null, null, null, null])
  // A run of a day or more is written with days.
  assert.deepEqual(['P1D', 'P1DT1H2M3S', 'P2DT30M', 'P0D', 'P', 'P1.5D', 'P1DT', '1D', 'PT1H2M3SX'].map(isoDurationSec), [86400, 90123, 174600, null, null, null, 86400, null, null])
})

test('every running sport has its kind, in either spelling', () => {
  const kinds = {
    run: ['RUNNING', 'JOGGING', 'ROAD_RUNNING', 'TRACK_AND_FIELD_RUNNING', 'ULTRARUNNING_RUNNING', 'DUATHLON_RUNNING', 'TRIATHLON_RUNNING', 'OBSTACLE_COURSE_RACING'],
    trail: ['TRAIL_RUNNING', 'CROSS_COUNTRY_RUNNING', 'OFFROADDUATHLON_RUNNING', 'OFFROADTRIATHLON_RUNNING'], treadmill: ['TREADMILL_RUNNING'],
  }
  for (const [kind, names] of Object.entries(kinds)) for (const name of names) assert.equal(polarSport({ detailed_sport_info: name }), kind, name)
  assert.deepEqual([polarSport({ 'detailed-sport-info': 'JOGGING' }), polarSport({ sport: 'RUNNING' }), polarSport({ sport: 'OTHER' }), polarSport({ sport: 'RUNNING', detailed_sport_info: 'WALKING' })], ['run', 'run', null, null])
})

describe('linking', () => {
  const connect = (token, user = () => json({ 'first-name': 'Eka' })) => make((call) => (call.host === 'polarremote.com' ? token() : user()))
  const finish = ({ polar }) => polar.finishAuth({ code: 'c', redirectUri: REDIRECT })
  const good = () => json({ access_token: 'polar-access', x_user_id: 5, expires_in: 60 })

  test('an account needs an id, and a name is a bonus', async () => {
    const account = await finish(connect(good))
    assert.deepEqual([account.providerUserId, account.displayName, account.meta, account.tokens.expiresAt], ['5', 'Eka', { polarUserId: '5' }, null])
    assert.equal((await finish(connect(good, () => json({})))).displayName, null)
    assert.equal((await finish(connect(good, () => new Response('', { status: 201 })))).displayName, null)
    const nobody = connect(() => json({ access_token: 'polar-access' }))
    await assert.rejects(finish(nobody), { code: 'temporary' })
    assert.equal(nobody.calls.length, 1)
  })
  test('an expired code asks to connect again, our own wrong keys do not', async () => {
    await assert.rejects(finish(connect(() => json({ error: 'invalid_grant' }, 400))), { code: 'reconnect' })
    await assert.rejects(finish(connect(() => json({ error: 'invalid_client' }, 401))), { code: 'temporary' })
    assert.equal(connect(good).calls.length, 0)
  })
  test('both keys are needed', async () => {
    for (const name of Object.keys(ENV)) {
      const { polar, calls } = make(() => null, { env: { ...ENV, [name]: '' } })
      await assert.rejects(polar.startAuth({ redirectUri: REDIRECT, state: 's' }), { code: 'denied' })
      await assert.rejects(finish({ polar }), { code: 'denied' })
      assert.equal(calls.length, 0)
    }
  })
})

describe('which runs are brought in', () => {
  test('from the start until now, each once, newest first', async () => {
    const at = (id, iso, extra = {}) => exercise({ id, start_time: iso, start_time_utc_offset: 0, ...extra })
    const list = [
      at('start', '2026-12-10T10:00:00'), at('before', '2026-12-10T09:59:59'), at('now', '2026-12-30T10:00:00'), at('ahead', '2026-12-30T10:00:01'),
      at('late', '2026-12-05T10:00:00', { upload_time: SINCE_ISO }), at('older', '2026-12-05T10:00:00', { upload_time: '2026-12-10T09:59:59.000Z' }),
      at('known', '2026-12-20T10:00:00'), at(7, '2026-12-20T10:00:00'), at('no-time', 'soon'), at(undefined, '2026-12-20T10:00:00'), null,
    ]
    assert.deepEqual(ids(await ask(make(serve(list)).polar, { knownIds: ['known', '7'] })), ['now', 'start', 'late'])
    assert.deepEqual(ids(await ask(make(serve([at('a', '2026-12-20T10:00:00Z')])).polar)), ['a'])
  })

  test('no list is no runs, a refused list is an error', async () => {
    assert.deepEqual(await ask(make(() => new Response(null, { status: 204 })).polar), { runs: [], partial: false })
    assert.deepEqual(await ask(make(() => json({ error: 'x' })).polar), { runs: [], partial: false })
    await assert.rejects(ask(make(missing).polar), { code: 'temporary' })
  })

  test('local time: the offset of the run, then the usual one, then none', async () => {
    const start = async (extra, utcOffsetMin) => {
      const run = await only(extra, {}, { utcOffsetMin })
      return [run.startAt, run.utcOffsetMin]
    }
    assert.deepEqual(await start({ start_time_utc_offset: -60 }, 330), ['2026-12-20T12:30:00.000Z', -60])
    assert.deepEqual(await start({ start_time_utc_offset: null }, 60), ['2026-12-20T10:30:00.000Z', 60])
    assert.deepEqual(await start({ start_time_utc_offset: null }), ['2026-12-20T11:30:00.000Z', 0])
  })

  test('the totals are used as they are', async () => {
    const run = await only({ heart_rate: { average: 148, maximum: 171 }, duration: 'PT25M30S' })
    assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.avgHr, run.maxHr, run.detail], [4500, 1530, 1530, 148, 171, 'summary'])
    assert.equal(await only({ distance: 0 }), undefined)
  })
})

describe('files', () => {
  test('a file without a track gives way to the next one', async () => {
    const run = await only({}, { fit: () => new Response(makeFit({ distance: false })), tcx: () => new Response(makeTcx({ seconds: 1200 })) })
    assert.deepEqual([run.distanceM, run.detail], [3600, 'samples'])
  })

  test('ids are escaped, and a file is asked for with the token', async () => {
    const { polar, calls } = make(serve([exercise({ id: 'a/../b' })]))
    await ask(polar)
    assert.deepEqual(calls.slice(1).map((call) => call.path), ['/v3/exercises/a%2F..%2Fb/fit', '/v3/exercises/a%2F..%2Fb/tcx'])
    assert.ok(calls.every((call) => call.auth === 'Bearer polar-access'))
    assert.deepEqual(calls.map((call) => call.headers.get('accept')), ['application/json', '*/*', 'application/vnd.garmin.tcx+xml'])
  })

  test('only a brand that was not answering leaves the run open for its file', async () => {
    const data = Array.from({ length: 301 }, (_, i) => i * 15).join(',')
    const detail = async (fit, tcx = missing) => (await only({ samples: [{ 'recording-rate': 5, 'sample-type': '10', data }] }, { fit, tcx })).detail
    const down = () => { throw new Error('down') }
    assert.deepEqual([await detail(missing, () => new Response('', { status: 500 })), await detail(down), await detail(() => new Response('damaged')), await detail(missing)], ['splits', 'splits', 'samples', 'samples'])
  })

  test('a lost link ends the sync, a slow-down keeps what is there', async () => {
    const list = [exercise({ id: 'e1', start_time: '2026-12-22T07:00:00' }), exercise({ id: 'e2' })]
    const status = (code) => () => new Response('', { status: code })
    const run = (second, first = () => new Response(makeFit())) => ask(make(serve(list, { 'e1/fit': first, 'e2/fit': second })).polar)
    await assert.rejects(run(status(401)), { code: 'reconnect' })
    assert.deepEqual(await run(status(429)).then((r) => [ids(r), r.partial, r.retryAfterSec]), [['e1'], true, null])
    // The wait Polar asked for goes with what was read, so nobody calls again before then.
    const wait = () => new Response('', { status: 429, headers: { 'Retry-After': '900' } })
    assert.deepEqual(await run(wait), { runs: (await run(status(429))).runs, partial: true, retryAfterSec: 900 })
    await assert.rejects(run(status(429), status(429)), { code: 'rate_limited' })
    assert.deepEqual(await run(status(403)).then((r) => [ids(r), r.partial]), [['e1', 'e2'], false])
  })

  test('a file that does not come in time leaves the run for the next sync', async () => {
    const list = [exercise({ id: 'e1', start_time: '2026-12-22T07:00:00' }), exercise({ id: 'e2' })]
    const late = () => new Promise((resolve) => { setTimeout(() => resolve(missing()), 600) })
    const { polar } = make(serve(list, { 'e1/fit': () => new Response(makeFit()), 'e2/fit': late }), { now: Date.now })
    assert.deepEqual(await ask(polar, { deadlineAt: Date.now() + 500 }).then((r) => [ids(r), r.partial]), [['e1'], true])
  })

  test('large files and long lists are still read', async () => {
    const samples = [{ 'recording-rate': 5, 'sample-type': '10', data: Array.from({ length: 301 }, (_, i) => i * 15).join(',') }]
    const run = await only({ samples, note: 'x'.repeat(6 * 1024 * 1024) }, { fit: () => new Response(Buffer.alloc(6 * 1024 * 1024)) })
    assert.equal(run.detail, 'samples', 'the file was read and is no good, so there is nothing to come back for')
  })

  test('it stops in time and says there is more', async () => {
    let clock = NOW
    const list = [exercise({ id: 'e1', start_time: '2026-12-22T07:00:00' }), exercise({ id: 'e2' })]
    const { polar } = make((call) => {
      if (call.path !== '/v3/exercises') clock += 20_000
      return serve(list)(call)
    }, { now: () => clock })
    const result = await ask(polar, { deadlineAt: NOW + 30_000 })
    assert.deepEqual([ids(result), result.partial], [['e1'], true])
  })
})

describe('samples', () => {
  const series = (type, rate, values, spelling = (name) => name) => ({ [spelling('recording-rate')]: rate, [spelling('sample-type')]: type, data: values.join(',') })
  const steps = (count, value) => Array.from({ length: count }, (_, i) => value(i))
  test('height and heart rate join the distance at their own rate', async () => {
    const run = await only({ samples: [
      series('10', 5, steps(241, (i) => i * 15)), series('0', 10, steps(121, (i) => (i < 60 ? 140 : 160))), series('3', 60, steps(21, (i) => (i < 10 ? 900 : 950))),
    ] })
    assert.deepEqual([run.distanceM, run.elapsedSec, run.avgHr, run.maxHr, run.elevationGainM], [3600, 1200, 150, 160, 50])
    assert.deepEqual(run.splits.map((split) => [split.km, split.sec, split.pausedSec]), [[1, 333, null], [2, 333, null], [3, 333, null]])
    assert.ok(run.efforts.length && run.efforts.every((item) => item.watchSec > 0 && item.nonstopSec === null && item.watchPausedSec === null))
  })
  test('speed in km/h stands in for a missing distance, with gaps as standing still', async () => {
    const speed = steps(301, (i) => (i === 0 ? 100 : i <= 20 ? 'null' : 10.8))
    assert.equal((await only({ samples: [series('1', 5, speed)] })).distanceM, 280 * 15)
    const both = await only({ samples: [series('1', 5, speed), series('10', 5, steps(301, (i) => i * 10))] })
    assert.equal(both.distanceM, 3000)
  })
  test('either spelling works, and samples we cannot use leave the totals', async () => {
    const under = (name) => name.replaceAll('-', '_')
    assert.equal((await only({ samples: [series(10, 5, steps(201, (i) => i * 15), under)] })).distanceM, 3000)
    for (const sample of [series('10', 0, [0, 100]), series('10', null, [0, 100]), { 'recording-rate': 5, 'sample-type': '10', data: [0, 100] }, series('99', 5, [0, 100])]) {
      assert.deepEqual([(await only({ samples: [sample] })).detail, (await only({ samples: [sample] })).distanceM], ['summary', 4500])
    }
  })
})

test('sleep needs a date and some sleep, from the start on', async () => {
  const nights = async (...rows) => make(() => json({ nights: rows })).polar.fetchSleep({ tokens: TOKENS, sinceIso: SINCE_ISO })
  assert.deepEqual(await nights(
    { date: '2026-12-10', light_sleep: 3600 }, { date: '2026-12-09', light_sleep: 3600 }, { date: '2026-12-11' }, { light_sleep: 3600 }, { date: '2026-12-12', deep_sleep: 1830 },
    { date: '2026-12-13', rem_sleep: 60 }, { date: '2026-12-14', unrecognized_sleep_stage: 60 },
  ), [{ date: '2026-12-10', minutes: 60 }, { date: '2026-12-12', minutes: 31 }, { date: '2026-12-13', minutes: 1 }, { date: '2026-12-14', minutes: 1 }])
  const answer = (response) => make(() => response).polar.fetchSleep({ tokens: TOKENS, sinceIso: SINCE_ISO })
  assert.deepEqual([await answer(new Response(null, { status: 204 })), await answer(missing()), await answer(json({}))], [[], [], []])
  await assert.rejects(answer(new Response('', { status: 401 })), { code: 'reconnect' })
})
