import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildAhead } from '../../src/lib/planahead.js'
import { beginProblem, calendarRuns, calendarWords, longAgo, notInFile, runsFile } from '../../src/lib/plancalendar.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { planFromBytes } from '../../src/lib/planfile.js'
import { dayNumber, firstDay, isoOf } from '../../src/lib/planfill.js'
import { buildRest } from '../../src/lib/planrest.js'
import { seeded } from '../engine/helpers.js'

// The runs of a plan as a calendar file. Every plan is invented.
const ID = 'b2'.repeat(16)
const NOW = new Date('2027-01-02T09:08:07.654Z')
const TODAY = '2027-01-02'
const PLAN = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 6 km, Thu 6 x 400 m, Sun 18 km\nWeek 3: Tue 5 km, Sun half marathon race'

const checked = (text, more = {}) => buildCheck({ text, longest: '11', when: '7', ...more })
const runsOf = (check, more = {}) => calendarRuns({ check, result: check.result, changed: false, started: '2027-01-04', today: TODAY, ...more })
const brief = ({ events }) => events.map(({ day, dist }) => [day, dist])
const file = (runs, now = NOW) => runsFile(runs, { id: ID, now })
const unfolded = (text) => text.replaceAll('\r\n ', '').split('\r\n')
const values = (text, name) => unfolded(text).filter((line) => line.startsWith(name)).map((line) => line.slice(line.indexOf(':') + 1))

/** What Plan check reads when it is given the file: the day and the distance of every run. */
function readBack(text, unit) {
  const { text: lines, error, note } = planFromBytes(new TextEncoder().encode(text))
  assert.equal(error, undefined)
  assert.doesNotMatch(note, /left out|repeat/)
  const check = buildCheck({ text: lines, longest: '11', when: '7' })
  assert.equal(check.unit, unit)
  assert.equal(check.skipped, 0)
  const begin = dayNumber(firstDay(check, TODAY))
  return { check, runs: check.rows.map((row) => [isoOf(begin + (row.week - 1) * 7 + row.pos), row.dist]) }
}

describe('the days of the runs', () => {
  it('on the weekdays of the plan, over the end of a year', () => {
    assert.deepEqual(brief(runsOf(checked(PLAN), { started: '2026-12-21', today: '2026-12-21' })), [['2026-12-22', 5], ['2026-12-27', 12], ['2026-12-29', 6], ['2027-01-03', 18], ['2027-01-05', 5], ['2027-01-10', 21.1]])
  })

  it('a plan that starts on a Wednesday has its Tuesday at the end of the week', () => {
    assert.deepEqual(brief(runsOf(checked(PLAN), { started: '2027-01-06' })).slice(0, 4), [['2027-01-10', 12], ['2027-01-12', 5], ['2027-01-17', 18], ['2027-01-19', 6]])
  })

  it('a 29 February is a day like any other, and there is none in 2027', () => {
    const daily = checked('Week 1: Mon 5 km, Tue 5 km, Wed 5 km, Thu 5 km')
    assert.deepEqual(brief(runsOf(daily, { started: '2028-02-28' })).map(([day]) => day), ['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02'])
    assert.deepEqual(brief(runsOf(daily, { started: '2027-02-22' })).at(-1), ['2027-02-25', 5])
    const text = file(runsOf(daily, { started: '2028-02-28' }))
    assert.deepEqual(values(text, 'DTEND'), ['20280229', '20280301', '20280302', '20280303'])
    // With no year the reader counts in one without a 29 February. The dates of the plan stand.
    // Put together here, because plan-share.test.js makes a link of every plan written out in these files, and a 29 February with no year is
    // one that it refuses, with a sentence.
    const dated = checked([[27, 'Feb', 5], [29, 'Feb', 6], [1, 'Mar', 7]].map(([day, month, km]) => `${day} ${month}: ${km} km`).join('\n'))
    assert.equal(firstDay(dated, '2027-12-01'), '2028-02-27')
    assert.deepEqual(brief(runsOf(dated, { started: '2028-02-27', today: '2027-12-01' })).map(([day]) => day), ['2028-02-27', '2028-02-29', '2028-03-01'])
  })

  it('a plan with no days gets its longest run last, and says so', () => {
    const runs = runsOf(checked('Week 1: 5 km, 12 km, 6 km\nWeek 2: 5 km, 13 km, 6 km'))
    assert.deepEqual(brief(runs), [['2027-01-04', 5], ['2027-01-07', 6], ['2027-01-10', 12], ['2027-01-11', 5], ['2027-01-14', 6], ['2027-01-17', 13]])
    assert.match(calendarWords(runs).join(' '), /names no day for them, so we chose one\./)
    assert.doesNotMatch(calendarWords(runsOf(checked(PLAN))).join(' '), /names no day/)
  })

  it('a run before today is counted and not in the file', () => {
    const runs = runsOf(checked(PLAN), { today: '2027-01-12' })
    assert.deepEqual([brief(runs)[0], runs.passed], [['2027-01-12', 6], 2])
    assert.match(calendarWords(runs).join(' '), /2 runs on days before today are not in it\./)
    assert.deepEqual(runsOf(checked(PLAN), { today: '2028-01-12' }).events, [])
  })
})

describe('the day the plan begins by its own dates', () => {
  const at = (text, today = TODAY) => firstDay(checked(text), today)
  it('with a year it is that day, and without one the next time the plan is not over', () => {
    assert.equal(at('2027-05-03: 5 km\n2027-05-09: 12 km'), '2027-05-03')
    assert.equal(at('4 Jan: 5 km\n10 Jan: 12 km'), '2027-01-04')
    assert.equal(at('28 Dec: 5 km\n3 Jan: 12 km'), '2026-12-28', 'under way over the new year')
    assert.equal(at('4 Jan: 5 km\n10 Jan: 12 km', '2027-02-01'), '2028-01-04')
    assert.equal(at(PLAN), '')
  })

  it('a typed day that cannot be right', () => {
    const say = (typed, from = null) => beginProblem(typed, { today: TODAY, from })
    for (const fine of ['', '2027-01-04', '2026-12-01', '2028-02-29']) assert.equal(say(fine), null, fine)
    assert.match(say('2027-02-29'), /with its year/)
    assert.match(say('2037-01-04'), /two years/)
    assert.equal(say('2026-12-27', 3), null, 'the week that began six days ago')
    assert.match(say('2026-12-26', 3), /over a week ago/)
    assert.equal(say('2027-01-09', 3), null)
    assert.match(say('2027-01-10', 3), /up to a week from now/, 'a longer time off is another answer')
  })
})

describe('the plan as written, and with the changes', () => {
  const check = checked(PLAN)
  const changed = runsOf(check, { changed: true })

  it('has the distances of the page, and every event says which plan it is from', () => {
    const fit = check.result.runs.map((run) => run.fit)
    assert.deepEqual(brief(changed).map(([, dist]) => dist), fit)
    assert.ok(fit[3] < 18)
    const text = file(changed)
    assert.deepEqual(values(text, 'SUMMARY'), ['Run 5 km', 'Run 12 km', 'Run 6 km', 'Run 13.2 km', 'Run 5 km', 'Race 21.1 km'])
    assert.equal(values(text, 'DESCRIPTION')[3], 'Week 2 of your plan\\, with the changes from Plan check. Your plan said 18 km.')
    assert.equal(values(text, 'DESCRIPTION')[2], 'Week 2 of your plan\\, with the changes from Plan check. This run is as in your plan.')
    assert.equal(values(file(runsOf(check)), 'DESCRIPTION')[3], 'Week 2 of your plan\\, as written. This run goes past the guide of Plan check.')
    assert.match(calendarWords(changed).join(' '), /with the changes above: 1 is shorter than your plan says\. 1 of them goes past the guide: the race\./)
    assert.match(values(text, 'DESCRIPTION')[5], /The race goes past the guide of Plan check\.$/)
    assert.doesNotMatch(values(text, 'DESCRIPTION').slice(0, 5).join(), /past the guide/)
    assert.match(calendarWords(runsOf(check)).join(' '), /of your plan as written\. 2 of them go past the guide, the race among them\./)
  })

  it('a line we could not read and a line left out are named', () => {
    assert.deepEqual(notInFile(check).map(({ why }) => why), [`Week 2, Thursday: ${check.rows.find((row) => row.dist === null).why}`])
    const id = check.rows[0].id
    const off = checked(PLAN, { edits: { [id]: { off: true } } })
    assert.deepEqual(notInFile(off).map(({ why }) => why)[0], 'Week 1, Tuesday: You left it out.')
    assert.equal(runsOf(off).events.length, 5)
    assert.equal(notInFile(check, 3).length, 0)
  })

  it('the same run has the same UID with another distance, another start and a later file, and the later file a later SEQUENCE', () => {
    const uids = (runs) => values(file(runs), 'UID').toSorted()
    assert.equal(new Set(uids(changed)).size, 6)
    assert.deepEqual(uids(runsOf(check)), uids(changed))
    assert.deepEqual(uids(runsOf(check, { started: '2027-01-06' })), uids(changed))
    const doubled = uids(runsOf(checked('Week 1: Tue 5 km, Tue 6 km, Sun 12 km')))
    assert.equal(new Set(doubled).size, 3, 'two runs on one day')
    const later = values(file(changed, new Date(NOW.getTime() + 60_000)), 'SEQUENCE')
    assert.ok(later.every((one, i) => Number(one) === Number(values(file(changed), 'SEQUENCE')[i]) + 1))
  })
})

describe('the weeks ahead of a plan under way', () => {
  const check = checked('Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km\nWeek 4: Tue 5 km, Sun 13 km race')
  const answer = (how, feeling = 'fine', more = {}) => buildRest(check, { from: 2, past: { 1: how }, feeling, start: '10', ...more })
  const ahead = (rest, started, today) => calendarRuns({ check, result: rest.result, given: rest.given, changed: true, from: 2, started, today })

  it('holds only those weeks, with the distances of that answer', () => {
    const rest = answer({ how: 'other', typed: '6' }, 'fine', { start: '5' })
    const runs = ahead(rest, '2026-12-28', TODAY)
    assert.deepEqual(brief(runs), rest.result.runs.map((run, i) => [['2027-01-05', '2027-01-10', '2027-01-12', '2027-01-17', '2027-01-19', '2027-01-24'][i], run.fit]))
    assert.ok(runs.events[1].dist < 11)
  })

  it('with whole weeks lost it moves along, and says so', () => {
    const runs = ahead(answer({ how: 'done' }), '2026-12-21', '2027-01-05')
    assert.deepEqual([brief(runs)[0], runs.moved, runs.passed], [['2027-01-05', 5], 1, 0])
    assert.match(calendarWords(runs).join(' '), /should have begun a week ago\..*If your race keeps its day, move it back/)
  })

  it('leaves out a hard session after a week with no run, with a distance or without, and names it', () => {
    const plan = checked('Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Wed 6 x 400 m, Thu 6 km tempo, Sun 10 km\nWeek 4: Tue 5 km, Thu 6 km tempo')
    const rest = buildRest(plan, { from: 3, past: { 1: { how: 'done' }, 2: { how: 'none' } }, feeling: 'fine', start: '10', today: 13 })
    assert.equal(rest.leave.length, 2)
    const runs = calendarRuns({ check: plan, result: rest.result, given: rest.given, changed: true, leave: rest.leave, lastAt: rest.lastAt, from: 3, started: '2026-12-21', today: '2027-01-03' })
    assert.deepEqual(brief(runs).map(([day]) => day), ['2027-01-05', '2027-01-10', '2027-01-12', '2027-01-14'])
    assert.deepEqual(notInFile(plan, 3, rest.leave).map(({ why }) => why), ['Wednesday', 'Thursday'].map((day) => `Week 3, ${day}: A hard session, after a week with no run. Leave it for later.`))
    assert.equal(runs.passed, 0)
  })

  it('has no run when the days gone by make it two weeks since the last one', () => {
    const plan = checked('Week 1: Tue 5 km, Sun 10 km\nWeek 2: Sun 10 km\nWeek 3: Tue 5 km, Sun 10 km')
    // Week 3 began on 4 January. Its Tuesday is gone on the 7th, so the next run in a file would be on the 10th, 14 days after the 27th.
    const rest = buildRest(plan, { from: 3, past: { 1: { how: 'done' }, 2: { how: 'none' } }, feeling: 'fine', start: '10', today: 17 })
    assert.equal(rest.lastAt, 6)
    const on = (today) => calendarRuns({ check: plan, result: rest.result, given: rest.given, changed: true, lastAt: rest.lastAt, from: 3, started: '2026-12-21', today })
    assert.deepEqual([on('2027-01-07').isBreak, on('2027-01-07').events], [true, []])
    assert.deepEqual([on('2027-01-05').isBreak, on('2027-01-05').events.length], [false, 2])
  })

  it('gives no runs when the page gives no distance: ill, hurt, or after a break', () => {
    assert.equal(answer({ how: 'done' }, 'bad').result, undefined)
    assert.equal(answer({ how: 'none' }, 'fine', { start: '0' }).result, undefined)
  })
})

describe('the file, by RFC 5545', () => {
  const check = checked(PLAN)
  const text = file(runsOf(check, { changed: true }))

  it('has its frame, CRLF alone between lines, and no line over 75 bytes', () => {
    assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:') && text.endsWith('\r\nEND:VCALENDAR\r\n'))
    assert.doesNotMatch(text.replaceAll('\r\n', ''), /[\r\n]/)
    for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line)
    assert.match(text, /\r\n /, 'a long line is folded')
  })

  it('has in each event once what it must have: an all-day event that ends the day after', () => {
    const events = unfolded(text).join('\n').split('BEGIN:VEVENT').slice(1)
    assert.equal(events.length, 6)
    for (const event of events) {
      for (const name of ['UID:', 'DTSTAMP:20270102T090807Z', 'SEQUENCE:', 'DTSTART;VALUE=DATE:', 'DTEND;VALUE=DATE:', 'SUMMARY:', 'DESCRIPTION:', 'TRANSP:TRANSPARENT', 'END:VEVENT']) {
        assert.equal(event.split(`\n${name}`).length, 2, name)
      }
      const [from, to] = [/DTSTART;VALUE=DATE:(\d{8})\n/, /DTEND;VALUE=DATE:(\d{8})\n/].map((one) => one.exec(event)[1].replace(/(....)(..)(..)/, '$1-$2-$3'))
      assert.equal(dayNumber(to) - dayNumber(from), 1)
    }
    assert.doesNotMatch(text, /VALARM|TZID|METHOD|ATTENDEE/)
  })

  it('holds no line of the plan, which may say how somebody feels', () => {
    const private_ = checked('Week 1: Tue 5 km if the sore knee allows, Sun 12 km with Maria')
    assert.doesNotMatch(file(runsOf(private_)), /knee|sore|Maria/)
  })

  it('reads back in Plan check as the same runs on the same days, in km and in miles, as written and changed', () => {
    const plans = [
      [PLAN, 'km'],
      ['Week 1: 5 km, 8.05 km, 12.5 km\nWeek 2: 6 km, 9 km, 19.75 km', 'km'],
      ['Week 1: Mon 3 miles, Sat 8 miles\nWeek 2: Mon 4 miles, Sat 14 miles\nWeek 3: Sat marathon', 'mi'],
      ['2027-02-24: 5 km\n2027-03-02: 20 km\n2027-03-14: 12 km', 'km'],
      ['Day 1: 5 km\nDay 3: 14 km\nDay 9: 10 km', 'km'],
    ]
    for (const [plan, unit] of plans) {
      const one = checked(plan)
      for (const changed of [false, true]) {
        for (const started of firstDay(one, TODAY) ? [firstDay(one, TODAY)] : ['2027-01-04', '2027-12-29', '2028-02-23']) {
          const runs = runsOf(one, { changed, started })
          const back = readBack(file(runs), unit)
          assert.deepEqual(back.runs, brief(runs), `${plan} ${changed} ${started}`)
          if (changed) assert.deepEqual(back.check.result.flags.map((run) => run.label), [], plan)
        }
      }
    }
  })

  it('is the same in every time zone', () => {
    const script = `
      import { buildCheck } from '${new URL('../../src/lib/plancheck.js', import.meta.url)}'
      import { calendarRuns, runsFile } from '${new URL('../../src/lib/plancalendar.js', import.meta.url)}'
      const check = buildCheck({ text: ${JSON.stringify('Week 1: Sat 5 km, Sun 12 km\nWeek 2: Mon 6 km')}, longest: '11', when: '7' })
      const runs = calendarRuns({ check, result: check.result, changed: false, started: '2027-03-22', today: '2027-01-02' })
      console.log(runsFile(runs, { id: 'a', now: new Date(0) }).match(/DT(?:START|END).*/g).join())`
    const said = ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Madrid', 'America/New_York', 'Asia/Kolkata'].map((TZ) =>
      execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: fileURLToPath(new URL('../..', import.meta.url)), env: { ...process.env, TZ }, encoding: 'utf8' }))
    assert.equal(new Set(said).size, 1)
    assert.match(said[0], /DATE:20270327.*DATE:20270328.*DATE:20270328.*DATE:20270329.*DATE:20270329/s)
  })
})

describe('the calendar after a week away was laid into the plan', () => {
  it('a hard session left for later is named and is not in the file, also once the new plan is in the box', () => {
    const text = `${[1, 2, 3, 4, 5].map((week) => `Week ${week}: Tue 8 km tempo, Wed 5 km, Sun ${10 + week} km`).join('\n')}\nWeek 6: Tue 5 km, Sun race 21.1 km`
    const answerTo = (plan) => {
      const check = checked(plan)
      return { check, rest: buildRest(check, { from: 2, past: { 1: { how: 'done' } }, feeling: 'fine', start: '11', startUnit: 'km', date: TODAY }) }
    }
    const before = answerTo(text)
    const away = buildAhead(before.check, before.rest, { kind: 'away', weeks: 1, week: 3 }, { started: '2026-12-28' })
    assert.ok(away.canUse)
    assert.ok(away.changes.includes('Week 4, Tuesday: a hard session in your plan. Leave it for later.'))
    const { check, rest } = answerTo(away.text)
    const runs = runsOf(check, { result: rest.result, given: rest.given, leave: rest.leave, lastAt: rest.lastAt, from: 2, started: '2026-12-28' })
    assert.deepEqual(runs.events.filter(({ week }) => week === 3 || week === 4).map(({ day }) => day), ['2027-01-20', '2027-01-24'])
    assert.ok(notInFile(check, 2, rest.leave).some((line) => /^Week 4, Tuesday/.test(line.why) && /Tue hard session for later/.test(line.text)))
    assert.match(calendarWords(runs).join(' '), /1 of them goes past the guide: the race\./)
  })
})

describe('the calendar and the day of the longest run', () => {
  const text = 'Week 1: Tue 5 km, Sun 6 km\nWeek 2: Sun 6 km\nWeek 3: Sun 6 km\nWeek 4: Sun 6 km\nWeek 5: Tue 22 km, Sun 12 km'
  const given = (when) => buildCheck({ text, longest: '20', when })

  it('the file has the distances of the answer with that day in it', () => {
    const late = (when) => runsOf(given(when), { result: given(when).result, changed: true }).events.find((run) => run.week === 5).dist
    assert.equal(given(null).result, null)
    assert.equal(late('7'), given('7').result.runs.find((run) => run.dist === 22).fit)
    assert.ok(late('21') < 10)
  })

  it('a start that does not go with that answer is said', () => {
    assert.equal(longAgo(given('21'), '2027-01-18', TODAY), null)
    assert.match(longAgo(given('7'), '2027-01-18', TODAY), /^That start is 16 days away, and you said that your longest run was up to 7 days before it\./)
    assert.match(longAgo(given('30'), '2027-02-08', TODAY), /^That start is more than 30 days away/)
    assert.equal(longAgo(given('7'), '2026-12-28', TODAY), null)
  })
})

describe('no run in a file is longer than the rule allows, by its own days', () => {
  const day = (iso) => Date.parse(iso) / 86_400_000
  const under = (check, past, today, more = {}) => {
    const started = '2026-11-30'
    const rest = buildRest(check, { from: 3, past, feeling: 'fine', start: '10', startWhen: '7', weekday: 0, today: day(today) - day(started), date: today, ...more })
    return { rest, runs: rest.result ? calendarRuns({ check, result: rest.result, given: rest.given, changed: true, leave: rest.leave, lastAt: rest.lastAt, from: 3, started, today }) : null }
  }
  const DONE = { how: 'done', typed: '' }
  const NONE = { how: 'none', typed: '' }

  it('a run on a day gone by, which nobody told us about, raises none after it', () => {
    const check = checked('Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 10 km\nWeek 3: Tue 11 km, Sun 12 km\nWeek 4: Tue 6 km, Sun 13 km\nWeek 5: Tue 6 km, Sun 10 km', { longest: '10' })
    const { rest, runs } = under(check, { 1: DONE, 2: DONE }, '2026-12-17')
    assert.equal(rest.result.runs[1].fit, 12, 'the page counts on the run of Tuesday')
    assert.deepEqual(brief(runs)[0], ['2026-12-20', 11])
    assert.match(calendarWords(runs).join(' '), /are shorter here than above\. This file counts only the runs you told us about/)
    const dated = checked('Tue 1 Dec 2026: 5 km\nSun 6 Dec 2026: 11 km\nTue 8 Dec 2026: 5 km\nSun 13 Dec 2026: 12 km\nTue 15 Dec 2026: 5 km\nSun 20 Dec 2026: 13 km\nSun 27 Dec 2026: 14 km\nSun 3 Jan 2027: 10 km', { longest: '10' })
    const first = calendarRuns({ check: dated, result: dated.result, changed: true, started: firstDay(dated, '2026-12-17'), today: '2026-12-17' })
    assert.deepEqual(brief(first)[0], ['2026-12-20', 11])
    assert.equal(first.changed, true)
  })

  it('a session left for later ends no break, in the file and on the page', () => {
    const text = (third) => `Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: ${third}\nWeek 4: Tue 6 km, Sun 13 km\nWeek 5: Tue 6 km, Sun 10 km`
    const { rest, runs } = under(checked(text('Tue 6 km, Thu tempo 6 km, Sun 12 km')), { 1: DONE, 2: NONE }, '2026-12-17')
    assert.notEqual(rest.state, 'back', 'Tuesday can still be run today')
    assert.deepEqual([runs.events, runs.isBreak], [[], true])
    assert.equal(under(checked(text('Tue tempo 6 km, Sun 12 km')), { 1: DONE, 2: NONE }, '2026-12-14').rest.state, 'back')
    const heavy = under(checked(text('Tue 5 km, Thu tempo 11 km, Sun 12 km')), { 1: DONE, 2: NONE }, '2026-12-14').rest
    assert.ok(heavy.result.runs.find((run) => run.pos === 6 && run.week === 3).fit <= 11)
  })

  it('a week that begins midweek is counted in the order of its days', () => {
    const check = checked('Week 1: Tue 9 km, Sun 12 km\nWeek 2: Sun 5 km', { longest: '4' })
    assert.deepEqual(brief(calendarRuns({ check, result: check.result, changed: true, started: '2026-12-02', today: '2026-12-01' })).slice(0, 2), [['2026-12-06', 4.4], ['2026-12-08', 4.4]])
  })

  it('a longest run of 30 days before counts on the first day of the plan and not on the next', () => {
    const first = (text, started) => {
      const check = checked(text, { longest: '10', when: '30' })
      return brief(calendarRuns({ check, result: check.result, changed: true, started: started ?? firstDay(check, '2026-11-25'), today: '2026-11-25' }))[0]
    }
    // A plan with dates begins on its first date, here a Tuesday. One with weekdays begins on the day its week 1 does.
    assert.deepEqual(first('Tue 1 Dec 2026: 4 km\nSun 6 Dec 2026: 8 km'), ['2026-12-01', 4])
    assert.equal(first('Week 1: Tue 4 km, Sun 8 km', '2026-11-30'), undefined)
  })

  it('ends before two weeks with no run, as written too', () => {
    const check = checked('Week 1: Tue 5 km, Sun 12 km\nWeek 4: Sun 12 km\nWeek 5: Sun 12 km')
    for (const changed of [false, true]) {
      const runs = runsOf(check, { changed })
      assert.deepEqual([runs.events.length, runs.dropped], [2, 2])
      assert.match(calendarWords(runs).join(' '), /2 later runs are not in it: two weeks or more with no run come before/)
    }
  })

  it('holds for random plans, answers and days, by a model that knows only the rule', () => {
    const random = seeded(20270102)
    const int = (from, to) => from + Math.floor(random() * (to - from + 1))
    const pick = (list) => list[int(0, list.length - 1)]
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    const guide = (dist) => Math.floor((Math.floor(dist * 100 + 1e-6) * 11) / 100 + 1e-9) / 10
    const seen = { first: 0, under: 0, runs: 0, none: 0, gone: 0, left: 0 }
    for (let n = 0; n < 3200; n++) {
      const start = day('2026-11-30') + pick([0, 0, 0, 2, 5])
      const weekday = (start + 3) % 7
      const weeks = int(3, 8)
      const plan = []
      let long = int(4, 15)
      const lines = Array.from({ length: weeks }, (_, i) => {
        if (random() < 0.08 && i > 0) return `Week ${i + 1}: rest`
        long = Math.max(3, long + pick([1, 1, 2, 3, 5, -3, 0]))
        const session = pick(['', '', 'tempo ', 'intervals'])
        const parts = [[1, int(2, long), ''], ...(session ? [[3, session === 'intervals' ? null : int(2, long + 2), session]] : []), [6, long, '']]
        for (const [pos, dist, what] of parts) plan.push({ week: i + 1, day: start + i * 7 + ((pos - weekday + 7) % 7), dist, hard: what !== '' })
        return `Week ${i + 1}: ${parts.map(([pos, dist, what]) => `${names[pos]} ${what}${dist === null ? '' : `${dist} km`}`).join(', ')}`
      })
      const typed = int(3, 16)
      const when = pick(['7', '14', '21', '30'])
      const check = buildCheck({ text: lines.join('\n'), longest: String(typed), when })
      const isUnder = random() < 0.65
      const from = isUnder ? int(2, Math.min(5, weeks)) : null
      const today = isUnder ? start + (from - 1) * 7 + pick([0, 0, 1, 2, 3, 4, 6, 8, 15]) : start + int(-12, 25)
      const iso = (number) => new Date(number * 86_400_000).toISOString().slice(0, 10)
      const late = isUnder ? Math.floor((today - start - (from - 1) * 7) / 7) * 7 : 0

      // What the runner told us: the typed run, which makes no break up to the plan, and the weeks behind.
      const told = [{ since: start - Number(when), until: start - 1, dist: typed }]
      let runs
      let leave = []
      let asked = check.needsWhen
      if (isUnder) {
        const past = {}
        for (let week = 1; week < from; week++) {
          const own = plan.filter((run) => run.week === week && run.dist !== null)
          const how = own.length ? pick(['done', 'done', 'none', 'other']) : 'none'
          const ran = int(2, 16)
          past[week] = { how, typed: how === 'other' ? String(ran) : '' }
          if (how === 'done') told.push(...own.map((run) => ({ since: run.day, until: run.day, dist: run.dist })))
          // Only the longest run of that week is known, on any of its days. Each rule takes the day that is the more careful one for it.
          const begins = start + (week - 1) * 7
          if (how === 'other') told.push({ since: begins + 6, until: begins, at: begins, dist: ran })
        }
        const rest = buildRest(check, { from, past, feeling: 'fine', start: String(typed), startWhen: when, weekday, today: today - start, date: iso(today), lastRun: iso(today - int(0, 16)) })
        // The day of the last run is then the runner's word and not the model's.
        if (!rest.result || rest.asksLast) continue
        asked = rest.asksWhen
        leave = plan.filter((run) => run.week === from && run.hard && past[from - 1].how === 'none')
        runs = calendarRuns({ check, result: rest.result, given: rest.given, changed: true, leave: rest.leave, lastAt: rest.lastAt, from, started: iso(start), today: iso(today) })
        const page = new Map(rest.result.runs.map((run) => [run.id, run.fit]))
        for (const run of runs.events) assert.ok(run.dist <= page.get(run.id), 'never longer than the page')
      } else {
        runs = calendarRuns({ check, result: check.result, changed: true, started: iso(start), today: iso(today) })
        // "In the past 30 days" ends today: a run of that time makes no break before today.
        told[0].until = Math.max(start - 1, today)
      }
      seen[isUnder ? 'under' : 'first']++
      if (runs.passed) seen.gone++
      if (leave.length) seen.left++
      if (!runs.events.length) seen.none++

      // Sessions with no distance are runs too: still ahead, and not left for later.
      const others = plan.filter((run) => run.dist === null && run.week >= (from ?? 1) && !leave.includes(run)).map((run) => run.day + late).filter((one) => one >= today)
      const before = [...told]
      const context = () => JSON.stringify({ lines, typed, when, from, today: iso(today), start: iso(start), told, events: runs.events })
      for (const event of runs.events) {
        const on = day(event.day)
        seen.runs++
        assert.ok(on >= today)
        const marks = [...before, ...others.filter((one) => one < on).map((one) => ({ since: one, until: one })), { since: on, until: on }].sort((a, b) => a.since - b.since)
        let rested = -Infinity
        let until = marks[0].until
        for (const mark of marks) {
          if (mark.since - until >= 14) rested = mark.since
          until = Math.max(until, mark.until)
        }
        assert.ok(rested < on, `no distance after two weeks with no run ${context()}`)
        const most = Math.max(0, ...before.filter((run) => run.dist && run.since >= rested && run.since < on && (run.at ?? run.since) >= on - 30).map((run) => run.dist))
        // A longest run whose day changes nothing on the page is not asked about, so it can have been on any day of the 30.
        const free = typed > most && rested === -Infinity && !asked && (from ?? 1) <= 5 && start - 1 >= on - 30 ? typed : 0
        if (event.state === 'within') assert.ok(event.dist <= guide(Math.max(most, free)) + 1e-9, `${event.dist} on ${event.day}, ${most} ${context()}`)
        else assert.ok(event.state === 'beyond' || (event.state === 'past' && event.last), context())
        before.push({ since: on, until: on, dist: event.dist })
      }
    }
    for (const [what, number] of Object.entries(seen)) assert.ok(number > 50, `${what} ${number}`)
  })
})
