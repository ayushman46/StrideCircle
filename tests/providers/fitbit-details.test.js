import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, fakeFetch, instantSleep, json, makeTcx } from './helpers.js'

const SCOPE = 'https://www.googleapis.com/auth/googlehealth'
const PLAIN = `${SCOPE}.activity_and_fitness.readonly ${SCOPE}.sleep.readonly`
const ALL = `${PLAIN} ${SCOPE}.location.readonly`
const ENV = { GOOGLE_HEALTH_CLIENT_ID: 'google-id', GOOGLE_HEALTH_CLIENT_SECRET: 'google-secret' }
const TOKENS = { accessToken: 'google-access', refreshToken: 'google-refresh', expiresAt: null, scope: PLAIN }
const make = (handler, { env = ENV, now = () => NOW } = {}) => {
  const fake = fakeFetch(handler)
  return { ...fake, fitbit: createProviders({ fetchImpl: fake.fetchImpl, env, now, sleep: instantSleep }).getProvider('fitbit') }
}
const START = '2026-12-20T06:00:00.000Z'
const at = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
const split = (from, to, metres, active = null) => ({ startTime: at(from), endTime: at(to), ...(active !== null && { activeDuration: `${active}s` }), metricsSummary: { distanceMillimeters: metres * 1000 } })
/** 3 km in 900 s. `events` are [sec, type]. */
const point = ({ id = 'r1', seconds = 900, metres = 3000, active = seconds, events = [], splits = [], ...extra } = {}) => ({
  name: `users/1/dataTypes/exercise/dataPoints/${id}`,
  exercise: {
    interval: { startTime: START, startUtcOffset: '19800s', endTime: at(seconds) }, exerciseType: 'RUNNING', metricsSummary: { distanceMillimeters: metres * 1000 },
    ...(active !== null && { activeDuration: `${active}s` }), exerciseEvents: events.map(([sec, type]) => ({ eventTime: at(sec), exerciseEventType: type })), splits, ...extra,
  },
})
const serve = (points, tcx) => (call) => (call.path.endsWith(':exportExerciseTcx') ? tcx?.(call) ?? new Response('', { status: 404 }) : json({ dataPoints: points }))
const ask = (fitbit, scope = PLAIN, extra = {}) => fitbit.fetchRuns({ tokens: { ...TOKENS, scope }, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, ...extra })
const only = async (options, tcx) => (await ask(make(serve([point(options)], tcx)).fitbit, tcx ? ALL : PLAIN)).runs[0]
const clocks = (run) => [run.elapsedSec, run.timerSec, run.pausedSec, run.pauseCount]
const thirds = [split(0, 300, 1000), split(300, 600, 1000), split(600, 900, 1000)]

describe('pauses', () => {
  const pauses = async (options) => clocks(await only({ splits: thirds, ...options })).slice(1)
  test('from pause to resume, by hand or automatic', async () => {
    assert.deepEqual(await pauses({ active: 800, events: [[0, 'START'], [100, 'PAUSE'], [200, 'RESUME'], [900, 'STOP']] }), [800, 100, 1])
    assert.deepEqual(await pauses({ active: 800, events: [[200, 'AUTO_RESUME'], [100, 'AUTO_PAUSE']] }), [800, 100, 1])
    assert.deepEqual(await pauses({ active: 800, events: [[100, 'PAUSE'], [150, 'PAUSE'], [200, 'RESUME'], [300, 'RESUME']] }), [800, 100, 1])
    assert.deepEqual(await pauses({ active: 700, events: [[100, 'PAUSE'], [200, 'RESUME'], [300, 'PAUSE'], [400, 'RESUME']] }), [700, 200, 2])
  })
  test('one that was not resumed lasts until the end', async () => {
    assert.deepEqual(await pauses({ active: 800, events: [[800, 'PAUSE'], [850, 'STOP']] }), [800, 100, 1])
    assert.deepEqual(await pauses({ active: 800, events: [[800, 'PAUSE'], [950, 'RESUME']] }), [800, 100, 1])
    assert.deepEqual(await pauses({ events: [[900, 'PAUSE']] }), [900, 0, 0])
    assert.deepEqual(await pauses({ active: 800, events: [[-50, 'PAUSE'], [100, 'RESUME']] }), [800, 100, 1])
  })
  test('10 seconds the events do not explain means the pauses are not known', async () => {
    assert.deepEqual([await pauses({ active: 891 }), await pauses({ active: 890 })], [[900, 0, 0], [890, 10, null]])
    const events = [[100, 'PAUSE'], [200, 'RESUME']]
    assert.deepEqual([await pauses({ active: 791, events }), await pauses({ active: 790, events })], [[800, 100, 1], [790, 110, null]])
    assert.deepEqual([await pauses({ active: null, events }), await pauses({ active: null })], [[800, 100, 1], [900, null, null]])
    assert.deepEqual((await only({ splits: thirds, active: 890 })).efforts, [])
  })
})

describe('splits', () => {
  const kms = async (options) => (await only(options)).splits.map(({ km, sec, pausedSec }) => [km, sec, pausedSec])
  test('kilometres are kept, with a last part of any length', async () => {
    assert.deepEqual(await kms({ splits: thirds }), [[1, 300, 0], [2, 300, 0], [3, 300, 0]])
    assert.deepEqual(await kms({ splits: [thirds[1], thirds[0]] }), [[1, 300, 0], [2, 300, 0]])
    assert.deepEqual(await kms({ splits: [...thirds.slice(0, 2), split(600, 700, 300)] }), [[1, 300, 0], [2, 300, 0]])
    assert.deepEqual(await kms({ splits: [split(0, 300, 1020), split(300, 600, 980)] }), [[1, 300, 0], [2, 300, 0]])
  })
  test('anything else is not passed off as kilometres', async () => {
    for (const splits of [
      [split(0, 300, 1021), split(300, 600, 1021)], [split(0, 300, 979)], [split(0, 200, 600), thirds[1], thirds[2]], [thirds[0], split(300, 400, 300), split(400, 500, 300)],
      [thirds[0], split(300, 480, 600), split(600, 900, 1000)],
    ]) assert.deepEqual(await kms({ splits }), [], JSON.stringify(splits.map((part) => part.metricsSummary)))
  })
  test('standing is taken out of the kilometre it was in, by its own clock or by the pauses', async () => {
    const events = [[250, 'PAUSE'], [350, 'RESUME']]
    assert.deepEqual(await kms({ active: 800, events, splits: thirds }), [[1, 250, 50], [2, 250, 50], [3, 300, 0]])
    assert.deepEqual(await kms({ active: 800, events, splits: [split(0, 300, 1000, 240), split(300, 600, 1000, 310)] }), [[1, 240, 60], [2, 300, 0]])
    assert.deepEqual(await kms({ active: null, splits: thirds }), [[1, 300, null], [2, 300, null], [3, 300, null]])
  })
  test('metres after the last split are part of the run', async () => {
    const run = await only({ splits: thirds.slice(0, 2), metres: 2900 })
    assert.deepEqual([run.distanceM, run.elapsedSec, run.detail], [2900, 900, 'splits'])
    assert.equal((await only({ splits: thirds, metres: 2500 })).distanceM, 3000)
    assert.equal((await only({ splits: [split(0, 0, 1000), split(300, 200, 1000), split(0, 300, 0)] })).detail, 'summary')
  })
})

describe('the exercise itself', () => {
  test('its totals are used as they are', async () => {
    const run = await only({ active: 850, metricsSummary: { distanceMillimeters: 3_000_400, averageHeartRateBeatsPerMinute: 149, elevationGainMillimeters: 21_400 } })
    assert.deepEqual([run.distanceM, ...clocks(run), run.avgHr, run.elevationGainM, run.startAt, run.utcOffsetMin, run.detail], [3000.4, 900, 850, 50, null, 149, 21, START, 330, 'summary'])
    assert.equal((await only({ metricsSummary: { distanceMillimeters: 3_000_000 } })).elevationGainM, null)
    assert.equal(await only({ metricsSummary: undefined }), undefined)
    assert.equal(await only({ interval: { startTime: START, endTime: START } }), undefined)
    assert.equal(await only({ interval: { startTime: START } }), undefined)
  })
  test('every running type has its kind', async () => {
    const kinds = { RUNNING: 'run', TRACK_RUN: 'run', ULTRA_RUNNING: 'run', STROLLER_RUN: 'run', TRAIL_RUN: 'trail', SKYRUNNING: 'trail', TREADMILL: 'treadmill', INCLINE_RUN: 'treadmill', WALKING: undefined }
    for (const [exerciseType, sport] of Object.entries(kinds)) assert.equal((await only({ exerciseType }))?.sport, sport, exerciseType)
  })
  test('local time comes from the exercise, else from what is usual', async () => {
    const run = point({ interval: { startTime: START, endTime: at(900) } })
    assert.equal((await ask(make(serve([run])).fitbit, PLAIN, { utcOffsetMin: 60 })).runs[0].utcOffsetMin, 60)
  })
})

describe('the TCX file', () => {
  const tcx = (options) => () => new Response(makeTcx(options))
  test('pauses are moved to the clock of the file', async () => {
    const run = await only({ seconds: 960, active: 860, events: [[200, 'PAUSE'], [300, 'RESUME']] }, tcx({ start: at(60), seconds: 900, pause: [140, 240] }))
    assert.deepEqual([run.startAt, ...clocks(run)], [at(60), 900, 800, 100, 1])
    assert.deepEqual(run.splits.map((item) => item.pausedSec), [100, 0])
    const early = await only({ seconds: 960, active: 910, events: [[20, 'PAUSE'], [70, 'RESUME']] }, tcx({ start: at(60), seconds: 900 }))
    assert.deepEqual(clocks(early), [900, 890, 10, 1])
    assert.deepEqual(clocks(await only({ seconds: 960, active: 910, events: [[10, 'PAUSE'], [60, 'RESUME']] }, tcx({ start: at(60), seconds: 900 }))), [900, 900, 0, 0])
  })
  test('unknown pauses are looked for in the file', async () => {
    assert.deepEqual(clocks(await only({ active: 800 }, tcx({ seconds: 900, pause: [300, 400] }))), [900, 800, 100, 1])
  })
  test('what the file does not have comes from the exercise', async () => {
    const bare = makeTcx({ seconds: 900 }).replace(/<AltitudeMeters>.*?<\/AltitudeMeters>|<HeartRateBpm>.*?<\/HeartRateBpm>/g, '')
    const run = await only({ metricsSummary: { distanceMillimeters: 3_000_000, averageHeartRateBeatsPerMinute: 149, elevationGainMillimeters: 21_000 } }, () => new Response(bare))
    assert.deepEqual([run.detail, run.avgHr, run.elevationGainM, run.startLat, run.startLon, run.provider], ['samples', 149, 21, 13, 77.6, 'fitbit'])
  })
  test('a damaged or missing file leaves the splits, a lost link or a slow-down does not go unnoticed', async () => {
    for (const answer of [() => new Response('damaged'), () => new Response('', { status: 500 }), () => { throw new Error('down') }]) assert.equal((await only({ splits: thirds }, answer)).detail, 'splits')
    const two = [point({ id: 'new', interval: { startTime: at(5000), endTime: at(5900) } }), point({ id: 'old' })]
    const run = (status, first = 200, headers = {}) => ask(make(serve(two, (call) => {
      const code = /new:/.test(call.path) ? first : status
      return code === 200 ? new Response(makeTcx({ start: at(5000), seconds: 900 })) : new Response('', { status: code, headers })
    })).fitbit, ALL)
    await assert.rejects(run(401), { code: 'reconnect' })
    assert.deepEqual(await run(429).then((r) => [r.runs.map((item) => item.providerRunId), r.partial, r.retryAfterSec]), [['new'], true, null])
    // The wait Fitbit asked for goes with what was read, so nobody calls again before then.
    assert.deepEqual(await run(429, 200, { 'Retry-After': '1200' }).then((r) => [r.runs.length, r.partial, r.retryAfterSec]), [1, true, 1200])
    await assert.rejects(run(429, 429), { code: 'rate_limited' })
  })
  test('it is asked for with the token, by an escaped id', async () => {
    const { fitbit, calls } = make(serve([point({ id: 'a b' })]))
    await ask(fitbit, ALL)
    assert.equal(calls[1].path, '/v4/users/me/dataTypes/exercise/dataPoints/a%20b:exportExerciseTcx')
    assert.deepEqual([calls[1].auth, calls[1].headers.get('accept'), calls[0].headers.get('accept')], ['Bearer google-access', '*/*', 'application/json'])
  })
})

describe('the list', () => {
  test('from the start until now, newest first', async () => {
    const on = (id, iso) => point({ id, interval: { startTime: iso, endTime: new Date(Date.parse(iso) + 900_000).toISOString() } })
    const list = [on('start', SINCE_ISO), on('before', '2026-12-10T09:59:59.999Z'), on('now', NOW_ISO), on('ahead', '2026-12-30T10:00:00.001Z'), on('', '2026-12-20T10:00:00Z'), on('soon', '2026-12-21T10:00:00Z'), null, { name: 'a/b' }]
    assert.deepEqual((await ask(make(serve(list)).fitbit)).runs.map((run) => run.providerRunId), ['now', 'soon', 'start'])
  })
  test('pages end, even when the brand keeps offering more', async () => {
    const { fitbit, calls } = make(() => json({ dataPoints: [], nextPageToken: 'again' }))
    await ask(fitbit)
    assert.equal(calls.length, 40)
  })
  test('a file that does not come in time leaves the run for the next sync', async () => {
    const two = [point({ id: 'new', interval: { startTime: at(5000), endTime: at(5900) } }), point({ id: 'old' })]
    const { fitbit } = make(serve(two, (call) => {
      const answer = new Response('', { status: 404 })
      return /new:/.test(call.path) ? answer : new Promise((resolve) => { setTimeout(() => resolve(answer), 600) })
    }), { now: Date.now })
    const { runs, partial } = await ask(fitbit, ALL, { deadlineAt: Date.now() + 500 })
    assert.deepEqual([runs.map((run) => run.providerRunId), partial], [['new'], true])
  })
  test('a long page is still read', async () => {
    assert.equal((await ask(make(() => json({ dataPoints: [point()], note: 'x'.repeat(6 * 1024 * 1024) })).fitbit)).runs.length, 1)
  })
  test('it stops in time and says there is more', async () => {
    let clock = NOW
    const two = [point({ id: 'new', interval: { startTime: at(5000), endTime: at(5900) } }), point({ id: 'old' })]
    const { fitbit } = make(serve(two, () => {
      clock += 20_000
      return new Response('', { status: 404 })
    }), { now: () => clock })
    const { runs, partial } = await ask(fitbit, ALL, { deadlineAt: NOW + 30_000 })
    assert.deepEqual([runs.map((run) => run.providerRunId), partial], [['new'], true])
  })
})

test('sleep: the main sleep, else the longest, never a nap', async () => {
  const night = (minutesAsleep, metadata, endTime = '2026-12-28T01:00:00Z', endUtcOffset = '19800s') => ({ sleep: { interval: { endTime, endUtcOffset }, summary: { minutesAsleep }, metadata } })
  const read = async (...rows) => (await make(() => json({ dataPoints: rows })).fitbit.fetchSleep({ tokens: TOKENS, sinceIso: SINCE_ISO })).map(({ date, minutes }) => [date, minutes])
  assert.deepEqual(await read(night(300), night(400), night(350)), [['2026-12-28', 400]])
  assert.deepEqual(await read(night(300, { main: true }), night(400, {})), [['2026-12-28', 300]])
  assert.deepEqual(await read(night(400, {}), night(300, { mainSleep: true }), night(320, { mainSleep: true }), night(310, { mainSleep: true })), [['2026-12-28', 320]])
  assert.deepEqual(await read(night(90, { nap: true }), night(0), night('x'), night(400, {}, 'x'), {}), [])
  assert.deepEqual(await read(night(400, {}, '2026-12-27T20:00:00Z'), night(410, {}, '2026-12-29T20:00:00Z', null)), [['2026-12-28', 400], ['2026-12-29', 410]])
})

test('linking, renewing and leaving fail with the right reason', async () => {
  const finish = (token, user) => make((call) => (call.host === 'oauth2.googleapis.com' ? token() : user())).fitbit.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' })
  const good = (scope = ALL) => () => json({ access_token: 'a', scope })
  await assert.rejects(finish(() => json({ error: 'invalid_grant' }, 400)), { code: 'reconnect' })
  await assert.rejects(finish(() => json({ error: 'invalid_client' }, 401)), { code: 'temporary' })
  await assert.rejects(finish(good(), () => json({})), { code: 'temporary' })
  await assert.rejects(finish(good(), () => new Response('?', { status: 403 })), { code: 'denied' })
  await assert.rejects(finish(good('')), { code: 'denied' })
  const account = await finish(good(PLAIN), () => json({ healthUserId: 7 }))
  assert.deepEqual([account.providerUserId, account.displayName, account.meta], ['7', null, { sleep: true, location: false }])

  const refresh = (answer, ms, tokens = {}) => make(answer).fitbit.refresh({ tokens: { ...TOKENS, expiresAt: new Date(NOW + ms).toISOString(), ...tokens } })
  assert.deepEqual([await refresh(() => null, 300_001), (await refresh(good(), 300_000)).accessToken], [null, 'a'])
  await assert.rejects(refresh(good(), 0, { refreshToken: null }), { code: 'reconnect' })

  const revoke = async (status, tokens = TOKENS) => {
    const { fitbit, calls } = make(() => new Response('', { status }))
    await fitbit.revoke({ tokens })
    return calls.map((call) => call.form())
  }
  assert.deepEqual([await revoke(200), await revoke(400, { ...TOKENS, refreshToken: null })], [[{ token: 'google-refresh' }], [{ token: 'google-access' }]])
  await assert.rejects(revoke(500), { code: 'temporary' })
  for (const name of Object.keys(ENV)) await assert.rejects(make(() => null, { env: { ...ENV, [name]: '' } }).fitbit.startAuth({ redirectUri: REDIRECT, state: 's' }), { code: 'denied' })
})
