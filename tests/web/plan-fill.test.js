import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readPlan } from '../../shared/engine/plan-read.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { addRead, dayNumber, dayOfRun, fillFromRuns, inUnit, planStart, readWords, skippedLines, startProblem, startWords, weekdayOf, weekWords, withFiles, withoutFiles } from '../../src/lib/planfill.js'
import { forget, keep, readKept } from '../../src/lib/plankeep.js'
import { random } from '../providers/fuzz-lib.js'
import { buildRest } from '../../src/lib/planrest.js'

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
    assert.equal(found.start, '9', '3 October is 30 days before 2 November, and 2 October is not')
    assert.deepEqual([found.total, found.used, found.weeks[1].runs, found.before.runs], [9, 7, 3, 2])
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
    assert.equal(some.start, null)
    const { past, start } = withFiles({ past: {}, start: '', startBy: null }, some)
    const rest = buildRest(checkOf(), { from: 4, past, feeling: 'fine', start })
    assert.deepEqual(rest.asked.map(({ how, file, open }) => [how, file, open]), [['other', true, false], [null, false, true], ['other', true, false]])
    assert.deepEqual([rest.waitsFor, rest.state], ['weeks', null])
    assert.match(weekWords(some.weeks[2], { file: false, how: null }, 'km'), /^No run in your files from Monday,? 9 November to Sunday,? 15 November\. They may not hold every run, so we ask you\.$/)
    assert.match(startWords(some.before, false, false, 'km'), /^No run in your files from these days\./)
  })

  it('the runner’s own answer stands, and the files are shown beside it', () => {
    const mine = { past: { 1: { how: 'done', typed: '' }, 2: { how: 'none', typed: '' } }, start: '', startBy: 'own', startDay: null }
    const found = fill([run('2026-10-20T10:00:00Z', 7), run('2026-11-08T10:00:00Z', 9), run('2026-11-22T10:00:00Z', 12)])
    const answers = withFiles(mine, found)
    assert.deepEqual([answers.past[1].how, answers.past[2].how, answers.past[3].typed], ['done', 'none', '12'])
    assert.equal(answers.start, '', 'an emptied box is not filled in again while the runner types')
    assert.match(weekWords(found.weeks[1], answers.past[1], 'km'), /^Your files say 9\.0 km, on Sunday,? 8 November\./)
    assert.deepEqual(withoutFiles(answers), mine)
  })

  it('answers kept from files stay when new files do not hold their week', () => {
    const kept = { past: { 1: { how: 'other', typed: '8', file: true }, 3: { how: 'other', typed: '7', file: true } }, start: '9', startBy: 'file', startDay: -5 }
    const answers = withFiles(kept, fill([run('2026-11-22T10:00:00Z', 12)]))
    assert.deepEqual([answers.past[1].typed, answers.past[3].typed, answers.start, answers.startBy], ['8', '12', '9', 'file'])
    assert.deepEqual(withFiles(kept, null), kept)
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
    assert.deepEqual([typed(found), found.start], [{ 1: '6.21' }, '4.97'])
    assert.match(weekWords(found.weeks[1], { how: 'done', file: false }, 'mi'), /6\.21 mi/)
  })

  it('a run too short or too long for an answer is counted, and is no answer', () => {
    const found = fill([run('2026-11-08T10:00:00Z', 0.4), run('2026-11-09T10:00:00Z', 300)])
    assert.deepEqual([found.past, found.short, found.used], [{}, 2, 0])
    assert.match(readWords({ runs: [1, 2] }, found, 1).lines.join(' '), /2 runs were left out, too short or too long to count/)
  })
})

describe('run files: what was read', () => {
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

describe('a break is counted in the days that were really run', () => {
  const none = { how: 'none', typed: '' }
  const START = '2026-11-02' // a Monday
  const on = (days, km, started = START) => run(new Date((dayNumber(started) + days) * 86_400_000 + 36_000_000).toISOString(), km)
  /** The plan under way, with "No runs" for each week the files have none for, and 0 for the days before it. */
  const answer = (runs, { from, check = checkOf(), started = START, change = {}, feeling = 'fine' }) => {
    const found = fill(runs, { check, from, started, today: '2027-03-01' })
    const filled = withFiles({ past: {}, start: '', startBy: null }, found)
    for (const week of Object.keys(found.weeks)) filled.past[week] ??= none
    const answers = { ...filled, start: filled.start || '0', past: { ...filled.past, ...change } }
    return { answers, rest: buildRest(check, { from, feeling, weekday: weekdayOf(started), ...answers }) }
  }
  const noDistance = (rest) => assert.deepEqual([rest.state, rest.next, rest.later, rest.notes, rest.changed, rest.copied], ['back', [], [], [], '', ''])

  it('13, 14 and 15 days, with the long run early or late in its week', () => {
    // The first run ahead is the Tuesday of week 4, day 22, or in the other plan its Saturday, day 26.
    const late = checkOf(PLAN.replaceAll('Tue', 'Sat'))
    for (const [check, from, day, gap] of [
      [checkOf(), 4, 9, 13], [checkOf(), 4, 8, 14], [checkOf(), 4, 7, 15],
      [late, 4, 13, 13], [late, 4, 12, 14], [late, 4, 11, 15],
    ]) {
      const { rest } = answer([on(day, 12)], { check, from })
      if (gap >= 14) noDistance(rest)
      else assert.ok(rest.next.length > 0 && rest.state !== 'back', `${gap} days`)
    }
  })

  it('a shorter run later in the week ends the break', () => {
    noDistance(answer([on(7, 12)], { from: 4 }).rest)
    const { answers, rest } = answer([on(7, 12), on(10, 3)], { from: 4 })
    assert.deepEqual([answers.past[2].typed, answers.past[2].days], ['12', [0, 3]])
    assert.notEqual(rest.state, 'back')
  })

  it('one missed week between two weeks with runs is measured from the last run to the first', () => {
    // Day 6, then days 15 and 20: 9 days apart, so the 20 km still counts. Then days 0 and 20: it does not.
    const before = ([a, b]) => answer([on(a, 20), on(b, 3), on(20, 4)], { from: 4 }).rest.result.runs[0].before
    assert.equal(before([6, 15]), 20)
    assert.equal(before([0, 15]), 4)
  })

  it('the last run before the plan has its real day too', () => {
    noDistance(answer([on(-10, 9)], { from: 2, check: checkOf(PLAN.replace('Week 2: Tue', 'Week 2: Mon')) }).rest)
    assert.notEqual(answer([on(-5, 9)], { from: 2 }).rest.state, 'back')
  })

  it('an answer the runner changed stands on the day of the plan, as a typed one does', () => {
    const typedAnswer = { how: 'other', typed: '11' }
    noDistance(answer([on(7, 12)], { from: 4 }).rest)
    const { rest } = answer([on(7, 12)], { from: 4, change: { 2: typedAnswer } })
    assert.notEqual(rest.state, 'back')
    assert.deepEqual(rest.next, buildRest(checkOf(), { from: 4, feeling: 'fine', start: '0', past: { 1: none, 2: typedAnswer, 3: none } }).next)
  })

  it('a kept plan gives the same answer when it is opened again, and holds no date or time of a run', () => {
    const store = new Map()
    globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
    try {
      for (const runs of [[on(7, 12)], [on(7, 12), on(10, 3)], [on(-20, 9), on(1, 8)], [on(-2, 9), on(3, 8), on(16, 7)]]) {
        const { answers, rest } = answer(runs, { from: 4 })
        keep({ text: PLAN, from: 4, started: START, ...answers })
        const kept = readKept()
        assert.deepEqual(buildRest(checkOf(), { ...kept, feeling: 'fine', weekday: weekdayOf(kept.started) }), rest)
        assert.doesNotMatch([...store.values()].join(), /T\d\d:|2026-(?!11-02)/)
      }
      forget()
    } finally { delete globalThis.localStorage }
  })

  it('a clock change does not make a break shorter or longer', () => {
    for (const zone of ['Europe/Madrid', 'America/New_York']) for (const [started, year, month, day] of [['2026-10-19', 2026, 9, 19], ['2026-03-02', 2026, 2, 2], ['2026-03-23', 2026, 2, 23]]) inZone(zone, () => {
      for (const [days, gap] of [[9, 13], [8, 14], [7, 15]]) for (const hour of [0, 23]) {
        const { rest } = answer([run(new Date(year, month, day + days, hour, 30).toISOString(), 12, null)], { from: 4, started })
        assert.equal(rest.state === 'back', gap >= 14, `${zone} ${started} ${gap} days`)
      }
    })
  })

  it('400 invented runners: “back” exactly when the real dates are 14 days or more apart', () => {
    const rng = random(20270101)
    const pick = (least, most) => least + Math.floor(rng.next() * (most - least + 1))
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    let backs = 0
    for (let n = 0; n < 400; n++) {
      const begin = dayNumber(START) + pick(0, 40)
      const started = new Date(begin * 86_400_000).toISOString().slice(0, 10)
      const from = pick(2, 8)
      const [one, two] = [pick(0, 6), pick(0, 6)].sort()
      const check = checkOf(Array.from({ length: 9 }, (_, i) => `Week ${i + 1}: ${names[one]} 5 km${two > one ? `, ${names[two]} ${10 + i} km` : ''}`).join('\n'))
      const least = from - 1 < 5 ? -30 : (from - 6) * 7
      const days = Array.from({ length: pick(0, 4) }, () => pick(least, (from - 1) * 7 - 1))
      const { rest } = answer(days.map((day) => on(day, pick(1, 15), started)), { from, check, started })
      // The date of the next planned run: the first of its weekdays on or after the day the week begins.
      let next = begin + (from - 1) * 7
      while (![one, two].includes((new Date(next * 86_400_000).getUTCDay() + 6) % 7)) next++
      const isBreak = !days.length || next - (begin + Math.max(...days)) >= 14
      if (isBreak) backs++
      assert.equal(rest.state === 'back', isBreak, `${n}: week ${from} from ${started}, ${names[one]} ${names[two]}, ran ${days}`)
      if (isBreak) noDistance(rest)
    }
    assert.ok(backs > 80 && backs < 320, `${backs} breaks`)
  })
})
