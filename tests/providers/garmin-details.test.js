import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseGarminWebhook } from '../../server/providers/garmin.js'
import { createProviders, listProviders } from '../../server/providers/index.js'
import { NOW, REDIRECT, fakeFetch, instantSleep, json } from './helpers.js'

const ENV = { GARMIN_CLIENT_ID: 'garmin-id', GARMIN_CLIENT_SECRET: 'garmin-secret' }
const TOKENS = { accessToken: 'garmin-access', refreshToken: 'garmin-refresh', expiresAt: null, scope: null }
const make = (handler, env = ENV) => {
  const fake = fakeFetch(handler)
  return { ...fake, garmin: createProviders({ fetchImpl: fake.fetchImpl, env, now: () => NOW, sleep: instantSleep }).getProvider('garmin') }
}
const START = Date.parse('2026-12-20T06:00:00Z') / 1000
const summary = (extra = {}) => ({ activityType: 'RUNNING', startTimeInSeconds: START, durationInSeconds: 1500, distanceInMeters: 4500, ...extra })
const activity = (extra = {}) => ({ userId: 'user-1', activityId: 1, ...summary(), ...extra })
const read = (...activities) => parseGarminWebhook({ activities }).runs
const detail = (samples, extra = {}) => parseGarminWebhook({ activityDetails: [{ userId: 'user-1', activityId: 1, summary: summary(extra), samples }] }).runs[0]?.run
/** Samples as [clock, timer, metres, more]. */
const rows = (...list) => list.map(([clock, timer, metres, more]) => ({ clockDurationInSeconds: clock, timerDurationInSeconds: timer, totalDistanceInMeters: metres, ...more }))

describe('activities pushed by Garmin', () => {
  test('every running type has its kind, and nothing else is a run', () => {
    const types = { RUNNING: 'run', STREET_RUNNING: 'run', TRACK_RUNNING: 'run', ULTRA_RUN: 'run', OBSTACLE_RUN: 'run', TRAIL_RUNNING: 'trail', TREADMILL_RUNNING: 'treadmill', INDOOR_RUNNING: 'treadmill', VIRTUAL_RUN: 'treadmill' }
    for (const [activityType, sport] of Object.entries(types)) assert.equal(read(activity({ activityType }))[0].run.sport, sport)
    for (const activityType of ['WALKING', 'CYCLING', undefined]) assert.deepEqual(read(activity({ activityType })), [])
  })

  test('a run needs its owner, an id and a start', () => {
    for (const lost of ['userId', 'activityId', 'startTimeInSeconds']) assert.deepEqual(read(activity({ [lost]: undefined })), [], lost)
    const inside = parseGarminWebhook({ activityDetails: [{ summary: { ...summary(), userId: 5, activityId: 9 } }] }).runs[0]
    assert.deepEqual([inside.providerUserId, inside.run.providerRunId], ['5', '9'])
  })

  test('without an activity id the summary and the details still become one run', () => {
    const { runs } = parseGarminWebhook({ activities: [activity({ activityId: undefined, summaryId: 'x-1' })], activityDetails: [{ userId: 'user-1', summaryId: 'x-1-detail', summary: summary() }] })
    assert.deepEqual(runs.map(({ run }) => run.providerRunId), ['x-1'])
  })

  test('the numbers of the summary are kept', () => {
    const [{ run }] = read(activity({
      startTimeOffsetInSeconds: -12_600, averageHeartRateInBeatsPerMinute: 149, maxHeartRateInBeatsPerMinute: 180, totalElevationGainInMeters: 44.6, startingLatitudeInDegree: 12.97, startingLongitudeInDegree: 77.59,
    }))
    assert.deepEqual([run.startAt, run.utcOffsetMin, run.distanceM, run.elapsedSec, run.timerSec, run.avgHr, run.maxHr, run.elevationGainM, run.startLat, run.startLon],
      ['2026-12-20T06:00:00.000Z', -210, 4500, 1500, 1500, 149, 180, 45, 13, 77.6])
    assert.equal(read(activity({ startingLatitudeInDegree: 13, startingLongitudeInDegree: 77.6 }))[0].run.utcOffsetMin, 300, 'the place tells the rough local time')
  })

  test('the same run of two people is two runs, and one bad item does not lose the rest', () => {
    assert.equal(read(activity(), activity({ userId: 'user-2' })).length, 2)
    assert.equal(read(activity({ startTimeInSeconds: 1e20 }), activity({ activityId: 2 })).length, 1)
  })

  test('poorer details do not replace better ones', () => {
    const full = { userId: 'user-1', activityId: 1, summary: summary(), samples: rows([0, 0, 0], [600, 600, 1800]) }
    const bare = { userId: 'user-1', activityId: 1, summary: summary({ distanceInMeters: 9 }) }
    for (const activityDetails of [[full, bare], [bare, full]]) assert.equal(parseGarminWebhook({ activityDetails }).runs[0].run.distanceM, 1800)
    const again = parseGarminWebhook({ activityDetails: [full, { ...full, samples: rows([0, 0, 0], [600, 600, 2000]) }] }).runs
    assert.deepEqual(again.map(({ run }) => run.distanceM), [2000])
  })
})

describe('the clocks of Garmin', () => {
  const pauses = (...list) => {
    const run = detail(rows(...list))
    return [run.pausedSec, run.pauseCount, run.timerSec]
  }
  test('a pause is where the wall clock moved on and the timer did not', () => {
    assert.deepEqual(pauses([0, 0, 0], [100, 100, 300], [160, 100, 300], [260, 200, 600], [300, 200, 600], [400, 300, 900]), [100, 2, 300])
    assert.deepEqual(pauses([0, 0, 0], [100, 99, 300], [200, 199, 600]), [1, 1, 199])
    assert.deepEqual(pauses([0, 0, 0], [100, 99.5, 300]), [0, 0, 100])
  })
  test('order does not matter, and a time can stand in for the clock', () => {
    assert.deepEqual(pauses([160, 100, 300], [0, 0, 0], [100, 100, 300]), [60, 1, 100])
    const run = detail([0, 100, 200].map((sec) => ({ startTimeInSeconds: START + sec, totalDistanceInMeters: sec * 3 })))
    assert.deepEqual([run.elapsedSec, run.distanceM], [200, 600])
    assert.equal(detail([{ startTimeInSeconds: START - 5, totalDistanceInMeters: 0 }, ...rows([0, 0, 0], [100, 100, 300])]).elapsedSec, 100)
  })
  test('a clock that is missing or runs backwards says nothing about pauses', () => {
    // Then a stop is looked for in the distance: 60 seconds of standing.
    const still = [[0, 0, 0], [100, 100, 300], [160, 160, 300], [260, 260, 600]]
    assert.deepEqual(pauses(...still), [0, 0, 260])
    assert.deepEqual(pauses(...still.map(([clock, timer, metres], i) => [clock, i === 1 ? null : timer, metres])), [60, 1, 200])
    assert.deepEqual(pauses(...still.map(([clock, timer, metres], i) => [clock, i === 3 ? 262 : timer, metres])), [60, 1, 200])
    assert.deepEqual(pauses(...still.map(([clock, timer, metres], i) => [clock, i === 3 ? 261 : timer, metres])), [0, 0, 260])
  })
  test('heart rate, height and the first known place are read from the samples', () => {
    const run = detail(rows([0, 0, 0, { heartRate: 100, elevationInMeters: 10 }], [30, 30, 90, { heartRate: 140, elevationInMeters: 40, latitudeInDegree: 12.97, longitudeInDegree: 77.59 }], [60, 60, 180, { latitudeInDegree: 50, longitudeInDegree: 5 }]))
    assert.deepEqual([run.avgHr, run.maxHr, run.elevationGainM, run.startLat, run.startLon], [120, 140, 30, 13, 77.6])
  })
})

test('sleep is the sum of its stages, or the night without the time awake', () => {
  const minutes = (extra) => parseGarminWebhook({ sleeps: [{ userId: 7, calendarDate: '2026-12-20', ...extra }] }).sleep.map((night) => night.minutes)
  assert.deepEqual(minutes({ deepSleepDurationInSeconds: 600, lightSleepDurationInSeconds: 1200, remSleepInSeconds: 1830, durationInSeconds: 9000 }), [61])
  assert.deepEqual([minutes({ durationInSeconds: 6000 }), minutes({ durationInSeconds: 6000, awakeDurationInSeconds: 600 })], [[100], [90]])
  assert.deepEqual([minutes({}), minutes({ durationInSeconds: 600, awakeDurationInSeconds: 600 }), minutes({ durationInSeconds: 6000, calendarDate: '2026-12-20T00' }), minutes({ durationInSeconds: 6000, userId: null })], [[], [], [], []])
})

test('each person who left is named once, whatever shape the message has', () => {
  const { disconnected } = parseGarminWebhook({ deregistrations: [{ userId: 3 }, { userId: '3' }], userPermissionsChange: { userId: 4, permissions: [] } })
  assert.deepEqual(disconnected, ['3', '4'])
  assert.deepEqual(parseGarminWebhook({ userPermissionsChange: [{ userId: 5 }, null] }).disconnected, [])
})

test('linking, renewing and leaving fail with the right reason', async () => {
  const finish = (token, user) => make((call) => (call.host === 'diauth.garmin.com' ? token() : user())).garmin.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' })
  const good = () => json({ access_token: 'a' })
  await assert.rejects(finish(() => json({ error: 'invalid_grant' }, 400)), { code: 'reconnect' })
  await assert.rejects(finish(() => json({ error: 'invalid_client' }, 401)), { code: 'temporary' })
  await assert.rejects(finish(good, () => new Response('', { status: 403 })), { code: 'denied' })
  await assert.rejects(finish(good, () => json({})), { code: 'temporary' })
  assert.equal((await finish(good, () => json({ userId: 12 }))).providerUserId, '12')

  const refresh = (answer, ms, tokens = {}) => make(answer).garmin.refresh({ tokens: { ...TOKENS, expiresAt: new Date(NOW + ms).toISOString(), ...tokens } })
  assert.deepEqual([await refresh(() => null, 600_001), (await refresh(good, 600_000)).refreshToken], [null, 'garmin-refresh'])
  await assert.rejects(refresh(good, 0, { refreshToken: null }), { code: 'reconnect' })
  await assert.rejects(refresh(() => json({ error: 'invalid_grant' }, 400), 0), { code: 'reconnect' })
  await assert.rejects(refresh(() => json({ error: 'invalid_client' }, 401), 0), { code: 'temporary' })

  for (const status of [204, 401, 404]) {
    const { garmin, calls } = make(() => new Response(null, { status }))
    await garmin.revoke({ tokens: TOKENS })
    assert.equal(calls[0].auth, 'Bearer garmin-access')
  }
  for (const status of [400, 403, 500]) await assert.rejects(make(() => new Response('', { status })).garmin.revoke({ tokens: TOKENS }))
  for (const name of Object.keys(ENV)) await assert.rejects(make(() => null, { ...ENV, [name]: '' }).garmin.startAuth({ redirectUri: REDIRECT, state: 's' }), { code: 'denied' })
})

test('a brand is ready only with both of its keys', () => {
  const pairs = { polar: ['POLAR_CLIENT_ID', 'POLAR_CLIENT_SECRET'], fitbit: ['GOOGLE_HEALTH_CLIENT_ID', 'GOOGLE_HEALTH_CLIENT_SECRET'], garmin: ['GARMIN_CLIENT_ID', 'GARMIN_CLIENT_SECRET'] }
  for (const [id, names] of Object.entries(pairs)) {
    const brand = (...set) => listProviders(Object.fromEntries(set.map((name) => [name, 'x']))).find((item) => item.id === id)
    for (const name of names) assert.notEqual(brand(name).status, 'ready', name)
    assert.equal(brand(...names).status, 'ready')
    assert.notEqual(brand(...names).note, brand().note)
  }
  const history = Object.fromEntries(listProviders({}).map((item) => [item.id, item.sendsHistory]))
  assert.deepEqual(history, { coros: true, polar: false, fitbit: true, garmin: false, suunto: false, amazfit: false, apple: false })
  for (const id of ['coros', 'polar', 'fitbit', 'garmin']) assert.equal(createProviders({ env: {} }).getProvider(id).sendsHistory, history[id])
})
