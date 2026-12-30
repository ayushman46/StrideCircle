import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ProviderError, createProviders, getProvider, listProviders } from '../../server/providers/index.js'
import { createHttp } from '../../server/providers/http.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, effort, fakeFetch, instantSleep, json } from './helpers.js'

const ENV = { GARMIN_CLIENT_ID: 'garmin-id', GARMIN_CLIENT_SECRET: 'garmin-secret' }
const TOKENS = { accessToken: 'garmin-access', refreshToken: 'garmin-refresh', expiresAt: new Date(NOW + 86_400_000).toISOString(), scope: null }
const make = (handler, env = ENV) => {
  const fake = fakeFetch(handler)
  return { ...fake, garmin: createProviders({ fetchImpl: fake.fetchImpl, env, now: () => NOW, sleep: instantSleep }).getProvider('garmin') }
}
const START = Date.parse('2026-12-20T06:00:00Z') / 1000
const summary = (extra = {}) => ({
  activityType: 'RUNNING', activityName: 'Bengaluru Running', startTimeInSeconds: START, startTimeOffsetInSeconds: 19800, durationInSeconds: 1500,
  distanceInMeters: 4500, averageHeartRateInBeatsPerMinute: 149, startingLatitudeInDegree: 12.9716, startingLongitudeInDegree: 77.5946, ...extra,
})
const samples = () => Array.from({ length: 1501 }, (_, sec) => {
  const clock = sec > 600 ? sec + 457 : sec
  return {
    startTimeInSeconds: START + clock, clockDurationInSeconds: clock, timerDurationInSeconds: sec, movingDurationInSeconds: sec,
    totalDistanceInMeters: sec * 3, elevationInMeters: 900, heartRate: 150, latitudeInDegree: 12.9716, longitudeInDegree: 77.5946,
  }
})

test('connecting uses PKCE and reads the Garmin user id', async () => {
  const { garmin, calls } = make((call) => (call.host === 'diauth.garmin.com'
    ? json({ access_token: 'garmin-access', refresh_token: 'garmin-refresh', expires_in: 86400 })
    : json({ userId: 'user-1' })))
  const { url, secret } = await garmin.startAuth({ redirectUri: REDIRECT, state: 'state-1' })
  assert.ok(url.startsWith('https://connect.garmin.com/oauth2Confirm?'))
  assert.equal(new URL(url).searchParams.get('code_challenge_method'), 'S256')
  const account = await garmin.finishAuth({ code: 'code-1', redirectUri: REDIRECT, secret })
  assert.equal(account.providerUserId, 'user-1')
  assert.equal(calls[0].form().code_verifier, secret)
  assert.equal(calls[1].url, 'https://apis.garmin.com/wellness-api/rest/user/id')
})

test('details become a full run with its pause, and win over the plain summary', () => {
  const { garmin } = make(() => null)
  const { runs } = garmin.parseWebhook({
    activityDetails: [{ userId: 'user-1', summaryId: '99-detail', activityId: 99, summary: summary(), samples: samples() }],
    activities: [{ userId: 'user-1', summaryId: '99', activityId: 99, ...summary() }, { userId: 'user-2', summaryId: '55', ...summary({ activityType: 'TREADMILL_RUNNING' }) }],
  })
  assert.equal(runs.length, 2)
  const { providerUserId, run } = runs.find((item) => item.providerUserId === 'user-1')
  assert.equal(providerUserId, 'user-1')
  assert.equal(run.providerRunId, '99')
  assert.equal(run.detail, 'samples')
  assert.equal(run.pausedSec, 457)
  assert.equal(run.pauseCount, 1)
  assert.equal(run.timerSec, 1500)
  assert.equal(run.utcOffsetMin, 330)
  assert.ok(effort(run, 1000).nonstopSec > 0)
  assert.doesNotMatch(JSON.stringify(run), /Bengaluru|12\.97|77\.59/)
  const plain = runs.find((item) => item.providerUserId === 'user-2').run
  assert.equal(plain.detail, 'summary')
  assert.equal(plain.sport, 'treadmill')
  assert.equal(plain.pausedSec, null)
})

test('sleep, disconnects and lost permissions are read', () => {
  const { garmin } = make(() => null)
  const result = garmin.parseWebhook({
    sleeps: [
      { userId: 'user-1', calendarDate: '2026-12-20', durationInSeconds: 26000, deepSleepDurationInSeconds: 6000, lightSleepDurationInSeconds: 14000, remSleepInSeconds: 4000, awakeDurationInSeconds: 2000 },
      { userId: 'user-1', calendarDate: '2026-12-21', durationInSeconds: 24000, awakeDurationInSeconds: 1200 },
      { userId: 'user-1', calendarDate: 'soon' },
    ],
    deregistrations: [{ userId: 'user-3' }],
    userPermissionsChange: [{ userId: 'user-4', permissions: ['HEALTH_EXPORT'] }, { userId: 'user-5', permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'] }],
  })
  assert.deepEqual(result.sleep, [{ providerUserId: 'user-1', date: '2026-12-20', minutes: 400 }, { providerUserId: 'user-1', date: '2026-12-21', minutes: 380 }])
  assert.deepEqual(result.disconnected, ['user-3', 'user-4'])
})

test('a push we cannot read adds nothing and does not fail', () => {
  const { garmin } = make(() => null)
  const nothing = { runs: [], sleep: [], disconnected: [] }
  for (const body of [null, undefined, 'text', [], {}, { activities: 'x', sleeps: [null], deregistrations: [{}] }, {
    activities: [{ userId: 'u', callbackURL: 'https://apis.garmin.com/x' }, { userId: 'u', activityId: 1, ...summary({ activityType: 'CYCLING' }) }],
    activityDetails: [{ userId: 'u', activityId: 2, summary: null, samples: [null, 5, { heartRate: 'x' }] }],
  }]) assert.deepEqual(garmin.parseWebhook(body), nothing)
})

test('Garmin is push only: nothing is fetched, and disconnecting tells Garmin', async () => {
  const { garmin, calls } = make(() => new Response(null, { status: 204 }))
  assert.equal(garmin.pushOnly, true)
  assert.deepEqual(await garmin.fetchRuns({ tokens: TOKENS, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: new Set() }), { runs: [], partial: false })
  assert.deepEqual(await garmin.fetchSleep({ tokens: TOKENS, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO }), [])
  assert.equal(calls.length, 0)
  await garmin.revoke({ tokens: TOKENS, meta: {} })
  assert.equal(`${calls[0].method} ${calls[0].url}`, 'DELETE https://apis.garmin.com/wellness-api/rest/user/registration')
})

test('Garmin tokens rotate', async () => {
  const { garmin } = make(() => json({ access_token: 'a2', refresh_token: 'r2', expires_in: 86400 }))
  assert.equal(await garmin.refresh({ tokens: TOKENS, meta: {} }), null)
  const renewed = await garmin.refresh({ tokens: { ...TOKENS, expiresAt: NOW_ISO }, meta: {} })
  assert.deepEqual([renewed.accessToken, renewed.refreshToken], ['a2', 'r2'])
})

test('the brand list follows the keys that are set', () => {
  const status = (env) => Object.fromEntries(listProviders(env).map((item) => [item.id, item.status]))
  const later = { suunto: 'later', amazfit: 'later', apple: 'later' }
  assert.deepEqual(status({}), { coros: 'ready', polar: 'needs_setup', fitbit: 'needs_setup', garmin: 'awaiting_approval', ...later })
  assert.deepEqual(status({ ...ENV, POLAR_CLIENT_ID: 'a', POLAR_CLIENT_SECRET: 'b', GOOGLE_HEALTH_CLIENT_ID: 'c', GOOGLE_HEALTH_CLIENT_SECRET: 'd' }),
    { coros: 'ready', polar: 'ready', fitbit: 'ready', garmin: 'ready', ...later })
  assert.ok(listProviders({}).every((item) => item.note && item.note.length < 80 && typeof item.sendsHistory === 'boolean'))
})

test('every provider has the whole interface, and unknown brands are null', async () => {
  for (const id of ['coros', 'polar', 'fitbit', 'garmin']) {
    const provider = getProvider(id)
    assert.equal(provider.id, id)
    for (const name of ['startAuth', 'finishAuth', 'refresh', 'fetchRuns', 'fetchSleep', 'revoke', 'parseWebhook']) assert.equal(typeof provider[name], 'function')
    assert.deepEqual(Object.keys(provider.parseWebhook({})), ['runs', 'sleep', 'disconnected'])
  }
  assert.equal(getProvider('coros').minSyncIntervalSec, 3600)
  for (const id of ['suunto', 'nope', '__proto__', undefined]) assert.equal(getProvider(id), null)
  const { getProvider: bare } = createProviders({ env: {}, fetchImpl: async () => assert.fail('no request expected') })
  for (const id of ['polar', 'fitbit', 'garmin']) await assert.rejects(bare(id).startAuth({ redirectUri: REDIRECT, state: 's' }), { code: 'denied' })
})

test('slow, huge and unreachable brands end as a temporary error', async () => {
  const slow = createHttp({ fetchImpl: () => new Promise(() => {}), timeoutMs: 20 })
  await assert.rejects(slow.request('https://example.org/'), (error) => error instanceof ProviderError && error.code === 'temporary')
  const huge = createHttp({ fetchImpl: async () => new Response('x'.repeat(5000)) })
  await assert.rejects(huge.request('https://example.org/', { maxBytes: 1000 }), { code: 'temporary' })
  const down = createHttp({ fetchImpl: async () => { throw new TypeError('connect ECONNREFUSED token=abc') } })
  await assert.rejects(down.request('https://example.org/'), (error) => error.code === 'temporary' && !/abc/.test(error.message))
})

test('clocks that round differently do not add up to a pause', () => {
  const samples = Array.from({ length: 1201 }, (_, i) => {
    const hidden = i > 600 ? 60 : 0
    return { clockDurationInSeconds: i + hidden, timerDurationInSeconds: i - (i % 2), totalDistanceInMeters: i * 3 }
  })
  const summary = { activityType: 'RUNNING', startTimeInSeconds: 1_790_000_000, distanceInMeters: 3600, durationInSeconds: 1200 }
  const { runs: [{ run }] } = createProviders({ env: {} }).getProvider('garmin')
    .parseWebhook({ activityDetails: [{ userId: 'u1', activityId: 5, summary, samples }] })
  assert.ok(run.pausedSec >= 60 && run.pausedSec <= 62, `paused ${run.pausedSec}`)
})

test('activities left unticked at Garmin is refused at once, and the half-made link is undone', async () => {
  const connect = async (permissions, status = 200) => {
    const { garmin, calls } = make((call) => {
      if (call.host === 'diauth.garmin.com') return json({ access_token: 'garmin-access', refresh_token: 'garmin-refresh', expires_in: 86400 })
      if (call.path.endsWith('/user/id')) return json({ userId: 'user-1' })
      if (call.path.endsWith('/user/permissions')) return new Response(permissions, { status })
      return new Response(null, { status: 204 })
    })
    const code = await garmin.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' }).then(() => 'ok', (error) => error.code)
    return [code, calls.some((call) => call.method === 'DELETE' && call.path === '/wellness-api/rest/user/registration')]
  }
  for (const refused of ['["HEALTH_EXPORT"]', '{"permissions":["HEALTH_EXPORT","WORKOUT_IMPORT"]}', '{["HEALTH_EXPORT",\n "MCT_EXPORT"]}', '[]', '{"ACTIVITY_EXPORT":false}']) {
    assert.deepEqual(await connect(refused), ['denied', true], refused)
  }
  // The last form is how Garmin's guide prints the reply. An answer we cannot read never blocks a sign-in.
  for (const fine of ['["ACTIVITY_EXPORT"]', '{"permissions":["ACTIVITY_EXPORT"]}', '{["ACTIVITY_EXPORT",\n "HEALTH_EXPORT"]}', '', 'oops', '{"status":"ok"}', 'null']) {
    assert.deepEqual(await connect(fine), ['ok', false], fine)
  }
  assert.deepEqual(await connect('', 500), ['ok', false])
})

test('a run corrected at Garmin Connect replaces the summary from the same push', () => {
  const { garmin } = make(() => null)
  const { runs } = garmin.parseWebhook({
    activities: [{ userId: 'u', summaryId: '7', activityId: 7, ...summary() }],
    manuallyUpdatedActivities: [{ userId: 'u', summaryId: '7', activityId: 7, manual: true, ...summary({ distanceInMeters: 5000 }) }],
  })
  assert.deepEqual(runs.map(({ run }) => [run.providerRunId, run.distanceM]), [['7', 5000]])
})

test('one night per date: a better version replaces, a second sleep must be longer', () => {
  const { garmin } = make(() => null)
  const night = (summaryId, minutes, extra = {}) => ({ userId: 'u', summaryId, calendarDate: '2026-12-20', durationInSeconds: minutes * 60, ...extra })
  const read = (...sleeps) => garmin.parseWebhook({ sleeps }).sleep.map((item) => item.minutes)
  assert.deepEqual(read(night('a', 420), night('a', 400)), [400], 'the final version of the same night')
  assert.deepEqual(read(night('a', 420), night('nap', 40)), [420])
  assert.deepEqual(read(night('nap', 40), night('a', 420)), [420])
  assert.deepEqual(read(night('a', 420, { deepSleepDurationInSeconds: 6000, lightSleepDurationInSeconds: 14_000, remSleepDurationInSeconds: 4000 })), [400])
})

test('of several permission changes only the last counts, in every shape Garmin might use', () => {
  const { garmin } = make(() => null)
  const gone = (...userPermissionsChange) => garmin.parseWebhook({ userPermissionsChange }).disconnected
  assert.deepEqual(gone({ userId: 'u', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: 20 }, { userId: 'u', permissions: [], changeTimeInSeconds: 10 }), [])
  assert.deepEqual(gone({ userId: 'u', permissions: [], changeTimeInSeconds: 20 }, { userId: 'u', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: 10 }), ['u'])
  assert.deepEqual(gone({ userId: 'u', permissions: { ACTIVITY_EXPORT: false } }, { userId: 'v', permissions: { HEALTH_EXPORT: false } }, { userId: 'w' }), ['u'])
})
