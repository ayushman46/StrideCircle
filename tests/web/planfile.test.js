import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildCheck as build } from '../../src/lib/plancheck.js'
import { calendarLines, MAX_FILE, planFromBytes, planFromFile } from '../../src/lib/planfile.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })

// Files that hold a plan. Every one is invented here.
const bytes = (text) => new TextEncoder().encode(text)
const event = (day, title, about = '') => `BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:${day}\r\nSUMMARY:${title}\r\n${about ? `DESCRIPTION:${about}\r\n` : ''}END:VEVENT\r\n`
const calendar = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR\r\n`

describe('a plan from a file', () => {
  it('an event that repeats is read once, and the page says so', () => {
    const repeats = event('20270105', 'Run 5 km').replace('END:', 'RRULE:FREQ=WEEKLY;COUNT=8\r\nEND:')
    assert.equal(planFromBytes(bytes(calendar(repeats))).note, '1 event read from the calendar file. 1 event repeats: only its first day is read.')
  })

  it('a long description is not cut inside a number', () => {
    const read = planFromBytes(bytes(calendar(event('20270110', 'Long run', `${'x '.repeat(96)}then 18 km easy`))))
    assert.ok(!/\d$/.test(read.text) || read.text.endsWith('18'), read.text)
    assert.ok(!read.text.endsWith(' 1'), read.text)
  })

  it('a calendar becomes one line for each run, in the order of the days', () => {
    const file = calendar(
      event('20270117', 'Long run', 'Easy and relaxed.\\nTotal distance: 13 km\\, all on flat roads'),
      event('20270104', 'Easy run 5 km'),
      event('20270110', 'Long run 12 km', 'Warm up for 2 km.'),
      event('20270105', 'Dentist'),
      event('20270106', 'Rest day'),
    )
    const read = planFromBytes(bytes(file))
    assert.equal(read.text, [
      '2027-01-04: Easy run 5 km', '2027-01-06: Rest day', '2027-01-10: Long run 12 km',
      '2027-01-17: Long run, Easy and relaxed., Total distance: 13 km, all on flat roads',
    ].join('\n'))
    assert.equal(read.note, '4 events read from the calendar file. 1 was left out: no distance and no word about running.')
    const check = buildCheck({ text: read.text, longest: '11' })
    assert.deepEqual(check.result.runs.map((run) => `${run.label} ${run.dist}`), ['Week 1, 4 January 5', 'Week 1, 10 January 12', 'Week 2, 17 January 13'])
    assert.equal(check.read.rests, 1)
  })

  it('folded lines, and a time in UTC on the clock of this device', () => {
    const { text } = calendarLines('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270104T120000Z\nSUMMARY:Easy run of 5\n  km by the river\nEND:VEVENT\nEND:VCALENDAR')
    assert.equal(text, '2027-01-04: Easy run of 5 km by the river')
  })

  it('a CSV is given on as it is, also as Excel saves it', () => {
    const csv = 'Week,Mon,Wed,Sun\r\n1,5 km,6 km,12 km\r\n'
    assert.deepEqual(planFromBytes(bytes(csv)), { text: csv, note: null })
    assert.equal(planFromBytes(bytes(`\ufeff${csv}`)).text, csv)
    const wide = new Uint8Array(2 + csv.length * 2)
    wide.set([0xff, 0xfe])
    for (let i = 0; i < csv.length; i++) wide[2 + i * 2] = csv.charCodeAt(i)
    assert.equal(planFromBytes(wide).text, csv)
  })

  it('a file that holds no text says what to do instead', async () => {
    assert.match(planFromBytes(bytes('%PDF-1.7')).error, /^This is a PDF\. .*paste it here\.$/)
    assert.match(planFromBytes(bytes('PK\u0003\u0004')).error, /^This is an Excel or Word file\./)
    assert.match(planFromBytes(new Uint8Array([1, 0, 0, 2])).error, /could not read this file/)
    assert.equal(planFromBytes(bytes(' \n')).error, 'This file is empty.')
    assert.equal(planFromBytes(bytes(calendar(event('20270105', 'Dentist')))).error, 'We found no runs in this calendar file.')
    assert.match((await planFromFile({ size: MAX_FILE + 1 })).error, /too big/)
    assert.match((await planFromFile({ size: 5, arrayBuffer: async () => { throw new Error('gone') } })).error, /could not open/)
  })
})
