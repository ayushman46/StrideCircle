import assert from 'node:assert/strict'
import { after, afterEach, before, describe, it } from 'node:test'
import { answered, openSite } from './draw-page.js'

// A run is shown on the day it had on the runner's own clock, wherever the person reading the page is now.
// Each "viewer" below is the website opened on a device in that time zone.

const home = process.env.TZ
afterEach(() => {
  if (home === undefined) delete process.env.TZ
  else process.env.TZ = home
})
/** The formatting module as a browser in `zone` loads it: it reads the device's zone once, when it starts. */
const viewerIn = async (zone) => {
  process.env.TZ = zone
  return import(`../../src/lib/format.js?viewer=${encodeURIComponent(zone)}`)
}
const VIEWERS = ['Pacific/Pago_Pago', 'America/Los_Angeles', 'America/St_Johns', 'UTC', 'Asia/Kolkata', 'Australia/Adelaide', 'Pacific/Kiritimati']

// [start, minutes ahead of UTC on the runner's watch, then what every viewer must read]
const RUNS = [
  ['2026-03-11T10:30:00.000Z', -660, 'Tuesday 10 March', 'Tue 10 Mar', '10 Mar 2026', '10 March 2026', 'March 2026', '23:30'],
  ['2026-03-11T10:30:00.000Z', 840, 'Thursday 12 March', 'Thu 12 Mar', '12 Mar 2026', '12 March 2026', 'March 2026', '00:30'],
  ['2026-03-11T18:45:00.000Z', 330, 'Thursday 12 March', 'Thu 12 Mar', '12 Mar 2026', '12 March 2026', 'March 2026', '00:15'],
  ['2026-03-11T18:20:00.000Z', 345, 'Thursday 12 March', 'Thu 12 Mar', '12 Mar 2026', '12 March 2026', 'March 2026', '00:05'],
  ['2026-03-11T03:15:00.000Z', -210, 'Tuesday 10 March', 'Tue 10 Mar', '10 Mar 2026', '10 March 2026', 'March 2026', '23:45'],
  ['2026-01-31T13:40:00.000Z', 630, 'Sunday 1 February', 'Sun 1 Feb', '1 Feb 2026', '1 February 2026', 'February 2026', '00:10'],
  // New Year's Eve in New York, already January in UTC.
  ['2027-01-01T04:10:00.000Z', -300, 'Thursday 31 December', 'Thu 31 Dec', '31 Dec 2026', '31 December 2026', 'December 2026', '23:10'],
  // The evening before and the evening after New York put its clocks forward: each run with the offset of its own day.
  ['2026-03-08T04:40:00.000Z', -300, 'Saturday 7 March', 'Sat 7 Mar', '7 Mar 2026', '7 March 2026', 'March 2026', '23:40'],
  ['2026-03-09T03:40:00.000Z', -240, 'Sunday 8 March', 'Sun 8 Mar', '8 Mar 2026', '8 March 2026', 'March 2026', '23:40'],
  // Nothing said where this one was run: UTC, as the server stores it.
  ['2026-03-11T23:30:00.000Z', undefined, 'Wednesday 11 March', 'Wed 11 Mar', '11 Mar 2026', '11 March 2026', 'March 2026', '23:30'],
  ['2026-03-11T23:30:00.000Z', null, 'Wednesday 11 March', 'Wed 11 Mar', '11 Mar 2026', '11 March 2026', 'March 2026', '23:30'],
]
const SHORT = { day: 'numeric', month: 'short', year: 'numeric' }

describe('the day of a run on the pages', () => {
  it('is the runner\'s day for every viewer, in every form the pages use', async () => {
    for (const zone of VIEWERS) {
      const format = await viewerIn(zone)
      for (const [startAt, utcOffsetMin, long, short, record, race, month, time] of RUNS) {
        const run = { startAt, utcOffsetMin }
        const shown = [
          format.formatRunDay(run), format.formatRunDayShort(run), format.formatRunDate(run, SHORT), format.formatRunDate(run),
          format.formatRunMonth(run), format.formatRunTime(run),
        ]
        assert.deepEqual(shown, [long, short, record, race, month, time], `${startAt} ${utcOffsetMin}, read in ${zone}`)
      }
    }
  })

  it('shows nothing for a run without a start, and does not fail', async () => {
    const format = await viewerIn('UTC')
    for (const run of [{}, { startAt: null, utcOffsetMin: 60 }, { startAt: 'soon' }]) {
      assert.deepEqual([format.formatRunDay(run), format.formatRunDate(run), format.formatRunTime(run)], ['', '', ''])
    }
  })

  it('leaves a plain day as it is for every viewer: a race or a longest run that was typed in', async () => {
    for (const zone of VIEWERS) {
      const format = await viewerIn(zone)
      assert.equal(format.formatDay('2026-05-31'), '31 May 2026', zone)
      assert.equal(format.formatDay('2026-01-01', { weekday: 'short', day: 'numeric', month: 'short' }), 'Thu 1 Jan', zone)
    }
  })

  it('shows a check-in, which is a moment and not a day, on the day it was for the person reading', async () => {
    const at = '2026-03-11T10:30:00.000Z'
    const days = { 'Pacific/Pago_Pago': '10 March 2026', UTC: '11 March 2026', 'Asia/Kolkata': '11 March 2026', 'Pacific/Kiritimati': '12 March 2026' }
    for (const [zone, day] of Object.entries(days)) assert.equal((await viewerIn(zone)).formatDay(at), day, zone)
  })
})

// The website itself, drawn for somebody in Samoa, 11 hours behind UTC, who looks at a runner on Kiritimati, 14 hours
// ahead. The runs began soon after midnight there: for the reader it was the evening two days earlier, and in UTC
// the day between. The answers are the engine's own, as the API sends them.
describe('the pages, read 25 hours away from the runner', () => {
  const NOW = '2026-06-21T20:00:00.000Z'
  const night = (id, day, fields = {}) => ({
    id, userId: 'u', provider: 'coros', providerRunId: id, startAt: `2026-06-${day}T10:30:00.000Z`, utcOffsetMin: 840, name: 'Run',
    sport: 'run', distanceM: 5000, elapsedSec: 1600, timerSec: 1600, pausedSec: 0, pauseCount: 0, elevationGainM: 20, avgHr: 150,
    maxHr: 170, startLat: null, startLon: null, splits: [], detail: 'samples', weather: null, sleepMin: null, isRace: false,
    raceDistanceM: null, officialTimeSec: null,
    efforts: [{ distanceM: 1000, nonstopSec: 300, watchSec: 300, watchPausedSec: 0 }, { distanceM: 5000, nonstopSec: 1600, watchSec: 1590, watchPausedSec: 20 }],
    ...fields,
  })
  const runs = [
    night('race', 20, {
      isRace: true, raceDistanceM: 5000, officialTimeSec: 1500, distanceM: 5010, elapsedSec: 1500, timerSec: 1500,
      efforts: [{ distanceM: 1000, nonstopSec: 280, watchSec: 280, watchPausedSec: 0 }, { distanceM: 5000, nonstopSec: 1500, watchSec: 1500, watchPausedSec: 0 }],
    }),
    night('long', 17, { distanceM: 9000, elapsedSec: 3200, timerSec: 3200 }),
    night('first', 14, { startAt: '2026-06-14T13:30:00.000Z' }),
  ]
  const THEIRS = ['21 Jun', '18 Jun', '15 Jun'] // the runner's days
  const WRONG = /\b(?:13|14|16|17|19|20) June?\b/ // the reader's days, and the days in UTC
  const checkIns = [{ id: 'c1', userId: 'u', runId: null, at: '2026-06-21T12:00:00.000Z', pain: 1, area: 'calf', side: 'left', effort: 5, note: null }]

  let site
  let pages
  before(async () => {
    site = await openSite('Pacific/Pago_Pago')
    const [engine, { keys }] = await Promise.all([import('../../shared/engine/index.js'), import('../../src/lib/keys.js')])
    const told = { runs, checkIns, profile: {}, nowIso: NOW }
    const pain = engine.painPattern(told)
    const predictions = [{ distanceM: 5000, madeAt: '2026-06-18T00:00:00.000Z', lowSec: 1450, highSec: 1550 }]
    const me = { user: { id: 'u', displayName: 'Ann', isDemo: false, profile: {} }, connections: [], consents: { storage: true, ai: false, adult: true }, needsConsent: [], notices: [], onboarded: true }
    const today = {
      safe: engine.safeDistance(told), weekly: engine.weeklyAction(told), pain,
      lastRun: { run: runs[0], explanation: engine.explainRun({ run: runs[0], runs, checkIns }), checkedIn: false }, sync: { lastSyncAt: NOW },
    }
    const client = answered([
      [keys.me, me],
      [keys.today(null), today],
      [keys.records, { records: engine.honestRecords({ runs }).records }],
      [keys.race(5000), { race: engine.raceRange({ ...told, distanceM: 5000 }), history: engine.scorePredictions({ predictions, races: [runs[0]] }) }],
      [keys.checkIns, { checkIns, pain }],
      [keys.runs, { pages: [{ runs, next: null }], pageParams: [null] }],
    ])
    assert.deepEqual([pain.runsBefore.length, today.safe.longestRunId], [3, 'long'])
    pages = Object.fromEntries(await Promise.all(
      ['Today', 'Runs', 'Records', 'Race', 'CheckIn'].map(async (name) => [name, await site.draw(`pages/${name}.jsx`, client)]),
    ))
  })
  after(() => site.close())

  it('show every run on the day the runner had', () => {
    assert.match(pages.Records, /21 Jun 2026/)
    assert.match(pages.Race, /5K, 21 June 2026/)
    for (const day of THEIRS) for (const name of ['Runs', 'Today', 'CheckIn']) assert.ok(pages[name].includes(day), `${day} on ${name}`)
    assert.match(pages.Runs, /June 2026/)
    assert.match(pages.Today, /Sun 21 Jun/)
  })

  it('never show a run on the reader\'s day, or on the day in UTC', () => {
    for (const [name, html] of Object.entries(pages)) {
      assert.ok(html.length > 500, name)
      assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), WRONG, name)
    }
  })

  it('would be caught: the same runs through the function for the reader\'s own days come out wrong', async () => {
    const { formatDay } = await site.load('lib/format.js')
    assert.match(formatDay(runs[0].startAt), WRONG)
    assert.match(formatDay(runs[1].startAt, { weekday: 'short', day: 'numeric', month: 'short' }), WRONG)
  })

  it('show the check-in, a moment and not a run, on the reader\'s own day', () => {
    // Noon in UTC on the 21st is one at night in Samoa, the same day.
    assert.match(pages.CheckIn, /Sun 21 Jun/)
  })
})
