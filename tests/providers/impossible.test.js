// Numbers no run can have, from a damaged file or from someone who means harm. They must not reach the runner's
// list, and they must not make the server work or remember more than a real run would.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanPoints, parseFit, parseTcx, toRun } from '../../server/import/index.js'
import { readActivities, readInlineFile, readLinks, readSleep } from '../../server/providers/coros-parse.js'
import { parseGarminWebhook } from '../../server/providers/garmin.js'
import { createProviders } from '../../server/providers/index.js'
import { NOW, NOW_ISO, SINCE_ISO, fakeFetch, instantSleep, json } from './helpers.js'
import { fileId, fitFile, fitTime, record, tcxActivity, tcxFile, tcxLap, timerEvent, trackpoint } from './watch-files.js'

const START = '2026-12-20T06:00:00Z'
const T0 = fitTime(START)
const range = (from, to, step = 1) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)
const iso = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
const stored = (parsed, known = { sport: 'run' }) => toRun({ provider: 'polar', providerRunId: 'r1', parsed, known })

test('one reading of 40,000 km is left out, and the run around it stays', () => {
  // 5 km at 4 m/s, a reading every 5 s. The one at 600 s says 40,000 km.
  const points = range(0, 1250, 5).map((sec) => trackpoint(iso(sec), { d: sec === 600 ? 4e10 : sec * 4, hr: 150 }))
  const run = stored(parseTcx(tcxFile(tcxActivity(START, [tcxLap(START, { sec: 1250, d: 5000 }, [points])]))))
  assert.deepEqual([run.distanceM, run.elapsedSec, run.splits.length], [5000, 1250, 5])
  assert.deepEqual(cleanPoints([{ t: 0, alt: 8900 }, { t: 1, alt: 9001 }, { t: 2, alt: -501 }, { t: 3, alt: 2 ** 53 }, { t: 4, alt: -430 }]).map((point) => point.alt), [8900, null, null, null, -430])
  assert.deepEqual(cleanPoints([{ t: 0, d: 0 }, { t: 5, d: 1_000_001 }, { t: 10, d: 40 }, { t: 3e6, d: 50 }]).map((point) => [point.t, point.d]), [[0, 0], [5, null], [10, 40]])

  const samples = range(0, 1250, 5).map((sec) => ({ startTimeInSeconds: 1_797_746_400 + sec, clockDurationInSeconds: sec, timerDurationInSeconds: sec, totalDistanceInMeters: sec === 1250 ? 4e10 : sec * 4 }))
  const pushed = parseGarminWebhook({ activityDetails: [{ userId: 'u1', activityId: 1, summary: { activityType: 'RUNNING', startTimeInSeconds: 1_797_746_400, distanceInMeters: 4e10, durationInSeconds: 1250 }, samples }] })
  assert.deepEqual(pushed.runs.map(({ run }) => [run.distanceM, run.elapsedSec, run.splits.length]), [[4980, 1250, 4]])
})

test('a recording whose distance starts at 4.5 km counts only what it recorded', () => {
  const run = stored(parseFit(fitFile([
    fileId(T0), timerEvent(T0, 'start'), ...range(0, 1250).map((sec) => record(T0 + sec, { d: 4500 + sec * 4, hr: 150 })), timerEvent(T0 + 1250, 'stopAll'),
  ])))
  assert.deepEqual([run.distanceM, run.elapsedSec], [5000, 1250])
  assert.deepEqual(run.splits.map((split) => [split.km, split.sec]), [1, 2, 3, 4, 5].map((km) => [km, 250]))
  // A first reading a little way in is the watch finding its place, and stays.
  assert.deepEqual(cleanPoints([{ t: 0, d: 30 }, { t: 5, d: 50 }]).map((point) => point.d), [30, 50])
})

test('a run nobody can have run is not handed on', () => {
  const summary = (values) => stored({ startAt: START, utcOffsetMin: 0, sport: 'run', track: null, summary: { distanceM: 5000, elapsedSec: 1500, timerSec: 1500, ...values } }, values.known)
  assert.equal(summary({}).distanceM, 5000)
  assert.equal(summary({ distanceM: 20_000, elapsedSec: 1500, timerSec: 1500 }), null, '48 km/h')
  assert.equal(summary({ distanceM: 1_000_001, elapsedSec: 400_000, timerSec: 400_000 }), null, 'over 1000 km')
  assert.equal(summary({ elapsedSec: 31 * 86_400, timerSec: 1500 }), null, 'a month long')
  assert.equal(summary({ known: { sport: 'run', startAt: '1989-12-31T00:16:40.000Z' } }), null, 'a watch that never knew the date')
  assert.equal(summary({ known: { sport: 'run', startAt: 'never' } }), null)
  assert.equal(summary({ known: { sport: 'run', startAt: '2126-02-06T06:28:14.000Z' } }), null, 'the last date a FIT file can hold')
  // The timer never ran: every second of the recording is inside a pause.
  const track = { points: range(0, 300).map((sec) => ({ t: sec, d: sec * 4, alt: null, hr: null })), pauses: [{ startSec: 0, endSec: 300 }] }
  assert.equal(stored({ startAt: START, utcOffsetMin: 0, sport: 'run', track, summary: {} }), null)
})

test('a COROS reply in a shape nobody promised is read as empty', () => {
  for (const reply of [{ content: 5 }, { content: {} }, { content: 'text' }, { content: [null, 5, 'x', { text: 7 }, { text: {} }, { resource: { text: 7 } }, { resource: 5 }] }, null, 5]) {
    assert.deepEqual(readActivities(reply), { activities: [], unreadable: false })
    assert.deepEqual([readSleep(reply), readLinks(reply), readInlineFile(reply)], [[], [], null])
  }
})

test('a FIT file that ends inside a message is refused like any other damaged file', () => {
  // A header that promises three bytes, which are the start of a definition and nothing more.
  const head = Buffer.from([14, 0x20, 0x54, 0x08, 3, 0, 0, 0, 0x2e, 0x46, 0x49, 0x54, 0, 0])
  for (const rest of [[0x40, 0, 0], [0x40, 0, 0, 0, 0], [0x60, 0, 0, 20, 0, 1, 253, 4, 0x86]]) {
    assert.throws(() => parseFit(Buffer.concat([head, Buffer.from(rest)])), { name: 'ImportError' })
  }
})

test('what a brand says beside the file is checked like the file', () => {
  const summary = { distanceM: 5000, elapsedSec: 1500, timerSec: 1500 }
  const run = (known, more = {}) => stored({ startAt: START, utcOffsetMin: 330, sport: 'run', track: null, summary: { ...summary, ...more } }, { sport: 'run', ...known })
  // 999,999 s is no time zone: the offset of the file counts, and without one the place does.
  assert.deepEqual([run({ utcOffsetMin: 16_667 }).utcOffsetMin, run({ utcOffsetMin: -480 }).utcOffsetMin, run({ utcOffsetMin: NaN }).utcOffsetMin], [330, -480, 330])
  const beats = (avgHr, maxHr) => [run({}, { avgHr, maxHr }).avgHr, run({}, { avgHr, maxHr }).maxHr]
  assert.deepEqual([beats(150, 171), beats(29, 171), beats(0, 1e9), beats(150, 1), beats(-1, null)], [[150, 171], [null, 171], [null, null], [150, null], [null, null]])
  const climb = (elevationGainM) => run({}, { elevationGainM }).elevationGainM
  assert.deepEqual([climb(21), climb(0), climb(-3), climb(1e308), climb(5001)], [21, 0, null, null, null])
})

const brand = (name, env, handler) => createProviders({ fetchImpl: fakeFetch(handler).fetchImpl, env, now: () => NOW, sleep: instantSleep }).getProvider(name)
const sync = (provider, tokens) => provider.fetchRuns({ tokens, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO, knownIds: new Set() })

test('Polar: one exercise with an offset that is no time zone does not stop the others', async () => {
  const exercise = (id, extra = {}) => ({
    id, start_time: '2026-12-20T11:30:00', start_time_utc_offset: 330, duration: 'PT25M', distance: 4500, sport: 'RUNNING', detailed_sport_info: 'RUNNING', ...extra,
  })
  const list = [exercise('A1'), exercise('B2', { start_time_utc_offset: 1e12 }), exercise('C3', { start_time_utc_offset: 100_000 }), exercise('D4', { start_time: 'soon' })]
  const polar = brand('polar', { POLAR_CLIENT_ID: 'i', POLAR_CLIENT_SECRET: 's' }, (call) => (call.path === '/v3/exercises' ? json(list) : new Response('', { status: 404 })))
  const { runs } = await sync(polar, { accessToken: 't' })
  // Without a usable offset the time is taken as UTC, which is what Polar documents for a missing one.
  assert.deepEqual(runs.map((run) => [run.providerRunId, run.startAt, run.utcOffsetMin]).sort(), [
    ['A1', '2026-12-20T06:00:00.000Z', 330], ['B2', '2026-12-20T11:30:00.000Z', 0], ['C3', '2026-12-20T11:30:00.000Z', 0],
  ])
})

test('Fitbit: an active time that cannot be true is not used', async () => {
  const at = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
  // 5 km in 1500 s, in splits of 1 km and 300 s.
  const point = (activeDuration, splitActive, endSec = 1500) => ({
    dataPointName: 'users/1/dataTypes/exercise/dataPoints/77',
    exercise: {
      interval: { startTime: START, startUtcOffset: '19800s', endTime: at(endSec) }, exerciseType: 'RUNNING', activeDuration,
      metricsSummary: { distanceMillimeters: '5000000' },
      splits: [0, 1, 2, 3, 4].map((i) => ({ startTime: at(i * 300), endTime: at(i * 300 + 300), activeDuration: splitActive, metricsSummary: { distanceMillimeters: 1_000_000 } })),
    },
  })
  const read = async (activeDuration, splitActive = '300s', endSec = undefined) => {
    const fitbit = brand('fitbit', { GOOGLE_HEALTH_CLIENT_ID: 'i', GOOGLE_HEALTH_CLIENT_SECRET: 's' }, (call) => (
      call.path.endsWith('/exercise/dataPoints:reconcile') ? json({ dataPoints: [point(activeDuration, splitActive, endSec)], nextPageToken: '' }) : new Response('', { status: 404 })))
    const scope = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly'
    const [run] = (await sync(fitbit, { accessToken: 't', refreshToken: 'r', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })).runs
    return [run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec, run.splits.map((split) => split.sec).join()]
  }
  assert.deepEqual(await read('1500s'), [5000, 1500, 1500, 0, '300,300,300,300,300'])
  assert.deepEqual(await read('1380s', '276s'), [5000, 1500, 1380, 120, '276,276,276,276,276'], 'two minutes of pauses, place unknown')
  // -5 s is no time, and 5 km in 300 s is 60 km/h. The watch stopped for an unknown time.
  assert.deepEqual(await read('-5s', '-5s'), [5000, 1500, 1500, null, '300,300,300,300,300'])
  assert.deepEqual(await read('300s', '0s'), [5000, 1500, 1500, null, '300,300,300,300,300'])
  // The watch was stopped 15 minutes after the last split. Moving for 2000 s does not fit into the 1500 s of the splits.
  assert.deepEqual((await read('2000s', undefined, 2400)).slice(0, 3), [5000, 1500, 1500])
})

test('Fitbit: kilometre splits that do not fit into the run are not shown', async () => {
  const at = (sec) => new Date(Date.parse(START) + sec * 1000).toISOString()
  const split = (from, to, mm) => ({ startTime: at(from), endTime: at(to), activeDuration: `${to - from}s`, metricsSummary: { distanceMillimeters: mm } })
  // A first "kilometre" in 40 s cannot be one. What is left is 50 m in a minute, with no kilometre in it.
  const point = { dataPointName: 'users/1/dataTypes/exercise/dataPoints/78', exercise: {
    interval: { startTime: START, endTime: at(60) }, exerciseType: 'RUNNING', activeDuration: '60s', metricsSummary: { distanceMillimeters: '1050000' },
    splits: [split(0, 40, 1_000_000), split(40, 60, 50_000)],
  } }
  const fitbit = brand('fitbit', { GOOGLE_HEALTH_CLIENT_ID: 'i', GOOGLE_HEALTH_CLIENT_SECRET: 's' }, (call) => (
    call.path.endsWith('/exercise/dataPoints:reconcile') ? json({ dataPoints: [point], nextPageToken: '' }) : new Response('', { status: 404 })))
  const scope = 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly'
  const { runs } = await sync(fitbit, { accessToken: 't', refreshToken: 'r', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })
  assert.deepEqual(runs.map((run) => [run.distanceM, run.splits]), [[50, []]])

  // Three kilometres of 300 s, no moving time for any of them, and 700 s of moving in all. The kilometres would add up to
  // more than the run, so they are left out. A heart rate of 0 or of 9 thousand billion is no heart rate.
  const km = (i, beats) => ({ startTime: at(i * 300), endTime: at(i * 300 + 300), metricsSummary: { distanceMillimeters: 1_000_000, averageHeartRateBeatsPerMinute: beats } })
  const read = async (activeDuration) => {
    const exercise = { interval: { startTime: START, endTime: at(900) }, exerciseType: 'RUNNING', activeDuration, metricsSummary: { distanceMillimeters: '3000000' }, splits: [km(0, 0), km(1, 2 ** 53), km(2, '150')] }
    const other = brand('fitbit', { GOOGLE_HEALTH_CLIENT_ID: 'i', GOOGLE_HEALTH_CLIENT_SECRET: 's' }, (call) => (
      call.path.endsWith('/exercise/dataPoints:reconcile') ? json({ dataPoints: [{ ...point, exercise }], nextPageToken: '' }) : new Response('', { status: 404 })))
    const [run] = (await sync(other, { accessToken: 't', refreshToken: 'r', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })).runs
    return [run.timerSec, run.splits.map((item) => [item.sec, item.avgHr])]
  }
  assert.deepEqual(await read('900s'), [900, [[300, null], [300, null], [300, 150]]])
  assert.deepEqual(await read('700s'), [700, []])

  // The pause marks say 600 s of the 900 were a stop. A kilometre that claims 900 s of moving contradicts them.
  const exercise = {
    interval: { startTime: START, endTime: at(900) }, exerciseType: 'RUNNING', activeDuration: '300s', metricsSummary: { distanceMillimeters: '1000000' },
    exerciseEvents: [{ eventTime: at(100), exerciseEventType: 'PAUSE' }, { eventTime: at(700), exerciseEventType: 'RESUME' }],
    splits: [{ startTime: START, endTime: at(900), activeDuration: '900s', metricsSummary: { distanceMillimeters: 1_000_000 } }],
  }
  const marked = brand('fitbit', { GOOGLE_HEALTH_CLIENT_ID: 'i', GOOGLE_HEALTH_CLIENT_SECRET: 's' }, (call) => (
    call.path.endsWith('/exercise/dataPoints:reconcile') ? json({ dataPoints: [{ ...point, exercise }], nextPageToken: '' }) : new Response('', { status: 404 })))
  const [run] = (await sync(marked, { accessToken: 't', refreshToken: 'r', expiresAt: new Date(NOW + 3_600_000).toISOString(), scope })).runs
  assert.deepEqual([run.distanceM, run.elapsedSec, run.timerSec, run.pausedSec, run.splits], [1000, 900, 300, 600, []])
})

test('COROS sleep: an id is not a date, and a night of no minutes is not a night', () => {
  const nights = (value) => readSleep({ content: [{ type: 'text', text: JSON.stringify(value) }] })
  assert.deepEqual(nights([{ date: '2026-12-20', sleepMinutes: 425 }]), [{ date: '2026-12-20', minutes: 425 }])
  assert.deepEqual(nights([{ date: '47200001', sleepMinutes: 425 }, { date: '2026-02-30', sleepMinutes: 425 }, { date: '2026-12-20', sleepMinutes: 0.3 }]), [])
  assert.deepEqual(readSleep({ content: [{ type: 'text', text: '2026-13-01\nMain sleep: 7h 5m\n\n2026-12-21\nMain sleep: 0h 0m' }] }), [])
})
