import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, effort, fakeFetch, instantSleep, json, makeTcx } from './helpers.js'

const SCOPE = 'https://www.googleapis.com/auth/googlehealth'
const ALL = ['activity_and_fitness', 'sleep', 'location'].map((name) => `${SCOPE}.${name}.readonly`).join(' ')
const NO_LOCATION = `${SCOPE}.activity_and_fitness.readonly ${SCOPE}.sleep.readonly`
const ENV = { GOOGLE_HEALTH_CLIENT_ID: 'google-id', GOOGLE_HEALTH_CLIENT_SECRET: 'google-secret' }
const tokens = (scope = ALL) => ({ accessToken: 'google-access', refreshToken: 'google-refresh', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })
const make = (handler) => {
  const fake = fakeFetch(handler)
  return { ...fake, fitbit: createProviders({ fetchImpl: fake.fetchImpl, env: ENV, now: () => NOW, sleep: instantSleep }).getProvider('fitbit') }
}
const START = '2026-12-20T06:00:00Z'
const at = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
const event = (sec, type) => ({ eventTime: at(sec), eventUtcOffset: '19800s', exerciseEventType: type })

/** 4.5 km in 1500 s of running with a 120 s pause at 600 s, as Google describes it. */
const point = (id = '7797422996486764704', extra = {}) => ({
  dataPointName: `users/111/dataTypes/exercise/dataPoints/${id}`,
  exercise: {
    interval: { startTime: START, startUtcOffset: '19800s', endTime: at(1620), endUtcOffset: '19800s' },
    exerciseType: 'RUNNING',
    activeDuration: '1500s',
    metricsSummary: { distanceMillimeters: 4_500_000, averageHeartRateBeatsPerMinute: '149', elevationGainMillimeters: 21_000 },
    exerciseEvents: [event(0, 'START'), event(600, 'PAUSE'), event(720, 'RESUME'), event(1620, 'STOP')],
    splits: [0, 1, 2, 3].map((i) => {
      const clock = (moving) => (moving > 600 ? moving + 120 : moving)
      return {
        startTime: at(clock((i * 1000) / 3)), endTime: at(clock(((i + 1) * 1000) / 3)), activeDuration: `${1000 / 3}s`,
        metricsSummary: { distanceMillimeters: 1_000_000, averageHeartRateBeatsPerMinute: '150' }, splitType: 'DISTANCE',
      }
    }),
    ...extra,
  },
})
const serve = (points, tcx) => (call) => {
  if (call.path.endsWith(':exportExerciseTcx')) return tcx?.(call) ?? new Response('', { status: 404 })
  if (call.path.endsWith('/exercise/dataPoints:reconcile')) return json({ dataPoints: points, nextPageToken: '' })
}
const sync = (fitbit, scope, extra = {}) => fitbit.fetchRuns({ tokens: tokens(scope), meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: new Set(), ...extra })

const connect = (answer, identity = () => json({ name: 'users/me/identity', legacyUserId: 'A1', healthUserId: '111111256096816351' })) =>
  make((call) => (call.host === 'oauth2.googleapis.com' ? json(answer) : call.path === '/v4/users/me/identity' ? identity() : null))

test('connecting asks for offline access with PKCE and reads the account id', async () => {
  const { fitbit, calls } = connect({ access_token: 'google-access', refresh_token: 'google-refresh', expires_in: 3599, scope: ALL })
  const { url, secret } = await fitbit.startAuth({ redirectUri: REDIRECT, state: 'state-1' })
  const query = new URL(url).searchParams
  assert.equal(query.get('access_type'), 'offline')
  assert.equal(query.get('prompt'), 'consent')
  assert.equal(query.get('code_challenge_method'), 'S256')
  assert.equal(query.get('scope'), ALL)
  assert.doesNotMatch(query.get('scope'), /health_metrics|writeonly/)
  const account = await fitbit.finishAuth({ code: 'code-1', redirectUri: REDIRECT, secret })
  assert.equal(account.providerUserId, '111111256096816351')
  assert.deepEqual(account.meta, { sleep: true, location: true })
  assert.equal(calls[0].form().code_verifier, secret)
  assert.equal(calls[1].auth, 'Bearer google-access')
})

test('some permissions left out is fine, activities left out is not', async () => {
  const given = (scope) => connect({ access_token: 'a', refresh_token: 'r', expires_in: 3599, scope }).fitbit.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' })
  assert.deepEqual((await given(`${SCOPE}.activity_and_fitness.readonly`)).meta, { sleep: false, location: false })
  await assert.rejects(given(`${SCOPE}.sleep.readonly`), { code: 'denied' })
})

test('an unlinked Google account is explained', async () => {
  const { fitbit } = connect({ access_token: 'a', expires_in: 3599, scope: ALL }, () => json({
    error: { code: 400, status: 'FAILED_PRECONDITION', details: [{ reason: 'ACCOUNT_NOT_LINKED' }] },
  }, 400))
  await assert.rejects(fitbit.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' }), (error) => error.code === 'denied' && /Google account/.test(error.message))
})

test('the TCX track is joined with the explicit pauses', async () => {
  const { fitbit, calls } = make(serve([point()], () => new Response(makeTcx({ seconds: 1620, pause: [600, 720] }))))
  const { runs, partial } = await sync(fitbit)
  assert.equal(partial, false)
  const [run] = runs
  assert.equal(run.detail, 'samples')
  assert.equal(run.pausedSec, 120)
  assert.equal(run.pauseCount, 1)
  assert.equal(run.timerSec, 1500)
  assert.equal(run.utcOffsetMin, 330)
  assert.equal(run.startLat, 13)
  assert.equal(run.providerRunId, '7797422996486764704')
  assert.equal(calls[1].query.get('alt'), 'media')
  assert.ok(calls.every((call) => call.host === 'health.googleapis.com'))
})

test('without the location permission the splits are used and no TCX is asked for', async () => {
  const { fitbit, calls } = make(serve([point()]))
  const [run] = (await sync(fitbit, NO_LOCATION)).runs
  assert.equal(calls.length, 1)
  assert.equal(run.detail, 'splits')
  assert.equal(run.distanceM, 4500)
  assert.equal(run.elapsedSec, 1620)
  assert.equal(run.timerSec, 1500)
  assert.equal(run.pausedSec, 120)
  assert.equal(run.avgHr, 149)
  assert.equal(run.elevationGainM, 21)
  assert.deepEqual(run.splits.map(({ km, sec, pausedSec }) => [km, sec, pausedSec]), [[1, 333, 0], [2, 333, 120], [3, 333, 0], [4, 333, 0]])
  assert.ok(Math.abs(effort(run, 1000).nonstopSec - 333) <= 1)
})

test('a refused TCX falls back to splits, and mile splits are not passed off as kilometres', async () => {
  const miles = point('m', { splits: [{ startTime: START, endTime: at(536), activeDuration: '536s', metricsSummary: { distanceMillimeters: 1_609_344 } }] })
  const { fitbit } = make(serve([point('k'), miles], () => new Response('', { status: 403 })))
  const { runs } = await sync(fitbit)
  assert.deepEqual(runs.map((run) => [run.providerRunId, run.detail, run.splits.length]), [['k', 'splits', 4], ['m', 'splits', 0]])
})

test('a pause we cannot place gives no best efforts', async () => {
  const { fitbit } = make(serve([point('x', { exerciseEvents: [] })]))
  const [run] = (await sync(fitbit, NO_LOCATION)).runs
  assert.equal(run.pausedSec, 120)
  assert.equal(run.pauseCount, null)
  assert.equal(run.timerSec, 1500)
  assert.deepEqual(run.efforts, [])
})

test('with no splits only the totals are kept, and unknown pauses stay unknown', async () => {
  const { fitbit } = make(serve([point('x', { splits: undefined, exerciseEvents: undefined, activeDuration: undefined, exerciseType: 'TREADMILL' })]))
  const [run] = (await sync(fitbit, NO_LOCATION)).runs
  assert.equal(run.detail, 'summary')
  assert.equal(run.sport, 'treadmill')
  assert.equal(run.pausedSec, null)
  assert.equal(run.timerSec, 1620)
})

test('every page is read, and other sports, old runs and known runs are left out', async () => {
  const old = point('old')
  old.exercise.interval.startTime = '2026-12-10T09:00:00Z'
  const { fitbit, calls } = make((call) => (call.query.get('pageToken')
    ? json({ dataPoints: [point('b', { exerciseType: 'TRAIL_RUN' }), old] })
    : json({ dataPoints: [point('a'), point('ride', { exerciseType: 'BIKING' }), point('known')], nextPageToken: 'next page' })))
  const { runs } = await sync(fitbit, NO_LOCATION, { knownIds: ['known'] })
  assert.deepEqual(runs.map((run) => [run.providerRunId, run.sport]), [['a', 'run'], ['b', 'trail']])
  assert.equal(calls[0].query.get('pageSize'), '25')
  assert.equal(calls[0].query.get('filter'), 'exercise.interval.civil_start_time >= "2026-12-09T10:00:00"')
  assert.equal(calls[1].query.get('pageToken'), 'next page')
  // `list` answers with the same run once per source. Google's guides say to read the reconciled stream.
  assert.ok(calls.every((call) => call.path === '/v4/users/me/dataTypes/exercise/dataPoints:reconcile'))
})

test('sleep takes the main sleep of each wake-up date', async () => {
  const night = (end, minutesAsleep, metadata = {}) => ({ sleep: { interval: { startTime: end, endTime: end, endUtcOffset: '19800s' }, summary: { minutesAsleep }, metadata } })
  const { fitbit, calls } = make(() => json({ dataPoints: [
    night('2026-12-27T21:00:00Z', '407', { main: true }), night('2026-12-28T10:00:00Z', '500', {}), night('2026-12-29T09:00:00Z', '40', { nap: true }), night('2026-12-29T01:00:00Z', '390', { mainSleep: true }),
  ] }))
  const ask = (scope) => fitbit.fetchSleep({ tokens: tokens(scope), meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO })
  assert.deepEqual(await ask(ALL), [{ date: '2026-12-28', minutes: 407 }, { date: '2026-12-29', minutes: 390 }])
  assert.equal(calls[0].path, '/v4/users/me/dataTypes/sleep/dataPoints:reconcile')
  assert.equal(calls[0].query.get('filter'), 'sleep.interval.civil_end_time >= "2026-12-10"')
  assert.deepEqual(await ask(`${SCOPE}.activity_and_fitness.readonly`), [])
  assert.equal(calls.length, 1)
})

test('refresh keeps the old refresh token and is never repeated', async () => {
  let answer = json({ access_token: 'new-access', expires_in: 3599, scope: ALL })
  const { fitbit, calls } = make(() => answer)
  assert.equal(await fitbit.refresh({ tokens: tokens(), meta: {} }), null)
  const old = { ...tokens(), expiresAt: new Date(NOW + 60_000).toISOString() }
  const renewed = await fitbit.refresh({ tokens: old, meta: {} })
  assert.deepEqual([renewed.accessToken, renewed.refreshToken], ['new-access', 'google-refresh'])
  answer = new Response('', { status: 500 })
  await assert.rejects(fitbit.refresh({ tokens: old, meta: {} }), { code: 'temporary' })
  assert.equal(calls.length, 2)
  answer = json({ error: 'invalid_grant' }, 400)
  await assert.rejects(fitbit.refresh({ tokens: old, meta: {} }), { code: 'reconnect' })
})

test('failures map to our codes and a missing permission asks for a new link', async () => {
  const missing = { error: { code: 403, details: [{ reason: 'MISSING_OAUTH_SCOPE' }] } }
  for (const [reply, code, count] of [
    [() => json({}, 429), 'rate_limited', 2], [() => json({}, 503), 'temporary', 2], [() => json({}, 401), 'reconnect', 1], [() => json(missing, 403), 'reconnect', 1],
  ]) {
    const { fitbit, calls } = make(reply)
    await assert.rejects(sync(fitbit), { code })
    assert.equal(calls.length, count)
  }
})

test('a slow-down part way keeps the runs already read, with the wait Google asked for', async () => {
  let files = 0
  const points = [1, 2, 3].map((n) => point(String(n)))
  const { fitbit } = make(serve(points, () => ((files += 1) === 1
    ? new Response(makeTcx({ seconds: 1620, pause: [600, 720] }))
    : new Response('', { status: 429, headers: { 'Retry-After': '1200' } }))))
  const { runs, partial, retryAfterSec } = await sync(fitbit)
  assert.equal(runs.length, 1)
  assert.equal(partial, true)
  assert.equal(retryAfterSec, 1200) // before, the wait was dropped
  assert.equal(files, 2)
})

test('disconnecting revokes at Google', async () => {
  const { fitbit, calls } = make(() => json({}, 400))
  await fitbit.revoke({ tokens: tokens(), meta: {} })
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/revoke')
  assert.deepEqual(calls[0].form(), { token: 'google-refresh' })
})

test('a rejected client secret is our problem and does not cut the link', async () => {
  const old = { ...tokens(), expiresAt: new Date(NOW + 60_000).toISOString() }
  const refresh = (error, status) => make(() => json({ error }, status)).fitbit.refresh({ tokens: old, meta: {} })
  await assert.rejects(refresh('invalid_client', 401), { code: 'temporary' })
  await assert.rejects(refresh('unauthorized_client', 400), { code: 'temporary' })
  await assert.rejects(refresh('invalid_grant', 400), { code: 'reconnect' })
})

test('the run id is read from either endpoint shape and is the one the TCX export wants', async () => {
  const { fitbit, calls } = make(serve([point('9'), { ...point('8'), dataPointName: undefined, name: 'users/111/dataTypes/exercise/dataPoints/8' }]))
  const { runs } = await sync(fitbit)
  assert.deepEqual(runs.map((run) => run.providerRunId).sort(), ['8', '9'])
  assert.deepEqual(calls.slice(1).map((call) => call.path.split('/').at(-1)).sort(), ['8:exportExerciseTcx', '9:exportExerciseTcx'])
})
