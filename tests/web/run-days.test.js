import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'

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

describe('the pages', () => {
  const folder = (name) =>
    readdirSync(new URL(`../../src/${name}/`, import.meta.url))
      .filter((file) => file.endsWith('.jsx'))
      .map((file) => [`${name}/${file}`, readFileSync(new URL(`../../src/${name}/${file}`, import.meta.url), 'utf8')])
  const files = [...folder('pages'), ...folder('components')]

  it('never show the start of a run with the function for the viewer\'s own days', () => {
    assert.ok(files.length > 40)
    for (const [file, source] of files) {
      for (const [call] of source.matchAll(/formatDay\([^)]*\)/g)) {
        assert.doesNotMatch(call, /startAt|\b(?:item|run|best|record)\.date\b/, `${file}: ${call}`)
      }
      assert.doesNotMatch(source, /toLocale(?:Date|Time)?String|new Intl\.DateTimeFormat/, `${file} formats a date by itself`)
    }
  })

  it('show the records, the race history and the runs before a pain with the run\'s own offset', () => {
    const source = Object.fromEntries(files)
    assert.match(source['pages/Records.jsx'], /formatRunDate\(best,/)
    assert.match(source['pages/Race.jsx'], /formatRunDate\(\{ startAt: item\.date, utcOffsetMin: item\.utcOffsetMin \}\)/)
    assert.match(source['components/PainAnswer.jsx'], /formatRunDayShort\(run\)/)
  })
})
