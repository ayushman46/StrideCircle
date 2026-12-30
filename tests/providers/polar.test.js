import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { isoDurationSec } from '../../server/providers/polar.js'
import { NOW, NOW_ISO, REDIRECT, SINCE_ISO, effort, fakeFetch, instantSleep, json, makeFit, makeTcx } from './helpers.js'

const ENV = { POLAR_CLIENT_ID: 'polar-id', POLAR_CLIENT_SECRET: 'polar-secret' }
const TOKENS = { accessToken: 'polar-access', refreshToken: null, expiresAt: null, scope: null }
const make = (handler, env = ENV) => {
  const fake = fakeFetch(handler)
  return { ...fake, polar: createProviders({ fetchImpl: fake.fetchImpl, env, now: () => NOW, sleep: instantSleep }).getProvider('polar') }
}
const exercise = (extra = {}) => ({
  id: '2AC312F', start_time: '2026-12-20T11:30:00', start_time_utc_offset: 330, duration: 'PT25M', distance: 4500,
  heart_rate: { average: 148, maximum: 171 }, sport: 'RUNNING', detailed_sport_info: 'RUNNING', ...extra,
})
const sync = (polar, extra = {}) => polar.fetchRuns({ tokens: TOKENS, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: new Set(), ...extra })
/** Serves a list, and files by kind: { fit: () => Response, tcx: () => Response }. */
const serve = (exercises, files = {}) => (call) => {
  if (call.path === '/v3/exercises') return json(exercises)
  const kind = call.path.split('/').at(-1)
  return files[kind]?.(call) ?? new Response('', { status: 404 })
}

test('connecting exchanges the code with Basic auth and registers the runner', async () => {
  const { polar, calls } = make((call) => {
    if (call.host === 'polarremote.com') return json({ access_token: 'polar-access', token_type: 'bearer', expires_in: 31535999, x_user_id: 10579 })
    if (call.path === '/v3/users') return json({ 'polar-user-id': 10579, 'first-name': 'Eka' })
  })
  const { url } = await polar.startAuth({ redirectUri: REDIRECT, state: 'state-1' })
  const authorize = new URL(url)
  assert.equal(authorize.origin + authorize.pathname, 'https://flow.polar.com/oauth2/authorization')
  assert.deepEqual(Object.fromEntries(authorize.searchParams), {
    response_type: 'code', client_id: 'polar-id', redirect_uri: REDIRECT, scope: 'accesslink.read_all', state: 'state-1',
  })
  const account = await polar.finishAuth({ code: 'code-1', redirectUri: REDIRECT, secret: null })
  assert.equal(account.providerUserId, '10579')
  assert.equal(account.displayName, 'Eka')
  assert.equal(account.tokens.expiresAt, null)
  assert.equal(calls[0].auth, `Basic ${Buffer.from('polar-id:polar-secret').toString('base64')}`)
  assert.deepEqual(calls[0].form(), { grant_type: 'authorization_code', code: 'code-1', redirect_uri: REDIRECT })
  assert.equal(calls[1].auth, 'Bearer polar-access')
  assert.deepEqual(calls[1].json(), { 'member-id': 'stride-circle-10579' })
  assert.equal(await polar.refresh({ tokens: account.tokens, meta: account.meta }), null)
})

test('an already registered runner is fine, missing consents are not', async () => {
  const connect = (status) => make((call) => (call.host === 'polarremote.com'
    ? json({ access_token: 'polar-access', x_user_id: 5 })
    : new Response('', { status }))).polar.finishAuth({ code: 'c', redirectUri: REDIRECT })
  assert.equal((await connect(409)).providerUserId, '5')
  await assert.rejects(connect(403), { code: 'denied' })
  await assert.rejects(connect(500), { code: 'temporary' })
})

test('a FIT file gives the pause, and the list gives the local start time', async () => {
  const { polar, calls } = make(serve([exercise()], { fit: () => new Response(makeFit({ seconds: 2200, pauses: [[600, 1057]], offsetMin: null })) }))
  const { runs, partial } = await sync(polar)
  assert.equal(partial, false)
  assert.equal(runs[0].pausedSec, 457)
  assert.equal(runs[0].startAt, '2026-12-20T06:00:00.000Z')
  assert.equal(runs[0].utcOffsetMin, 330)
  assert.equal(runs[0].providerRunId, '2AC312F')
  assert.deepEqual(Object.fromEntries(calls[0].query), { samples: 'true', zones: 'false', route: 'false' })
  assert.equal(calls.length, 2)
})

test('without FIT the gzipped TCX is used', async () => {
  const { polar } = make(serve([exercise()], {
    fit: () => new Response('damaged'),
    tcx: () => new Response(gzipSync(makeTcx({ seconds: 1500, pause: [600, 720] }))),
  }))
  const { runs } = await sync(polar)
  assert.equal(runs[0].pausedSec, 120)
  assert.equal(runs[0].detail, 'samples')
})

test('samples are the last resort and never claim to know about pauses', async () => {
  const samples = [
    { 'recording-rate': 5, 'sample-type': '0', data: Array.from({ length: 301 }, (_, i) => (i === 3 ? 'null' : 150)).join(',') },
    { 'recording-rate': 5, 'sample-type': '10', data: Array.from({ length: 301 }, (_, i) => i * 15).join(',') },
    { 'recording-rate': 5, 'sample-type': '3', data: Array.from({ length: 301 }, () => 900).join(',') },
  ]
  const speed = [{ 'recording-rate': 5, 'sample-type': '1', data: Array.from({ length: 301 }, () => 10.8).join(',') }]
  for (const given of [samples, speed]) {
    const { polar } = make(serve([exercise({ samples: given })]))
    const [run] = (await sync(polar)).runs
    assert.equal(run.detail, 'samples')
    assert.equal(run.distanceM, 4500)
    assert.equal(run.pausedSec, null)
    assert.equal(run.pauseCount, null)
    assert.equal(effort(run, 1000).nonstopSec, null)
    assert.ok(Math.abs(effort(run, 1000).watchSec - 333) <= 1)
  }
  const { polar } = make(serve([exercise()]))
  const [run] = (await sync(polar)).runs
  assert.equal(run.detail, 'summary')
  assert.equal(run.timerSec, 1500)
  assert.equal(run.pausedSec, null)
  assert.equal(run.avgHr, 148)
})

test('only running sports count, by their exact Polar names', async () => {
  const names = ['RUNNING', 'TRAIL_RUNNING', 'TREADMILL_RUNNING', 'WATER_RUNNING', 'WALKING', 'CYCLING', undefined]
  const { polar } = make(serve(names.map((name, i) => exercise({ id: `e${i}`, detailed_sport_info: name, start_time: `2026-12-2${i}T07:00:00` }))))
  const { runs } = await sync(polar)
  assert.deepEqual(Object.fromEntries(runs.map((run) => [run.providerRunId, run.sport])), { e0: 'run', e1: 'trail', e2: 'treadmill', e6: 'run' })
  assert.equal((await sync(polar, { knownIds: ['e0', 'e1', 'e2', 'e6'] })).runs.length, 0)
})

test('a slow-down part way keeps the runs already read', async () => {
  let files = 0
  const list = [1, 2, 3].map((n) => exercise({ id: `e${n}`, start_time: `2026-12-2${n}T07:00:00` }))
  const { polar } = make(serve(list, { fit: () => ((files += 1) === 1 ? new Response(makeFit()) : new Response('', { status: 429, headers: { 'Retry-After': '900' } })) }))
  const { runs, partial, retryAfterSec } = await sync(polar)
  assert.deepEqual(runs.map((run) => run.providerRunId), ['e3'])
  assert.equal(partial, true)
  assert.equal(files, 2, 'a long Retry-After is left for the next sync')
  // The wait Polar asked for comes back with the runs. Before, it was dropped and the next sync called too early.
  assert.equal(retryAfterSec, 900)
})

test('running out of time part way asks for no wait', async () => {
  let files = 0
  const list = [1, 2, 3].map((n) => exercise({ id: `e${n}`, start_time: `2026-12-2${n}T07:00:00` }))
  let clock = NOW
  const fake = fakeFetch(serve(list, { fit: () => { clock += (files += 1) === 1 ? 0 : 60_000; return new Response(makeFit()) } }))
  const polar = createProviders({ fetchImpl: fake.fetchImpl, env: ENV, now: () => clock, sleep: instantSleep }).getProvider('polar')
  const answer = await sync(polar, { deadlineAt: NOW + 30_000 })
  assert.equal(answer.partial, true)
  assert.ok(answer.runs.length >= 1 && answer.runs.length < 3)
  assert.ok(!answer.retryAfterSec)
})

test('sleep adds the sleep stages and uses the wake-up date', async () => {
  const night = (date, end, extra = {}) => ({ date, sleep_end_time: end, light_sleep: 12000, deep_sleep: 6000, rem_sleep: 5000, unrecognized_sleep_stage: 400, ...extra })
  const { polar } = make(() => json({ nights: [
    night('2026-12-28', '2026-12-28T06:10:00+05:30'), night('2026-12-29', '2026-12-30T05:00:00+05:30'), night('2026-11-01', '2026-11-01T06:00:00+05:30'),
  ] }))
  assert.deepEqual(await polar.fetchSleep({ tokens: TOKENS, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO }),
    [{ date: '2026-12-28', minutes: 390 }, { date: '2026-12-30', minutes: 390 }])
})

test('disconnecting removes the runner at Polar, and an already removed one is fine', async () => {
  for (const status of [204, 401, 404]) {
    const { polar, calls } = make(() => new Response(null, { status }))
    await polar.revoke({ tokens: TOKENS, meta: { polarUserId: '10579' } })
    assert.equal(`${calls[0].method} ${calls[0].path}`, 'DELETE /v3/users/10579')
  }
  const { polar, calls } = make(() => new Response('', { status: 500 }))
  await assert.rejects(polar.revoke({ tokens: TOKENS, meta: { polarUserId: '1' } }), { code: 'temporary' })
  assert.equal(calls.length, 1)
})

test('reads are tried twice, dead tokens ask for a new link, and the token stays on Polar hosts', async () => {
  for (const [status, code, count] of [[503, 'temporary', 2], [429, 'rate_limited', 2], [401, 'reconnect', 1], [403, 'denied', 1], [302, 'temporary', 1]]) {
    const { polar, calls } = make(() => new Response('polar-access', { status, headers: { Location: 'https://evil.example/' } }))
    await assert.rejects(sync(polar), (error) => error.code === code && !/polar-access/.test(error.message))
    assert.equal(calls.length, count)
    assert.ok(calls.every((call) => call.host === 'www.polaraccesslink.com'))
  }
})

test('standing still in the samples stays on the clock the watch shows', async () => {
  const data = Array.from({ length: 301 }, (_, i) => (i <= 100 ? i : Math.max(100, i - 20)) * 15).join(',')
  const { polar } = make(serve([exercise({ distance: 4200, samples: [{ 'recording-rate': 5, 'sample-type': '10', data }] })]))
  const [run] = (await sync(polar)).runs
  assert.equal(run.timerSec, 1500)
  assert.equal(run.pausedSec, null)
  assert.equal(effort(run, 1000).nonstopSec, null)
})

test('a run stored while Polar could not serve its file is marked as less than complete', async () => {
  const samples = [{ 'recording-rate': 5, 'sample-type': '10', data: Array.from({ length: 301 }, (_, i) => i * 15).join(',') }]
  const detail = async (status) => (await sync(make(serve([exercise({ samples })], { fit: () => new Response('', { status }) })).polar)).runs[0].detail
  assert.equal(await detail(503), 'splits')
  assert.equal(await detail(404), 'samples')
})

test('a run uploaded late is not missed', async () => {
  const late = exercise({ id: 'late', start_time: '2026-12-05T07:00:00', upload_time: '2026-12-29T10:00:00.000Z' })
  const old = exercise({ id: 'old', start_time: '2026-12-05T07:00:00', upload_time: '2026-12-05T09:00:00.000Z' })
  const { polar } = make(serve([late, old]))
  assert.deepEqual((await sync(polar)).runs.map((run) => run.providerRunId), ['late'])
})

test('without an offset from Polar the usual offset of the runner places the run', async () => {
  const { polar } = make(serve([exercise({ start_time_utc_offset: undefined })]))
  const [run] = (await sync(polar, { utcOffsetMin: 330 })).runs
  assert.equal(run.startAt, '2026-12-20T06:00:00.000Z')
  assert.equal(run.utcOffsetMin, 330)
})

test('the documented rate limit headers are obeyed: no second try, and the right wait', async () => {
  const limited = (usage, reset, extra = {}) => make(() => new Response('', {
    status: 429, headers: { 'RateLimit-Usage': usage, 'RateLimit-Limit': '520, 5100', 'RateLimit-Reset': reset, ...extra },
  }))
  for (const [usage, reset, wait, extra] of [
    ['521, 900', '340, 50000', 340],
    ['12, 5101', '340, 50000', 50000],
    ['530, 5101', '340, 50000', 50000],
    ['521, 900', '340, 50000', 60, { 'Retry-After': '60' }],
  ]) {
    const { polar, calls } = limited(usage, reset, extra)
    await assert.rejects(sync(polar), (error) => error.code === 'rate_limited' && error.retryAfterSec === wait)
    assert.equal(calls.length, 1, 'Polar counts refused requests against the day as well')
  }
})

test('each file is asked for with its documented Accept header', async () => {
  const { polar, calls } = make(serve([exercise()]))
  await sync(polar)
  assert.deepEqual(calls.slice(1).map((call) => [call.path.split('/').at(-1), call.headers.get('accept')]),
    [['fit', '*/*'], ['tcx', 'application/vnd.garmin.tcx+xml']])
})

test('an obstacle course race is a run, and a duration may hold days', async () => {
  const { polar } = make(serve([exercise({ detailed_sport_info: 'OBSTACLE_COURSE_RACING', duration: 'P1DT1H', distance: 90_000 })]))
  const [run] = (await sync(polar)).runs
  assert.equal(run.sport, 'run')
  assert.equal(run.timerSec, 90_000)
  assert.deepEqual(['PT2H44M', 'PT25M10.5S', 'PT45S', 'P1D', 'PT', 'P', 'PT0S', '2:44', null].map(isoDurationSec),
    [9840, 1510.5, 45, 86_400, null, null, null, null, null])
})
