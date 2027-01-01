import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readPlan } from '../../shared/engine/plan-read.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { addRead, changedBy, dayNotice, dayNumber, dayOfRun, fillFromRuns, few, planStart, readWords, skippedLines, startProblem, skippedCount, startWords, weekdayOf, weekWords, withFiles, withoutFiles } from '../../src/lib/planfill.js'
import { forget, keep, readKept } from '../../src/lib/plankeep.js'
import { random } from '../providers/fuzz-lib.js'
import { buildRest, inUnit } from '../../src/lib/planrest.js'

// Past weeks of a plan, filled in from runs that were read from files. Every plan and every run is invented.
const PLAN = Array.from({ length: 8 }, (_, i) => `Week ${i + 1}: Tue 5 km, Sun ${10 + i} km`).join('\n')
const checkOf = (text = PLAN, more = {}) => buildCheck({ text, longest: '10', ...more })
const run = (startAt, km, utcOffsetMin = 0, more = {}) => ({ startAt, utcOffsetMin, distanceM: km * 1000, movingSec: null, source: 'a.fit', ...more })
const fill = (runs, { started = '2026-11-02', from = 4, today = '2026-11-25', check = checkOf() } = {}) => fillFromRuns({ runs, check, from, started, today })
const typed = (found) => Object.fromEntries(Object.entries(found.past).map(([week, { typed: dist }]) => [week, dist]))
const inZone = (zone, work) => {
  const home = process.env.TZ
  process.env.TZ = zone
  try { work() } finally { if (home === undefined) delete process.env.TZ; else process.env.TZ = home }
}

describe('run files: which week a run is in', () => {
  it('takes the longest single run of each week, and of the 30 days before', () => {
    const found = fill([
      run('2026-10-02T07:00:00Z', 30), run('2026-10-03T07:00:00Z', 9), run('2026-11-01T07:00:00Z', 8.5),
      run('2026-11-02T07:00:00Z', 4), run('2026-11-08T07:00:00Z', 10.2), run('2026-11-08T17:00:00Z', 3),
      run('2026-11-09T07:00:00Z', 6), run('2026-11-22T07:00:00Z', 12), run('2026-11-23T07:00:00Z', 20),
    ])
    assert.deepEqual(typed(found), { 1: '10.2', 2: '6', 3: '12' })
    assert.deepEqual([found.startRuns, found.before.lost.dist], [[[-1, 8500]], 9], '3 October is 30 days before 2 November and 2 October is not, but 29 days with no run came after it')
    assert.deepEqual([found.total, found.used, found.weeks[1].runs, found.before.runs], [9, 7, 3, 1])
  })

  it('a clock change moves no run into another week', () => {
    // Europe: 25 October 2026 back, 29 March 2026 on. America: 1 November and 8 March.
    for (const zone of ['Europe/Madrid', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'UTC']) inZone(zone, () => {
      for (const [started, year, month, day] of [['2026-10-19', 2026, 9, 19], ['2026-03-02', 2026, 2, 2], ['2026-03-23', 2026, 2, 23]]) {
        const at = (days, hour, minute) => new Date(year, month, day + days, hour, minute).toISOString()
        const runs = [1, 2, 3, 4].flatMap((week) => [run(at((week - 1) * 7, 0, 5), week, null), run(at((week - 1) * 7 + 6, 23, 55), week + 10, null)])
        const found = fill(runs, { started, from: 5, today: '2026-12-31' })
        assert.deepEqual(typed(found), { 1: '11', 2: '12', 3: '13', 4: '14' }, `${zone} ${started}`)
        for (const week of [1, 2, 3, 4]) assert.equal(found.weeks[week].runs, 2, `${zone} ${started} week ${week}`)
        assert.equal(found.noZone, 8)
      }
    })
  })

  it('a day is the day of the runner’s own clock, or of this device when the file does not say', () => {
    const late = '2026-11-08T23:30:00Z'
    inZone('America/New_York', () => {
      assert.equal(dayOfRun(run(late, 5, 330)), dayNumber('2026-11-09'), 'the file wins over the device')
      assert.equal(dayOfRun(run(late, 5, 0)), dayNumber('2026-11-08'), 'an offset of 0 is an answer')
      assert.equal(dayOfRun(run('2026-11-09T03:00:00Z', 5, null)), dayNumber('2026-11-08'))
      assert.equal(dayOfRun(run('2026-11-09T03:00:00Z', 5, -600)), dayNumber('2026-11-08'))
    })
    inZone('Asia/Kolkata', () => assert.equal(dayOfRun(run(late, 5, null)), dayNumber('2026-11-09')))
    const found = fill([run('2026-11-08T10:00:00Z', 9), run('2026-11-10T10:00:00Z', 6, null)])
    assert.equal(found.noZone, 1)
    assert.match(readWords({ runs: [1, 2] }, found, 1).lines.join(' '), /1 run has no time zone in the file, so we took the day from the clock of this device/)
  })

  it('asks for a real day that is not in the future', () => {
    assert.deepEqual(['', '2026-11-25', '2026-11-26', '0002-11-02', '2026-02-30'].map((day) => startProblem(day, '2026-11-25')),
      [null, null, 'That day is still to come. Choose the day you started.', 'Choose the day, with its year.', 'Choose the day, with its year.'])
    for (const started of ['', '2026-11-26', '0002-11-02']) assert.equal(fill([run('2026-11-08T10:00:00Z', 9)], { started }), null)
  })

  it('only the weeks that are asked about, and nothing from the future', () => {
    const found = fill([run('2026-09-08T10:00:00Z', 9), run('2026-10-20T10:00:00Z', 7), run('2027-10-20T10:00:00Z', 7)], { started: '2026-09-07', from: 8 })
    assert.deepEqual(Object.keys(found.weeks), ['3', '4', '5', '6', '7'])
    assert.equal(found.before, null)
    assert.deepEqual(typed(found), { 7: '7' })
    assert.equal(found.used, 1)
  })

  it('a plan whose first week is not week 1 counts from that week', () => {
    const check = checkOf('Week 3: Sun 10 km\nWeek 4: Sun 11 km\nWeek 5: Sun 12 km')
    assert.deepEqual(typed(fill([run('2026-11-15T10:00:00Z', 9)], { check, from: 5 })), { 4: '9' })
  })
})

describe('run files: what is never filled in', () => {
  const some = fill([run('2026-11-08T10:00:00Z', 9), run('2026-11-22T10:00:00Z', 12)])

  it('a week with no run in the files stays a question', () => {
    assert.equal(some.past[2], undefined)
    assert.equal(some.startRuns, null)
    const { past, start } = withFiles({ past: {}, start: '', startBy: null }, some, 'km')
    const rest = buildRest(checkOf(), { from: 4, past, feeling: 'fine', start })
    assert.deepEqual(rest.asked.map(({ how, file, open }) => [how, file, open]), [['other', true, false], [null, false, true], ['other', true, false]])
    assert.deepEqual([rest.waitsFor, rest.state], ['weeks', null])
    assert.match(weekWords(some.weeks[2], { file: false, how: null }, 'km'), /^No run in your files from Monday,? 9 November to Sunday,? 15 November\. They may not hold every run, so we ask you\.$/)
    assert.match(startWords(some.before, false, '', 'km'), /^No run in your files from these days\./)
  })

  it('the runner’s own answer stands, and the files are shown beside it', () => {
    const mine = { past: { 1: { how: 'done', typed: '' }, 2: { how: 'none', typed: '' } }, start: '', startBy: 'own', startRuns: null, startUnit: null }
    const found = fill([run('2026-10-20T10:00:00Z', 7), run('2026-11-08T10:00:00Z', 9), run('2026-11-22T10:00:00Z', 12)])
    const answers = withFiles(mine, found, 'km')
    assert.deepEqual([answers.past[1].how, answers.past[2].how, answers.past[3].typed], ['done', 'none', '12'])
    assert.equal(answers.start, '', 'an emptied box is not filled in again while the runner types')
    assert.match(weekWords(found.weeks[1], answers.past[1], 'km'), /^Your files say 9\.0 km, on Sunday,? 8 November\./)
    assert.deepEqual(withoutFiles(answers), mine)
  })

  it('answers kept from files and new files are put together: the longer run stays', () => {
    const week = (km) => ({ how: 'other', typed: String(km), file: true, first: 2, runs: [[2, km * 1000]], unit: 'km' })
    const kept = { past: { 1: week(8), 3: week(15.99) }, start: '9', startBy: 'file', startRuns: [[-5, 9000]], startUnit: 'km' }
    const found = fill([run('2026-11-22T10:00:00Z', 3)])
    const answers = withFiles(kept, found, 'km')
    assert.deepEqual([answers.past[1].typed, answers.past[3].typed, answers.start, answers.startBy], ['8', '15.99', '9', 'file'])
    assert.deepEqual([answers.past[3].first, answers.past[3].runs], [2, [[2, 15_990], [6, 3000]]], 'the shorter, later run still says when the last run was')
    assert.match(weekWords(found.weeks[3], answers.past[3], 'km'), /^From the files you chose before\. These say 3\.0 km/)
    assert.deepEqual(withFiles(kept, null, 'km'), kept)
  })

  it('a week that is not over, or has not begun, says so', () => {
    const now = fill([run('2026-11-17T10:00:00Z', 5)], { today: '2026-11-20' })
    assert.match(weekWords(now.weeks[3], now.past[3], 'km'), /This week runs until Sunday,? 22 November, so it may not be complete\.$/)
    const early = fill([], { today: '2026-11-10' })
    assert.match(weekWords(early.weeks[3], { file: false, how: null }, 'km'), /^By the day you gave, this week begins on Monday,? 16 November\./)
  })

  it('ill, or 14 days off: still no distance', () => {
    const ill = buildRest(checkOf(), { from: 4, past: some.past, feeling: 'bad', start: '9' })
    assert.deepEqual([ill.state, ill.next, ill.asked], ['bad', [], []])
    const past = { ...fill([run('2026-11-08T10:00:00Z', 9)]).past, 2: { how: 'none', typed: '' }, 3: { how: 'none', typed: '' } }
    const back = buildRest(checkOf(), { from: 4, past, feeling: 'fine', start: '9' })
    assert.deepEqual([back.state, back.next], ['back', []])
  })
})

describe('run files: distances', () => {
  it('are never rounded up, in kilometres or miles', () => {
    assert.deepEqual([10_999.9, 8050, 8049.9, 4500].map((metres) => inUnit(metres, 'km')), [10.99, 8.05, 8.04, 4.5])
    assert.deepEqual([16_093.44, 16_093.3, 21_097.5, 1609.344].map((metres) => inUnit(metres, 'mi')), [10, 9.99, 13.1, 1])
    for (let metres = 500; metres < 60_000; metres += 37.3) {
      assert.ok(inUnit(metres, 'km') * 1000 <= metres + 0.01, `${metres}`)
      assert.ok(inUnit(metres, 'mi') * 1609.344 <= metres + 0.01, `${metres}`)
    }
  })

  it('a plan in miles gets miles', () => {
    const check = checkOf('Week 1: Sun 6 miles\nWeek 2: Sun 7 miles\nWeek 3: Sun 8 miles')
    const found = fill([run('2026-11-08T10:00:00Z', 10), run('2026-10-20T10:00:00Z', 8)], { check, from: 2 })
    assert.deepEqual([typed(found), withFiles({ past: {}, start: '', startBy: null }, found, 'mi').start], [{ 1: '6.21' }, '4.97'])
    assert.match(weekWords(found.weeks[1], { how: 'done', file: false }, 'mi'), /6\.21 mi/)
  })

  it('a run too short or too long for an answer is counted, and is no answer', () => {
    const found = fill([run('2026-11-08T10:00:00Z', 0.4), run('2026-11-09T10:00:00Z', 300)])
    assert.deepEqual([found.past, found.short, found.used], [{}, 2, 0])
    assert.match(readWords({ runs: [1, 2] }, found, 1).lines.join(' '), /2 runs were left out, too short or too long to count/)
  })
})

describe('run files: what was read', () => {
  it('keeps only the runs that can change an answer', () => {
    assert.deepEqual(few([[0, 3000], [1, 12_000], [2, 5000], [3, 5000], [3, 1000], [5, 2000]]), [[1, 12_000], [3, 5000], [5, 2000]])
  })

  it('the same run chosen twice, or from two kinds of file, is there once', () => {
    const one = { runs: [run('2026-11-08T10:00:00Z', 9)], skipped: [{ name: 'a.zip', why: 'Zip.' }] }
    const twice = addRead(addRead(null, one), { runs: [run('2026-11-08T10:00:30Z', 9.1, null, { source: 'b.gpx' }), run('2026-11-10T10:00:00Z', 5)], skipped: one.skipped })
    assert.deepEqual([twice.runs.length, twice.skipped.length], [2, 1])
    assert.equal(fill(twice.runs).weeks[1].runs, 1)
  })

  it('says how many were used, and when none was', () => {
    assert.deepEqual(readWords({ runs: [] }, null, 1), { bad: true, lines: ['We found no run in these files.'] })
    assert.equal(readWords({ runs: [1] }, null, 1).lines[0], '1 run read. Give the day week 1 started, and we put each run in its week.')
    const runs = [run('2026-11-08T10:00:00Z', 9), run('2026-11-10T10:00:00Z', 5), run('2025-11-10T10:00:00Z', 5)]
    assert.deepEqual(readWords({ runs }, fill(runs), 1).lines, ['3 runs read. 2 are from the weeks below or the 30 days before week 1. 1 is from another day and was not used.'])
    const none = readWords({ runs: runs.slice(2) }, fill(runs.slice(2)), 1)
    assert.equal(none.bad, true)
    assert.match(none.lines[1], /Check the day week 1 started/)
  })

  it('files left out are listed once for each reason', () => {
    const skipped = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, why: 'This is not a run.' }))
    assert.deepEqual(skippedLines([...skipped, { name: 'x.zip', why: 'Zip.' }]), [{ why: 'This is not a run.', names: 'a, b, c and 2 more' }, { why: 'Zip.', names: 'x.zip' }])
  })
})

describe('the day a plan starts, from the plan', () => {
  const start = (text, today = '2026-12-31', more = {}) => planStart(checkOf(text, more), today)

  it('is read when the plan has dates', () => {
    assert.equal(start('2026-12-01: 5 km\n2026-12-06: 10 km\n2026-12-13: 11 km'), '2026-12-01')
    assert.equal(start('Week 1 (7-13 Dec 2026): Tue 5 km, Sun 10 km\nWeek 2 (14-20 Dec 2026): 5 km, 12 km'), '2026-12-07')
    assert.equal(start('Week 1, 7 Dec: Tue 5 km, Sun 10 km\nWeek 2, 14 Dec: Tue 5 km, Sun 11 km'), '2026-12-07')
    assert.equal(start('Week of 7 Dec: Tue 5 km, Sun 10 km\nWeek of 14 Dec: Tue 5 km, Sun 11 km'), '2026-12-07')
    assert.equal(start('Week 1 (7 Dec): Tue 5 km\nWeek 2 (14 Dec): Tue 6 km'), '2026-12-07')
    assert.equal(start('Week\tTue\tSun\n7 Dec\t5 km\t10 km\n14 Dec\t5 km\t11 km'), '2026-12-07')
    assert.equal(start('03/12 5 km\n10/12 8 km', undefined, { dateOrder: 'dmy' }), '2026-12-03')
  })

  it('with no year it is the last time that day came by', () => {
    assert.equal(start('Week of 7 Dec: Sun 10 km\nWeek of 14 Dec: Sun 11 km', '2027-01-04'), '2026-12-07')
  })

  it('is asked for when the plan does not say, or not for sure', () => {
    assert.equal(start(PLAN), '')
    assert.equal(start('Week ending 13 Dec: Sun 10 km\nWeek ending 20 Dec: Sun 11 km'), '', 'the last day of a week is not its first')
    assert.equal(start('Week of 04/01: Sun 10 km\nWeek of 11/01: Sun 11 km'), '')
    assert.equal(readPlan('3 weeks to go (7 Dec): Sun 10 km\n2 weeks to go: Sun 11 km\n1 week to go: Sun 12 km').starts, null)
  })

  it('agrees with the days the plan itself puts on its runs', () => {
    const check = checkOf('2026-12-02: 5 km\n2026-12-06: 10 km\n2026-12-09: 6 km\n2026-12-16: 11 km')
    const runs = [run('2026-12-06T09:00:00Z', 10), run('2026-12-09T09:00:00Z', 6), run('2026-12-15T09:00:00Z', 4)]
    assert.deepEqual(typed(fill(runs, { check, from: 3, started: planStart(check, '2026-12-31'), today: '2026-12-31' })), { 1: '10', 2: '6' })
  })
})

/** The page's own way from files to an answer (PlanCheck.jsx). `own` are answers of the runner, which also say "No runs" here. */
const pageOf = ({ runs, text = PLAN, from = 4, started = '2026-11-02', today, feeling = 'fine', given = { past: {}, start: '', startBy: null }, change = {}, unit = null }) => {
  const check = buildCheck({ text, longest: '10', unit })
  const found = runs ? fillFromRuns({ runs, check, from, started, today }) : null
  const answers = withFiles(given, found, check.unit)
  if (found) for (const week of Object.keys(found.weeks)) answers.past[week] ??= { how: 'none', typed: '' }
  if (!answers.start) answers.start = '0'
  for (const [week, typedNow] of Object.entries(change)) answers.past[week] = changedBy(answers.past[week], { how: 'other', typed: typedNow }, check.unit)
  const days = { weekday: weekdayOf(started), today: dayNumber(today) - dayNumber(started) }
  return { check, found, answers, rest: buildRest(check, { from, feeling, ...answers, ...days }), notice: dayNotice({ check, from, started, today }) }
}
const on = (day, km) => run(`${day}T10:00:00Z`, km)
const DAY_MS = 86_400_000
const dateOf = (number) => new Date(number * DAY_MS).toISOString().slice(0, 10)
const noDistance = (rest) => assert.deepEqual([rest.state, rest.next, rest.later, rest.notes, rest.changed, rest.copied], ['back', [], [], [], '', ''])
// 10 km to 17 km on Sundays. Week 4 begins on Monday 23 November.
const firstGuide = (page) => page.rest.result.runs[0].fitGuide

describe('a break is counted in the days that were really run', () => {
  it('13, 14 and 15 days up to the next run, with the long run early or late in its week', () => {
    for (const [text, next] of [[PLAN, '2026-11-24'], [PLAN.replaceAll('Tue', 'Sat'), '2026-11-28']]) {
      for (const gap of [13, 14, 15]) {
        const { rest } = pageOf({ text, runs: [on(dateOf(dayNumber(next) - gap), 12)], today: '2026-11-23' })
        if (gap >= 14) noDistance(rest)
        else assert.ok(rest.next.length > 0 && rest.state !== 'back', `${next} ${gap}`)
      }
    }
  })

  it('a shorter run later in the week ends the break', () => {
    noDistance(pageOf({ runs: [on('2026-11-09', 12)], today: '2026-11-23' }).rest)
    const { answers, rest } = pageOf({ runs: [on('2026-11-09', 12), on('2026-11-12', 3)], today: '2026-11-23' })
    assert.deepEqual(answers.past[2].runs, [[0, 12_000], [3, 3000]])
    assert.notEqual(rest.state, 'back')
  })

  it('a break up to today counts, also when the plan says that the next run was weeks ago', () => {
    const page = pageOf({ runs: [on('2026-11-22', 17)], today: '2026-12-22' })
    noDistance(page.rest)
    assert.match(page.notice, /week 4 should have begun on Monday,? 23 November\. We count as if you start it this week/)
    assert.notEqual(pageOf({ runs: [on('2026-11-22', 17)], today: '2026-12-02' }).rest.state, 'back', '10 days')
    noDistance(pageOf({ runs: [on('2026-11-22', 17)], today: '2026-12-06' }).rest)
  })

  it('a chosen week that is far ahead of today is not checked, and the page says why', () => {
    const { rest, notice } = pageOf({ runs: [on('2026-11-03', 8)], today: '2026-11-04' })
    assert.deepEqual([rest.waitsFor, rest.state, rest.next], ['day', null, []])
    assert.match(notice, /week 3 only begins on Monday,? 16 November\. So it cannot be behind you/)
    for (const today of ['2026-11-16', '2026-11-22', '2026-11-23', '2026-11-29']) assert.equal(pageOf({ runs: [on('2026-11-15', 8)], today }).notice, null, today)
  })

  it('a break inside the 30 days before the plan, and the box says what was left out', () => {
    const page = pageOf({ runs: [on('2026-10-04', 20), on('2026-10-31', 3), on('2026-11-04', 3)], from: 2, today: '2026-11-09' })
    assert.deepEqual([page.answers.start, firstGuide(page)], ['3', 3.3])
    assert.match(startWords(page.found.before, true, page.answers.start, 'km'), /A longer one, 20\.0 km on Sunday,? 4 October, was before two weeks with no run in your files/)
  })

  it('the longest run before the plan leaves the 30 days on its real day', () => {
    const runs = [on('2026-10-08', 20), ...[13, 18, 23, 28].map((day) => on(`2026-10-${day}`, 4)), ...['03', '08', '12', '17', '21'].map((day) => on(`2026-11-${day}`, 4))]
    assert.equal(firstGuide(pageOf({ runs, today: '2026-11-23' })), 4.4)
  })

  it('a changed distance keeps the known days, and no other run is longer than it', () => {
    const runs = [on('2026-11-09', 12)]
    noDistance(pageOf({ runs, today: '2026-11-23', change: { 2: '11.9' } }).rest)
    const page = pageOf({ runs: [on('2026-11-18', 12), on('2026-11-20', 11)], today: '2026-11-23', change: { 3: '5' } })
    assert.equal(firstGuide(page), 5.5)
  })

  it('a typed answer still stands on the day of the plan', () => {
    const none = { how: 'none', typed: '' }
    const given = { past: { 1: none, 2: { how: 'other', typed: '11' }, 3: none }, start: '0', startBy: 'own' }
    const check = checkOf()
    assert.notEqual(buildRest(check, { from: 4, feeling: 'fine', ...given }).state, 'back')
    assert.notEqual(pageOf({ given, today: '2026-11-23' }).rest.state, 'back')
    noDistance(pageOf({ given, today: '2026-12-22' }).rest)
  })

  it('a kept plan gives the same answer when it is opened again, and holds no date or time of a run', () => {
    const store = new Map()
    globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
    try {
      for (const runs of [[on('2026-11-09', 12)], [on('2026-11-09', 12), on('2026-11-12', 3)], [on('2026-10-20', 9), on('2026-11-03', 8), on('2026-11-17', 5)], [on('2026-10-30', 9), on('2026-11-05', 8), on('2026-11-18', 7)]]) {
        for (const change of [{}, { 2: '4' }]) {
          const { answers, rest } = pageOf({ runs, today: '2026-11-24', change })
          keep({ text: PLAN, from: 4, started: '2026-11-02', ...answers })
          assert.deepEqual(pageOf({ given: readKept(), today: '2026-11-24' }).rest, rest)
          assert.doesNotMatch([...store.values()].join(), /T\d\d:|2026-(?!11-02)/)
        }
      }
      forget()
    } finally { delete globalThis.localStorage }
  })

  it('a clock change does not make a break shorter or longer', () => {
    for (const zone of ['Europe/Madrid', 'America/New_York']) for (const started of ['2026-10-19', '2026-03-02', '2026-03-23']) inZone(zone, () => {
      const [year, month, day] = started.split('-').map(Number)
      for (const [days, gap] of [[9, 13], [8, 14], [7, 15]]) for (const hour of [0, 23]) {
        const runs = [run(new Date(year, month - 1, day + days, hour, 30).toISOString(), 12, null)]
        assert.equal(pageOf({ runs, started, today: dateOf(dayNumber(started) + 21) }).rest.state === 'back', gap >= 14, `${zone} ${started} ${gap} days`)
      }
    })
  })

  it('kilometres stay kilometres when the plan turns out to be in miles', () => {
    const text = PLAN.replaceAll(' km', '')
    const first = pageOf({ text, unit: 'km', runs: [on('2026-10-30', 9), on('2026-11-18', 11)], today: '2026-11-23' })
    assert.deepEqual([first.answers.past[3].typed, first.answers.start], ['11', '9'])
    const then = pageOf({ text, unit: 'mi', given: first.answers, today: '2026-11-23' })
    assert.deepEqual([then.answers.past[3].typed, then.answers.start], ['6.83', '5.59'])
    assert.equal(pageOf({ text, unit: 'km', given: then.answers, today: '2026-11-23' }).answers.past[3].typed, '11', 'and back again')
    const changed = pageOf({ text, unit: 'km', runs: [on('2026-11-18', 11)], today: '2026-11-23', change: { 3: '10' } })
    assert.equal(pageOf({ text, unit: 'mi', given: changed.answers, today: '2026-11-23' }).answers.past[3].typed, '6.21')
  })

  it('left-out files are counted for a screen reader', () => {
    assert.equal(skippedCount([]), null)
    assert.match(skippedCount([{ name: 'a', why: 'x' }, { name: 'a', why: 'y' }]), /^1 file was left out/)
    assert.match(skippedCount([{ name: 'a', why: 'x' }, { name: 'b', why: 'y' }]), /^2 files were left out/)
  })
})

describe('the page beside a simple count with the real dates', () => {
  const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const weekday = (day) => (new Date(day * DAY_MS).getUTCDay() + 6) % 7
  it('1,500 invented runners: no break of 14 days is missed, and no guide is higher', () => {
    const rng = random(20270101)
    const pick = (least, most) => least + Math.floor(rng.next() * (most - least + 1))
    const seen = { back: 0, judged: 0 }
    for (let n = 0; n < 1500; n++) {
      const begin = dayNumber('2026-11-02') + pick(0, 40)
      const from = pick(2, 8)
      const nextWeek = begin + (from - 1) * 7
      const now = nextWeek + (rng.next() < 0.7 ? pick(-7, 6) : pick(7, 40))
      const two = [pick(0, 6), pick(0, 6)].sort()
      const plan = Array.from({ length: 9 }, (_, i) => [pick(3, 9), 9 + i])
      const text = plan.map(([short, long], i) => `Week ${i + 1}: ${NAMES[two[0]]} ${short} km, ${NAMES[two[1]]} ${long} km`).join('\n')
      const oldest = Math.max(begin - 30, nextWeek - 35)
      const last = Math.min(now, nextWeek - 1)
      const runs = Array.from({ length: pick(0, 9) }, () => ({ day: pick(oldest, last), km: pick(5, 200) / 10 }))
      const { rest } = pageOf({ runs: runs.map(({ day, km }) => on(dateOf(day), km)), text, from, started: dateOf(begin), today: dateOf(now) })
      const about = `${n}: week ${from} of a plan from ${dateOf(begin)}, today ${dateOf(now)}, ${NAMES[two[0]]} ${NAMES[two[1]]}, ran ${runs.map(({ day, km }) => `${dateOf(day)} ${km}`)}`

      // When each run ahead comes: on its weekday, whole weeks later when weeks were lost, and never before today.
      const lost = Math.max(0, Math.floor((now - nextWeek) / 7)) * 7
      const ahead = rest.result?.runs.map((one) => {
        let day = begin + (one.week - 1) * 7 + lost
        while (weekday(day) !== one.pos) day++
        return { one, day: Math.max(day, now) }
      })
      let next = Infinity
      for (const pos of two) {
        let day = nextWeek + lost
        while (weekday(day) !== pos) day++
        next = Math.min(next, Math.max(day, now))
      }
      const days = [...runs.map(({ day }) => day), next].sort((a, b) => a - b)
      const gapAt = days.findLastIndex((day, i) => i > 0 && day - days[i - 1] >= 14)
      const isBack = !runs.length || gapAt === days.length - 1
      assert.equal(rest.state === 'back', isBack, about)
      if (isBack) {
        noDistance(rest)
        seen.back++
        continue
      }
      const done = runs.filter(({ day }) => day >= days[Math.max(0, gapAt)])
      for (const { one, day } of ahead) {
        const before = Math.max(0, ...done.filter((ran) => ran.day < day && ran.day >= day - 30).map((ran) => ran.km))
        const guide = Math.floor(before * 11 + 1e-6) / 10
        assert.ok((one.fitGuide ?? 0) <= guide + 1e-9, `${about}: week ${one.week} guide ${one.fitGuide}, should be ${guide}`)
        assert.ok(Math.abs((one.fitGuide ?? 0) - guide) < 1e-9, `${about}: week ${one.week} guide ${one.fitGuide} is lower than ${guide}`)
        done.push({ day, km: one.fit })
        seen.judged++
      }
    }
    assert.ok(seen.back > 150 && seen.judged > 3000, JSON.stringify(seen))
  })
})
