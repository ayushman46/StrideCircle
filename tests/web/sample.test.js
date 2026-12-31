import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { explainRun } from '../../shared/engine/explain.js'
import { formatDay, runDay } from '../../shared/engine/format.js'
import { raceRange } from '../../shared/engine/race.js'
import { safeDistance } from '../../shared/engine/safe.js'
import { SAMPLE_NOW, sampleFor, sampleRuns, undated as withoutDays } from '../../src/sample/sampleRunner.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DATE = /\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g
const DAY = 86_400_000

const home = process.env.TZ
afterEach(() => {
  if (home === undefined) delete process.env.TZ
  else process.env.TZ = home
})

// Everything the front page works out for its example, as the page does it.
const example = (sample) => [
  safeDistance({ ...sample, plannedKm: 14 }),
  explainRun({ ...sample, run: sample.runs[0] }),
  raceRange({ ...sample, distanceM: 10000 }),
]

// Every sentence and figure of an answer that a visitor can read.
const wordsOf = (answer) => [
  answer.headline,
  answer.detail,
  answer.caveat,
  answer.sure,
  ...(answer.numbers ?? []).flatMap(({ label, value }) => [label, value]),
  ...(answer.reasons ?? []).flatMap((reason) => [reason.text, ...(reason.numbers ?? []).flatMap(({ label, value }) => [label, value])]),
].filter(Boolean)

// How many days before `today` a "14 Jun" was: the latest such day that is not in the future.
function daysAgo(day, month, today) {
  const todayMs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  let ms = Date.UTC(today.getFullYear(), MONTHS.indexOf(month), day)
  if (ms > todayMs) ms = Date.UTC(today.getFullYear() - 1, MONTHS.indexOf(month), day)
  return (todayMs - ms) / DAY
}

const undated = (text) => text.replace(DATE, 'a day')

describe('the made-up runner on the front page', () => {
  // The turn of a year, a leap day, the ends of months, the days the clocks change, and both ends of a day.
  const moments = [
    [2026, 11, 31, 23, 30],
    [2027, 0, 1, 0, 10],
    [2027, 0, 5, 12, 0],
    [2028, 1, 29, 9, 0],
    [2028, 2, 1, 0, 5],
    [2027, 2, 14, 2, 30],
    [2027, 2, 28, 1, 30],
    [2027, 10, 7, 1, 30],
    [2027, 5, 18, 6, 0],
    [2027, 6, 31, 23, 59],
    [2027, 8, 30, 12, 0],
  ]
  const zones = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Europe/London']

  it('never shows a date in the future or more than 30 days old', () => {
    let seen = 0
    for (const zone of zones) {
      process.env.TZ = zone
      for (const moment of moments) {
        const today = new Date(...moment)
        for (const answer of example(sampleFor(today))) {
          for (const text of wordsOf(answer)) {
            for (const [, day, month] of text.matchAll(DATE)) {
              const ago = daysAgo(Number(day), month, today)
              assert.ok(ago >= 0 && ago <= 30, `"${text}" on ${today.toString()} in ${zone}: ${ago} days ago`)
              seen += 1
            }
          }
        }
      }
    }
    // The example does show dates. Without them this test would prove nothing.
    assert.ok(seen >= zones.length * moments.length * 2, `${seen} dates seen`)
  })

  it('shows its newest run as yesterday', () => {
    process.env.TZ = 'Asia/Kolkata'
    const today = new Date(2026, 11, 31, 8, 0)
    const { runs, nowIso } = sampleFor(today)
    assert.equal(nowIso, '2026-12-31T06:00:00.000Z')
    assert.equal(runs[0].startAt.slice(0, 10), '2026-12-30')
    assert.match(safeDistance({ ...sampleFor(today), plannedKm: 14 }).detail, /10\.4 km on 27 Dec/)
  })

  it('keeps every number as it is: only the dates move', () => {
    const fixed = example({ runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW })
    for (const zone of zones) {
      process.env.TZ = zone
      for (const moment of moments) {
        const moved = example(sampleFor(new Date(...moment)))
        moved.forEach((answer, index) => {
          assert.deepEqual(wordsOf(answer).map(undated), wordsOf(fixed[index]).map(undated))
          for (const key of ['limitKm', 'longestKm', 'lowSec', 'midSec', 'highSec', 'confidence', 'status']) {
            assert.deepEqual(answer[key], fixed[index][key], key)
          }
        })
      }
    }
  })

  it('says where each run\'s clock stood, as the server\'s answers do, and names the day by it', () => {
    for (const zone of zones) {
      process.env.TZ = zone
      for (const moment of moments) {
        const today = new Date(...moment)
        const [safe, , race] = example(sampleFor(today))
        assert.deepEqual([safe.longestUtcOffsetMin, race.basis.utcOffsetMin], [60, 60])
        // Four days before the visitor's own today, whatever the hour and wherever they are.
        const longestDay = runDay(safe.longestAt, safe.longestUtcOffsetMin)
        assert.equal(longestDay, new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - 4)).toISOString().slice(0, 10))
        assert.ok(safe.detail.includes(`on ${formatDay(longestDay)}`), `${safe.detail} in ${zone}`)
        assert.ok(wordsOf(race).some((text) => text === formatDay(race.basis.date, race.basis.utcOffsetMin)), zone)
      }
    }
  })

  // The front page in the HTML is drawn when the site is built, on another day than the visitor's.
  it('says the same on every day and in every time zone once the calendar days are left out, and still reads well', () => {
    const fixed = withoutDays(example({ runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW }))
    for (const zone of zones) {
      process.env.TZ = zone
      for (const moment of moments) {
        const dated = example(sampleFor(new Date(...moment)))
        assert.ok(dated.flatMap(wordsOf).some((text) => DATE.test(text)))
        assert.deepEqual(withoutDays(dated).map(wordsOf), fixed.map(wordsOf), `${moment} in ${zone}`)
      }
    }
    const said = fixed.flatMap(wordsOf)
    for (const text of said) assert.doesNotMatch(text, /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b| on[.,]| {2}| [.,]/, text)
    assert.ok(said.some((text) => text.startsWith('This comes from your 5 km race, 27:32. We are fairly sure')))
    assert.ok(said.some((text) => text.startsWith('Your longest run in the last 30 days was 10.4 km. We add 10% to that.')))
    // Only whole figures that are a day go: every other number stays.
    const labels = (answers) => answers.flatMap(({ numbers }) => numbers.map(({ label }) => label))
    const whole = example({ runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW })
    assert.deepEqual(labels(whole).filter((label) => !labels(fixed).includes(label)), ['Date of that run', 'Date of that effort'])
  })

  it('moves every run by the same whole number of days', () => {
    process.env.TZ = 'America/Los_Angeles'
    const { runs } = sampleFor(new Date(2027, 2, 14, 12, 0))
    const shifts = new Set(runs.map((run, index) => Date.parse(run.startAt) - Date.parse(sampleRuns[index].startAt)))
    assert.equal(shifts.size, 1)
    assert.equal([...shifts][0] % DAY, 0)
    const undatedRun = (run) => ({ ...run, startAt: null })
    assert.deepEqual(runs.map(undatedRun), sampleRuns.map(undatedRun))
  })
})
