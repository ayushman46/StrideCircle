import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatDay, runClock, runDay } from '../../shared/engine/format.js'
import { painPattern } from '../../shared/engine/pain.js'
import { raceRange, scorePredictions } from '../../shared/engine/race.js'
import { honestRecords } from '../../shared/engine/records.js'
import { safeDistance } from '../../shared/engine/safe.js'
import { offsetOf } from '../../shared/engine/util.js'
import { effort, makeRun } from './helpers.js'

// The day a run belongs to is the one on the runner's own clock when it began. Each run carries the minutes its
// watch was ahead of UTC at that moment, so no later journey and no change of the clocks can move it.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** What a clock in `zone` shows at `iso`, read from the time zone database: the day, and the minutes ahead of UTC. */
function clockIn(zone, iso) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const at = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  const shown = Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute)
  return {
    day: `${at.year}-${at.month}-${at.day}`,
    time: `${at.hour}:${at.minute}`,
    offsetMin: Math.round((shown - Math.floor(Date.parse(iso) / 60_000) * 60_000) / 60_000),
  }
}
const spoken = (day) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`

// From 11 hours behind UTC to 14 ahead, with the half and three-quarter hours, and both sides of the equator.
const PLACES = [
  ['Pacific/Pago_Pago', -660], ['Pacific/Honolulu', -600], ['America/St_Johns', -210], ['America/New_York', -300], ['UTC', 0],
  ['Asia/Kolkata', 330], ['Asia/Kathmandu', 345], ['Australia/Adelaide', 630], ['Pacific/Chatham', 825], ['Pacific/Kiritimati', 840],
]
// Every hour of two days in January, when the south has summer time and the north has not.
const HOURS = Array.from({ length: 48 }, (_, hour) => new Date(Date.UTC(2026, 0, 14, hour, 20)).toISOString())

describe('the day of a run', () => {
  it('is the day on the runner\'s clock, from 11 hours behind UTC to 14 ahead', () => {
    for (const [zone, january] of PLACES) {
      assert.equal(clockIn(zone, HOURS[0]).offsetMin, january, zone)
      for (const startAt of HOURS) {
        const there = clockIn(zone, startAt)
        assert.equal(runDay(startAt, there.offsetMin), there.day, `${zone} ${startAt}`)
        assert.equal(runClock(startAt, there.offsetMin), `${there.day}T${there.time}`, `${zone} ${startAt}`)
        assert.equal(formatDay(startAt, there.offsetMin), spoken(there.day), `${zone} ${startAt}`)
      }
    }
    // The two ends, by hand: half past eleven at night in Samoa, and half past midnight on Kiritimati, are one moment.
    assert.equal(runDay('2026-03-11T10:30:00Z', -660), '2026-03-10')
    assert.equal(runDay('2026-03-11T10:30:00Z', 840), '2026-03-12')
    assert.equal(runDay('2026-03-11T18:45:00Z', 330), '2026-03-12')
    assert.equal(runDay('2026-03-11T03:15:00Z', -210), '2026-03-10')
    assert.equal(runDay('2025-12-31T23:59:59Z', 1), '2026-01-01')
  })

  it('stays the same when the clocks change', () => {
    // New York put its clocks forward on 8 March 2026 and back on 1 November. A run late on the evening before and
    // one late on the evening after are a day apart on the runner's clock, though they began 23 or 25 hours apart.
    const evenings = [
      ['America/New_York', '2026-03-08T04:40:00Z', '2026-03-07', '2026-03-09T03:40:00Z', '2026-03-08'],
      ['America/New_York', '2026-11-01T03:40:00Z', '2026-10-31', '2026-11-02T04:40:00Z', '2026-11-01'],
      ['Australia/Adelaide', '2026-04-04T13:10:00Z', '2026-04-04', '2026-04-05T14:10:00Z', '2026-04-05'],
    ]
    for (const [zone, before, dayBefore, after, dayAfter] of evenings) {
      const [first, second] = [clockIn(zone, before), clockIn(zone, after)]
      assert.notEqual(first.offsetMin, second.offsetMin, zone)
      assert.deepEqual([first.time, second.time], ['23:40', '23:40'], zone)
      assert.deepEqual([runDay(before, first.offsetMin), runDay(after, second.offsetMin)], [dayBefore, dayAfter], zone)
    }
  })

  it('counts a run without an offset as UTC, the 0 the server stores when nothing says where it was', () => {
    for (const missing of [undefined, null, '', 'east', NaN, Infinity, {}, true, 841, -721, 100_000]) {
      assert.equal(offsetOf(missing), 0, String(missing))
      assert.equal(runDay('2026-03-11T23:30:00Z', missing), '2026-03-11', String(missing))
      assert.equal(formatDay('2026-03-11T23:30:00Z', missing), '11 Mar', String(missing))
    }
    assert.deepEqual([-720, -660, -210, 0, 345, 840, '330', 59.6].map(offsetOf), [-720, -660, -210, 0, 345, 840, 330, 60])
  })

  it('has no day for a run without a start', () => {
    for (const nothing of [undefined, null, '', 'yesterday', 1e300]) {
      assert.equal(runDay(nothing, 60), null, String(nothing))
      assert.equal(runClock(nothing, 60), null, String(nothing))
      assert.equal(formatDay(nothing, 60), 'unknown', String(nothing))
    }
  })

  it('leaves a plain day alone: a race or a longest run the runner typed in', () => {
    assert.equal(formatDay('2026-05-31'), '31 May')
    assert.equal(runDay('2026-05-31', 0), '2026-05-31')
  })
})

describe('every answer that names a run says where its clock stood', () => {
  const NOW = '2026-03-14T12:00:00.000Z'
  // Late on the 11th in Samoa, already the 12th in UTC; early on the 13th on Kiritimati, still the 12th in UTC.
  const samoa = { startAt: '2026-03-12T10:20:00.000Z', utcOffsetMin: -660 }
  const kiritimati = { startAt: '2026-03-12T11:10:00.000Z', utcOffsetMin: 840 }

  it('records', () => {
    const runs = [
      makeRun({ ...samoa, efforts: [effort(5000, 1500, 1480, 30)] }),
      makeRun({ ...kiritimati, efforts: [effort(1000, 250)] }),
      makeRun({ startAt: '2026-03-01T23:30:00.000Z', utcOffsetMin: undefined, efforts: [effort(10000, 3200)] }),
    ]
    const best = Object.fromEntries(honestRecords({ runs }).records.map((record) => [record.label, record]))
    assert.deepEqual([best['5 km'].nonstop.utcOffsetMin, best['5 km'].watch.utcOffsetMin], [-660, -660])
    assert.equal(runDay(best['5 km'].watch.startAt, best['5 km'].watch.utcOffsetMin), '2026-03-11')
    assert.equal(runDay(best['1 km'].nonstop.startAt, best['1 km'].nonstop.utcOffsetMin), '2026-03-13')
    assert.equal(best['10 km'].nonstop.utcOffsetMin, 0)
  })

  it('the races a range is checked against', () => {
    const race = makeRun({ ...kiritimati, distanceM: 5000, isRace: true, officialTimeSec: 1500 })
    const predictions = [{ distanceM: 5000, madeAt: '2026-03-10T00:00:00.000Z', lowSec: 1450, highSec: 1550 }]
    const [item] = scorePredictions({ predictions, races: [race] }).items
    assert.equal(item.utcOffsetMin, 840)
    assert.equal(runDay(item.date, item.utcOffsetMin), '2026-03-13')
  })

  it('the run a race range is worked out from, in the sentence and beside its start', () => {
    const run = makeRun({ ...samoa, distanceM: 5000, efforts: [effort(5000, 1500)] })
    const range = raceRange({ runs: [run], profile: {}, distanceM: 10000, nowIso: NOW })
    assert.equal(range.basis.date, samoa.startAt)
    assert.equal(range.basis.utcOffsetMin, -660)
    assert.match(range.detail, /\b11 Mar\b/)
    assert.doesNotMatch(range.detail, /\b12 Mar\b/)

    // A race the runner typed in has a plain day and no clock to be on.
    const typed = raceRange({ runs: [], profile: { declaredRace: { distanceM: 5000, timeSec: 1500, date: '2026-03-12' } }, distanceM: 10000, nowIso: NOW })
    assert.equal(typed.basis.date, '2026-03-12')
    assert.equal(typed.basis.utcOffsetMin, null)
    assert.match(typed.detail, /\b12 Mar\b/)
  })

  it('the longest run behind today\'s distance', () => {
    const safe = safeDistance({ runs: [makeRun({ ...kiritimati, distanceM: 9000 })], profile: {}, checkIns: [], nowIso: NOW })
    assert.equal(safe.longestAt, kiritimati.startAt)
    assert.equal(safe.longestUtcOffsetMin, 840)
    assert.match(`${safe.headline} ${safe.detail}`, /\b13 Mar\b/)

    const typed = safeDistance({ runs: [], profile: { declaredLongestKm: 9, declaredLongestAt: '2026-03-12' }, checkIns: [], nowIso: NOW })
    assert.equal(typed.longestAt, '2026-03-12')
    assert.equal(typed.longestUtcOffsetMin, null)
    assert.match(`${typed.headline} ${typed.detail}`, /\b12 Mar\b/)
  })

  it('the runs before a pain began', () => {
    const runs = [makeRun({ ...samoa }), makeRun({ ...kiritimati })]
    const checkIns = [{ id: 'c1', at: '2026-03-13T08:00:00.000Z', pain: 1, area: 'calf', side: 'left' }]
    const { runsBefore } = painPattern({ runs, checkIns, nowIso: NOW })
    assert.deepEqual(runsBefore.map((run) => run.utcOffsetMin), [-660, 840])
    assert.deepEqual(runsBefore.map((run) => runDay(run.startAt, run.utcOffsetMin)), ['2026-03-11', '2026-03-13'])
  })
})
