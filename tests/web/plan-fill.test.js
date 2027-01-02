import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readPlan } from '../../shared/engine/plan-read.js'
import { buildCheck as build } from '../../src/lib/plancheck.js'
import { firstDay, addRead, changedBy, dayNotice, dayNumber, editsIn, editsSaid, editsWith, dayOfRun, fillFromRuns, few, heldDay, inUnitOf, NOTHING_GIVEN, planNow, planStart, readWords, skippedLines, startProblem, skippedCount, startChangedBy, startWords, typedIn, unitSaid, weekWords, withFiles, withoutFiles } from '../../src/lib/planfill.js'
import { forget, keep, readKept } from '../../src/lib/plankeep.js'
import { random } from '../providers/fuzz-lib.js'
import { worked } from '../support/worked.js'
import { answersBefore, buildRest as buildAnswer, inUnit, weeksBehind } from '../../src/lib/planrest.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })
const buildRest = (check, answers) => buildAnswer(check, { startWhen: '7', ...answers })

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
    const mine = { past: { 1: { how: 'done', typed: '', unit: 'km', day: null }, 2: { how: 'none', typed: '', unit: 'km', day: null } }, start: '', startBy: 'own', startRuns: null, startUnit: null, startDay: null }
    const found = fill([run('2026-10-20T10:00:00Z', 7), run('2026-11-08T10:00:00Z', 9), run('2026-11-22T10:00:00Z', 12)])
    const answers = withFiles(mine, found, 'km')
    assert.deepEqual([answers.past[1].how, answers.past[2].how, answers.past[3].typed], ['done', 'none', '12'])
    assert.equal(answers.start, '', 'an emptied box is not filled in again while the runner types')
    assert.match(weekWords(found.weeks[1], answers.past[1], 'km'), /^Your files say 9\.0 km, on Sunday,? 8 November\./)
    assert.deepEqual(withoutFiles(mine), mine)
    assert.deepEqual(Object.values(withoutFiles(answers).past).map(({ how }) => how), ['done', 'none'])
  })

  it('answers kept from files and new files are put together: the longer run stays', () => {
    const week = (km) => ({ how: 'other', typed: String(km), file: true, day: '2026-11-16', first: 2, runs: [[2, km * 1000]], unit: 'km' })
    const kept = { past: { 1: week(8), 3: week(15.99) }, start: '9', startBy: 'file', startRuns: [[-5, 9000]], startUnit: 'km', startDay: '2026-11-02' }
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
    const back = buildRest(checkOf(), { from: 4, past, feeling: 'fine', start: '9', today: 23 })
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

  it('names the files of a very large zip without a wait', () => {
    const many = Array.from({ length: 65_000 }, (_, i) => ({ name: `${i}.txt`, why: 'This is not a run.' }))
    const begun = worked()
    assert.deepEqual(skippedLines(many), [{ why: 'This is not a run.', names: '0.txt, 1.txt, 2.txt and 64997 more' }])
    assert.ok(worked() - begun < 500, 'it grows with the square of the files')
  })
})

describe('the day a plan starts, from a column of dates', () => {
  const table = (heading, dates) => [`${heading}\tTue\tThu\tSat`, ...dates.map((date, i) => `${date}\t5 km\t6 km\t${10 + i} km`)].join('\n')
  const sundays = ['8 Nov 2026', '15 Nov 2026', '22 Nov 2026', '29 Nov 2026', '6 Dec 2026']
  const start = (text, today = '2026-11-29') => planStart(checkOf(text), today)

  it('the last day of the week is not its first', () => {
    for (const heading of ['Week ending', 'Ending', 'Week end', 'W/E', 'WEEK ENDING', 'Week Ending Date', 'End date']) {
      assert.equal(start(table(heading, sundays)), '2026-11-02', heading)
      assert.equal(start(table(heading, sundays).replaceAll('\t', ' | ')), '2026-11-02', heading)
      assert.equal(start(table(heading, ['7 Nov 2026', '14 Nov 2026'])), '2026-11-01', `${heading}, Saturdays`)
      assert.equal(start(table(heading, ['2 Nov 2026', '9 Nov 2026'])), '', `${heading}, Mondays: one of the two is wrong`)
      assert.equal(start(table(heading, ['8 Nov', '15 Nov', '22 Nov', '29 Nov'])), '2026-11-02', `${heading}, no year`)
    }
    assert.equal(start('Week ending\tLong run\tTotal\n8 Nov 2026\t10 km\t20 km\n15 Nov 2026\t11 km\t22 km'), '2026-11-02')
    assert.equal(start('Week ending\tDistance\n8 Nov 2026\t10 km\n15 Nov 2026\t11 km'), '', 'asked for')
  })

  it('a Saturday or a Sunday that could be either is asked for', () => {
    for (const heading of ['Date', 'Week', 'Dates', '']) {
      assert.equal(start(table(heading, sundays)), '', heading)
      assert.equal(start(table(heading, ['7 Nov 2026', '14 Nov 2026'])), '', heading)
      assert.equal(start(table(heading, ['2 Nov 2026', '9 Nov 2026'])), '2026-11-02', heading)
    }
    for (const heading of ['Week of', 'Week starting', 'W/C', 'Week commencing']) assert.equal(start(table(heading, sundays)), '2026-11-08', heading)
    assert.equal(start('Week 1, 8 Nov 2026: Tue 5 km, Sat 10 km\nWeek 2, 15 Nov 2026: Tue 5 km, Sat 11 km'), '')
    assert.equal(start('Week 1 (8 Nov 2026): Tue 5 km, Sat 10 km\nWeek 2 (15 Nov 2026): Tue 5 km, Sat 11 km'), '')
  })

  it('a break of 15 days is not missed in such a plan', () => {
    for (const heading of ['Week ending', 'Ending', 'Week end', 'W/E']) {
      const check = checkOf(table(heading, sundays))
      const day = planStart(check, '2026-11-29')
      const past = { 1: { how: 'none', typed: '' }, 2: { how: 'done', typed: '' }, 3: { how: 'none', typed: '' } }
      const now = planNow({ check, files: null, from: 4, given: { ...NOTHING_GIVEN, past, start: '10', startBy: 'own' }, started: null, held: { says: '', day }, today: '2026-11-29' })
      const rest = buildRest(check, { from: 4, feeling: 'fine', ...now.answers, weekday: now.weekday, today: now.today })
      assert.deepEqual([rest.state, rest.headline, rest.next], ['back', 'Start again with a short, easy run.', []], heading)
    }
  })
})

describe('a typed distance and its unit', () => {
  it('typed beside a unit it is that distance in any other, never rounded up', () => {
    const typedKm = { dist: '10', unit: 'km' }
    assert.deepEqual([typedIn(typedKm, 'mi'), typedIn(typedKm, 'km'), typedIn(typedKm, null)], ['6.21', '10', '10'])
    assert.equal(typedIn({ dist: '10', unit: 'mi' }, 'km'), '16.09')
    assert.equal(typedIn({ dist: '12,5', unit: 'km' }, 'mi'), '7.76')
    for (const dist of ['9 mi', '8 km', '', 'abc', '0', '900']) assert.equal(typedIn({ dist, unit: 'km' }, 'mi'), dist)
  })

  it('typed before any unit was known the first choice says what it meant, and after that the shorter reading stands', () => {
    const open = { dist: '10', unit: null, early: false }
    assert.equal(unitSaid(open, null), open)
    assert.equal(typedIn(unitSaid(open, 'mi'), 'mi'), '10')
    assert.equal(typedIn(unitSaid(open, 'mi'), 'km'), '10')
    assert.equal(typedIn(unitSaid(open, 'km'), 'mi'), '6.21')
    const said = unitSaid(open, 'km')
    assert.equal(unitSaid(said, 'mi'), said, 'it is said once')
  })

  it('the same for a line put right by hand, and another change in that line converts nothing twice', () => {
    const typed = { a: { dist: '12', unit: 'km', early: false }, b: { off: true }, c: { dist: '8', unit: null } }
    const said = editsSaid(typed, 'km')
    assert.equal(editsSaid(said, 'km'), said)
    assert.equal(editsIn(said, 'km'), said)
    const shown = editsIn(said, 'mi')
    assert.deepEqual([shown.a.dist, shown.b, shown.c.dist], ['7.45', { off: true }, '4.97'])
    const raced = editsWith(said, shown, 'a', { ...shown.a, race: true }, 'mi')
    assert.deepEqual(raced.a, { dist: '12', unit: 'km', early: false, race: true })
    assert.deepEqual(editsWith(said, shown, 'a', { ...shown.a, dist: '9' }, 'mi').a, { dist: '9', unit: 'mi', early: false })
    assert.deepEqual(editsWith(said, shown, 'b', { off: false }, 'mi').b, { off: false })
    const text = 'Week 1: Sun 10\nWeek 2: Sun 11\nWeek 3: Sun 12'
    const id = buildCheck({ text, unit: 'km', longest: '9' }).rows[1].id
    assert.equal(buildCheck({ text, unit: 'mi', longest: '9', edits: editsIn({ [id]: { dist: '12', unit: 'km' } }, 'mi') }).rows[1].dist, 7.45)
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

  const WEEKS = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 6 km, Sun 11 km'
  // 4 January 2027 is a Monday.
  it('is read from the words of a coach', () => {
    for (const words of [
      '16 week half marathon plan. Starts Mon 4 Jan', 'Start date: 2027-01-04', 'Week 1 begins 4 January', 'From 4th Jan', 'W1 starts on Monday 4 Jan',
      '# Half plan (starts 4 January 2027)', 'Beginner plan [start: 4 Jan 2027]', 'Our training starts on Monday the 4th of January', 'Plan from 4 Jan to 25 April',
      'Half marathon on 25 April. Plan starts 4 Jan.', 'Starts 4 Jan, race 25 April', 'Commencing 04.01.2027 (Monday)', 'Start: Mon 4 Jan 2027 | Race: Sun 25 Apr 2027',
    ]) {
      assert.equal(start(`${words}\n${WEEKS}`, '2027-01-08'), '2027-01-04', words)
      assert.deepEqual(readPlan(`${words}\n${WEEKS}`).rows.filter((row) => row.dist !== null).map((row) => [row.week, row.pos, row.dist]), [[1, 1, 5], [1, 6, 10], [2, 1, 6], [2, 6, 11]], words)
    }
    assert.equal(start(`${WEEKS}\nStart date 4 January 2027`, '2027-01-08'), '2027-01-04')
    assert.equal(start('Week 1 starting 4 Jan\nTue 5 km\nSun 10 km\nWeek 2 starting 11 Jan\nTue 6 km\nSun 11 km', '2027-01-08'), '2027-01-04')
    assert.equal(start('Week 3 starts 18 Jan: Tue 5 km, Sun 10 km\nWeek 4: Sun 11 km', '2027-01-20'), '2027-01-18')
  })

  it('is not guessed from words that do not say it for sure', () => {
    for (const words of [
      'Start date: 4/1/2027', 'Starts Tue 4 Jan 2027', 'Starts 31 Feb', 'Race day 25 April', 'Race starts 25 April', 'Pune Half Marathon\nStarts 25 April', 'Starts 25 April (race day)',
      'Registration starts 4 Jan', 'Group A starts 4 Jan', 'Strength training starts 4 Jan', 'Starts 4 Jan or 11 Jan', 'Plan starts 4 Jan\nWeek 2 starts 18 Jan', 'Starts at 6 am', 'Start 5/10 effort',
      'From 4 Jan no runs on Friday', 'The plan does not start on 4 Jan',
    ]) assert.equal(readPlan(`${words}\n${WEEKS}`).starts, null, words)
    assert.equal(readPlan('Week 1: Tue 5 km, Sun 10 km\nStarts 11 Jan\nWeek 2: Tue 6 km, Sun 11 km').starts, null)
  })

  it('takes one of the two readings of 4/1 only when the weekday settles it', () => {
    assert.equal(start(`Starts Mon 4/1/2027\n${WEEKS}`, '2027-01-08'), '2027-01-04')
    assert.equal(start(`Starts Thu 4/1/2027\n${WEEKS}`, '2027-04-08'), '2027-04-01')
    assert.equal(start(`Starts 18/1/2027\n${WEEKS}`, '2027-01-20'), '2027-01-18')
  })

  it('goes by the days in the plan itself before those words', () => {
    assert.equal(start('Starts 4 Jan\nWeek 1 (11 Jan): Sun 10 km\nWeek 2 (18 Jan): Sun 11 km', '2027-01-12'), '2027-01-11')
    assert.equal(start('Starts 4 Jan\n2027-01-05: 5 km\n2027-01-10: 10 km', '2027-01-12'), '2027-01-05')
  })

  const MONTH = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 12 km\nWeek 4: Tue 5 km'
  it('stands beside the day of the race, when the two agree', () => {
    for (const text of [
      `Hi Sam, here is your plan! Starts Mon 4 Jan. Any questions just shout.\n${MONTH}\nSun 31 Jan: RACE DAY half marathon 21.1 km\nGood luck, Coach`,
      `Start date: 4 January 2027\n${MONTH}\n31 January 2027 - Race, 21.1 km`, `Starts Mon 4 Jan\nSun 31 Jan: race day\n${MONTH}`, `From 4th Jan\n${MONTH}\n31/1/2027: RACE`,
      'Starts Mon 4 Jan\nWeek 1 (4 Jan): Sun 10 km\nWeek 2: Sun 11 km\nSun 17 Jan: race',
    ]) assert.equal(start(text, '2027-01-08'), '2027-01-04', text)
    assert.equal(start(`Starts Mon 28 Dec\n${MONTH}\nSun 24 Jan: RACE DAY`, '2027-01-08'), '2026-12-28')
    for (const text of [
      `Starts Mon 4 Jan\n${MONTH}\nSun 7 Feb: RACE DAY`, `Starts Mon 11 Jan\n${MONTH}\nSun 31 Jan: RACE DAY 21.1 km`, `Starts Mon 4 Jan\nSun 3 Jan: race day\n${MONTH}`, `Starts 4 Jan 2027\n${MONTH}\nSun 31 Jan 2026: RACE`,
      'Starts Mon 4 Jan\nWeek 1 (11 Jan): Sun 10 km\nWeek 2: Sun 11 km\nSun 24 Jan: race',
    ]) assert.equal(readPlan(text).starts, null, text)
  })

  it('is never the start of something else, of another plan, or one that was moved', () => {
    for (const words of [
      'Injured, started 20 Dec', 'Injured\nstarted 20 Dec', 'I started 20 Dec', 'Antibiotics: start 4 Jan', 'Ibuprofen from 4 Jan', 'Physio plan starts 4 Jan', 'Rehab programme starts 4 Jan', 'Meal plan starts Mon 4 Jan',
      'New job\nStarts 4 Jan', 'Starts 4 Jan: new job', 'Work schedule starts 4 Jan', 'City race series starts 10 Jan', 'My training started 1 Nov, then I got hurt', 'Recovery plan starts 4 Jan', 'Her training starts 4 Jan',
      'Plan starts Mon 4 Jan, not Mon 11 Jan', 'Plan started Mon 4 Jan (moved to 11 Jan)', 'Plan starts 4 Jan (was 28 Dec)', 'Plan starts 4 Jan\nSorry, moved to 11 Jan', 'Plan starts 4 Jan\nActually the plan starts 11 Jan', 'Does the plan start 4 Jan?',
    ]) assert.equal(readPlan(`${words}\n${WEEKS}`).starts, null, words)
    for (const words of ['Next plan starts Mon 8 Feb', 'Marathon plan starts 8 Feb', 'Plan 2 starts 8 Feb', 'Training for the full starts 8 Feb', 'Injured, started 20 Dec']) assert.equal(readPlan(`${WEEKS}\n${words}`).starts, null, words)
  })

  it('is read under the heading of a club, with more about the plan behind it', () => {
    for (const words of [
      '*HM BATCH \u2013 16 WEEK PLAN*\nStarts Mon 4 Jan. Race Sun 25 April. Reporting 5:15 AM Cubbon Park, Queen\u2019s statue gate. Carry water.\nMon - rest. Wed - strength 30 mins (Coach Priya). Fri - rest.',
      'HM BATCH \u2013 16 WEEK PLAN\nStarts Mon 4 Jan, reporting 5:15 AM Cubbon Park', 'BEGINNER GROUP\nStarts Mon 4 Jan, all runs easy.', 'HM BATCH\nStarts Mon 4 Jan | Tue Thu Sat Sun | 5:30 AM',
      'HSR RUNNERS - HALF MARATHON PROGRAMME\nStarts Mon 4 Jan, 16 weeks, race day Sun 25 April.', '10K group plan\nStart: Mon 4 Jan. Timing 5.30 AM, KBR Park gate 2.', 'JAYANAGAR JAGUARS HM GROUP\nStarts Mon 4 Jan. Mon and Fri rest.',
      'Namaste team, HM training plan. Starts Mon 4 Jan. Hydrate well, sleep 7 hrs.', 'HM BATCH: plan starts Mon 4 Jan. Carry water.',
    ]) assert.equal(start(`${words}\n${WEEKS}`, '2027-01-08'), '2027-01-04', words)
  })

  it('is left empty under any other heading, and when what follows puts it in doubt', () => {
    for (const words of [
      'Mumbai Marathon\nStarts Sun 17 Jan. Reporting 5:15 AM.', 'Vasai Half Marathon - Group B\nStarts Sun 17 Jan. Reporting 5:15 AM.', 'YOGA BATCH\nStarts Mon 4 Jan. Timing 6 AM.', 'Keto plan\nStarts Mon 4 Jan. Carry water.',
      'Runners physio group\nStarts Mon 4 Jan', 'HM batch registration\nStarts Mon 4 Jan. Carry ID.', 'Starts Mon 4 Jan. Reporting 9 AM at the new company.', 'NEXT HM BATCH\nStarts Mon 4 Jan. Carry water.',
      'HM BATCH\nStarts Mon 4 Jan. Beginners from Mon 11 Jan.', 'HM BATCH\nStarts Mon 4 Jan. Monday 11 for beginners.', 'HM BATCH\nStarts Mon 4 Jan. Probably.', 'HM BATCH\nStarts Mon 4 Jan. Shifted to 11 Jan.', 'HM BATCH\nStarts Mon 4 Jan. Half 11 Jan.',
      'HM BATCH\nStarts Mon 4 Jan. Carry water.\nFM BATCH\nStarts Mon 11 Jan. Carry water.', 'HM BATCH\nAntibiotics from Mon 4 Jan. Carry water.',
    ]) assert.equal(readPlan(`${words}\n${WEEKS}`).starts, null, words)
    for (const words of ['HM BATCH PLAN\nStarts Mon 8 Feb', 'HYDERABAD FM BATCH\nStart date: Mon 8 Feb. Carry water.']) assert.equal(readPlan(`${WEEKS}\n${words}`).starts, null, words)
  })

  it('with no year and another weekday it is no answer, now or for a calendar', () => {
    for (const today of ['2027-01-02', '2027-01-08']) {
      assert.equal(start(`Starts Tue 4 Jan\n${WEEKS}`, today), '')
      assert.equal(firstDay(checkOf(`Starts Tue 4 Jan\n${WEEKS}`), today), '')
    }
    assert.equal(start(`Starts Mon 4 Jan\n${WEEKS}`, '2027-01-02'), '', 'it is still to come')
    assert.equal(firstDay(checkOf(`Starts Mon 4 Jan\n${WEEKS}`), '2027-01-02'), '2027-01-04')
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
  const now = planNow({ check, files: runs ? { runs } : null, from, given, started, held: null, today })
  const { found, answers, calendar } = now
  if (found) for (const week of Object.keys(found.weeks)) answers.past[week] ??= { how: 'none', typed: '' }
  if (!answers.start) answers.start = '0'
  for (const [week, typedNow] of Object.entries(change)) answers.past[week] = changedBy(answers.past[week], { how: 'other', typed: typedNow }, check.unit, calendar?.week(week))
  return { check, found, answers, rest: buildRest(check, { from, feeling, ...answers, weekday: now.weekday, today: now.today }), notice: dayNotice({ check, from, started, today }) }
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

  it('a kept plan gives the same answer when it is opened again, and holds no time of a run, and no date but the first days of weeks', () => {
    const store = new Map()
    globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
    try {
      for (const runs of [[on('2026-11-09', 12)], [on('2026-11-09', 12), on('2026-11-12', 3)], [on('2026-10-20', 9), on('2026-11-03', 8), on('2026-11-17', 5)], [on('2026-10-30', 9), on('2026-11-05', 8), on('2026-11-18', 7)]]) {
        for (const change of [{}, { 2: '4' }]) {
          const { answers, rest } = pageOf({ runs, today: '2026-11-24', change })
          keep({ text: PLAN, from: 4, started: '2026-11-02', ...answers })
          assert.deepEqual(pageOf({ given: readKept(), today: '2026-11-24' }).rest, rest)
          assert.doesNotMatch([...store.values()].join(), /T\d\d:|2026-(?!11-(?:02|09|16))/)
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
  /** `runs` are `{ day, km }` of the weeks behind, in the unit of the plan. Gives how many runs ahead were judged, 0 after a break. */
  function compare(rest, { begin, from, now, two, runs, about }, exact = false) {
    const nextWeek = begin + (from - 1) * 7
    // When each run ahead comes: on its weekday, whole weeks later when weeks were lost, and never before today.
    const lost = Math.max(0, Math.floor((now - nextWeek) / 7)) * 7
    const dayFor = (week, pos) => {
      let day = begin + (week - 1) * 7 + lost
      while (weekday(day) !== pos) day++
      return Math.max(day, now)
    }
    const days = [...runs.map(({ day }) => day), Math.min(...two.map((pos) => dayFor(from, pos)))].sort((a, b) => a - b)
    const gapAt = days.findLastIndex((day, i) => i > 0 && day - days[i - 1] >= 14)
    const isBack = !runs.length || gapAt === days.length - 1
    if (isBack || rest.state === 'back') {
      if (exact) assert.equal(rest.state === 'back', isBack, about)
      assert.equal(rest.state, 'back', about)
      noDistance(rest)
      return 0
    }
    const done = runs.filter(({ day }) => day >= days[Math.max(0, gapAt)])
    for (const one of rest.result.runs) {
      const day = dayFor(one.week, one.pos)
      const before = Math.max(0, ...done.filter((ran) => ran.day < day && ran.day >= day - 30).map((ran) => ran.km))
      const guide = Math.floor(before * 11 + 1e-6) / 10
      assert.ok((one.fitGuide ?? 0) <= guide + 1e-9, `${about}: week ${one.week} guide ${one.fitGuide}, should be ${guide}`)
      if (exact) assert.ok(Math.abs((one.fitGuide ?? 0) - guide) < 1e-9, `${about}: week ${one.week} guide ${one.fitGuide} is lower than ${guide}`)
      done.push({ day, km: one.fit })
    }
    return rest.result.runs.length
  }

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

      const judged = compare(rest, { begin, from, now, two, runs, about }, true)
      if (judged) seen.judged += judged
      else seen.back++
    }
    assert.ok(seen.back > 150 && seen.judged > 3000, JSON.stringify(seen))
  })

  /** The page with a runner in front of it: what PlanCheck.jsx does when something on it is changed. */
  function pageWith(text, today) {
    const page = { text, unit: 'km', from: null, given: NOTHING_GIVEN, files: null, started: null, held: null, today }
    const look = () => {
      const check = buildCheck({ text: page.text, unit: page.unit, longest: '10' })
      page.held = heldDay(check, page.today, page.held, page.from)
      const now = planNow({ check, ...page })
      return { check, ...now, rest: buildRest(check, { from: page.from, feeling: 'fine', ...now.answers, weekday: now.weekday, today: now.today }) }
    }
    return {
      page, look,
      write(next) {
        const [before, after] = [page.text, next].map((of) => weeksBehind(buildCheck({ text: of, unit: page.unit }), page.from))
        page.text = next
        if (before !== after) Object.assign(page, { from: null, given: NOTHING_GIVEN })
      },
      week(from) {
        const { answers } = look()
        Object.assign(page, { given: { ...answers, past: answersBefore(answers.past, page.from, from) }, from })
      },
      answer(week, how, typedNow = '') {
        const { answers, check, calendar } = look()
        page.given = { ...answers, past: { ...answers.past, [week]: changedBy(answers.past[week], { how, typed: typedNow }, check.unit, calendar?.week(week)) } }
      },
      start(typedNow) {
        const { answers, check, calendar } = look()
        page.given = startChangedBy(answers, typedNow, check.unit, calendar?.plan)
      },
      choose(runs) { page.files = addRead(page.files, { runs, skipped: [] }) },
      remove() { Object.assign(page, { files: null, given: withoutFiles(page.given) }) },
      reopen() {
        const store = new Map()
        globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
        try {
          const { answers } = look()
          keep({ text: page.text, unit: page.unit, from: page.from, ...answers, started: page.started, held: page.held })
          const { past, start, startBy, startRuns, startUnit, startDay, started, held } = readKept()
          Object.assign(page, { files: null, started, held, given: { past, start, startBy, startRuns, startUnit, startDay } })
        } finally { delete globalThis.localStorage }
      },
    }
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const dayMonth = (day) => `${new Date(day * DAY_MS).getUTCDate()} ${MONTHS[new Date(day * DAY_MS).getUTCMonth()]}`
  const dated = (day) => Array.from({ length: 9 }, (_, i) => `Week ${i + 1}, ${dayMonth(day + i * 7)}: Tue 5 km, Sun ${10 + i} km`).join('\n')
  const answerAll = (one) => {
    for (const { week, open } of one.look().rest.asked) if (open) one.answer(week, 'none')
    if (!one.look().answers.start) one.start('0')
  }

  it('the day a kept plan was worked out with stays, also when the plan has no year and ends', () => {
    const one = pageWith(dated(dayNumber('2026-11-02')), '2026-11-23')
    one.week(4)
    one.choose([on('2026-11-08', 9), on('2026-11-15', 10), on('2026-11-22', 17)])
    answerAll(one)
    assert.notEqual(one.look().rest.state, 'back')
    one.reopen()
    for (const today of ['2026-12-22', '2027-01-20', '2027-02-01', '2027-06-01', '2027-11-20']) {
      one.page.today = today
      assert.equal(one.look().started, '2026-11-02')
      noDistance(one.look().rest)
      one.reopen()
    }
  })

  it('answers from files wait for a start day, and come back with the same one', () => {
    for (const reopened of [false, true]) {
      const one = pageWith(PLAN, '2026-11-23')
      one.page.started = '2026-11-02'
      one.week(4)
      one.choose([on('2026-11-22', 17)])
      answerAll(one)
      if (reopened) one.reopen()
      else one.start('0') // stored, as after any answer
      const before = one.look().rest
      for (const started of ['', '2027-05-01', '0002-11-02']) {
        one.page.started = started
        assert.deepEqual([one.look().rest.waitsFor, one.look().rest.state, one.look().rest.next], ['start', null, []], started)
      }
      one.reopen()
      assert.equal(one.look().rest.state, null, 'an emptied day stays empty')
      one.page.started = '2026-11-02'
      assert.deepEqual(one.look().rest, before)
    }
  })

  it('no run moves with the plan, and none counts twice', () => {
    const one = pageWith(dated(dayNumber('2026-11-02')), '2026-11-22')
    one.week(3)
    one.choose([on('2026-11-08', 20)])
    answerAll(one)
    noDistance(one.look().rest)
    one.answer(1, 'other', '19.9')
    one.reopen()
    one.write(dated(dayNumber('2026-11-09')))
    const moved = one.look()
    assert.deepEqual([moved.started, moved.cleared, moved.rest.state, moved.answers], ['2026-11-09', true, null, { ...NOTHING_GIVEN }])
    one.choose([on('2026-11-08', 20)])
    const again = one.look()
    assert.deepEqual([again.answers.start, again.answers.past, again.answers.startRuns], ['20', {}, [[-1, 20_000]]])
    answerAll(one)
    noDistance(one.look().rest)
  })

  it('a distance typed before the files has its own unit, and so has every other', () => {
    const one = pageWith(PLAN.replaceAll(' km', ''), '2026-11-23')
    one.page.started = '2026-11-02'
    one.week(4)
    one.answer(3, 'other', '11')
    one.start('9')
    for (const files of [false, true]) {
      if (files) one.choose([on('2026-11-18', 12)])
      one.page.unit = 'mi'
      assert.deepEqual([one.look().answers.past[3].typed, one.look().answers.start], ['6.83', '5.59'])
      one.page.unit = 'km'
      assert.deepEqual([one.look().answers.past[3].typed, one.look().answers.start], ['11', '9'])
    }
    one.reopen()
    one.page.unit = 'mi'
    assert.deepEqual([one.look().answers.past[3].typed, one.look().answers.start], ['6.83', '5.59'])
    const old = inUnitOf({ ...NOTHING_GIVEN, past: { 3: { how: 'other', typed: '11' } }, start: '9', startBy: 'own' }, 'km')
    const { past, start } = withFiles(old, null, 'mi')
    assert.deepEqual([past[3].typed, start], ['6.83', '5.59'], 'kept before answers had a unit')
  })

  it('a distance put right does not stay behind when its files are taken out, or through “No runs” and back', () => {
    const one = pageWith(PLAN, '2026-11-23')
    one.page.started = '2026-11-02'
    one.week(4)
    one.choose([on('2026-11-09', 12)])
    answerAll(one)
    one.answer(2, 'other', '11.9')
    one.answer(2, 'none', '11.9')
    one.reopen()
    one.answer(2, 'other', '11.9')
    noDistance(one.look().rest)
    one.remove()
    assert.equal(one.look().answers.past[2], undefined)
  })

  it('400 invented runners who change the plan, the day, the unit, the week and the clock: never more than a fresh count allows', () => {
    const rng = random(20270102)
    const pick = (least, most) => least + Math.floor(rng.next() * (most - least + 1))
    const seen = { checks: 0, judged: 0, back: 0, waits: 0, lower: 0 }
    for (let n = 0; n < 400; n++) {
      let begin = dayNumber('2026-11-02') + pick(0, 30)
      let now = begin + pick(8, 50)
      const two = [pick(0, 6), pick(0, 6)].sort()
      const longs = Array.from({ length: 9 }, (_, i) => 9 + i)
      const write = () => longs.map((long, i) => `Week ${i + 1}, ${dayMonth(begin + i * 7)}: ${NAMES[two[0]]} 4, ${NAMES[two[1]]} ${long}`).join('\n')
      const ran = Array.from({ length: pick(2, 22) }, () => ({ day: pick(begin - 35, begin + 90), km: pick(5, 200) / 10 }))
      const files = () => ran.filter(({ day }) => day <= now).map(({ day, km }) => on(dateOf(day), km))
      const one = pageWith(write(), dateOf(now))
      const weekNow = () => Math.min(9, Math.max(2, Math.floor((now - begin) / 7) + pick(0, 2)))
      const log = [`from ${dateOf(begin)}, ${NAMES[two[0]]} ${NAMES[two[1]]}, today ${dateOf(now)}, ran ${ran.map(({ day, km }) => `${dateOf(day)} ${km}`)}`]
      const steps = {
        clock() { now += pick(1, 45) * (rng.next() < 0.3 ? 2 : 1); one.page.today = dateOf(now) },
        date() {
          begin = Math.min(now - 7, begin + pick(-10, 10))
          if (one.page.started) one.page.started = dateOf(begin)
          one.write(write())
        },
        distance() { longs[pick(0, 8)] = pick(6, 20); one.write(write()) },
        started() { begin = Math.min(now - 7, begin + pick(-10, 10)); one.page.started = dateOf(begin) },
        empty() { one.page.started = '' },
        unit() { one.page.unit = one.page.unit === 'km' ? 'mi' : 'km' },
        week() { one.week(weekNow()) },
        reopen() { one.reopen() },
        remove() { one.remove() },
        less() {
          const item = one.look().rest.asked.find(({ how, typed: is }) => how === 'other' && Number(is) > 2)
          if (item) one.answer(item.week, 'other', String(Math.floor(Number(item.typed) * 99) / 100))
        },
        typedFirst() {
          const { calendar, rest: { asked }, check } = one.look()
          const item = calendar && asked.find(({ open }) => open)
          if (!item) return
          const from = dayNumber(calendar.week(item.week))
          const longest = Math.max(0, ...ran.filter(({ day }) => day >= from && day < from + 7 && day <= now).map(({ km }) => km))
          if (longest) one.answer(item.week, 'other', String(inUnit(longest * 1000, check.unit)))
          one.choose(files())
        },
      }
      for (let k = 0; k < 9; k++) {
        const name = Object.keys(steps)[pick(0, Object.keys(steps).length - 1)]
        // Half of the time it is another change before anything is filled in again.
        steps[name]()
        log.push(`${name} ${dateOf(begin)} ${dateOf(now)} week ${one.page.from} ${one.page.unit}`)
        if (one.page.from === null) one.week(weekNow())
        const about = () => `${n}: ${log.join('; ')}`
        const check = () => {
          const { rest, started, calendar } = one.look()
          seen.checks++
          if (rest.state === null || rest.state === 'done') return void seen.waits++
          if (!calendar) return noDistance(rest)
          assert.equal(started, dateOf(begin), about())
          const { from, unit } = one.page
          const nextWeek = begin + (from - 1) * 7
          const behind = ran.filter(({ day }) => day <= now && day < nextWeek && day >= Math.max(begin - 30, nextWeek - 35))
            .map(({ day, km }) => ({ day, km: unit === 'mi' ? km / 1.609344 : km }))
          const judged = compare(rest, { begin, from, now, two, runs: behind, about: about() })
          if (judged) seen.judged += judged
          else seen.back++
        }
        check()
        if (rng.next() < 0.5) continue
        if (!one.look().calendar && rng.next() < 0.7) one.page.started = dateOf(begin)
        one.choose(files())
        if (one.look().calendar) answerAll(one)
        log.push(`filled, week ${one.page.from}`)
        check()
      }
    }
    assert.ok(seen.judged > 2000 && seen.back > 200 && seen.waits > 200, JSON.stringify(seen))
  })
})
