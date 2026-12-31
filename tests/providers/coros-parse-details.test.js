import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { nameSaysRun, pick, readActivities, readInlineFile, readLinks, readSleep, replyJson, replyText, walk } from '../../server/providers/coros-parse.js'

const text = (...parts) => ({ content: parts.map((words) => ({ type: 'text', text: words })) })
const data = (value) => ({ structuredContent: value })
const rows = (result) => readActivities(result).activities.map(({ labelId, sportType, sportName, startMs }) => [labelId, sportType, sportName, startMs])
const START = Date.parse('2026-12-01T06:00:00Z')

describe('the activity list', () => {
  test('ids and sport codes must look like ids and codes', () => {
    const ids = ['abc', 'abcd', 'x'.repeat(64), 'x'.repeat(65), 'a b c d', '../../etc', ' id-1_2 ', null]
    assert.deepEqual(rows(data(ids.map((labelId) => ({ labelId, sportType: 100 })))).map((row) => row[0]), ['abcd', 'x'.repeat(64), 'id-1_2'])
    const codes = [100, '100', 1.5, 'run', null, 0]
    assert.deepEqual(rows(data(codes.map((sportType, i) => ({ labelId: `run-${i}`, sportType })))).map((row) => row.slice(0, 2)), [['run-0', 100], ['run-1', 100], ['run-5', 0]])
  })

  test('start times are read in seconds, in milliseconds, or as a time with its offset', () => {
    const start = (value) => rows(data([{ labelId: 'run-1', sportType: 1, startTime: value }]))[0][3]
    assert.deepEqual([START / 1000, String(START / 1000), START, '2026-12-01T06:00:00Z', '2026-12-01T11:30:00+05:30', '2026-12-01T11:30:00+0530', '2026-12-01T01:00:00-05:00'].map(start), Array(7).fill(START))
    // A local time without an offset, a date or a small number cannot be placed.
    assert.deepEqual(['2026-12-01T06:00:00', '2026-12-01', 20261201, 'soon-Z', null, undefined].map(start), Array(6).fill(null))
  })

  test('names are matched whatever their spelling, objects are not values', () => {
    assert.deepEqual(rows(data({ a: { b: [{ 'Activity ID': 'run-1', Sport_Type_Code: 7, 'Sport Name': ' Trail ', start_timestamp: START }] } })), [['run-1', 7, 'Trail', START]])
    assert.equal(pick({ labelId: { x: 1 }, label_id: 'yes' }, new Set(['labelid'])), 'yes')
    assert.equal(pick({ labelId: null }, new Set(['labelid'])), null)
  })

  test('the first of two rows with one id is kept, and JSON is preferred over text', () => {
    assert.deepEqual(rows(data([{ labelId: 'run-1', sportType: 1 }, { labelId: 'run-1', sportType: 2 }])), [['run-1', 1, null, null]])
    assert.deepEqual(rows({ ...text('labelId: run-9, sportType: 9'), ...data([{ labelId: 'run-1', sportType: 1 }]) }).map((row) => row[0]), ['run-1'])
  })

  test('JSON is found in a resource, in fenced blocks and next to broken blocks', () => {
    const list = JSON.stringify([{ labelId: 'run-1', sportType: 1 }])
    assert.deepEqual(rows({ content: [null, { resource: { text: list } }] }).map((row) => row[0]), ['run-1'])
    assert.deepEqual(rows(text(`First:\n\`\`\`\n{broken\n\`\`\`\nThen:\n\`\`\`json\n${list}\n\`\`\``)).map((row) => row[0]), ['run-1'])
    assert.deepEqual(replyJson(text('5', '"words"', 'null', '{"a":1}')), [{ a: 1 }])
    assert.equal(replyText({ content: [{ text: 'a' }, null, { resource: { text: 'b' } }, { type: 'image' }] }), 'a\n\nb\n')
    assert.deepEqual([replyText(null), replyJson(undefined)], ['', []])
  })

  test('very deep data is left alone', () => {
    const nest = (levels) => (levels ? { in: nest(levels - 1) } : { labelId: 'deep-1', sportType: 1 })
    assert.deepEqual([rows(data(nest(12))).length, rows(data(nest(13))).length], [1, 0])
    let count = 0
    walk([{ a: null, b: [{}] }], () => { count += 1 })
    assert.equal(count, 2)
  })

  test('a table is read by its headings, with the code in the sport name if need be', () => {
    const table = text(['| Activity ID | Sport | Start Time |', '|:--|--:|---|', '| `run-1` | **Run** (100) | 2026-12-01T06:00:00Z |', '| - | - | - |', '| run-2 | Ride (200) | |', 'Total: 2', '| run-3 | Run (100) | |'].join('\n'))
    assert.deepEqual(rows(table), [['run-1', 100, 'Run', START], ['run-2', 200, 'Ride', null]])
    assert.deepEqual(rows(text('| Label ID | Sport Type |\n| run-1 | 100 |\n\n| Label ID | Sport Type |\n| run-2 | 7 |')).map((row) => row.slice(0, 2)), [['run-1', 100], ['run-2', 7]])
  })

  test('text is read per item, per paragraph or per line', () => {
    const item = (id, sport = 'Run', code = 100) => `${sport} (${code})\nlabelId: ${id}\nstartTime: 2026-12-01T06:00:00Z`
    const expected = [['run-1', 100, 'Run', START], ['run-2', 7, 'Trail Run', START]]
    assert.deepEqual(rows(text(`1. ${item('run-1')}\n2. ${item('run-2', '**Trail Run**', 7)}`)), expected)
    assert.deepEqual(rows(text(`1) ${item('run-1')}\n2) ${item('run-2', 'Trail_Run', 7)}`)).map((row) => row[0]), ['run-1', 'run-2'])
    assert.deepEqual(rows(text(`${item('run-1')}\n\n${item('run-2', 'Trail Run', 7)}`)), expected)
    assert.deepEqual(rows(text('activity-id=run-1 sport code: 100 start_timestamp=1796104800\r\nactivity id: run-2 sportTypeCode=7')).map(([id, code, , ms]) => [id, code, ms]), [['run-1', 100, START], ['run-2', 7, null]])
    assert.deepEqual(rows(text('Run (5.2 km)\nlabelId: run-1')), [])
  })

  test('a list we cannot read is reported, an empty one is not', () => {
    const unreadable = (words) => readActivities(text(words)).unreadable
    for (const words of ['Found 2 activities', '1 record', '12 sport records', '1. Morning run on 2026-12-01', 'Label ID: run-1 without a sport']) assert.equal(unreadable(words), true, words)
    for (const words of ['Found 0 activities', 'No activities', '', 'Period 2026-12-01 to 2026-12-07', '7 days']) assert.equal(unreadable(words), false, words)
    assert.equal(readActivities(text('2 records\nlabelId: run-1, sportType: 1')).unreadable, false)
  })
})

test('a sport name can rule a run out, and only then', () => {
  for (const name of ['Run', 'Trail running', 'jog', 'Ski run']) assert.equal(nameSaysRun(name), true, name)
  for (const name of ['Bike', 'Cycling', 'Ride', 'Pool Swim', 'Walk', 'Hike', 'Ski', 'Snowboard', 'Rowing', 'Strength', 'Gym', 'Yoga', 'Pilates', 'Cardio', 'Climb', 'Boulder', 'Surf', 'Paddle', 'Kayak', 'Mountaineering', 'Skate', 'Jump rope', 'Tennis', 'Golf', 'Sail']) assert.equal(nameSaysRun(name), false, name)
  for (const name of ['Trail', 'Track', 'Treadmill', 'Pride', '', null]) assert.equal(nameSaysRun(name), null, String(name))
})

describe('files', () => {
  test('links come from data, resources and text, without the sentence around them', () => {
    const link = (words) => readLinks(text(words))
    assert.deepEqual([link('(https://a.com/x).'), link('<https://a.com/x>; "https://a.com/y"'), link('http://a.com/x ftp://a.com')], [['https://a.com/x'], ['https://a.com/x', 'https://a.com/y'], []])
    assert.deepEqual(readLinks({ content: [{ type: 'resource_link', uri: 'https://a.com/r' }, { type: 'text', uri: 'https://a.com/no', text: 'https://a.com/B.FIT https://a.com/t' }, { type: 'resource_link' }] }), ['https://a.com/B.FIT', 'https://a.com/r', 'https://a.com/t'])
    assert.deepEqual(readLinks(data({ url: ' https://a.com/x ', note: 'see https://a.com/y', n: 5, list: ['https://a.com/z'] })), ['https://a.com/x'])
    assert.deepEqual(readLinks(null), [])
  })
  test('a file inside the reply is base64 of some length', () => {
    const blob = Buffer.from('thirteen bytes').toString('base64')
    assert.equal(readInlineFile({ content: [null, { type: 'text', blob }, { type: 'resource', blob }] }).toString(), 'thirteen bytes')
    assert.equal(readInlineFile({ content: [{ resource: { blob } }] }).toString(), 'thirteen bytes')
    assert.deepEqual([readInlineFile({ content: [{ type: 'resource', blob: 'A'.repeat(16) }] }), readInlineFile({ content: [{ type: 'text', blob }] }), readInlineFile(null)], [null, null, null])
    assert.equal(readInlineFile({ content: [{ type: 'resource', blob: 'A'.repeat(17) }] }).length, 12)
  })
})

describe('sleep', () => {
  const night = (fields) => readSleep(data([{ date: '2026-12-28', ...fields }])).map((item) => item.minutes)
  test('a length of sleep needs a unit or a clear form', () => {
    assert.deepEqual([
      { mainSleepMinutes: 399.6 }, { sleepSeconds: 24_000 }, { sleep: '6h 40min' }, { sleep: '6h40' }, { sleep: '6 hours 5 minutes' }, { sleep: '6hrs' }, { sleep: '45 min' }, { sleep: '6:40' }, { sleep: '06:40:30' }, { mainSleepMinutes: '400' },
    ].map((fields) => night(fields)[0]), [400, 400, 400, 360, 365, 360, 45, 400, 400, 400])
    for (const fields of [{ sleep: 400 }, { sleep: 'good' }, { sleepMinutes: 0 }, { sleepMinutes: -5 }, { sleepMinutes: 1440 }, { sleepMinutes: null }, { sleepMinutes: { a: 1 } }]) assert.deepEqual(night(fields), [], JSON.stringify(fields))
    assert.deepEqual(night({ sleepMinutes: 1439 }), [1439])
  })
  test('the main sleep is preferred, and parts and scores are not sleep', () => {
    assert.deepEqual(night({ totalSleepMinutes: 500, mainSleepMinutes: 400 }), [400])
    for (const name of ['sleepScore', 'sleepRatio', 'napSleep', 'awakeSleep', 'sleepStart', 'sleepEnd', 'sleepWindow', 'deepSleep', 'lightSleep', 'remSleep']) assert.deepEqual(night({ [name]: '7h' }), [], name)
    assert.deepEqual(night({ deepSleepMinutes: 90, sleepMinutes: 400 }), [400])
  })
  test('dates are written one way, and the first answer for a night stays', () => {
    assert.deepEqual(readSleep(data([{ day: '20261228', sleep: '7h' }, { date: '2026-12-28', sleep: '8h' }, { date: '28-12-2026', sleep: '9h' }, { id: 20261227, sleep: '9h' }, { sleep: '9h' }])), [{ date: '2026-12-28', minutes: 420 }])
  })
  test('a date whose name has "sleep" in it is the date, not the length of the sleep', () => {
    const NIGHT = [{ date: '2026-12-28', minutes: 420 }]
    assert.deepEqual(readSleep(data([{ sleepDate: '2026-12-28', totalSleepMinutes: 420 }])), NIGHT)
    assert.deepEqual(readSleep(data([{ totalSleepMinutes: 420, sleepDate: '2026-12-28' }])), NIGHT)
    assert.deepEqual(readSleep(data({ nights: [{ sleepDay: 20261228, sleepSeconds: 25_200 }] })), NIGHT)
    assert.deepEqual(readSleep(data([{ sleepDate: '2026-12-28', totalSleepMinutes: 500, mainSleepMinutes: 420 }])), NIGHT)
    assert.deepEqual(readSleep(data([{ sleepDate: '2026-12-28', sleep: '7h' }, { sleepDate: '2026-12-29', sleepMinutes: 390 }])), [...NIGHT, { date: '2026-12-29', minutes: 390 }])
    // A date alone is still no night, and a date is never read as a time of 20:26.
    assert.deepEqual(readSleep(data([{ sleepDate: '2026-12-28' }, { sleepDate: '2026-12-28', wakeDate: '2026-12-28' }])), [])
  })
  test('a sleep field that is not a length does not hide the one that is', () => {
    assert.deepEqual(night({ sleepType: 'night', sleepId: 77, sleepQuality: 'good', sleepMinutes: 400 }), [400])
    assert.deepEqual(night({ sleepType: 'night', totalSleepMinutes: 500, mainSleepMinutes: 400 }), [400])
    assert.deepEqual(night({ mainSleepType: 'night', mainSleepMinutes: 400, totalSleepMinutes: 500 }), [400])
    assert.deepEqual(night({ sleepType: 'night', sleepId: 77, sleepQuality: 'good' }), [])
  })
  test('text nights start with their date', () => {
    const read = (...lines) => readSleep(text(lines.join('\n'))).map(({ date, minutes }) => [date, minutes])
    assert.deepEqual(read('### 2026-12-28', 'Sleep score: 90', '**Total sleep:** 7h', '', '2026-12-29', 'Sleep duration: 6h 5min', '**2026-12-30**', 'Sleep: 5h'), [['2026-12-28', 420], ['2026-12-29', 365], ['2026-12-30', 300]])
    assert.deepEqual(read('2026-12-28', 'Daily Sleep: 8h', 'Main Sleep Window: 1h', 'Main sleep: 7h'), [['2026-12-28', 420]])
    assert.deepEqual(read('Main sleep: 7h', '2026-12-28', 'Deep: 1h'), [])
  })
})
