import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { distanceIn, MAX_CHARS, MAX_LINES, readPlan, WHY } from '../../shared/engine/plan-read.js'
import { buildCheck as build, planWithChanges } from '../../src/lib/plancheck.js'
import { seeded } from './helpers.js'
import { worked } from '../support/worked.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })

// Every plan here is invented for this file: no real person's plan, and none copied from a book, an app or a site.

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const KEY = new Map(Object.entries(WHY).map(([key, words]) => [words, key]))
const place = (row) => `w${row.week}${row.when ? ` ${row.when}` : row.pos === null ? '' : ` ${DAYS[row.pos]}`}`
/** One row as a few letters: 'w5 Sun 18km', 'w2 8?' (no unit), 'w3 Sun 21.1km race', 'w1 Wed !interval' (not checked). */
const brief = (row) =>
  row.dist === null ? `${place(row)} !${KEY.get(row.why)}` : `${place(row)} ${row.dist}${row.unit ?? '?'}${row.race ? ' race' : ''}`
const rowsOf = (text, options) => readPlan(text, options).rows.map(brief)

const PLANS = [
  ['one line for each week', 'Week 1: 5k, 8k, 12k long\nWeek 2: 5k, 8k, 13k long', {},
    ['w1 5km', 'w1 8km', 'w1 12km', 'w2 5km', 'w2 8km', 'w2 13km']],
  ['one line for each day, and a new week when the days start again', 'Mon 5 km easy\nWed 8 km steady\nSun 12 km long\nMon 5 km easy\nSun 14 km long', {},
    ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 14km']],
  ['days under week headings, with rest days and a dash', 'Week 3\nMonday: Rest\nTuesday: 6km\nWednesday: -\nSaturday: 10 km\nWeek 4\nTuesday: 7km', {},
    ['w3 Tue 6km', 'w3 Sat 10km', 'w4 Tue 7km']],
  ['days inside a week line', 'Week 1 - Tue 5k, Thu 6k, Sun 12k\nWk 2: Tue 5k; Thu rest; Sun 13k', {},
    ['w1 Tue 5km', 'w1 Thu 6km', 'w1 Sun 12km', 'w2 Tue 5km', 'w2 Sun 13km']],
  ['a comma as the decimal point, and a list with commas, which takes the unit the plan names', 'Week 1: 6,5 km, 8,5 km and 12 km\nWeek 2: 5,8,14 km', {},
    ['w1 6.5km', 'w1 8.5km', 'w1 12km', 'w2 5km', 'w2 8km', 'w2 14km']],
  ['miles in three spellings', 'Mon 3 mi\nWed 5 miles\nSat 1 mile\nSun 10 miles long run', {},
    ['w1 Mon 3mi', 'w1 Wed 5mi', 'w1 Sat 1mi', 'w1 Sun 10mi']],
  ['a range takes the longer end', 'Sat 8-10 km easy\nSun 14 to 16 km\nMon 5–6k', {},
    ['w1 Sat 10km', 'w1 Sun 16km', 'w2 Mon 6km']],
  ['half marathon and marathon as words are races', 'Week 9: 5 km, 10 km\nWeek 10: 5 km, half marathon\nWeek 20: Marathon!', {},
    ['w9 5km', 'w9 10km', 'w10 5km', 'w10 21.1km race', 'w20 42.2km race']],
  ['marathon pace, and a plan called a marathon plan, are not runs', 'My first marathon plan\nMon 10 km at marathon pace\nTue 8 km at half-marathon pace\nWed 6 km @ 10k pace', {},
    ['w1 !none', 'w1 Mon 10km', 'w1 Tue 8km', 'w1 Wed 6km']],
  ['time, repeats and cross-training are not checked', 'Mon 45 min easy\nTue 6 x 800 m\nWed cross-train\nThu 1:15 long run\nFri 8 x 400m with 200m jog\nSat bike 30 km\nSun 12 km', {},
    ['w1 Mon !time', 'w1 Tue !interval', 'w1 Wed !notRun', 'w1 Thu !time', 'w1 Fri !interval', 'w1 Sat !notRun', 'w1 Sun 12km']],
  ['repeats with a total that is written', 'Tue: 6 x 800 m, 9 km total\nThu: 2 km warm up, 5 x 1 km, 2 km cool down (total 11 km)\nSat: 10 km incl. 6 x 400 m\nSun: 3 km warm up, 4 km tempo, 2 km cool down', {},
    ['w1 Tue 9km', 'w1 Thu 11km', 'w1 Sat 10km', 'w1 Sun !parts']],
  ['two runs on one day', 'Mon 5 km AM + 8 km PM\nTue 6 km', {},
    ['w1 Mon 5km', 'w1 Mon 8km', 'w1 Tue 6km']],
  ['a weekly total is left out', 'Week 1: 5k, 8k, 12k (25k total)\nWeek 2: 5k, 8k, 14k = 27k\nWeek 3: 30 km total', {},
    ['w1 5km', 'w1 8km', 'w1 12km', 'w2 5km', 'w2 8km', 'w2 14km', 'w3 !weekTotal']],
  ['numbers with no unit ask for one', 'Week 1: 5, 8, 12\nWeek 2: 6, 8, 14', {},
    ['w1 5?', 'w1 8?', 'w1 12?', 'w2 6?', 'w2 8?', 'w2 14?']],
  ['the answer to that question fills them in', 'Week 1: 5, 8, 12', { unit: 'mi' },
    ['w1 5mi', 'w1 8mi', 'w1 12mi']],
  ['a line that names the unit settles it', 'All distances in miles\nWeek 1: 3, 5, 8', {},
    ['w1 !none', 'w1 3mi', 'w1 5mi', 'w1 8mi']],
  ['a table with a header of days, pasted from a spreadsheet', 'Week\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tTotal\n1\t5 km\tRest\t6 km\t-\t\t5 km\t12 km\t28 km\n2\t5 km\tRest\t7 km\t-\t\t5 km\t14 km\t31 km', {},
    ['w1 Mon 5km', 'w1 Wed 6km', 'w1 Sat 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Wed 7km', 'w2 Sat 5km', 'w2 Sun 14km']],
  ['a column called Km names the unit of the table', 'Wk\tMon\tWed\tSun\tKm\n1\t5\tRest\t12\t17\n2\t6\t\t14\t20', {},
    ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 6km', 'w2 Sun 14km']],
  ['a parkrun is 5 km', 'Week 1: Tue 4 km, Sat parkrun, Sun 8 km', {},
    ['w1 Tue 4km', 'w1 Sat 5km', 'w1 Sun 8km']],
  ['the same table with bare numbers', 'Week\tMon\tWed\tSun\nWeek 1\t5\t6\t12\nWeek 2\t5\t\t14', {},
    ['w1 Mon 5?', 'w1 Wed 6?', 'w1 Sun 12?', 'w2 Mon 5?', 'w2 Sun 14?']],
  ['a table with a header of weeks', '\tWeek 1\tWeek 2\tWeek 3\nMon\t5 km\t5 km\t6 km\nThu\t40 min\t8 km\trest\nSun\t12 km\t14 km\thalf marathon\nTotal\t17\t27\t27', {},
    ['w1 Mon 5km', 'w2 Mon 5km', 'w3 Mon 6km', 'w1 Thu !time', 'w2 Thu 8km', 'w1 Sun 12km', 'w2 Sun 14km', 'w3 Sun 21.1km race']],
  ['a table from a web page, with bars', '| Week | Mon | Wed | Sun |\n|------|-----|-----|-----|\n| 1 | 5 km | 8 km | 12 km |\n| 2 | 5 km | - | 14 km |', {},
    ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 14km']],
  ['a week and seven cells with no header are Monday to Sunday', 'Week 1\t5 km\tRest\t6 km\tRest\t5 km\tRest\t12 km\nWeek 2\t5 km\tRest\t7 km\tRest\t5 km\tRest\t13 km', {},
    ['w1 Mon 5km', 'w1 Wed 6km', 'w1 Fri 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Wed 7km', 'w2 Fri 5km', 'w2 Sun 13km']],
  ['a day and its run in two cells', 'Mon\t5 km\teasy\nWed\t8 km\tsteady\nSun\t12 km\tlong', {},
    ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 12km']],
  ['real dates with the month as a word', '3 March: 5 km\n5 March: 8 km\n9 March: 12 km\n12 Mar 6 km\nApril 2nd - 10 km', {},
    ['w1 3 March 5km', 'w1 5 March 8km', 'w1 9 March 12km', 'w2 12 March 6km', 'w5 2 April 10km']],
  ['dates in numbers, where the order of the lines says which is the day', '28/02 5 km\n02/03 8 km\n05/03 12 km', {},
    ['w1 28 February 5km', 'w1 2 March 8km', 'w1 5 March 12km']],
  ['the same for month first', '03/04 5 km\n03/06 8 km\n03/09 12 km', {},
    ['w1 4 March 5km', 'w1 6 March 8km', 'w1 9 March 12km']],
  ['dates that can be read both ways are not placed until the runner says', '01/02 5 km\n03/04 8 km', {},
    ['w1 5km', 'w1 8km']],
  ['and then they are', '01/02 5 km\n03/04 8 km', { dateOrder: 'mdy' },
    ['w1 2 January 5km', 'w9 4 March 8km']],
  ['ISO dates, and a year that turns', '2026-12-28 Mon: 5 km\n2026-12-30: 8 km\n2027-01-03: 12 km\n2027-01-10: 13 km', {},
    ['w1 28 December 5km', 'w1 30 December 8km', 'w1 3 January 12km', 'w2 10 January 13km']],
  ['bullets, emoji, bold and odd spaces', '**Week 1**\n• 🏃 Tuesday – 5\u00a0km easy 😀\n- Thursday — 6\u2009km\n* Sunday: 12 km long 🎉\n## Week 2\n> Tuesday: 5 km\n[x] Sunday:   13 km', {},
    ['w1 Tue 5km', 'w1 Thu 6km', 'w1 Sun 12km', 'w2 Tue 5km', 'w2 Sun 13km']],
  ['runs under a week heading with no days', 'Week 1\n- 5 km easy\n- 8 km steady, relaxed\n- 12 km long\nWeek 2\n- 5 km easy\n- 14 km long', {},
    ['w1 5km', 'w1 8km', 'w1 12km', 'w2 5km', 'w2 14km']],
  ['a day on a line of its own names the lines under it', 'Monday\n5 km easy\nTuesday\nRest\nSunday\n15 km long run', {},
    ['w1 Mon 5km', 'w1 Sun 15km']],
  ['day 1, day 2 and so on', 'Day 1: 5 km\nDay 2: rest\nDay 8: 6 km\nDay 14 - 10 km', {},
    ['w1 Mon 5km', 'w2 Mon 6km', 'w2 Sun 10km']],
  ['short names for weeks, and a heading for a block of weeks', 'Weeks 1-4: base\nW1: 5k, 8k\nwk 2 - 6k, 9k\nWeek 3-4: the same again\nW5 (easier): 5k', {},
    ['w1 5km', 'w1 8km', 'w2 6km', 'w2 9km', 'w5 5km']],
  ['metres: long ones are a run, short ones are repeats, and a bare m is not guessed', 'Mon 5000m\nTue 10M steady\nWed 400 m strides\nThu 8 km + 6 x 100 m strides', {},
    ['w1 Mon 5km', 'w1 Tue !metres', 'w1 Wed !interval', 'w1 Thu 8km']],
  ['a race marked by the word, and race pace', 'Week 7: Sat 3 km easy, Sun 10k race\nWeek 8: Tue 6 km at race pace, Sun RACE DAY 21.1 km', {},
    ['w7 Sat 3km', 'w7 Sun 10km race', 'w8 Tue 6km', 'w8 Sun 21.1km race']],
  ['kilometres and miles in one plan keep their own unit', 'Mon 5 km\nWed 3 miles\nSun 16 km', {},
    ['w1 Mon 5km', 'w1 Wed 3mi', 'w1 Sun 16km']],
  ['text that is not a plan', 'hello there\nI would like to run faster please\n\n???', {},
    ['w1 !none', 'w1 !none']],
  ['zones, strides and heart rates are not distances', 'Mon 8 km in zone 2\nTue 6 km + 4 strides\nWed 5 km at 150 bpm\nThu 40 min Z2', {},
    ['w1 Mon 8km', 'w1 Tue 6km', 'w1 Wed 5km', 'w1 Thu !time']],
]

describe('reading a pasted plan', () => {
  for (const [name, text, options, expected] of PLANS) {
    test(name, () => assert.deepEqual(rowsOf(text, options), expected))
  }

  test('there are at least 25 plans here, each in a shape of its own', () => {
    assert.ok(PLANS.length >= 25)
    assert.equal(new Set(PLANS.map(([, text]) => text)).size >= PLANS.length - 2, true)
  })

  test('it says when it must ask: the unit, and the order of day and month', () => {
    assert.equal(readPlan('Week 1: 5, 8, 12').needsUnit, true)
    assert.equal(readPlan('Week 1: 5, 8, 12', { unit: 'km' }).needsUnit, false)
    assert.equal(readPlan('Week 1: 5 km, 8, 12').needsUnit, false, 'the plan names one unit itself')
    assert.equal(readPlan('Week 1: 5 km, 8 mi, 12').needsUnit, true, 'it names two, so the bare number is asked about')
    assert.equal(readPlan('Week 1: 5 km, 8 km').needsUnit, false)
    assert.equal(readPlan('01/02 5 km\n03/04 8 km').needsDateOrder, true)
    assert.deepEqual([readPlan('01/02 5 km\n03/04 8 km', { dateOrder: 'dmy' }).needsDateOrder, readPlan('28/02 5 km\n02/03 8 km').dateOrder], [false, 'dmy'])
    assert.equal(readPlan('12/03 5 km').needsDateOrder, true, 'one date alone can be read both ways')
  })

  test('the unit of the whole plan is the one most of it is written in', () => {
    assert.equal(readPlan('Mon 5 km\nWed 3 miles\nSun 16 km').unit, 'km')
    assert.equal(readPlan('Mon 3 mi\nSun 10 mi').unit, 'mi')
    assert.equal(readPlan('Week 1: 5, 8', { unit: 'mi' }).unit, 'mi')
    assert.equal(readPlan('').unit, 'km')
  })

  test('how a run was read is said beside it', () => {
    const notes = (text) => readPlan(text).rows.flatMap((row) => row.notes ?? [])
    assert.deepEqual(notes('Sun 14-16 km'), ['A range: we took the longer end.'])
    assert.deepEqual(notes('Tue: 6 x 800 m, 9 km total'), ['We used the total that is written.'])
    assert.deepEqual(notes('Thu 8 km + 6 x 100 m strides'), ['The repeats were not added to it.'])
    assert.equal(notes('Mon 5 km AM + 8 km PM')[0], 'More than one run on this day. Each one counts on its own.')
    assert.equal(notes('Week 1\t5 km\tRest\t6 km\tRest\t5 km\tRest\t12 km')[0], 'No day names: we took the 7 columns as Monday to Sunday.')
  })

  test('a distance in the unit of the plan: a marathon is 26.2 miles, and other distances are converted', () => {
    const [half, full] = readPlan('Week 1: half marathon\nWeek 2: marathon').rows
    assert.deepEqual([distanceIn(half, 'mi'), distanceIn(full, 'mi'), distanceIn(full, 'km')], [13.1, 26.2, 42.2])
    assert.equal(distanceIn({ dist: 10, unit: 'mi' }, 'km'), 16.09)
    assert.equal(distanceIn({ dist: 16, unit: 'km' }, 'mi'), 9.94)
    assert.equal(distanceIn({ dist: 8, unit: null }, 'mi'), 8)
  })

  test('rest days are counted and not listed, and every row has an id of its own', () => {
    const read = readPlan('Mon rest\nTue 5 km\nWed off\nThu -\nFri 6 km AM + 4 km PM')
    assert.equal(read.rests, 3)
    assert.equal(new Set(read.rows.map((row) => row.id)).size, read.rows.length)
    assert.equal(read.rows.length, 3)
  })

  test('30 weeks of 7 days are read whole', () => {
    const lines = []
    for (let week = 1; week <= 30; week++) {
      lines.push(`Week ${week}`)
      DAYS.forEach((day, i) => lines.push(i % 2 ? `${day}: rest` : `${day}: ${5 + week + i} km`))
    }
    const read = readPlan(lines.join('\n'))
    assert.equal(read.cut, false)
    assert.equal(read.rows.length, 30 * 4)
    assert.equal(brief(read.rows.at(-1)), 'w30 Sun 41km')
  })
})

// Plans that were once read wrongly without a word, or not at all. A wrong distance is worse than none: a week's total
// taken for one run raises the longest run, and hides the real jumps after it.
const FORMATS = [
  ['fractions, as a sign, as figures and in words', 'Mon 3½ miles\nWed 5 1/2 miles\nFri ¾ mile\nSun six and a half miles', ['w1 Mon 3.5mi', 'w1 Wed 5.5mi', 'w1 Fri 0.75mi', 'w1 Sun 6.5mi']],
  ['half a marathon, written with a fraction', 'Week 1: Sun ½ marathon\nWeek 2: Sun 1/2 marathon', ['w1 Sun 21.1km race', 'w2 Sun 21.1km race']],
  ['a fraction of an hour is still a time', 'Sun 1½ hours\nMon 1 1/2 hours', ['w1 Sun !time', 'w2 Mon !time']],
  ['metres with a comma for thousands', 'Mon 5,000 m\nWed 10,000m', ['w1 Mon 5km', 'w1 Wed 10km']],
  ['numbers in words, and "a 10-mile run"', 'Mon five miles\nWed a 10-mile run\nSun 12 miler', ['w1 Mon 5mi', 'w1 Wed 10mi', 'w1 Sun 12mi']],
  ['weeks named by the date they start on', 'Week starting\tMon\tSun\n5 Jan\t5 km\t12 km\n12 Jan\t5 km\t13 km', ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 13km']],
  ['a CSV with a header of days', 'Week,Mon,Tue,Sun\n1,5 km,Rest,12 km\n2,5 km,,14 km', ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 14km']],
  ['a cell in quotes keeps its commas', 'Week,Mon,Wed,Sun\n1,"5 km, easy","8 km, with 3 km tempo",12 km', ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 12km']],
  ['a cell with two lines in it', 'Week\tMon\tWed\tSun\n1\t"5 km\neasy"\trest\t"12 km\nlong"\n2\t5 km\trest\t13 km', ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 13km']],
  ['semicolons and decimal commas', 'Week;Mon;Wed;Sun (km)\n1;5,5 km;6 km;12,5 km', ['w1 Mon 5.5km', 'w1 Wed 6km', 'w1 Sun 12.5km']],
  ['one run on each line, with a column for each thing', 'Week,Day,Type,Distance (km)\n1,Mon,Easy,5\n1,Tue,Bike,30\n1,Wed,Rest,\n1,Sun,Long,12\n2,Sun,Race,21.1', ['w1 Mon 5km', 'w1 Tue !notRun', 'w1 Sun 12km', 'w2 Sun 21.1km race']],
  ['dates and a time column, which is no distance', 'Date,Distance (km),Duration\n2027-01-04,5,30\n2027-01-10,12,70', ['w1 4 January 5km', 'w1 10 January 12km']],
  ['the distance inside the words of the workout', 'Date,Workout,Duration\n2027-01-04,Easy 5 km,30:00\n2027-01-06,6 x 800 m,45:00\n2027-01-10,Long run 12 km,72:00', ['w1 4 January 5km', 'w1 !interval', 'w1 10 January 12km']],
  ['a column in metres', 'Date,Distance (m)\n2027-01-04,5000\n2027-01-10,12000', ['w1 4 January 5km', 'w1 10 January 12km']],
  ['the newest run first', 'Date,Distance (km)\n2027-02-10,14\n2027-02-03,13\n2027-01-27,12', ['w1 27 January 12km', 'w2 3 February 13km', 'w3 10 February 14km']],
  ['dates across the top', 'Mon 4 Jan\tWed 6 Jan\tSun 10 Jan\n5 km\t6 km\t12 km\nMon 11 Jan\tWed 13 Jan\tSun 17 Jan\n5 km\trest\t13 km', ['w1 4 January 5km', 'w1 6 January 6km', 'w1 10 January 12km', 'w2 11 January 5km', 'w2 17 January 13km']],
  ['the first day of each week across the top, and days down the side', '\t4 Jan\t11 Jan\t18 Jan\nMon\t5 km\t5 km\t6 km\nSun\t12 km\t13 km\t14 km', ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 13km', 'w3 Mon 6km', 'w3 Sun 14km']],
  ['either day of a weekend is one run', 'Week 1: Tue 5 km, Sat/Sun 20 km\nWeek 2: Sat or Sun 21 km\nWeek 3: Sat-Sun 22 km', ['w1 Tue 5km', 'w1 Sun 20km', 'w2 Sun 21km', 'w3 Sun 22km']],
  ['several days with the same run', 'Mon, Wed, Fri: 5 km\nSun 12 km\nMon-Wed 6 km\nTue and Thu: 7 km', ['w1 Mon 5km', 'w1 Wed 5km', 'w1 Fri 5km', 'w1 Sun 12km', 'w2 Mon 6km', 'w2 Tue 6km', 'w2 Wed 6km', 'w2 Tue 7km', 'w2 Thu 7km']],
  ['the day after the run', 'Week 1: 5 km Mon, 8 km Wed, 12 km Sun\nWeek 2: 5 km on Monday', ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 12km', 'w2 Mon 5km']],
  ['one distance in two units is one run', 'Mon 10 km / 6 mi\nTue 6 miles (10 km)\nWed 5 km + 3 mi\nWeek 2: 10 km / 6 mi, 16 km / 10 mi', ['w1 Mon 10km', 'w1 Tue 6mi', 'w1 Wed 5km', 'w1 Wed 3mi', 'w2 10km', 'w2 16km']],
  ['a choice takes the longer one', 'Sat 5 or 6 km\nSun 8 km or 10 km', ['w1 Sat 6km', 'w1 Sun 10km']],
  ['a week’s total above its days is no run', 'Week 1: 30 km\nTue 8 km\nSun 12 km\nWeek 2 - 34 km - Tue 8 km, Sun 13 km\nWeek 3: 25 km\n- 5 km\n- 14 km', ['w1 !headTotal', 'w1 Tue 8km', 'w1 Sun 12km', 'w2 !headTotal', 'w2 Tue 8km', 'w2 Sun 13km', 'w3 !headTotal', 'w3 5km', 'w3 14km']],
  ['but a long run named beside the week is one', 'Week 1: 18 km long run\nTue 8 km\nWeek 2: 19 km\nWeek 3: 20 km', ['w1 18km', 'w1 Tue 8km', 'w2 19km', 'w3 20km']],
  ['a title with a distance in it is no run', '10K training plan\nLongest so far 11 km\nWeek 1: 5 km, 8 km', ['w1 !none', 'w1 !heading', 'w1 5km', 'w1 8km']],
  ['weeks that count down', 'Week 4: 10 km\nWeek 3: 12 km\nWeek 2: 8 km\nWeek 1: Sun half marathon', ['w1 10km', 'w2 12km', 'w3 8km', 'w4 Sun 21.1km race']],
  ['weeks to go, and a race week', '2 weeks to go: Sun 16 km\n1 week to go: Sun 8 km\nRace week: Sun half marathon', ['w1 Sun 16km', 'w2 Sun 8km', 'w3 Sun 21.1km race']],
  ['a race week after numbered weeks', 'Week 1: Sun 16 km\nWeek 2: Sun 12 km\nRace week: Sun half marathon', ['w1 Sun 16km', 'w2 Sun 12km', 'w3 Sun 21.1km race']],
  ['a second month that starts again at week 1', 'Month 1\nWeek 1: Sun 10 km\nWeek 2: Sun 11 km\nMonth 2\nWeek 1: Sun 12 km\nWeek 2: Sun 13 km', ['w1 !none', 'w1 Sun 10km', 'w2 Sun 11km', 'w2 !none', 'w3 Sun 12km', 'w4 Sun 13km']],
  ['a header that says more than the day, and a column with no day', 'Week,Tue (easy),Sunday long run,Extra,Notes\n1,5 km,12 km,3 km,"take 2 gels"\n2,5 km,13 km,,', ['w1 Tue 5km', 'w1 Sun 12km', 'w1 !column', 'w2 Tue 5km', 'w2 Sun 13km']],
  ['a sentence with commas is no table', 'Tue 5 km, easy, relaxed\nSun 12 km, long, slow\nMon, Wed, Fri are rest days', ['w1 Tue 5km', 'w1 Sun 12km']],
]

describe('plans in the shapes people have them in', () => {
  for (const [name, text, expected] of FORMATS) test(name, () => assert.deepEqual(rowsOf(text), expected))

  test('how the weeks were counted is said, and a plan with nothing to place its runs by is not placed', () => {
    assert.equal(readPlan('Week 3: 10 km\nWeek 2: 8 km\nWeek 1: 5 km').countdown, 3)
    assert.equal(readPlan('Week 1: 10 km\nWeek 2: 8 km').countdown, null)
    assert.equal(readPlan('Week 1: 5 km\nWeek 2: 6 km\nWeek 1: 7 km').restarts, true)
    assert.equal(readPlan('5 km\n6 km\n12 km').needsWeeks, false)
    assert.equal(readPlan(Array.from({ length: 12 }, (_, i) => `${i + 5} km`).join('\n')).needsWeeks, true)
    assert.equal(readPlan('3 March 2027: 5 km\n9 March 2025: 8 km\n1 May 2026: 9 km').needsWeeks, true, 'dates in no order')
  })

  test('every run says where it stands in the text', () => {
    for (const [, text] of FORMATS) {
      const { rows, lines } = readPlan(text)
      for (const row of rows) {
        if (row.dist === null) continue
        const said = lines[row.line - 1].slice(...row.span)
        assert.match(said, /\d|marathon/i, `${text}: ${said}`)
        assert.doesNotMatch(said, /^[ ,;]|[ ,;]$/, said)
      }
    }
  })

  // One plan, written in every shape. They must all say the same.
  const iso = (day) => new Date(Date.UTC(2027, 0, 4 + day)).toISOString().slice(0, 10)
  const SHAPES = {
    'a line for each week': (weeks) => weeks.map((week, w) => `Week ${w + 1}: ${week.flatMap((km, d) => (km ? [`${DAYS[d]} ${km} km`] : [])).join(', ')}`).join('\n'),
    'a line for each day': (weeks) => weeks.map((week, w) => `Week ${w + 1}\n${week.map((km, d) => `${DAYS[d]}: ${km ? `${km} km easy` : 'rest'}`).join('\n')}`).join('\n'),
    'the day last': (weeks) => weeks.map((week, w) => `Week ${w + 1}: ${week.flatMap((km, d) => (km ? [`${km} km ${DAYS[d]}`] : [])).join(', ')}`).join('\n'),
    'a table from a spreadsheet': (weeks) => ['Week\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tTotal', ...weeks.map((week, w) => [w + 1, ...week.map((km) => (km ? `${km} km` : '')), `${week.reduce((a, b) => a + b, 0)} km`].join('\t'))].join('\n'),
    CSV: (weeks) => ['Week,Mon,Tue,Wed,Thu,Fri,Sat,Sun', ...weeks.map((week, w) => [w + 1, ...week.map((km) => (km ? `"${km} km, easy"` : 'Rest'))].join(','))].join('\n'),
    'a CSV with semicolons and decimal commas': (weeks) => ['Week;Mon;Tue;Wed;Thu;Fri;Sat;Sun', ...weeks.map((week, w) => [`Week ${w + 1}`, ...week.map((km) => (km ? `${String(km).replace('.', ',')} km` : ''))].join(';'))].join('\n'),
    'weeks across the top': (weeks) => [`Day\t${weeks.map((_, w) => `Week ${w + 1}`).join('\t')}`, ...DAYS.map((day, d) => [day, ...weeks.map((week) => (week[d] ? `${week[d]} km` : '-'))].join('\t'))].join('\n'),
    'a list with a column for each thing': (weeks) => ['Week,Day,Workout,Distance (km)', ...weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [`${w + 1},${DAYS[d]},Easy,${km}`] : [])))].join('\n'),
    'weeks that count down': (weeks) => weeks.map((week, w) => `${weeks.length - w} weeks to go: ${week.flatMap((km, d) => (km ? [`${DAYS[d]} ${km} km`] : [])).join(', ')}`).join('\n'),
    'a total beside each week': (weeks) => weeks.map((week, w) => `Week ${w + 1}: ${week.reduce((a, b) => a + b, 0)} km\n${week.flatMap((km, d) => (km ? [`${DAYS[d]} ${km} km`] : [])).join('\n')}`).join('\n'),
    dates: (weeks) => weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [`${iso(w * 7 + d)}: ${km} km`] : []))).join('\n'),
    'dates in a CSV, the newest first': (weeks) => ['Date,Distance (km),Duration', ...weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [`${iso(w * 7 + d)},${km},45`] : []))).toReversed()].join('\n'),
    'dates across the top': (weeks) => weeks.map((week, w) => `${week.map((_, d) => iso(w * 7 + d)).join('\t')}\n${week.map((km) => (km ? `${km} km` : '')).join('\t')}`).join('\n'),
  }
  const invented = (random) => Array.from({ length: 3 + Math.floor(random() * 10) }, () => {
    const week = DAYS.map(() => (random() < 0.45 ? Math.round((3 + random() * 25) * 2) / 2 : 0))
    // Every shape starts on a Monday, so that dates and weeks agree.
    week[0] ||= 5
    week[6] ||= 12.5
    return week
  })
  // Weeks across the top are read along the days, so the order of the rows is that of the text, not of the days.
  const same = (text) => readPlan(text).rows.filter((row) => row.dist !== null).sort((a, b) => a.week - b.week || a.pos - b.pos).map((row) => `w${row.week} ${DAYS[row.pos]} ${row.dist}${row.unit}`)

  test('the same plan reads the same in all of them', () => {
    const random = seeded(27)
    for (let n = 0; n < 60; n++) {
      const weeks = invented(random)
      const expected = weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [`w${w + 1} ${DAYS[d]} ${km}km`] : [])))
      for (const [name, write] of Object.entries(SHAPES)) assert.deepEqual(same(write(weeks)), expected, `${name}\n${write(weeks)}`)
    }
  })

  test('the runs past the guide are the ones the rule gives, counted here in the plainest way, in every shape', () => {
    const random = seeded(29)
    let flagged = 0
    for (let n = 0; n < 60; n++) {
      const weeks = invented(random)
      const days = [[-1, 9], ...weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [[w * 7 + d, km]] : [])))]
      const before = (day) => Math.max(...days.filter(([other]) => other < day && other >= day - 30).map(([, km]) => km))
      const expected = days.slice(1, -1).filter(([day, km]) => km > before(day) * 1.1 + 1e-6).map(([day, km]) => `${day} ${km}`)
      for (const [name, write] of Object.entries(SHAPES)) {
        const { result } = buildCheck({ text: write(weeks), longest: '9' })
        assert.deepEqual(result.flags.map((r) => `${r.day} ${r.dist}`), expected, name)
        flagged += expected.length
      }
    }
    assert.ok(flagged > 1000, `${flagged} runs were flagged`)
  })

  test('with only the needed distances changed, no shape has anything past the guide', () => {
    const random = seeded(28)
    let changed = 0
    for (let n = 0; n < 60; n++) {
      const weeks = invented(random)
      for (const [name, write] of Object.entries(SHAPES)) {
        const text = write(weeks)
        const check = buildCheck({ text, longest: '9' })
        const after = planWithChanges(check)
        const again = buildCheck({ text: after, longest: '9' })
        assert.deepEqual(again.result.flags, [], `${name}\n${after}`)
        assert.deepEqual(again.result.runs.map((run) => run.dist), check.result.runs.map((run) => run.fit), name)
        assert.equal(after.split('\n').length, text.split('\n').length, name)
        changed += check.result.fit.changes.length
      }
    }
    assert.ok(changed > 1000, `${changed} runs were changed`)
  })
})

/**
 * Does `work` and gives its answer. It must take under half a second once in three tries: a try that was slow because
 * other tests ran beside it, or because Node was still warming up, says nothing about the reader. Slow code is slow each time.
 */
const inAMoment = (work, name) => {
  const tries = []
  while (tries.length < 3) {
    const started = worked()
    const answer = work()
    tries.push(Math.round(worked() - started))
    if (tries.at(-1) < 500) return answer
  }
  return assert.fail(`${name}: ${tries.join(', ')} ms`)
}

describe('no text can break the reader or make it slow', () => {
  const quick = (text, name) => {
    const read = inAMoment(() => readPlan(text), name)
    assert.ok(Array.isArray(read.rows), name)
    for (const row of read.rows) {
      assert.ok(row.dist === null ? typeof row.why === 'string' : row.dist >= 0.1 && row.dist <= 500, `${name}: ${JSON.stringify(row)}`)
      assert.ok(Number.isInteger(row.week) && row.week >= 0, `${name}: week ${row.week}`)
    }
    return read
  }

  test('the input is cut to a size, and says so', () => {
    const long = quick('Mon 5 km\n'.repeat(5000), 'many lines')
    assert.equal(long.cut, true)
    assert.ok(long.rows.length <= MAX_LINES)
    assert.equal(quick('x'.repeat(MAX_CHARS + 1), 'one long line').cut, true)
    assert.equal(quick('Mon 5 km', 'short').cut, false)
  })

  test('text built to make a regular expression crawl is read in a moment', () => {
    const size = MAX_CHARS * 5
    const nasty = [
      ' ', '\t', '-', '1', '1,', '1.', '1:', '1 x ', '(', ')', '((', 'a', 'week ', 'week 1 ', 'w1', 'mon ', 'Mon\t', '1/', '1/1/', '1.1.',
      '1 jan ', 'jan 1 ', '- ', '* ', '[ ] ', '| ', '|-', '5 km ', '5-', '5 to ', 'half ', 'half-', 'total ', '= ', 'x', '🏃', '\u00a0', '\u200b',
      'é', '½', '1/2 ', '1 1/2 mi', '"', ',"', '";', ';', 'Mon,', 'Mon/', 'Mon or ', 'Week,Mon,Tue,Wed\n', '1 week to go ', 'one ', ' and a half', '１', 'ｋｍ', '\n', '\r\n', 'Week 1: ', '10 km incl. ', '6 x 800 m ', '0', '.', ',', ':', '%', "'", '"', '\\', '<b>', '\u0000',
    ]
    for (const piece of nasty) {
      quick(piece.repeat(Math.ceil(size / piece.length)), JSON.stringify(piece))
      quick(`Week 1: ${piece.repeat(4000)}5 km`, `after a week: ${JSON.stringify(piece)}`)
      quick(`${piece.repeat(390)}!`, `one line of ${JSON.stringify(piece)}`)
    }
  })

  test('3,000 random texts are read without an error', () => {
    const random = seeded(4242)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const bits = [
      'Week', 'wk', 'W', 'Mon', 'tue', 'Sunday', 'Day', 'km', 'k', 'mi', 'miles', 'm', 'min', 'x', 'rest', 'race', 'half', 'marathon',
      'total', 'with', 'incl', 'warm', 'bike', 'pace', 'to', 'and', 'Jan', 'March', ' ', ' ', ' ', '\n', '\n', '\t', '|', ',', '.', ':', '-', '–',
      '/', '(', ')', '+', '=', '%', '🙂', '\u00a0', '5', '8', '12', '21.1', '0', '400', '2026', '03', '1,5', '99999999999999999999', '１２', '½', '1/2', ';', '"', 'Date', 'Distance', 'Workout', 'Sat/Sun', 'or', 'weeks to go', 'Race week', 'Total', '2027-01-04',
    ]
    for (let n = 0; n < 3000; n++) {
      let text = ''
      const length = Math.floor(random() * 60)
      for (let i = 0; i < length; i++) text += random() < 0.05 ? String.fromCodePoint(Math.floor(random() * 0x2fff)) : pick(bits)
      quick(text, JSON.stringify(text))
      readPlan(text, { unit: pick(['km', 'mi', 'furlongs', 7]), dateOrder: pick(['dmy', 'mdy', 'ymd', null]) })
    }
    for (const odd of [null, undefined, {}, [], true]) assert.deepEqual(readPlan(odd).rows.filter((row) => row.dist), [])
  })
})

describe('no line is lost without a word', () => {
  const FOUR = [
    ['a tempo run is a distance', 'Week 5: Tue 7 km, Thu 6 km tempo, Sun 18 km', ['w5 Tue 7km', 'w5 Thu 6km', 'w5 Sun 18km']],
    ['a pace is not, and its day is still listed', 'Week 5: Tue 7 km, Thu 10k pace, Sun 18 km', ['w5 Tue 7km', 'w5 Thu !none', 'w5 Sun 18km']],
    ['a distance after "at" names a pace', 'Tue 8 km at 10k tempo', ['w1 Tue 8km']],
    ['a day with no distance beside days with one', 'Week 2: Tue 5 km, Fri easy, Sun 12 km', ['w2 Tue 5km', 'w2 Fri !none', 'w2 Sun 12km']],
    ['every day of a line with no distances', 'Tue 45 min, Thu gym, Sat 30 min', ['w1 Tue !time', 'w1 Thu !notRun', 'w1 Sat !time']],
    ['one line for several weeks', 'Weeks 1-2: Sun 14 km\nWeek 3: Sun 15 km', ['w1 !weeks', 'w3 Sun 15km']],
    ['a heading for several weeks is no line to check', 'Weeks 1-4: base\nWeek 1: Sun 9 km', ['w1 Sun 9km']],
    ['a remark beside a run is no line to check', 'Week 1: 5 km, relaxed, 9 km', ['w1 5km', 'w1 9km']],
  ]
  for (const [name, text, expected] of FOUR) test(name, () => assert.deepEqual(rowsOf(text), expected))

  test('every day that is named has a row, unless it is a day of rest or strength', () => {
    const random = seeded(41)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const WHAT = ['5 km', '6 km tempo', '8k speed', '10k pace', '7 km easy', '45 min', '6 x 800 m', '6 x 800 m tempo', 'easy', 'gym', 'bike 20 km', 'tempo',
      '9 km progression', '3 mi', '10M', 'hills', 'race', 'half marathon', 'half marathon pace', '5 km + strides', '8 km w/ 3 km tempo', '2 km warm up, 3 km cool down', 'long run', '12']
    for (let n = 0; n < 3000; n++) {
      const days = DAYS.filter(() => random() < 0.6)
      const text = `Week ${1 + (n % 20)}: ${days.map((day) => `${day} ${pick(WHAT)}`).join(pick([', ', '; ', ' / ']))}`
      const { rows, quiet } = readPlan(text)
      assert.ok(quiet.every((row) => text.includes(`${DAYS[row.dow]} gym`)), text)
      const seen = new Set([...rows, ...quiet].map((row) => DAYS[row.dow]))
      assert.deepEqual(days.filter((day) => !seen.has(day)), [], text)
    }
  })
})

// Found by reading a few hundred invented plans by hand first and comparing. In each of these a run, a week or a unit
// was read wrong without a word about it.
describe('what looks like a run and is none, and the other way round', () => {
  const TOTALS = [
    ['a line for the mileage above the days', 'Week 1\nMileage: 32 km\nTue 8 km\nSun 14 km', ['w1 !weekTotal', 'w1 Tue 8km', 'w1 Sun 14km']],
    ['a volume under the days', 'Tue 8 km\nSun 16 km\nWeekly volume: 24 km', ['w1 Tue 8km', 'w1 Sun 16km', 'w1 !weekTotal']],
    ['a distance under the days with no word at all', 'Tue 8 km\nSun 16 km\n24 km', ['w1 Tue 8km', 'w1 Sun 16km', 'w1 !weekTotal']],
    ['the week and its long run in one line', 'Week 1: 40 km, long run 16 km\nWeek 2: 44 km, long run 18 km', ['w1 !weekTotal', 'w1 16km', 'w2 !weekTotal', 'w2 18km']],
    ['the long run in brackets', 'Week 1: 25mi (LR 9mi)\nWeek 2: 27mi (10mi long run)', ['w1 9mi', 'w2 10mi']],
    ['the days in brackets', 'Week 1: 24 km (Tue 8, Sun 16)', ['w1 !headTotal', 'w1 Tue 8?', 'w1 Sun 16?']],
    ['two distances and no word for either', 'Week 1: 40 km (14 km)\nWeek 2: 44/16 km', ['w1 !looseTotal', 'w2 !looseTotal']],
    ['per week, in five ways', 'Week 1: 40 km/week\nWeek 2: 40km pw\nWeek 3: 40 km for the week\nWeek 4: 40 km in total\nWeek 5: weekly distance 40 km', ['w1 !weekTotal', 'w2 !weekTotal', 'w3 !weekTotal', 'w4 !weekTotal', 'w5 !weekTotal']],
    ['a total with words before its number', 'Week 1: total distance: 40 km\nWeek 2: total: approx 40 km\nWeek 3: 40+ km total', ['w1 !weekTotal', 'w2 !weekTotal', 'w3 !weekTotal']],
    ['over so many runs', 'Week 1: 30 km over 4 runs\nWeek 2: 33 km (4 runs)\nWeek 3 - 4 runs - 32 km', ['w1 !weekTotal', 'w2 !weekTotal', 'w3 !weekTotal']],
    ['a heading that says the numbers are for the week', 'Weekly mileage\nWeek 1: 30 km\nWeek 2: 33 km', ['w1 !none', 'w1 !weekTotal', 'w2 !weekTotal']],
    ['a total so far', 'Sun: 14 km, cumulative 40 km\nMon 5 km', ['w1 Sun 14km', 'w2 Mon 5km']],
    ['a column with the total so far', 'Date\tRun\tRunning total\n5 Jan 2027\t5 km\t5 km\n10 Jan 2027\t14 km\t19 km', ['w1 5 January 5km', 'w1 10 January 14km']],
    ['a table of long runs and totals', 'Week\tLong run\tTotal\n1\t14 km\t40 km\n2\t16 km\t44 km', ['w1 14km', 'w2 16km']],
    ['a total at the end of a line of cells', 'Week 1 | 4 | 6 | 4 | 10 | 24\nWeek 2 | 4 | 6 | 4 | 12 | 26', ['w1 4?', 'w1 6?', 'w1 4?', 'w1 10?', 'w1 !weekTotal', 'w2 4?', 'w2 6?', 'w2 4?', 'w2 12?', 'w2 !weekTotal']],
    ['a week that has a name', 'Week 3: Recovery week: 40 km\nWeek 4: Recovery run: 6 km', ['w3 !weekTotal', 'w4 6km']],
    ['two days and the week in a table', 'Week\tTue\tSun\tKm\n1\t5\t14\t19\n2\t5\t16\t21', ['w1 Tue 5km', 'w1 Sun 14km', 'w2 Tue 5km', 'w2 Sun 16km']],
    ['a sum before the days is no Sunday', 'Week\tSum\tMon\tTue\tWed\tThu\tFri\tSat\tSun\n1\t31\t\t5\t6\t\t\t6\t14', ['w1 Tue 5?', 'w1 Wed 6?', 'w1 Sat 6?', 'w1 Sun 14?']],
    ['a column "Run (km)" beside others', 'Date;Total km;Run (km);%;Phase\n2027-01-05;41;6;80;Base 1\n2027-01-10;41;12;70;Base 1', ['w1 5 January 6km', 'w1 10 January 12km']],
  ]
  const WEEKS = [
    ['lines of days with bars are runs, not the header of a table', 'Week 1 | Tue 5 | Sun 10\nWeek 2 | Tue 5 | Sun 11', ['w1 Tue 5?', 'w1 Sun 10?', 'w2 Tue 5?', 'w2 Sun 11?']],
    ['and so are lines of days with commas', 'Tue 5, Thu 6, Sun 12\nTue 5, Thu 7, Sun 14', ['w1 Tue 5?', 'w1 Thu 6?', 'w1 Sun 12?', 'w2 Tue 5?', 'w2 Thu 7?', 'w2 Sun 14?']],
    ['days with dates across the top still are a header', 'Mon 4/1\tWed 6/1\tSun 10/1\nRest\t6 km\t12 km', ['w1 6 January 6km', 'w1 10 January 12km']],
    ['a row of rest days is not the header of a table', 'Week 1\nMon: Rest\nTue: Rest\nWed: Rest\nThu: Rest\nFri: Rest\nSat: Rest\nSun: 22 km (HR 145)', ['w1 Sun 22km']],
    ['a week and its total with a dash are no range of weeks', 'Week 1 - 27 km\nTue 8 km\nSun 12 km\nWeek 2 - 29.5 km\nTue 8 km\nSun 14 km', ['w1 !headTotal', 'w1 Tue 8km', 'w1 Sun 12km', 'w2 !headTotal', 'w2 Tue 8km', 'w2 Sun 14km']],
    ['two weeks in one line', 'Week 1: Sun 14 km, Week 2: Sun 16 km', ['w1 Sun 14km', 'w2 Sun 16km']],
    ['weeks as words', 'Week One: 5 km, 12 km\nWeek Two: 5 km, 14 km', ['w1 5km', 'w1 12km', 'w2 5km', 'w2 14km']],
    ['a week and a day in one', 'W1D1: 5 km\nW1D7: 12 km\nWeek 2 Day 1: 5 km\nWeek 2 Day 7: 14 km', ['w1 Mon 5km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Sun 14km']],
    ['weeks by their date', 'Week of 4 Jan: Sun 14 km\nWeek of 11 Jan: Sun 16 km', ['w1 Sun 14km', 'w2 Sun 16km']],
    ['weeks before the race', 'T-minus 2: Sun 20 km\nT-minus 1: Sun 12 km\nRace week: Sun half marathon race', ['w1 Sun 20km', 'w2 Sun 12km', 'w3 Sun 21.1km race']],
    ['a numbered list has no runs of 1, 2 and 3 km', 'Week 1\n1. 5 km easy\n2. 12 km long\nWeek 2\n1. 5 km easy\n2. 14 km long', ['w1 5km', 'w1 12km', 'w2 5km', 'w2 14km']],
    ['weeks and days in other languages', 'Semaine 1: mardi 5 km, dimanche 12 km\nSemaine 2: jeudi 5 km, dimanche 14 km', ['w1 Tue 5km', 'w1 Sun 12km', 'w2 Thu 5km', 'w2 Sun 14km']],
    ['a German table', 'Woche;Montag;Mittwoch;Sonntag\n1;Ruhe;5,5 km;12 km\n2;Ruhe;6 km;Halbmarathon', ['w1 Wed 5.5km', 'w1 Sun 12km', 'w2 Wed 6km', 'w2 Sun 21.1km race']],
    ['one cell on each line, as from a web page', 'Week\nMon\nWed\nSun\n1\nRest\n6 km\n12 km\n2\n5 km\n6 km\n14 km', ['w1 Wed 6km', 'w1 Sun 12km', 'w2 Mon 5km', 'w2 Wed 6km', 'w2 Sun 14km']],
    ['the same with two days', 'Week\nMon\nSun\n1\nRest\n12 km\n2\nRest\n14 km', ['w1 Sun 12km', 'w2 Sun 14km']],
    ['seven days with one letter each', 'Week\tM\tT\tW\tT\tF\tS\tS\n1\trest\t5\t6\t5\trest\t4\t10', ['w1 Tue 5?', 'w1 Wed 6?', 'w1 Thu 5?', 'w1 Sat 4?', 'w1 Sun 10?']],
    ['the day after the run, once', 'Week 1: Tue 4 km, Thu 5 km, 12 km Sun', ['w1 Tue 4km', 'w1 Thu 5km', 'w1 Sun 12km']],
    ['a long run with no day is not on the day before it', 'Week 1: Tue 4 km, Thu 5 km, long run 12 km', ['w1 Tue 4km', 'w1 Thu 5km', 'w1 12km']],
    ['a run for each of two days', 'Sat + Sun: 20 km + 15 km\nSat/Sun: 22/16 km', ['w1 Sat 20km', 'w1 Sun 15km', 'w2 Sat 22km', 'w2 Sun 16km']],
    ['a list with a decimal point is no date', 'Week 1: 5/8.5/5/12', ['w1 5?', 'w1 8.5?', 'w1 5?', 'w1 12?']],
    ['the stamp of a chat is not the day of the run', '[04/01/2027, 18:22:10] Coach: Week 1: Tue 5k, Sun 12k\n[04/01/2027, 18:23:01] Coach: Week 2: Tue 5k, Sun 14k', ['w1 Tue 5km', 'w1 Sun 12km', 'w2 Tue 5km', 'w2 Sun 14km']],
  ]
  const NUMBERS = [
    ['heart rate, cadence and watts', 'Tue 8 km, HR 145, cadence 178\nThu 6 km at 250 watts', ['w1 Tue 8km', 'w1 Thu 6km']],
    ['metres that are climbed', 'Sat 20 km, 1200 m elevation\nSun 15 km D+ 900 m', ['w1 Sat 20km', 'w1 Sun 15km']],
    ['gels, drinks and shoes', 'Sun 18 km, 2 gels + 750 ml, shoes at 412 km', ['w1 Sun 18km']],
    ['a pace or a goal beside a run', 'Tue 16 km pace 6:00\nThu 16 km goal 1:45:00', ['w1 Tue 16km', 'w1 Thu 16km']],
    ['shoes, a road and other numbers before the run', 'Tue shoes 230 km, 6 km\nThu 6 km, 230 km on these shoes\nSun route 66, 16 km\nMon RPE: 4, 6 km', ['w1 Tue 6km', 'w1 Thu !parts', 'w1 Sun !parts', 'w2 Mon 6km']],
    ['paces and speeds', 'Tue 8 km 5.30/km\nThu 6 km at 10 km/h', ['w1 Tue 8km', 'w1 Thu 6km']],
    ['hours and minutes, and a distance in brackets', 'Tue 1h30\nSun 1h30 (~14 km)', ['w1 Tue !time', 'w1 Sun 14km']],
    ['minutes with a sign', "Tue 45'\nSun 12 km", ['w1 Tue !time', 'w1 Sun 12km']],
    ['repeats, in four ways', 'Mon 5 x 1 km @ 5k\nTue 6-8 x 1 km\nWed 1 km x 6\nThu 3 x (1 km fast, 1 km easy)', ['w1 Mon !interval', 'w1 Tue !interval', 'w1 Wed !interval', 'w1 Thu !interval']],
    ['a part of a run', 'Sun 18 km, last 5 km at MP\nTue last 3 km fast', ['w1 Sun 18km', 'w2 Tue !parts']],
    ['what comes after "of which" is a part', 'Tue 10 km of which 6 km at MP', ['w1 Tue 10km']],
    ['one run and its parts', 'Tue 10 km: 2 km easy, 6 km tempo, 2 km easy\nThu 3E + 4T + 1E', ['w1 Tue 10km', 'w1 Thu !parts']],
    ['a race that is practised, and the pace of one, are no marathon', 'Sun 30 km marathon simulation\nTue 8 km at marathon', ['w1 Sun 30km', 'w2 Tue 8km']],
    ['a half of a mile', 'Tue .5 mile\nSun 3 miles', ['w1 Tue 0.5mi', 'w1 Sun 3mi']],
    ['a comma that could be two things', 'Tue 5,12 km', ['w1 Tue !comma']],
    ['a longer number with no unit beside a run', 'Tue 14 easy + 5 km steady\nThu 7 km, back by 18', ['w1 Tue !parts', 'w1 Thu 7km']],
    ['another sport beside a run', 'Tue 5 km easy + strength\nThu 5 km + swim 1 km\nSat bike 30 km, then run 4 km', ['w1 Tue 5km', 'w1 Thu 5km', 'w1 Sat 4km']],
    ['a distance per kilometre, and the day of a race', '1 mile = 1.6 km\nRace: London Marathon 25/4\nSun 30 km', ['w1 !heading', 'w1 !none', 'w1 Sun 30km']],
    ['the longest run so far is not in the plan', 'Tue 5 km\nCurrent longest: 12 km', ['w1 Tue 5km', 'w1 !remark']],
    ['a run of a line much longer than a screen', `Tue 5 km ${'easy and slow, '.repeat(40)}\nSun 12 km ${'easy and slow, '.repeat(40)}\nMon 6 km`, ['w1 Tue 5km', 'w1 Sun 12km', 'w2 Mon 6km']],
  ]
  const EXPORTS = [
    ['an app that writes metres', 'Title,WorkoutType,PlannedDuration,PlannedDistanceInMeters,WorkoutDay\nEasy,Run,0.5,5000,2027-01-05\nSpin,Bike,1,30000,2027-01-06\nLong,Run,1.6,16000,2027-01-10', ['w1 5 January 5km', 'w1 !notRun', 'w1 10 January 16km']],
    ['planned and done side by side', 'Date,Workout,Planned (km),Actual (km)\n2027-01-05,Easy,5,5.2\n2027-01-10,Long,16,3', ['w1 5 January 5km', 'w1 10 January 16km']],
    ['a column for the unit', 'Week,Day,Distance,Unit\n1,Tuesday,3,mi\n1,Sunday,10,km', ['w1 Tue 3mi', 'w1 Sun 10km']],
    ['a day with a time in the column of dates', 'Date,Distance (km)\n2027-01-05 07:10:00,5\n2027-01-17 08:00:00,16', ['w1 5 January 5km', 'w2 17 January 16km']],
    ['a row with no date in a table of dates', 'Date,Km\n2027-01-04,5\nsoon,3\n2027-01-17,12', ['w1 4 January 5km', 'w1 !date', 'w2 17 January 12km']],
  ]
  for (const [name, text, expected] of [...TOTALS, ...WEEKS, ...NUMBERS, ...EXPORTS]) test(name, () => assert.deepEqual(rowsOf(text), expected))

  test('a total is never a run, however it is written and wherever it stands', () => {
    const SAID = ['Total: N', 'N total', 'N in total', 'N altogether', 'Weekly mileage: N', 'Vol. N', 'Target: N', 'Aim for N this week', 'N for the week', 'N/week', 'N p/w', 'N weekly',
      '~N', '= N', 'Distance: N', 'Total run distance N', 'Week: N', 'Km: 61', 'Total (km): 61', 'N over 3 runs', '3 runs, N', 'Runs: 3, distance: N', 'Total: 58-N', 'Total 61', '(N)', 'So N in all', 'Recovery week: N', 'You will run N']
    const days = ['Tue 8 km', 'Thu 10 km', 'Sun 16 km']
    const WHERE = {
      under: (said) => ['Week 1', ...days, said, 'Week 2', ...days, said].join('\n'),
      above: (said) => ['Week 1', said, ...days, 'Week 2', said, ...days].join('\n'),
      'beside the week': (said) => [`Week 1 - ${said}`, ...days, `Week 2 (${said})`, ...days].join('\n'),
      'in the line': (said) => [`Week 1: ${days.join(', ')}, ${said}`, `Week 2: ${said}. ${days.join(', ')}`].join('\n'),
      'with no week': (said) => [...days, said, ...days, said].join('\n'),
    }
    for (const [where, make] of Object.entries(WHERE)) for (const said of SAID) {
      const text = make(said.replace('N', '61 km'))
      assert.deepEqual(readPlan(text).rows.filter((row) => row.dist !== null).map(brief), ['w1 Tue 8km', 'w1 Thu 10km', 'w1 Sun 16km', 'w2 Tue 8km', 'w2 Thu 10km', 'w2 Sun 16km'], `${where}: ${said}`)
    }
  })

  test('weeks that cannot be told apart are asked for', () => {
    assert.equal(readPlan('Vol 40 km, LR 14 km\nVol 44 km, LR 16 km').needsWeeks, true)
    assert.equal(readPlan('Tue 8 km\nSun 14 km\nTotal 22 km').needsWeeks, false)
  })

  test('a text over the limit ends with a whole line', () => {
    const line = 'Sun 18 km\n'
    const text = `${'x'.repeat(MAX_CHARS - 6 - line.length)}\n${line}${line}`
    const read = readPlan(text)
    assert.equal(read.cut, true)
    assert.deepEqual(read.rows.filter((row) => row.dist !== null).map((row) => row.dist), [18])
    assert.ok(!read.text.endsWith('Sun 1'))
  })
})

describe('the changed plan is the text of the runner', () => {
  const changed = (text, longest, options = {}) => planWithChanges(buildCheck({ text, longest, ...options }))
  const SAME = [
    ['pictures, bold and dashes stay', '🏃 *Week 1*\r\nTue – **5 km** easy 🙂\r\nSun — 14 km “slow”\r\n\r\nWeek 2\r\nSun 9 km', '10', '🏃 *Week 1*\r\nTue – **5 km** easy 🙂\r\nSun — 11 km “slow”\r\n\r\nWeek 2\r\nSun 9 km'],
    ['the runner\'s own way to write a distance', 'Tue 5K\nSat 14-mile run\nSun 14,5 km\nMon 3 km', '10', 'Tue 5K\nSat 11 km run\nSun 12,1 km\nMon 3 km', { unit: 'km' }],
    ['a range becomes one distance', 'Sun [12-14 km], relaxed\nTue 5 km', '10', 'Sun [11 km], relaxed\nTue 5 km'],
    ['days that share a run get the one that fits them all', 'Mon, Wed, Fri: 8 km\nSun 5 km', '5', 'Mon, Wed, Fri: 5.5 km\nSun 5 km'],
    ['a table keeps its bare numbers and its tabs', 'Week\tTue\tSun\tKm\n1\t5\t14\t19\n2\t5\t9\t14', '10', 'Week\tTue\tSun\tKm\n1\t5\t11\t19\n2\t5\t9\t14'],
    ['a column in metres stays in metres', 'Date,Distance (m)\n2027-01-05,14000\n2027-01-07,5000', '10', 'Date,Distance (m)\n2027-01-05,11000\n2027-01-07,5000'],
    ['a column with its unit beside it', 'Week,Day,Distance,Unit\n1,Tuesday,10,mi\n1,Sunday,10,km', '10', 'Week,Day,Distance,Unit\n1,Tuesday,6.8,mi\n1,Sunday,10,km', { unit: 'km' }],
    ['text that runs from right to left', 'Sun \u200f14 km\u200f שלום 🙂 سلام\nTue 5 km', '10', 'Sun \u200f11 km\u200f שלום 🙂 سلام\nTue 5 km'],
    ['fractions and numbers as words', 'Tue 12½ km\nSun twenty km\nTue 5 km', '10', 'Tue 11 km\nSun 12.1 km\nTue 5 km'],
  ]
  for (const [name, text, longest, expected, options] of SAME) test(name, () => assert.equal(changed(text, longest, options), expected))

  test('a line of many hundred characters is kept whole', () => {
    const more = 'and then a remark that goes on, '.repeat(30)
    assert.equal(changed(`Sun 14 km ${more}\nTue 5 km`, '10'), `Sun 11 km ${more}\nTue 5 km`)
  })

  test('what the runner put right on the page is in the text', () => {
    const text = 'Tue 5 km\nSun 14 km\nTue 5 km'
    const { id } = readPlan(text).rows[1]
    assert.equal(changed(text, '10', { edits: { [id]: { dist: '8' } } }), 'Tue 5 km\nSun 8 km\nTue 5 km')
    assert.equal(changed(text, '10', { edits: { [id]: { off: true } } }), text)
  })
})

describe('the whole page is quick', () => {
  test('20,000 characters of runs are read, checked and written back in a moment', () => {
    for (const piece of ['Mon, Wed, Fri: 8 km\n', 'Week 1: 5 km, 9 km, 12 km\n', '5 km, 9 km ', '½', '5-', '1, ', '5/']) {
      for (const before of ['', 'Week 1: ', 'Mon ']) {
        const text = (before + piece.repeat(MAX_CHARS)).slice(0, MAX_CHARS)
        // About 200 ms on a laptop. A slower machine gets more.
        inAMoment(() => planWithChanges(buildCheck({ text, longest: '3', unit: 'km' })), JSON.stringify(before + piece))
      }
    }
  })
})

describe('one distance beside each week', () => {
  const asks = (text, beside) => readPlan(text, { beside }).needsBeside
  test('it is asked about only when nothing says what it is', () => {
    assert.equal(asks('Week 1: 40 km\nWeek 2: 44 km'), true)
    assert.equal(asks('Week,Distance (km)\n1,40\n2,44\n3,48'), true)
    assert.equal(asks('Week 1: 40 km\nWeek 2: 44 km', 'total'), false)
    for (const text of ['Week 1: 14 km long run\nWeek 2: 15 km long run', 'Week 1: Sun 14 km\nWeek 2: Sun 15 km', 'Week 1: 5 km, 14 km\nWeek 2: 5 km, 15 km\nWeek 3: 6 km', '2027-01-04: 14 km\n2027-01-11: 15 km', 'Week 1: 14 km', 'Long runs\nWeek 1: half marathon\nWeek 2: marathon']) assert.equal(asks(text), false, text)
  })
  test('the answer decides', () => {
    const text = 'Week 1: 40 km\nWeek 2: 44 km\nWeek 3: 60 km'
    assert.deepEqual(rowsOf(text, { beside: 'longest' }), ['w1 40km', 'w2 44km', 'w3 60km'])
    assert.deepEqual(rowsOf(text, { beside: 'total' }), ['w1 !weekTotal', 'w2 !weekTotal', 'w3 !weekTotal'])
    assert.deepEqual(rowsOf('Week 1: 40 km\nWeek 2: Sun 16 km\nWeek 3: 60 km', { beside: 'total' }), ['w1 !weekTotal', 'w2 Sun 16km', 'w3 !weekTotal'])
  })
})

describe('words beside a distance that are not another run', () => {
  const CASES = [
    ['last week’s distance', 'Sat 16 km, vs 15 km last week\nSun 5 km', ['w1 Sat 16km', 'w1 Sun 5km']],
    ['a run after another sport is not lost', 'Tue 5 km + bike / after work 10 km\nSun 12 km', ['w1 Tue 5km', 'w1 Tue 10km', 'w1 Sun 12km']],
    ['a ride in two units is still no run', 'Tue 5 km + bike 20 km / 12 mi\nSun 12 km', ['w1 Tue 5km', 'w1 Sun 12km']],
    ['a run/walk is a run', 'Tue 5 km run/walk\nSun 12 km', ['w1 Tue 5km', 'w1 Sun 12km']],
    ['the time of day', 'Tue easy with Tom 18.30\nSun 12 km', ['w1 Tue !time', 'w1 Sun 12km']],
    ['but a distance with two decimals stays one', 'Tue easy 6.50\nThu 8.50\nSun with Tom 18.30 km', ['w1 Tue 6.5km', 'w1 Thu 8.5km', 'w1 Sun 18.3km']],
  ]
  for (const [name, text, expected] of CASES) test(name, () => assert.deepEqual(rowsOf(text), expected))
})

describe('lines that are surely no run', () => {
  const PLAN = 'Week 1: Tue 5 km, Sun 10 km'
  const unread = (line) => [`${line}\n${PLAN}`, `${PLAN}\n${line}`].map((text) => readPlan(text).rows.filter((row) => row.dist === null).length)
  test('a greeting, and strength or rest days, need no warning', () => {
    for (const line of ['Hi all', 'Hi Sam, here is your plan!', 'Good luck!', 'Good luck, Coach', 'Thank you all!', 'Dear all,', 'Mon: Strength 30 min', 'Thu: strength', 'Thu strength + core', 'Wed: yoga', 'Fri: rest']) assert.deepEqual(unread(line), [0, 0], line)
  })
  test('a day of strength in the line of a week needs none, and one that may hold a run does', () => {
    const inWeek = (day) => readPlan(`Week 1: Tue 5 km, ${day}, Sun 10 km`).rows.map((row) => row.dist)
    for (const day of ['Thu strength', 'Thu strength 30 min', 'Thu gym']) assert.deepEqual(inWeek(day), [5, 10], day)
    for (const day of ['Thu strength or 4', 'Thu strength + easy run', 'Thu gym then jog', 'Thu swim 1 km']) assert.deepEqual(inWeek(day), [5, null, 10], day)
  })
  test('nor does the line that gave the start day', () => {
    assert.equal(readPlan(`Starts Mon 4 Jan\n${PLAN}`).rows.length, 2)
  })
  test('whatever may hold a run or a distance is still shown', () => {
    for (const line of ['Thu: easy run', 'Thu: strength and jog', 'Thu: cross training or run', 'Good luck on Sunday, run easy', 'Hi all, easy week', 'Sun: Good luck!', 'Thu: strength or 5', 'Thu: swim 1 km', 'Thu: TBC', 'Wed: club session', 'Good luck in the half marathon!']) {
      for (const count of unread(line)) assert.ok(count > 0, line)
    }
  })
  test('a week with strength alone is still a week', () => {
    assert.deepEqual(readPlan(`${PLAN}\nWeek 2: Thu strength`).rows.at(-1).week, 2)
  })
})
