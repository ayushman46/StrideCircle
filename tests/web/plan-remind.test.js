import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildCheck as build } from '../../src/lib/plancheck.js'
import { calendarLines } from '../../src/lib/planfile.js'
import { dayNumber, isoOf, weekdayOf } from '../../src/lib/planfill.js'
import { folded, newEventId } from '../../src/lib/icsfile.js'
import { lastDay, reminderDays, reminderFile } from '../../src/lib/planremind.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })

// The calendar reminder for a kept plan. Every plan is invented.
const SUNDAY = 6
const check = buildCheck({ text: [10, 11, 12, 13, 10].map((km, i) => `Week ${i + 1}: Tue 5 km, Sun ${km} km`).join('\n'), longest: '10' })
const days = (from, started, today, weekday = SUNDAY) => {
  const found = reminderDays({ check, from, started, today, weekday })
  return found && [found.first, lastDay(found), found.count]
}
const ID = 'a1'.repeat(16)
const NOW = new Date('2026-12-30T09:08:07.654Z')
const file = (reminder, more = {}) => reminderFile(reminder, { id: ID, origin: 'https://example.com', now: NOW, ...more })
const unfolded = (text) => text.replaceAll('\r\n ', '').split('\r\n')

describe('the days of the reminder', () => {
  it('a plan that starts on a Monday: each Sunday but the last one, over the end of the year', () => {
    assert.deepEqual(days(2, '2026-12-14', '2026-12-21'), ['2026-12-27', '2027-01-10', 3])
    assert.deepEqual(days(2, '2026-12-14', '2026-12-20'), ['2026-12-27', '2027-01-10', 3], 'set on the evening week 1 ends')
  })

  it('a plan that starts on a Sunday ends its weeks on a Saturday, whatever weekday was chosen before', () => {
    assert.deepEqual(days(2, '2026-12-13', '2026-12-21', 2), ['2026-12-26', '2027-01-09', 3])
  })

  it('a clock change moves no day', () => {
    // Europe goes forward on 28 March 2027 and back on 31 October, North America on 14 March and 7 November.
    assert.deepEqual(days(2, '2027-03-08', '2027-03-15'), ['2027-03-21', '2027-04-04', 3])
    assert.deepEqual(days(2, '2027-10-18', '2027-10-25'), ['2027-10-31', '2027-11-14', 3])
  })

  it('no reminder for the last week, a plan that is over, or a day already here', () => {
    assert.deepEqual(days(4, '2026-12-07', '2026-12-28'), ['2027-01-03', '2027-01-03', 1])
    assert.equal(days(4, '2026-12-07', '2027-01-03'), null, 'today is the only day left, and the runner is here')
    assert.equal(days(5, '2026-12-07', '2027-01-04'), null)
    assert.equal(days(6, '2026-12-07', '2027-01-11'), null)
    assert.deepEqual(days(2, '2026-12-14', '2026-12-27'), ['2027-01-03', '2027-01-10', 2])
  })

  it('before the first week is over, and before it has begun, it counts from the day that was given', () => {
    assert.deepEqual(days(null, '2027-01-11', '2027-01-02'), ['2027-01-17', '2027-02-07', 4], 'kept nine days before it starts')
    assert.deepEqual(days(null, '2026-12-07', '2026-12-08'), ['2026-12-13', '2027-01-03', 4])
    assert.deepEqual(days(null, '2026-12-07', '2026-12-13'), ['2026-12-20', '2027-01-03', 3], 'the evening week 1 ends')
    assert.deepEqual(days(null, '2026-12-07', '2026-12-23'), ['2026-12-27', '2027-01-03', 2])
    for (const [started, today] of [['', '2027-01-02'], ['2026-12-07', '2027-01-05'], ['2026-12-07', '2027-02-05']]) assert.equal(days(null, started, today), null)
  })

  it('a plan left for weeks goes on from this week, and never looks back', () => {
    assert.deepEqual(days(3, '2026-11-02', '2026-12-30'), ['2027-01-03', '2027-01-10', 2])
  })

  it('without a day to count from the runner chooses, and the week that just ended is not asked about', () => {
    for (const started of ['', '2027-02-30', '2027-05-01']) assert.deepEqual(days(3, started, '2026-12-30'), ['2027-01-03', '2027-01-10', 2], started)
    assert.deepEqual(days(3, '', '2027-01-01'), ['2027-01-10', '2027-01-17', 2], 'a Friday')
    assert.deepEqual(days(3, '', '2027-01-03'), ['2027-01-10', '2027-01-17', 2], 'a Sunday')
    assert.equal(days(5, '', '2026-12-30'), null)
    for (let weekday = 0; weekday < 7; weekday++) {
      for (let add = 0; add < 7; add++) {
        const today = dayNumber('2026-12-25') + add
        const [first] = days(2, '', isoOf(today), weekday)
        assert.equal(weekdayOf(first), weekday)
        assert.ok(dayNumber(first) - today >= 3 && dayNumber(first) - today <= 9)
      }
    }
  })
})

describe('the calendar file', () => {
  const text = file({ first: '2027-01-10', count: 3 })

  it('has what RFC 5545 asks for, in a time with no zone, and ends', () => {
    const lines = unfolded(text)
    assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:') && text.endsWith('\r\nEND:VCALENDAR\r\n'))
    assert.doesNotMatch(text.replaceAll('\r\n', ''), /[\r\n]/)
    for (const line of [`UID:plan-check-${ID}`, 'DTSTAMP:20261230T090807Z', 'DTSTART:20270110T190000', 'DURATION:PT10M', 'RRULE:FREQ=WEEKLY;COUNT=3', 'URL:https://example.com/', 'ACTION:DISPLAY', 'TRIGGER:PT0M']) {
      assert.equal(lines.filter((one) => one === line).length, 1, line)
    }
    assert.doesNotMatch(text, /TZID|METHOD/)
    assert.doesNotMatch(file({ first: '2027-01-10', count: 1 }), /RRULE/)
  })

  it('made again it is the same event, and a later one', () => {
    const again = file({ first: '2027-01-17', count: 2 }, { now: new Date(NOW.getTime() + 60_000) })
    const of = (from, name) => unfolded(from).find((line) => line.startsWith(`${name}:`)).slice(name.length + 1)
    assert.equal(of(again, 'UID'), of(text, 'UID'))
    assert.equal(Number(of(again, 'SEQUENCE')), Number(of(text, 'SEQUENCE')) + 1)
    assert.ok(Number(of(text, 'SEQUENCE')) < 2 ** 31)
    assert.match(newEventId(), /^[0-9a-f]{32}$/)
    assert.notEqual(newEventId(), newEventId())
  })

  it('no line is over 75 bytes, and folding loses nothing', () => {
    for (const line of [...text.split('\r\n'), ...folded(`SUMMARY:${'né 🏃 '.repeat(40)}`).split('\r\n')]) assert.ok(Buffer.byteLength(line) <= 75, line)
    for (const line of ['', 'x'.repeat(75), 'x'.repeat(76), 'né 🏃 '.repeat(40)]) assert.equal(folded(line).replaceAll('\r\n ', ''), line)
    assert.equal(folded('x'.repeat(75)).includes('\r\n'), false)
  })

  it('says nothing about distances or health, has no data in its link, and Plan check does not read it as a run', () => {
    const words = unfolded(text).filter((line) => /^(SUMMARY|DESCRIPTION)/.test(line)).join(' ')
    assert.doesNotMatch(words, /\bkm\b|\bmi\b|pain|hurt|ill\b|injur|race|run|!|\u2014/i)
    assert.doesNotMatch(text, /plan-check[?#/]/)
    assert.match(words, /checked\.\\nOpen/, 'a line break is escaped')
    assert.deepEqual([calendarLines(text).count, calendarLines(text).left], [0, 1])
  })
})
