import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { distanceIn, MAX_CHARS, MAX_LINES, readPlan, WHY } from '../../shared/engine/plan-read.js'
import { seeded } from './helpers.js'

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

describe('no text can break the reader or make it slow', () => {
  const quick = (text, name) => {
    const started = performance.now()
    const read = readPlan(text)
    const took = performance.now() - started
    assert.ok(took < 500, `${name}: ${Math.round(took)} ms`)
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
      'é', '１', 'ｋｍ', '\n', '\r\n', 'Week 1: ', '10 km incl. ', '6 x 800 m ', '0', '.', ',', ':', '%', "'", '"', '\\', '<b>', '\u0000',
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
      '/', '(', ')', '+', '=', '%', '🙂', '\u00a0', '5', '8', '12', '21.1', '0', '400', '2026', '03', '1,5', '99999999999999999999', '１２',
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

  test('every day that is named has a row, unless it is a rest day', () => {
    const random = seeded(41)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const WHAT = ['5 km', '6 km tempo', '8k speed', '10k pace', '7 km easy', '45 min', '6 x 800 m', '6 x 800 m tempo', 'easy', 'gym', 'bike 20 km', 'tempo',
      '9 km progression', '3 mi', '10M', 'hills', 'race', 'half marathon', 'half marathon pace', '5 km + strides', '8 km w/ 3 km tempo', '2 km warm up, 3 km cool down', 'long run', '12']
    for (let n = 0; n < 3000; n++) {
      const days = DAYS.filter(() => random() < 0.6)
      const text = `Week ${1 + (n % 20)}: ${days.map((day) => `${day} ${pick(WHAT)}`).join(pick([', ', '; ', ' / ']))}`
      const seen = new Set(readPlan(text).rows.map((row) => DAYS[row.dow]))
      assert.deepEqual(days.filter((day) => !seen.has(day)), [], text)
    }
  })
})
