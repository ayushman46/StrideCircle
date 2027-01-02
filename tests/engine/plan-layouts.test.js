import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { MAX_CHARS, readPlan } from '../../shared/engine/plan-read.js'
import { seeded } from './helpers.js'
import { worked } from '../support/worked.js'
import { LAYOUTS } from './plan-layouts.js'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const brief = (row) => `w${row.week}${row.when ? ` ${row.when}` : row.pos === null ? '' : ` ${DAYS[row.pos]}`} ${row.dist}${row.unit ?? '?'}${row.race ? ' race' : ''}`
const listOf = (said) => (said ? said.split(', ') : [])
const without = (all, some) => {
  const left = [...all]
  for (const one of some) left.splice(left.indexOf(one), 1)
  return left
}
/** The runs we gave, in the order of their names. */
const runsOf = (read) => read.rows.filter((row) => row.dist !== null).map(brief).sort()

describe('plans in the layouts people paste', () => {
  for (const [name, text, runs, { options = {}, missed = '', summed = false } = {}] of LAYOUTS) {
    test(name, () => {
      const read = readPlan(text, options)
      const open = listOf(missed)
      assert.deepEqual(runsOf(read), without(listOf(runs), open).sort())
      // What we do not read stands on the page as not checked, with its number in it.
      const unread = read.rows.filter((row) => row.dist === null).map((row) => row.text).join('\n')
      for (const run of open) assert.ok(summed ? unread : unread.includes(/ ([\d.]+)[a-z?]+$/.exec(run)[1]), `${run} is lost without a word`)
      // And what we do read, we do not ask about, but for a unit that is not there.
      assert.deepEqual([read.needsM, read.needsDateOrder, read.needsWeeks, read.needsBeside, read.cut], [false, false, false, false, false])
    })
  }

  test('there are more than 100 of them, and nearly every run is read', () => {
    assert.ok(LAYOUTS.length > 100, `${LAYOUTS.length}`)
    const count = (at) => LAYOUTS.reduce((sum, [, , runs, more]) => sum + listOf(at === 'all' ? runs : more?.missed).length, 0)
    assert.ok(count('missed') < 0.07 * count('all'), `${count('missed')} of ${count('all')}`)
  })

  test('the mark of a footnote is never a part of a distance', () => {
    for (const [text, dist] of [['Tue 7¹', 7], ['Tue 12¹²', 12], ['Tue 8 km³', 8], ['Tue 8 km ²', 8], ['Tue 3½²', 3.5]]) {
      assert.deepEqual(readPlan(text, { unit: 'km' }).rows.map((row) => row.dist), [dist], text)
    }
  })

  test('a distance knows its place in the text, also in a table we put together', () => {
    for (const [name, text, , more] of LAYOUTS) {
      for (const row of readPlan(text, more?.options).rows) {
        if (row.dist === null || row.named) continue
        const said = text.slice(...row.at).replace(/[½¼¾]/g, '')
        assert.match(said, /\d/, `${name}: "${said}"`)
        assert.ok(said.includes(String(row.dist).split('.')[0]), `${name}: "${said}" is not ${row.dist}`)
      }
    }
  })
})

describe('one invented plan in each of the newer layouts', () => {
  const two = (weeks, write) => Array.from({ length: Math.ceil(weeks.length / 2) }, (_, i) => write(weeks.slice(2 * i, 2 * i + 2), 2 * i)).join('\n')
  const said = (km) => (km ? `${km} km` : 'Rest')
  const table = (weeks, glue) => [['Week', ...DAYS].join(glue), ...weeks.map((week, w) => [w + 1, ...week.map(said)].join(glue))].join('\n')
  const lines = (week, names, word) => `${word}\n${week.map((km, d) => `${names[d]}: ${km ? `${km} km` : 'rest'}`).join('\n')}`
  const SHAPES = {
    'columns with one space between them': (weeks) => table(weeks, ' '),
    'columns with wide gaps': (weeks) => table(weeks, '   '),
    'two weeks side by side': (weeks) => two(weeks, (pair, at) => [pair.map((_, i) => `Week ${at + i + 1}`).join('     '), ...DAYS.map((day, d) => pair.map((week) => `${day} ${said(week[d])}`).join('     '))].join('\n')),
    'two weeks side by side in a sheet': (weeks) => two(weeks.length % 2 ? weeks.slice(0, -1) : weeks, (pair, at) => [pair.map((_, i) => `Week ${at + i + 1}\t`).join('\t'), ...DAYS.map((day, d) => pair.map((week) => `${day}\t${said(week[d])}`).join('\t'))].join('\n')),
    'a paragraph for each cell': (weeks) => [...'MONDAY TUESDAY WEDNESDAY THURSDAY FRIDAY SATURDAY SUNDAY'.split(' '), ...weeks.flatMap((week, w) => [`WEEK ${w + 1}`, ...week.map((km) => (km ? `${km}km\n${km}km Easy Run` : 'Rest'))])].join('\n\n'),
    'planned and done': (weeks) => weeks.map((week, w) => `Week ${w + 1}\tPlan\tActual\n${week.map((km, d) => `${DAYS[d]}\t${said(km)}\t${km ? `${km + 1} km` : ''}`).join('\n')}`).join('\n'),
    'English days of two letters': (weeks) => weeks.map((week, w) => lines(week, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], `Week ${w + 1}`)).join('\n'),
    German: (weeks) => weeks.map((week, w) => lines(week, ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], `${w + 1}. Woche`)).join('\n'),
    'French of two letters': (weeks) => weeks.map((week, w) => lines(week, ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'], `Semaine ${w + 1}`)).join('\n'),
    Dutch: (weeks) => weeks.map((week, w) => lines(week, ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'], `Week ${w + 1}`)).join('\n'),
    Spanish: (weeks) => weeks.map((week, w) => lines(week, ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'], `Semana ${w + 1}`)).join('\n'),
    Swedish: (weeks) => weeks.map((week, w) => lines(week, ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'], `Vecka ${w + 1}`)).join('\n'),
  }

  test('reads the same in all of them', () => {
    const random = seeded(61)
    for (let n = 0; n < 60; n++) {
      const weeks = Array.from({ length: 2 + 2 * Math.floor(random() * 5) }, () => {
        const week = DAYS.map(() => (random() < 0.5 ? Math.round((3 + random() * 25) * 2) / 2 : 0))
        week[1] ||= 6
        week[6] ||= 12.5
        return week
      })
      const expected = weeks.flatMap((week, w) => week.flatMap((km, d) => (km ? [`w${w + 1} ${DAYS[d]} ${km}km`] : []))).sort()
      for (const [name, write] of Object.entries(SHAPES)) assert.deepEqual(runsOf(readPlan(write(weeks))), expected, `${name}\n${write(weeks)}`)
    }
  })

  test('a cell that is lost between spaces never puts a run on another day', () => {
    const random = seeded(62)
    let read = 0
    for (let n = 0; n < 500; n++) {
      const week = DAYS.map(() => (random() < 0.6 ? 3 + Math.floor(random() * 20) : 0))
      // An empty cell leaves nothing behind.
      const cells = week.map((km) => (km ? `${km} km` : random() < 0.5 ? 'Rest' : ''))
      const text = `Week Mon Tue Wed Thu Fri Sat Sun\n1 ${cells.filter(Boolean).join(' ')}`
      for (const row of readPlan(text).rows) {
        if (row.dist === null) continue
        read++
        assert.equal(row.dist, week[row.pos], text)
      }
    }
    assert.ok(read > 50, `${read}`)
  })
})

describe('when a line leaves a doubt, no distance is taken from it', () => {
  const show = (text, options) => readPlan(text, { unit: 'km', ...options }).rows.map((row) => (row.dist === null ? `w${row.week}${row.pos === null ? '' : ` ${DAYS[row.pos]}`} -` : brief({ ...row, race: false })))
  const CASES = {
    'repeats in minutes beside a bare number': [['Tue 40 w/ 6 x 2 min hard', 'w1 Tue -'], ["Tue 35 with 8 x 1' quick", 'w1 Tue -'], ['Thu 12 km w/ 4 x 1 km at 4:45', 'w1 Thu 12km']],
    'what comes next is not what was run': [['Sat 4 km gentle, once done 17 km steady', 'w1 Sat -'], ['Sat 4 km gentle and after that ran 17 km', 'w1 Sat -'], ['Sat 16 km, did 14.8 km', 'w1 Sat 16km']],
    'letters that stand for figures': [['Sat 2O km', 'w1 Sat -'], ['Sat l7 km', 'w1 Sat -'], ['Sat I4 km', 'w1 Sat -'], ['Sat 1 7 km', 'w1 Sat -'], ['Sat 17 km, 1l of water', 'w1 Sat 17km']],
    'raised fractions': [['Wed 7 ¹/₂ miles', 'w1 Wed 7.5mi'], ['Wed 7¹⁄₂ miles', 'w1 Wed 7.5mi'], ['Wed 7¹ miles', 'w1 Wed 7mi']],
    'what is struck out': [['Sat ~~21 km~~ 16 km', 'w1 Sat 16km', 'w1 Sat -'], ['Sat 16 km ~~21 km~~', 'w1 Sat 16km', 'w1 Sat -'], ['~~Sat 16 km~~', 'w1 Sat 16km'], ['Sat <del>21 km</del> 16 km', 'w1 Sat 16km', 'w1 Sat -'],
      ['Week 1: ~~21 km~~ 7 km 9 km', 'w1 21km', 'w1 7km', 'w1 9km'], ['Week 1: 4 km ~~21 km~~, 9 km', 'w1 4km', 'w1 21km', 'w1 9km'], ['Sat ~~21 km~~ 7 km 9 km', 'w1 Sat -']],
    'short days further on in a line': [['Di 7 km, Do 9 km, So 17 km', 'w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun 17km'], ['lu 4 km, me 7 km, di 13 km', 'w1 Mon 4km', 'w1 Wed 7km', 'w1 Sun 13km'], ['Ma: 7 km\nJu: 9 km\nDo: 15 km', 'w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun 15km'], ['Ma: 7 km\nVi: 9 km\nDo: 15 km', 'w1 Tue 7km', 'w1 Fri 9km', 'w1 Sun 15km'],
      ['Ma: 7 km\nGi: 9 km\nDo: 15 km', 'w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun 15km'], ['Ma: 7 km\nDo: 15 km', 'w1 7km', 'w1 15km'], ['Semana 1\nMa: 7 km\nDo: 15 km', 'w1 Tue 7km', 'w1 Sun 15km'], ['Woche 1\nMi: 7 km\nDo: 9 km', 'w1 Wed 7km', 'w1 Thu 9km'], ['Tue 7 km, do 5 strides', 'w1 Tue 7km']],
    'days that are mistyped': [['tue 7k thrs 9k sun 15k', 'w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun 15km'], ['Tuesady 7 km, Saturady 15 km', 'w1 Tue 7km', 'w1 Sat 15km'], ['Tursday 9 km', 'w1 -'], ['Sonday 15 km', 'w1 -'], ['Mon 4 km, Thuesday 9 km, Sat 15 km', 'w1 Mon -', 'w1 Sat 15km']],
    'weeks that are named from the week before': [['this week: tue 7k, sat 13k; week after: tue 8k, saturday 15k', 'w1 Tue 7km', 'w1 Sat 13km', 'w2 Tue 8km', 'w2 Sat 15km'], ['Week 1: Sat 13 km\nNext week: Sat 15 km', 'w1 Sat 13km', 'w2 Sat 15km']],
    'a run that is moved': [['Thu 9 km, moved to Fri, Sun 17 km', 'w1 Thu -', 'w1 Sun 17km'], ['Thu moved to Fri 9 km', 'w1 Thu -', 'w1 Fri 9km'], ['Thu skip, was 9 km', 'w1 Thu -'], ['Thu 9 km, skip if tired', 'w1 Thu 9km'], ['Sat 15 km (was 17 km)', 'w1 Sat 15km']],
    'a correction': [['Sat 21 km -> 16 km', 'w1 Sat -'], ['Sat 21 km → 16 km', 'w1 Sat -'], ['Sat -> 16 km', 'w1 Sat 16km'], ['Week 1: Sat 17 km\nCorrection: week 1 Saturday should be 16 km, not 17 km', 'w1 Sat 17km', 'w1 -']],
    'weeks in Roman numerals': [['Week I: Sat 13 km\nWeek II: Sat 15 km\nWeek IV\nSat 17 km', 'w1 Sat 13km', 'w2 Sat 15km', 'w4 Sat 17km']],
    'plans for several levels side by side': [['Week\tBeginner\tIntermediate\tAdvanced\n1\t7 km\t11 km\t15 km', 'w1 -'], ['| Week | Novice long run | Improver long run |\n|---|---|---|\n| 1 | 7 km | 15 km |', 'w1 -'], ['Week Beginner Advanced\n1 7 km 15 km', 'w1 -', 'w1 -'], ['\tWeek 1\tWeek 2\nBeginner\t7 km\t8 km\nAdvanced\t13 km\t15 km', 'w1 -', 'w2 -', 'w1 -', 'w2 -']],
    'a row between spaces that may have a blank day': [['Week Mon Tue Wed Thu Fri Sat Sun\n1 rest 40 min 6 km rest 9 km rest 15 km', 'w1 -'], ['Week  Mon  Tue  Wed  Thu  Fri  Sat  Sun\n1  6 km  easy  Rest  9 km  Rest  Rest  15 km', 'w1 -']],
    'a German header is no unit': [['Mo;Di;Mi;Do;Fr;Sa;So\n-;7;-;9;-;-;15', 'w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun 15km']],
    'a repeat in a row of cells': [['Week Mon Tue Wed Thu Fri Sat Sun\n1 5 km 8 x 1 km 6 km rest 13 km', 'w1 -']],
    'footnotes by letter': [['Week 1: Tue 7 km, Sun 15 km (b)\nb: 4 km at goal pace', 'w1 Tue 7km', 'w1 Sun 15km', 'w1 -']],
    'a table in minutes': [['Minutes of running each day\n\nWeek\tTue\tSun\n1\t30\t50', 'w1 -', 'w1 Tue -', 'w1 Sun -']],
  }
  for (const [name, all] of Object.entries(CASES)) {
    test(name, () => {
      for (const [text, ...expected] of all) assert.deepEqual(show(text), expected, text)
    })
  }

  test('two runs in one paragraph of a PDF are not read as the first of them', () => {
    const days = 'MONDAY TUESDAY WEDNESDAY THURSDAY FRIDAY SATURDAY SUNDAY'.split(' ').join('\n\n')
    assert.deepEqual(show(`${days}\n\nWEEK 1\n\nRest\n\n7 km\n7 km easy\n\nRest\n\n9 km\n\nRest\n\nRest\n\n4 km\n17 km long`), ['w1 Tue 7km', 'w1 Thu 9km', 'w1 Sun -'])
  })
})

describe('a distance that is not a run of this runner is never read as one', () => {
  const show = (text) => readPlan(text, { unit: 'km' }).rows.map((row) => (row.dist === null ? `w${row.week}${row.pos === null ? '' : ` ${DAYS[row.pos]}`} -` : brief({ ...row, race: false })))
  const under = (line) => `Week 1\nTue 7 km\nSun 15 km\n${line}`
  const WEEK = ['w1 Tue 7km', 'w1 Sun 15km']
  const CASES = {
    'two groups on one line': [['Sun: A group 15, B group 11', 'w1 Sun -'], ['Sun 11/15 km (B/A)', 'w1 Sun -'], ['Week 1: Tue A 9 km / B 6 km, Sun A 15 km / B 11 km', 'w1 Tue -', 'w1 Sun -'], ['Tue Group 1 9 km, Group 2 6 km', 'w1 Tue -'],
      ['Sun 15 km (beginners 11 km)', 'w1 Sun -'], ['Sun 11-15 km depending on group', 'w1 Sun -'], ['Improvers / Advanced\nSun 11/15 km', 'w1 -', 'w1 Sun -'], ['Sun 11/15 km', 'w1 Sun -'], ['Sun 15 km with the A group', 'w1 Sun 15km'],
      ['Thu - 2k w/u, 4 x 1k, 2k c/d', 'w1 Thu -'], ['Sat 4 km am / 9 km pm', 'w1 Sat 4km', 'w1 Sat 9km']],
    'a name for each distance': [['Sun: Ola 11 km, Per 15 km', 'w1 Sun -'], ['Sun 11 km (half) / 15 km (full)', 'w1 Sun -'], ['Sun: Blue 9 km, Black 13 km', 'w1 Sun -'], ['Sun: Trail 9 km, Road 4 km', 'w1 Sun 9km', 'w1 Sun 4km'], ['Sun: Ola 15 km', 'w1 Sun 15km']],
    'a plan for each group under its heading': [['HALF GROUP\nWeek 1: Sun 11 km\nMARATHON GROUP\nWeek 1: Sun 17 km', 'w1 -', 'w1 Sun -', 'w1 -', 'w1 Sun -'], ['10K GROUP\nSun 9 km\nHALF MARATHON GROUP\nSun 13 km', 'w1 -', 'w1 Sun -', 'w1 -', 'w2 Sun -'],
      ['Week 1 (beginner)\nSun 9 km\nWeek 1 (advanced)\nSun 13 km', 'w1 Sun -', 'w1 Sun -'], ['Marathon group\nWeek 1: Sun 15 km\nWeek 2: Sun 17 km', 'w1 -', 'w1 Sun 15km', 'w2 Sun 17km'], ['Week 1\nMARATHON GROUP\nSun 17 km', 'w1 -', 'w1 Sun 17km']],
    'a table with a column for each group, or for whose the row is': [['Week\tGroup\tSun\n1\tA\t15 km\n1\tB\t11 km', 'w1 Sun -', 'w1 Sun -'], ['Week\tTue A\tTue B\tSun\n1\t9\t6\t15', 'w1 Tue -', 'w1 Tue -', 'w1 Sun 15km'], ['| Day | Half | Marathon |\n|---|---|---|\n| Sun | 11 km | 17 km |', 'w1 Sun -'],
      ['Week\tPlan\tSun\n1\tBase\t15 km\n2\tBuild\t17 km', 'w1 Sun 15km', 'w2 Sun 17km']],
    'the last part of a run, in other languages': [['Sun 15 km, letzte 4 km zügig', 'w1 Sun 15km'], ['So: 15 km\nletzte 4 km zügig\nDi: 7 km', 'w1 Sun 15km', 'w1 -', 'w2 Tue 7km'], ['Dimanche 15 km, derniers 4 km vite', 'w1 Sun 15km'], ['Domingo: 15 km, últimos 4 km fuertes', 'w1 Sun 15km'],
      ['Domenica 15 km, ultimi 4 km forti', 'w1 Sun 15km'], ['zondag 15 km, laatste 4 km vlot', 'w1 Sun 15km'], ['Söndag: 15 km, sista 4 km snabbt', 'w1 Sun 15km'], ['sunnuntai 15 km, viimeiset 4 km', 'w1 Sun 15km']],
    'a second thought and a likeness': [['Sun 9 miles, make it 11 miles if it feels good', 'w1 Sun 9mi', 'w1 Sun -'], ['Sun make it 16 km', 'w1 Sun 16km'], ['Sun 9 miles, same loop as 11 miles', 'w1 Sun 9mi'], ['Sun 9 miles, like the 11 miles last week', 'w1 Sun 9mi'], [under('make it 11 miles if it feels good'), ...WEEK, 'w1 -'], [under('same loop as 11 miles'), ...WEEK, 'w1 -']],
    'what to do if a run is missed': [[under('If missed, 11 km on Monday'), ...WEEK, 'w1 -'], ['Week 1: Tue 7 km, Sun 15 km. If missed, 11 km on Monday.', ...WEEK, 'w1 -'], ['Week 1: 7 km, 15 km. If tired, 11 km', 'w1 7km', 'w1 15km', 'w1 -'], ['Sun 15 km, falls müde 11 km', 'w1 Sun 15km'], ['Sun 15 km, si estás cansado 11 km', 'w1 Sun 15km'], ['Sun 15 km / 11 km if tired', 'w1 Sun 15km'],
      ['Tue 7 km, if possible, Sun 15 km', ...WEEK], ['Tue 7 km if you can, Sun 15 km', ...WEEK]],
    'the week to come and the week before': [[under('Next week: 17 km'), ...WEEK, 'w1 -'], [under('Next week: 17 km long run\nWeek 2\nSun 17 km'), ...WEEK, 'w1 -', 'w2 Sun 17km'], [under('Volgende week: 17 km'), ...WEEK, 'w1 -'], [under('Next week: Sun 17 km'), ...WEEK, 'w2 Sun 17km'], [under('Last week you ran 13 km'), ...WEEK, 'w1 -']],
    'a remark under runs that have their days': [[under('bring water for anything over 12 km'), ...WEEK, 'w1 -'], [under('The bus home leaves from 11 km'), ...WEEK, 'w1 -'], [under('Busy on Sunday? 11 km on Monday'), ...WEEK, 'w1 Sun -'], ['Sunday\n15 km\nparking is at the 2 km post\nTuesday\n7 km', 'w1 Sun 15km', 'w1 -', 'w2 Tue 7km'], [under('Easy 5 km'), ...WEEK, 'w1 5km']],
    'how much more, and how far away': [['Sun 15 km, 2 km further than last time', 'w1 Sun 15km'], ['Sun 2 km longer than last week', 'w1 Sun -'], [under('Add 2 km each week'), ...WEEK, 'w1 -'], ['Sun 15 km, parking 2 km away', 'w1 Sun 15km'], ['Sun 15 km, sum 31 km, +3 km from last week', 'w1 Sun 15km']],
    'laps, twice, and there and back': [['Sun 3 laps of the lake (4 km each)', 'w1 Sun -'], ['Tue & Thu 7 km each', 'w1 Tue 7km', 'w1 Thu 7km'], ['Sun 7 km twice', 'w1 Sun -'], ['Sun 7 km (x2)', 'w1 Sun -'], ['Sun 7 km out, 7 km back', 'w1 Sun -']],
    'one of two': [['Thu 10 km steady, or 8 km if the legs are heavy', 'w1 Thu 10km'], ['Sat 13 km or Sun 15 km', 'w1 Sat -', 'w1 Sun -'], ['Sun 13 km, or 15 km', 'w1 Sun 15km'], ['Sun 13 km - 15 km', 'w1 Sun 15km'], ['Sun 17 km, cut to 13 km', 'w1 Sun -']],
    'laps and their sum': [['Sat 3 loops = 12 km', 'w1 Sat 12km'], ['Sat 4 rounds of 2 km = 8 km', 'w1 Sat 8km'], ['Sun 2 laps of 5 km, total 10 km', 'w1 Sun 10km'], ['Sun 2 loops, 6 km loop', 'w1 Sun -'], ['Sun 12 km (2 laps)', 'w1 Sun 12km'], ['Sun 3 laps, 12 km', 'w1 Sun 12km'], ['Sun 2 loops of 6 km', 'w1 Sun -'], ['Sun 5 laps of the 2 km park circuit', 'w1 Sun -'], ['Sun 3 laps of the 3.5 km loop (10.5 km)', 'w1 Sun 10.5km'], ['Sun 5 rounds of the lake, each round 2.2 km', 'w1 Sun -'], ['Sun 2-3 laps of 4 km', 'w1 Sun -']],
    'a total before its parts': [['Tue 9 km total: 2 km easy, 5 km tempo, 2 km easy', 'w1 Tue 9km'], ['Tue 9 km total: 3 km easy, 6 km steady', 'w1 Tue 9km'], ['Tue 9 km total: 7 km tempo', 'w1 Tue 9km'], ['Tue total 9 km: 2 km easy, 5 km tempo', 'w1 Tue 9km'], ['Tue 2 km easy, 5 km tempo, 9 km total', 'w1 Tue 9km'], ['Week 1: 30 km total: Tue 5 km, Sun 17 km', 'w1 -', 'w1 Tue 5km', 'w1 Sun 17km']],
    'a distance that is added to another': [['Week 1: Sun 15 km\nWeek 2: Sun +2 km', 'w1 Sun 15km', 'w2 Sun -'], ['Sun 14 km, +2 km jog', 'w1 Sun 14km', 'w1 Sun -'], ['Sun 14 km + 2 km', 'w1 Sun 14km', 'w1 Sun 2km'], ['Sun 20 km +300 m', 'w1 Sun 20km']],
    'two routes': [['Two routes every week, one short and one long.\nSun: 9 km and 17 km', 'w1 -', 'w1 Sun -'], ['Sun: two routes, 9 km and 15 km', 'w1 Sun -']],
    'a column for each person, or for another sport': [['Day\tNina\tOmar\nTue\t6 km\t9 km\nThu\trest\t11 km', 'w1 Tue -', 'w1 Thu -'], ['Runner\tTue\tSun\nNina\t6 km\t13 km\nOmar\t9 km\t21 km', 'w1 Tue -', 'w1 Sun -', 'w2 Tue -', 'w2 Sun -'], ['Day\tSwim\tRun\nTue\t1 km\t6 km\nSun\t\t14 km', 'w1 Tue -', 'w1 Sun 14km']],
    'a distance that is spoken of': [[under('The 13 miles end at the station, trains home every half hour.'), ...WEEK, 'w1 -'], [under('Well done on the 14 km last Sunday!'), ...WEEK, 'w1 Sun -'], [under('Remember the 32 km you did in December.'), ...WEEK, 'w1 -'], [under('Entry for the spring half (21.1 km) closes on Friday!'), ...WEEK, 'w1 -'], ['Week 1\nSun 14 km\nParkrun is free for all levels', 'w1 Sun 14km', 'w1 -']],
    'a limit for days that are optional': [['Mon-Wed travelling, run if you can, 5 km max\nThu 8 km', 'w1 Mon -', 'w1 Tue -', 'w1 Wed -', 'w1 Thu 8km'], ['Sun 14 km max', 'w1 Sun 14km']],
    'sentences with the day after its run': [['6 km easy on Tuesday, 8 km on Thursday, and 15 km on Sunday. Take Monday and Friday off. Next week we will go up to 17 km.', 'w1 Tue 6km', 'w1 Thu 8km', 'w1 Sun 15km', 'w1 -']],
    'a number for each row under a head we do not know': [['Nr\tLong\n1\t10 km\n2\t11 km', 'w1 -', 'w1 10km', 'w2 11km']],
    'the long run in brackets with no unit': [['Week 1: 35 km (long run 14)', 'w1 14km']],
    'weeks that were lost or run together': [['Week 1 - 14\nWeek 2 - 16', 'w1 14km', 'w2 16km'], ['W1 14, W2 16', 'w1 14km', 'w2 16km'], ['Week 1 => 6 + 8 + 14', 'w1 6km', 'w1 8km', 'w1 14km'], ['Tue6kmThu8km', 'w1 Tue 6km', 'w1 Thu 8km'], ['Tue 7 km. On Sundays I run 15 km.', ...WEEK], ['terça 7 km, quinta 9 km', 'w1 Tue 7km', 'w1 Thu 9km']],
  }
  for (const [name, all] of Object.entries(CASES)) {
    test(name, () => {
      for (const [text, ...expected] of all) assert.deepEqual(show(text), expected, text)
    })
  }

  const KEPT = {
    'one plan under headings that name a group or a level': [['Beginner plan\nWeek 1: Tue 5 km, Sun 8 km\nWeek 2: Tue 5 km, Sun 9 km', 4], ['Group run Tuesday\nTue 5 km\nThu 6 km\nLong run group\nSun 9 km\nGroup run Tuesday\nTue 6 km\nLong run group\nSun 10 km', 5],
      ['Intermediate: weeks 1 to 4\nWeek 1: Tue 5 km, Sun 8 km\nAdvanced: weeks 5 to 8\nWeek 5: Tue 8 km, Sun 12 km', 4], ['Beginner phase\nWeek 1: Sun 8 km\nWeek 2: Sun 9 km\nIntermediate phase\nWeek 1: Sun 10 km\nWeek 2: Sun 11 km', 4], ['Month 1\nBeginner\nWeek 1: Sun 8 km\nMonth 2\nIntermediate\nWeek 1: Sun 10 km', 2],
      ['Level 1\nWeek 1: Sun 8 km\nLevel 2\nWeek 2: Sun 10 km', 2], ['Club session\nTue 5 km\nSun 8 km\nRunners\' notes\nTue 6 km\nSun 9 km', 4], ['Week\tDay\tLevel\tKm\n1\tTue\tEasy\t5\n1\tSun\tHard\t9', 2], ['Week 1\nTuesday\n10 km club run\nSunday\n14 km\nWeek 2\nTuesday\n10 km with the group\nSunday\n15 km', 4]],
    'a line with no day under runs that have theirs': ['Long run with Tom 14 km', 'Weekend long run 14 km', 'Group run 14 km', '14 km is the long run', 'Long run on the 14 km loop', 'Long run in the forest: 14 km'].map((line) => [`Week 1\nTue 6 km\n${line}`, 2]),
    'words that only look like a remark': [['Sun same route 14 km', 1], ['Thu similar session 10 km, first 2 km easy', 1], ['Fri extra 5 km', 1], ['Sun if possible 14 km', 1], ['Sun 14 km twice round the lake', 1], ['Sun 14 km away from traffic', 1], ['Mon 5 km; if tired rest; Wed 8 km; Sun 14 km', 3], ['Mon 5 km. If sore, rest. Sun 14 km', 2], ['Sun 14 km each side of the river', 1], ['Tue Loop A 9 km, 1 rest stop', 1], ['Sun Route A 17 km, start 8.15', 1], ['Tue Session 3 - 6 km with the group', 1], ['Date\tShort\tLong\n4 Jan\t6 km\t\n10 Jan\t\t14 km', 2]],
  }
  for (const [name, all] of Object.entries(KEPT)) {
    test(`is still read: ${name}`, () => {
      for (const [text, count] of all) assert.equal(readPlan(text).rows.filter((row) => row.dist !== null).length, count, text)
      assert.equal(readPlan('Thu similar session 10 km, first 2 km easy').rows[0].dist, 10)
    })
  }

  test('what is not checked says what to do about it', () => {
    const why = (text) => readPlan(text).rows.find((row) => row.dist === null && /\d/.test(row.text)).why
    assert.match(why('Week 1\nTue 6 km\nSun 12 km\nNext week: 15 km'), /^About another week\. .*write its week/)
    assert.match(why('Beginner plan\nWeek 1: Sun 8 km\nAdvanced plan\nWeek 1: Sun 12 km'), /paste one at a time/)
    assert.match(why('Tue 6 x 800 m'), /Write how long the whole run is/)
    assert.match(why('Sun 2 km longer than last week'), /If it is a run, write its day and its distance/)
  })

  test('columns held apart by wide gaps keep their weeks and days', () => {
    assert.deepEqual(show('Week    Long run    Focus\n1       12 km       Easy effort\n2       14 km       Hills'), ['w1 12km', 'w2 14km'])
    assert.deepEqual(show('           Tue      Thu      Sun\nWeek 1     6 km     8 km     14 km\nWeek 2     6 km     9 km     16 km'), ['w1 Tue 6km', 'w1 Thu 8km', 'w1 Sun 14km', 'w2 Tue 6km', 'w2 Thu 9km', 'w2 Sun 16km'])
    assert.deepEqual(show('Race week\nTue 6 km\nSun 10 km'), ['w1 Tue 6km', 'w1 Sun 10km'])
    assert.deepEqual(show('Tue - 4 miles easy, 5 miles if you feel great'), ['w1 Tue 5mi'])
  })

  test('a good run is not lost for the words beside it', () => {
    // Plans put together from words that runners add, in seven layouts. What they say is known.
    const random = seeded(63)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const HEADS = ['', 'Beginner plan', 'Level 2', 'Intermediate', 'Group training plan', 'Marathon group', '10K group', 'Plan B', 'Group 1', 'Beginners welcome', 'Marathon', 'Half Marathon', 'Level: Beginner', 'Group: Tuesday group', 'From 10K to half marathon', 'Beginner to intermediate', 'Coach Anna, group B']
    const WEEKS = ['', '', '(beginner)', '- base', '- group week', '(advanced)', '- level 1', '- recovery', '- 3 runs', '(intermediate)', '- Group B', '- first week']
    const BEFORE = ['easy ', 'long run ', 'Group run: ', 'same pace, ', 'extra easy ', 'beginner run ', 'club run ', 'with the group ', 'Park loop ', 'Team run ', 'first ', 'last long run ', 'the longest run ', 'add-on ', 'about ', 'up to ', 'between work: ', 'level 2 ', 'zone 2 ', 'E ', 'A ', 'B ', '(optional) ', 'same route ', 'similar session ', 'Loop A ', 'Route B ', 'Session 3 - ', 'if possible ', 'extra ']
    const AFTER = [' with the group', ' (group run)', ' with beginners', ' beginner pace', ' (advanced: add hills)', ' all levels', ' (Level 2)', ' group B', ' (group A)', ' same route', ' same as last week', ' like last week', ' if you can', ', if not rest', ', if tired then walk', ' or rest', ' unless sore', ' instead of hills', ' from home', ' past the lake', ' beyond the bridge', ' is your longest yet', ' (2 laps)',
      ' each side of the river', ', 2 laps of the park', ' out and back', ' + strides', ', increase the pace at the end', ', longer than last week', ', 2 km longer than last week', ', last 2 km faster', ', first 2 km easy', ' (HM pace)', ' with Anna and Ben', ' (Anna)', ' moved from Friday', ', less if tired', ' less is more', ', no more', ' for beginners', ' twice round the lake', ', 1 rest stop', ', start 8.15', ' away from traffic']
    const TOTALS = [(a, b) => ` total: ${a} km easy, ${b} km tempo, 1 km easy`, (a, b) => ` total (${a} km easy, ${b} km tempo)`, (a, b) => ` in total: ${a} easy, ${b} tempo, 1 easy`, (a, b) => ` total, ${a} km warm up, ${b} km steady`, (a, b) => ` total: ${b} km tempo`]
    const LINES = ['', '', 'Any questions, ask the group.', 'If tired, skip a run.', 'Same as last week but slower.', 'Beginners can walk.', 'Advanced runners add strides.', 'All levels welcome', 'Last week was great.', 'Next week we go further.', 'Marathon runners meet later', 'Extra rest is fine.', 'Parkrun is free for all levels']
    const said = (run) => `${run.before}${run.km} km${run.after}`
    const SHAPES = [
      (w, week, head) => `Week ${w} ${head}\n${week.map((run) => `${DAYS[run.day]} ${said(run)}`).join('\n')}`,
      (w, week, head) => `Week ${w} ${head}\n${week.map((run) => `- ${DAYS[run.day]} - ${said(run)}`).join('\n')}`,
      (w, week) => `Week ${w}: ${week.map((run) => `${DAYS[run.day]} ${said(run)}`).join('; ')}`,
      (w, week, head) => `Week ${w} ${head}\n${week.map((run) => `${DAYS[run.day]}\n${said(run)}`).join('\n')}`,
      (w, week) => `${w === 1 ? `Week\t${DAYS.join('\t')}\n` : ''}${w}\t${DAYS.map((_, d) => week.filter((run) => run.day === d).map(said)[0] ?? 'Rest').join('\t')}`,
      (w, week) => `${w === 1 ? 'Week\tDay\tDistance\tNotes\n' : ''}${week.map((run) => `${w}\t${DAYS[run.day]}\t${run.km} km\t${(run.before + run.after).trim()}`).join('\n')}`,
    ]
    let read = 0
    let wrong = 0
    let all = 0
    for (let n = 0; n < 1500; n++) {
      const weeks = Array.from({ length: 2 }, (_, w) => [1, 3, 6].map((day, k) => {
        const km = 6 + w + 4 * k
        return { day, km, before: random() < 0.2 ? pick(BEFORE) : '', after: random() < 0.1 ? pick(TOTALS)(2, km - 3) : random() < 0.3 ? pick(AFTER) : '' }
      }))
      const shape = pick(SHAPES)
      const head = pick(WEEKS)
      const text = [pick(HEADS), ...weeks.map((week, w) => shape(w + 1, week, head)), shape === SHAPES[4] || shape === SHAPES[5] ? '' : pick(LINES)].filter(Boolean).join('\n')
      const known = weeks.flatMap((week, w) => week.map((run) => `w${w + 1} ${DAYS[run.day]} ${run.km}km`))
      const got = readPlan(text).rows.filter((row) => row.dist !== null).map((row) => brief({ ...row, race: false }))
      all += known.length
      read += known.filter((run) => got.includes(run)).length
      wrong += got.filter((run) => !known.includes(run)).length
    }
    assert.equal(wrong, 0)
    // Refused are a few that say two things, such as "A 6 km (group B)" or "with the group 6 km or rest".
    assert.ok(read > 0.98 * all, `${read} of ${all}`)
  })

  test('a part that is added on a hill or a trail is run, and what was added since last week is not', () => {
    const runs = (line) => readPlan(`Week 1: Mon 5 km\nWeek 2: ${line}`).rows.filter((row) => row.dist !== null).slice(1).map((row) => row.dist)
    assert.deepEqual(runs('Tue 8 km easy + 4 km on hills (12 km total)'), [12])
    for (const end of ['on trail', 'from home', 'over the hills', 'on the track']) assert.deepEqual(runs(`Sun 10 km road + 6 km ${end}`), [10, 6], end)
    for (const end of ['on last week', 'from last week', 'over the previous week', 'vs last time', 'on the week before']) assert.deepEqual(runs(`Sun 12 km + 2 km ${end}`), [12], end)
  })

  test('each of those words is no slower than the rest', () => {
    for (const piece of ['if missed, 5 ', '. If 5 km, 6 ', 'A 5 km / B ', 'Group 1 5 km ', 'Ola 5 km, ', 'same as 5 km ', 'make it 5 km ', 'Next week: 5 km\n', 'HALF GROUP\nWeek 1: 5 km\n', 'Week 1 - 5\n', 'W1 5 ', 'Sat 5 km or ', '5 km to ', 'twice ', '(x2) 5 km ', 'a, b, c\n', '1, 5, 6\n']) {
      const text = `Week 1\nTue 5 km\n${piece.repeat(MAX_CHARS)}`.slice(0, MAX_CHARS)
      const tries = []
      do {
        const started = worked()
        readPlan(text)
        tries.push(Math.round(worked() - started))
      } while (tries.at(-1) >= 500 && tries.length < 3)
      assert.ok(tries.at(-1) < 500, `${JSON.stringify(piece)}: ${tries.join(', ')} ms`)
    }
  })
})

describe('the newer layouts are not slow', () => {
  test('text built to make them crawl is read in a moment', () => {
    const nasty = ['7¹', '7 km¹\n¹ a\n', '5 km*\n* a\n', 'a* ', '5*|', '5*\t', '† ', '(1) ', '[1]', 'Week 1 Week 2 ', 'Week 1 Week 2\nTue 5 km Tue 6 km\n', 'Tu 5 km\nWe 6 km\n', 'Di: ', 'rest ', 'rest day ', '1 Rest ', '1-2 ',
      '- ', '5 - ', '5.5-', '1. week\n', 'did 5 ', '9 w/ 5 x 600 @ 5K ', 'MONDAY\n\nTUESDAY\n\n', 'WEEK 1\n\n5km\n5km Easy\n\n', 'half ', 'cross train ',
      '~~', '~~5 km~~ ', '~~5 km~~ 6 km ', '~~5 km~~\n', '5 ~~6~~ ', '<del>5</del>', '~~a', '5 -> ', '5 km → 6 ', 'Week II ', 'Week I\n', 'Tursday ', 'Tursday 5 km\n', 'Correction: 5 ', 'not 5 ', 'Beginner ', 'Week Beginner Advanced\n1 5 km 6 km\n', 'rest 45 min 7 km ', '5 km  easy  ', 'Ma 5 km\nJu 6 km\n', '~~ 5', '<s>', '2O ', 'lO', 'l8 km ', 'moved to Wed ', '5 km moved ', 'week after: ', '5 km; the week after: ', 'next week ', 'so for and then ', 'Di 8 km, ', 'So ', '¹/₂ ', '5 ¹', 'Tuesady ', 'viikko 1\n', 'A1: Tue 5 km\n', 'a) ', '5a (b) ', '\nPace\n\n5 km 28:26', 'wek 1\n', '5 km ran 5 km ']
    for (const piece of nasty) {
      for (const before of ['', 'Week Mon Tue Wed Thu Fri Sat Sun\n1 ', 'Week 1 Week 2\nTue ', 'Week\tMon\tTue\tWed\n1-', 'MONDAY\n\nTUESDAY\n\nWEDNESDAY\n\nTHURSDAY\n\nFRIDAY\n\nSATURDAY\n\nSUNDAY\n\nWEEK 1\n\n']) {
        const text = (before + piece.repeat(MAX_CHARS)).slice(0, MAX_CHARS)
        // As in plan-read.test.js: slow code is slow each time, a busy machine is not.
        const tries = []
        do {
          const started = worked()
          readPlan(text)
          tries.push(Math.round(worked() - started))
        } while (tries.at(-1) >= 500 && tries.length < 3)
        assert.ok(tries.at(-1) < 500, `${JSON.stringify(before + piece)}: ${tries.join(', ')} ms`)
      }
    }
  })
})

describe('a plan copied out of a chat or a mail', () => {
  const show = (text) => readPlan(text).rows.map((row) => `w${row.week} ${row.when ?? DAYS[row.dow] ?? ''} ${row.dist === null ? '-' : row.dist + (row.unit ?? '')}`.replace('  ', ' '))
  const PLAN = ['w1 Tue 5km', 'w1 Sun 12km']
  const CASES = {
    'a phone number for a name': ['[09:12, 04/01/2027] +91 98765 43210: Tue 5 km\n[09:13, 04/01/2027] +91 98765 43210: Sun 12 km', PLAN],
    'invisible marks around the stamp': ['\u200e[04/01/27, 9:12:33\u202fPM] Coach: Tue 5 km\nSun 12 km', PLAN],
    'a plain stamp': ['04/01/2027, 09:12 - Coach: Tue 5 km\n04/01/2027, 09:13 - Coach: Sun 12 km', PLAN],
    'morning and afternoon, and no name': ['1/4/27, 9:12 AM - Tue 5 km, Sun 12 km', PLAN],
    'no year': ['[04/01, 09:12] Coach: Tue 5k\n[04/01, 09:13] Coach: Sun 12k', PLAN],
    'only a time': ['[09:12] Coach: Tue 5 km\n[09:13] Coach: Sun 12 km', PLAN],
    'a name with a distance, a name like a day': ['[09:12, 04/01/2027] Raj 21K: Tue 5 km\n[09:12, 04/01/2027] Sun Li: Sun 12 km', PLAN],
    'the name before the stamp': ['Team 5 km, [04.01.2027 09:12]\nTue 5 km\nSun 12 km', PLAN],
    'the name on the line above': ['Olga\n09:12\nTue 5 km\nOlga\n09:14\nSun 12 km', PLAN],
    'the name and the time on one line': ['Coach Tim 9:12 AM\nTue 5 km\nCoach Tim 9:15 AM\nSun 12 km', PLAN],
    'deleted, media and notices': ['04/01/2027, 09:10 - Coach Kim created group "Half 21 km"\n04/01/2027, 09:12 - Dee: You deleted this message\n04/01/2027, 09:12 - Dee: <Media omitted>\n04/01/2027, 09:13 - Dee: Forwarded\nTue 5 km\nSun 12 km <This message was edited>', PLAN],
    'lost line breaks': ['[09:12, 04/01/2027] Coach: Tue 5 km [09:13, 04/01/2027] Coach: Sun 12 km', PLAN],
    'what others ask and tell': ['[09:12, 04/01/2027] Coach: Can you do this?\nTue 5 km\nSun 12 km\n[09:15, 04/01/2027] Jo: Can I do 10 km instead?\n[09:16, 04/01/2027] Al: Did 7 km today\n[09:17, 04/01/2027] Al: 10', [...PLAN, 'w1 -', 'w1 -', 'w1 -']],
    'a mail and its marks': ['Thanks!\n\nOn Mon, 4 Jan 2027 at 09:12, Dana Field\n<dana@example.com> wrote:\n> Tue 5 km\n> Sun 12 km', PLAN],
    'a German mail': ['Am Mo., 4. Jan. 2027 um 09:12 Uhr schrieb Uta <u@example.com>:\n> Di 5 km\n> So 12 km', PLAN],
    'the head of a mail': ['From: Erik <erik@example.com>\nSent: 4 January 2027 09:12\nTo: Jo\nSubject: Plan 10 km race\n\nTue 5 km\nSun 12 km', PLAN],
    'names that read like a plan': ['04/01/2027, 18:02 - Coach 10K: This week:\nTue 5 km\n04/01/2027, 18:03 - Sunday Long Run: Hi all\n04/01/2027, 18:04 - Week 5 Crew: Sun 12 km', PLAN],
    'weeks from two senders': ['04/01/2027, 18:02 - Petra: Hi\nWeek 1\nTue 6 km\n04/01/2027, 18:02 - Uwe: Week 2\nTue 6 km', ['w1 Tue 6km', 'w2 Tue 6km']],
    'a name that is a number': ['[04/01/2027, 18:02] 42: Week 1: Tue 6 km\n[11/01/2027, 18:02] 42: Week 2: Tue 7 km', ['w1 Tue 6km', 'w2 Tue 7km']],
    'a name with a colon': ['[04/01/2027, 18:02] Team: Anna: Week 1: Tue 6 km\n[11/01/2027, 18:02] Team: Anna: Week 2: Tue 7 km', ['w1 Tue 6km', 'w2 Tue 7km']],
    'a date behind the name': ['Petra — 04/01/2027 09:12\nTue 5 km\nSun 12 km\nJo — 04/01/2027 09:14\n6.2 km done!!\nBen — 04/01/2027 09:15\n:+1:', [...PLAN, 'w1 -', 'w1 -']],
    'what others have run': ['[04/01/2027, 18:02] Petra: Tue 5 km, Sun 12 km\n[05/01/2027, 20:11] Petra: Great, did 9 km today\n[05/01/2027, 20:12] Jo: me too, 7 km', [...PLAN, 'w1 -', 'w1 -']],
    'a French stamp': ['04/01/2027 à 18:02 - Élodie: Mardi 5 km\n04/01/2027 à 18:03 - Élodie: Dimanche 12 km', PLAN],
    'a plan under a greeting': ['04.01.27, 18:02 - Jörg Müller: Hallo, hier der Plan:\nDienstag 5 km\nSonntag 12 km', ['w1 -', ...PLAN]],
    'the head of a message': ['From: Petra (+49 151 98765432)\nSent: Mon, 4 Jan 2027 18:02:11 +0100\n\nTue 5 km\nSun 12 km', PLAN],
    'a name like a week': ['[05/01/2027 14:07:07] Week 3: Tue 5 km\nSun 12 km', PLAN],
    'a name like a day': ['[05/01/2027 14:07:07] Fri: Morning all\nTue 5 km\nSun 12 km', PLAN],
    'a name like a run': ['[05/01/2027 14:07:07] Saturday 15 km: Next block\nTue 5 km\nSun 12 km', ['w1 -', ...PLAN]],
    'a name like a run above its message': ['Saturday 15 km, [6 Jan 2027 at 07:01:07]:\nTue 5 km\nSun 12 km', PLAN],
    'weeks and no names': ['[04/01/2027, 18:02] Week 1: Tue 5 km\n[11/01/2027, 18:02] Week 2: Sun 12 km', ['w1 Tue 5km', 'w2 Sun 12km']],
    'what is said about a run': ['[05/01/2027, 07:31] Petra: Tue 5 km, Sun 12 km\n[05/01/2027, 07:35] Uwe: Sunday 12 km is too much for me\n[05/01/2027, 07:36] Uwe: only 8 km for me on Sunday sorry\n[05/01/2027, 07:37] Petra: 18 km is for later', [...PLAN, 'w1 -', 'w1 -', 'w1 -']],
    'a plan with a word about its runs': ['[05/01/2027, 07:31] Petra: Tue 5 km is enough\nSun 12 km for me and you', PLAN],
    'a name with a colon before its stamp': ['Trainer: Petra (05/01/2027, 20:14): Hello\nTrainer: Petra (05/01/2027, 20:15): Tue 5 km\nTrainer: Petra (05/01/2027, 20:16): Sun 12 km', PLAN],
    'a link that ends like a run': ['[05/01/2027, 07:31] Petra: Tue 5 km https://example.org/r/15km\n[05/01/2027, 07:32] Petra: Sun 12 km (www.example.org/10k)', PLAN],
    'a name with nothing under it': ['Petra — 04/01/2027 09:12\nTue 5 km\nSun 12 km\nUwe — 04/01/2027 09:14', PLAN],
    'a day and its number in two messages': ['[05/01/2027, 07:31] Petra: Tue\n[05/01/2027, 07:31] Petra: 5\n[05/01/2027, 07:32] Petra: Sun 12 km', PLAN],
    'a name with no colon': ['[05/01 07:31] Petra Schmid\nTue 5 km\nSun 12 km\n[05/01 07:45] Uwe Hahn\nok', [...PLAN, 'w1 -']],
    'a name behind a day and a time': ['[Tuesday 07:31] Petra Schmid\nTue 5 km\nSun 12 km', PLAN],
    'the time, the name and the message in columns': ['2027/01/05(Tue)\n07:31\tPetra\tTue 5 km\n07:32\tPetra\tSun 12 km', PLAN],
    'the date behind the name in brackets': ['Petra (1/5/2027 7:31:02 AM): Tue 5 km\nPetra (1/5/2027 7:31:42 AM): Sun 12 km', PLAN],
    'the time behind the name': ['PETRA 7:31 AM: Tue 5 km\nPETRA 7:32 AM: Sun 12 km', ['w1 Tue 5km', 'w1 Sun 12km']],
    'the name above and the time below': ['Petra Schmid\nTue 5 km\nSun 12 km\nJan 05, 2027 7:31 am\nUwe Hahn\nok\nJan 05, 2027 7:32 am', [...PLAN, 'w1 -']],
    'the time in brackets behind the name': ['Petra Schmid  [7:31 AM]\nTue 5 km\nSun 12 km', PLAN],
    'a phone number under a mail': ['From: Petra <petra@example.org>\nSent: 5 January 2027 07:31\n\nTue 5 km\nSun 12 km\n\n+49 170 98765432\nPetra Schmid | Running Club | 020 9876 5018', PLAN],
    'the same plan quoted once more': ['Tue 5 km\nSun 12 km\n\nOn Mon, 4 Jan 2027 at 09:12, Jo wrote:\n> Tue 5 km\n> Sun 12 km', PLAN],
  }
  for (const [name, [text, rows]] of Object.entries(CASES)) test(name, () => {
    assert.deepEqual(show(text), rows)
    for (const row of readPlan(text).rows) assert.doesNotMatch(row.text, /98765|09:1|18:0|2027|@|Coach|Olga|Petra|Uwe|Hahn|Schmid|PETRA|Jörg|Élodie|Crew|http|www/)
  })

  test('the place of a run is still that in the pasted text', () => {
    const text = '\u200e[04/01/27, 9:12:33\u202fPM] Coach: Tue 5 km\n> Sun 12 km'
    assert.deepEqual(readPlan(text).rows.map((row) => text.slice(...row.at)), ['5 km', '12 km'])
  })

  test('a run with its hour in brackets, or beside a time, is no message', () => {
    assert.deepEqual(show('[Monday 06:30] 7 km easy\n[Saturday 08:00] 16 km long'), ['w1 Mon 7km', 'w1 Sat 16km'])
    assert.deepEqual(show('Sat 15 km, [09/01/2027 08:00]\nSun 5 km, [10/01/2027 08:00]').filter((row) => !row.endsWith('-')), ['w1 Sat 15km', 'w1 Sun 5km'])
    assert.deepEqual(show('[04/01/2027, 18:02] Mon: 7 km\n[06/01/2027, 18:02] Wed: 9 km'), ['w1 Mon 7km', 'w1 Wed 9km'])
  })

  test('a calendar is no chat', () => {
    assert.deepEqual(show('04/01/2027, 18:00 - Hyde Park: 8 km\n13/01/2027, 18:00 - Hyde Park: 9 km'), ['w1 4 January 8km', 'w2 13 January 9km'])
    assert.deepEqual(show('Week 1\n04/01/2027, 18:00 - Team run: 8 km\nWeek 2\n13/01/2027, 18:00 - Team run: 9 km'), ['w1 4 January 8km', 'w2 13 January 9km'])
    assert.deepEqual(show('04/01/2027, 18:00 - Mon club: 5 km\n06/01/2027, 18:00 - Wed club: 8 km').filter((row) => !row.endsWith('-')), ['w1 Mon 5km', 'w1 Wed 8km'])
  })

  test('the same plan in every form of chat', () => {
    const random = seeded(27)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const STAMPS = [(d, n) => `[09:12, 0${d}/01/2027] ${n}: `, (d, n) => `\u200e[0${d}/01/27, 9:12:33\u202fPM] ${n}: `, (d, n) => `0${d}/01/2027, 09:12 - ${n}: `, (d, n) => `0${d}.01.27, 18:02 - ${n}: `, (d, n) => `1/${d}/27, 9:12\u202fAM - ${n}: `, (d, n) => `2027-01-0${d} 18:02 - ${n}: `, (d, n) => `[2027-01-0${d}, 9:12:33 a.m.] ${n}: `, (d, n) => `${n}, [0${d}.01.2027 09:12]\n`, (d, n) => `${n} — 0${d}/01/2027 09:12\n`]
    const NAMES = ['Coach Priya', '+91 98765 43210', '+1 (555) 010-7788', 'Ravi 21K', 'Coach 10K', 'Sun Li', 'Tim (Run Club)', 'May', 'Mo', 'Di', 'K', 'Sun', '42', '~ Anna', 'Team 5 km', 'Long Run Crew', 'Week 5 Crew', 'Sunday Long Run', 'Half Marathon 21', 'Run Club 2027', 'Tuesday Club', 'Will', 'Week 3', 'Fri', 'Tuesday 7pm', 'Parkrun 10', 'Lun']
    const OTHERS = ['Tom', 'Jo', 'Ben', 'Ravi 5K']
    const TALK = ['Good morning team', '<Media omitted>', 'This message was deleted', 'Did 7 km today', 'Can I do 9 km instead?', 'Call me at 18:30', 'see you at 7.30', 'Call 0170 5551234', '👍', 'haha', '6.2 km done!!', 'me too, 7 km', 'Sunday 14 km is too much for me', 'only 8 km for me on Sunday sorry', 'https://example.org/15km']
    const HEADS = ['', '', 'Hi all, here is the plan:\n', 'This week:\n', 'Plan\n']
    const BODY = [(w, runs) => [`Week ${w}: ${runs.join(', ')}`], (w, runs) => [`*Week ${w}*\n${runs.join('\n')}`], (w, runs) => [`${pick(HEADS)}Week ${w}\n${runs.join('\n')}`], (w, runs) => [`Week ${w}`, ...runs], (_, runs) => runs]
    for (let i = 0; i < 1000; i++) {
      const [stamp, coach, other, body] = [pick(STAMPS), pick(NAMES), pick(OTHERS), pick(BODY)]
      const text = [1, 2].flatMap((w) => [...body(w, [`Tue ${5 + w} km`, `Sun ${12 + w} km`]).map((one) => stamp(w, coach) + one), stamp(w, other) + pick(TALK)]).join('\n')
      assert.deepEqual(readPlan(text).rows.filter((row) => row.dist !== null).map((row) => [row.week, row.dow, row.dist]), [[1, 1, 6], [1, 6, 13], [2, 1, 7], [2, 6, 14]], text)
    }
  })

  test('a day on each side of a dash, and an hour behind a date', () => {
    assert.deepEqual(show('Mon 5 km - 8 km Wed'), ['w1 Mon 5km', 'w1 Wed 8km'])
    assert.deepEqual(show('Mon 5 km - 8 km Wed - 10 km Fri\nSun 9 km'), ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Fri 10km', 'w1 Sun 9km'])
    assert.deepEqual(show('Mon 5 km - 8 km Wed, Fri 6 km'), ['w1 -'])
    assert.deepEqual(show('Mon 5 km - 8 km'), ['w1 Mon 8km'])
    assert.deepEqual(show('Sat 9 Jan, 9.00'), ['w1 9 January -'])
    assert.deepEqual(show('Sat 9 Jan, 9.00\nSun 10 Jan, 12 km'), ['w1 9 January -', 'w1 10 January 12km'])
    assert.deepEqual(show('Mon 5.00\nWed 8.00\nSun 14 km'), ['w1 Mon 5km', 'w1 Wed 8km', 'w1 Sun 14km'])
    assert.deepEqual(show('Sat 9 Jan, 9.00 km\nSun 10 Jan, 12 km'), ['w1 9 January 9km', 'w1 10 January 12km'])
    assert.deepEqual(show('Sat 9 Jan 9.00\nSun 10 Jan 12.50'), ['w1 9 January 9', 'w1 10 January 12.5'])
  })
})

describe('what others say between the messages of a plan', () => {
  const runs = (text) => readPlan(text).rows.filter((row) => row.dist !== null).map((row) => `w${row.week} ${DAYS[row.dow] ?? '-'} ${row.dist}`)
  const STAMPS = [(name, min) => `${name} (05/01/2027, 07:${min}): `, (name, min) => `[05/01/2027, 07:${min}] ${name}: `, (name, min) => `05/01/2027, 07:${min} - ${name}: `]

  test('a remark is no run, whoever sends the plan', () => {
    for (const said of ['meet 6.45 by the bridge', '5k on Saturday was a PB', 'Saturday I can only do 5 km', "I can't run 5 km on Saturday", 'warm up took me 3 km']) for (const at of STAMPS) {
      assert.deepEqual(runs(`${at('Rita', 10)}Week 1\nMon 6 km\n${at('Olaf', 11)}${said}\n${at('Rita', 12)}Wed 7 km\nSun 12 km`), ['w1 Mon 6', 'w1 Wed 7', 'w1 Sun 12'], said)
    }
    for (const at of STAMPS) assert.deepEqual(runs(`${at('Rita', 10)}Week 1\nMon 6 km\n${at('Olaf', 11)}away 12-15 Jan\n${at('Rita', 12)}Wed 7 km\nSun 12 km\n${at('Olaf', 13)}2 more weeks!`), ['w1 Mon 6', 'w1 Wed 7', 'w1 Sun 12'])
  })

  test('a second person who sends runs of the plan is read', () => {
    for (const at of STAMPS) {
      assert.deepEqual(runs(`${at('Rita', 10)}Mon 6 km\n${at('Olaf', 11)}Wed 7 km\n${at('Rita', 12)}Sun 12 km`), ['w1 Mon 6', 'w1 Wed 7', 'w1 Sun 12'])
      assert.equal(runs(`${at('Rita', 10)}10 Jan\n14 km\n${at('Olaf', 11)}17 Jan\n16 km`).length, 2)
    }
  })
})

describe('a word and 1, 2, 3 over the days of a plan', () => {
  const runs = (text) => readPlan(text).rows.filter((row) => row.dist !== null).map((row) => `w${row.week} ${DAYS[row.dow] ?? '-'} ${row.dist}`)
  const PLAN = ['w1 Tue 5', 'w1 Sun 12', 'w2 Tue 6', 'w2 Sun 13']
  // Some are words for a week that we know, the rest are words that we do not.
  const WORDS = ['Hafta', 'HAFTA', 'हफ्ता', 'सप्ताह', 'Semana', 'Semaine', 'Woche', 'Settimana', 'Viikko', 'Blok', 'Semn', 'Etapa', 'Zqx', 'Zqx abc']

  test('they are weeks, and the number is no distance', () => {
    for (const word of WORDS) for (const unit of [' km', '']) {
      const text = [1, 2].map((n) => `${word} ${n}@Tue ${4 + n}${unit}#Sun ${11 + n}${unit}`)
      for (const [at, and] of [['\n', '\n'], [': ', ', '], [' - ', ', '], [' ', ', '], [':\n', '\n']]) assert.deepEqual(runs(text.join('\n').replaceAll('@', at).replaceAll('#', and)), PLAN, `${word}${at}${unit}`)
    }
    assert.deepEqual(runs('S1: Tue 5 km, Sun 12 km\nS2: Tue 6 km, Sun 13 km'), PLAN)
    assert.deepEqual(runs('1. Hafta\nTue 5 km\nSun 12 km\n2. Hafta\nTue 6 km\nSun 13 km'), PLAN)
    assert.deepEqual(runs('हफ्ता १\nमंगलवार 5 km\nरविवार 12 km\nहफ्ता २\nमंगलवार 6 km\nरविवार 13 km'), PLAN)
    assert.deepEqual(runs('Hafta\tTue\tSun\n1\t5 km\t12 km\n2\t6 km\t13 km'), PLAN)
  })

  test('where nothing says what they are, the number is still no distance', () => {
    assert.deepEqual(runs('Lauf 1: 5 km\nLauf 2: 6 km'), ['w1 - 5', 'w1 - 6'])
    assert.deepEqual(runs('Etapa 1\n5 km\n8 km\nEtapa 2\n6 km\n9 km'), ['w1 - 5', 'w1 - 8', 'w1 - 6', 'w1 - 9'])
    assert.deepEqual(runs('Blok 3: Tue 5 km, Sun 12 km'), ['w1 Tue 5', 'w1 Sun 12'])
    assert.deepEqual(runs('Fase 1\nWeek 1: Tue 5 km\nWeek 2: Tue 6 km\nFase 2\nWeek 3: Tue 7 km'), ['w1 Tue 5', 'w2 Tue 6', 'w3 Tue 7'])
    assert.deepEqual(runs('Niveau 1\nTue 5 km\nNiveau 2\nTue 9 km'), [])
  })

  test('a run that stands like a heading is still a run', () => {
    assert.deepEqual(runs('Easy 1\nEasy 2\nEasy 3').length, 3)
    assert.deepEqual(runs('Tue 1\nWed 2\nThu 3'), ['w1 Tue 1', 'w1 Wed 2', 'w1 Thu 3'])
  })

  test('the place of a run is still that in the pasted text', () => {
    const text = 'हफ्ता 1: Tue 5 km, Sun 12 km\nZqx 2\nBlok 3: Tue 6 km'
    assert.deepEqual(readPlan(text).rows.filter((row) => row.dist !== null && row.unit).map((row) => text.slice(...row.at)).filter((said) => /km/.test(said)), ['5 km', '12 km', '6 km'])
  })
})

describe('a run is not read shorter than it is', () => {
  const show = (text) => readPlan(text).rows.map((row) => `w${row.week} ${DAYS[row.dow] ?? ''} ${row.dist === null ? '-' : row.dist + (row.unit ?? '')}`.replace('  ', ' '))
  const TOTALS = {
    'a total beside one part': ['5 km threshold, total 7 km', 'total 7 km, 5 km strides', '5 km tempo (7 km total)', '5 km tempo. Total: 7 km', '5 km tempo = 7 km', '5 km tempo, 7 km in all', '5 km tempo, 7 km all together', '5 km tempo, 7 km altogether', '5 km tempo, 7 km all in', '5 km tempo, 7 km overall', '5 km tempo, 7 km incl. warm up', '5 km tempo, 7 km with warm up and cool down', '5 km tempo, insgesamt 7 km', '5 km tempo, gesamt 7 km', '5 km seuil, 7 km au total', '5 km ritmo, 7 km en total', '5 km tempo, 7 km in totaal'],
    'the whole before its part': ['7 km incl. 5 km tempo', '7 km including 5 km tempo', '7 km, of which 5 km tempo', '7 km, davon 5 km Tempo', '7 km dont 5 km seuil'],
    'the whole before all its parts': ['7 km tempo: 1 km warm up, 5 km at pace, 1 km cool down', '7 km tempo, 1 km warm up, 5 km at pace, 1 km cool down', '7 km progression. 1 km warm up, 5 km steady, 1 km cool down', '7 km - 1 km warm up, 5 km hard, 1 km cool down', '7 km tempo: 2 km warm up, 4 km at pace', '7 km tempo: 2 km warm up', '7 km with 1 km warm up, 5 km hard, 1 km cool down', '7 km as warm up 1 km, 5 km hard, 1 km cool down', '7 km = 1 km + 5 km + 1 km'],
    'laps of a length, with all of them': ['2 laps of the 3.5 km loop, 7 km', '2 laps of the 3.5 km loop (7 km)', '2 laps of 3.5 km, total 7 km', '2 laps of 3.5 km = 7 km'],
  }
  for (const [name, texts] of Object.entries(TOTALS)) test(name, () => {
    for (const text of texts) assert.deepEqual([show(`Tue ${text}`), show(`Tue ${text}\nSun 12 km`)], [['w1 Tue 7km'], ['w1 Tue 7km', 'w1 Sun 12km']], text)
  })

  test('parts are never added', () => {
    const PARTS = ['1 km WU, 5 km tempo, 1 km CD', '1 km warm up + 5 km tempo + 1 km cool down', '1 km warm up, then 5 km tempo, then 1 km cool down', 'warm up: 1 km; main: 5 km at 5:00/km; cool down: 1 km', '1 km warm up, 6 km alternating 1 km fast 1 km slow', '1 km warm up, 5 km as 2 km easy, 3 km hard, 1 km cool down', '1 km warm up, 5 km tempo (last 2 km fast), 1 km cool down', '2 km warm up, 5 km tempo']
    for (const text of [...PARTS, '2 km warm up included, 10 km', '2 km warm up, 6 km tempo, 14 km on Sunday', '2 km warm up, 6 km tempo; week 32 km', '2 km WU + 5 km tempo + 2 km CD']) for (const after of ['', '\nSun 12 km']) {
      const rows = readPlan(`Tue ${text}${after}`).rows
      assert.deepEqual([rows[0].dist, rows[0].why], [null, 'Several parts and no total distance. Write the total, such as “9 km total”.'], text)
      assert.ok(rows.slice(1).every((row) => row.dist === 12), text)
    }
    assert.deepEqual(show('Tue 2 km WU, 5 km tempo, 2 km CD, 9 km total'), ['w1 Tue 9km'])
    for (const sun of ['', '\nSunday\n18 km']) assert.deepEqual(show(`Tuesday\n12 km\n3 km warm up, 6 km tempo, 3 km cool down${sun}`).filter((row) => !row.endsWith('-')), ['w1 Tue 12km', ...(sun ? ['w1 Sun 18km'] : [])])
  })

  test('a part of a run is not read as the run', () => {
    for (const text of ['5 km at threshold, 3 km warm up, 2 km warm down', '5 km at threshold with 3 km warm up and 2 km warm down', '5 km threshold (3 km up, 2 km down)', 'Tempo 6 km + 2 km WU + 2 km CD', '7 km tempo plus warm up and cool down', '7 km tempo + 15 min warm up', 'warm up 15 min, 5 km tempo, cool down 10 min', '16 km easy into 8 km MP', '16 km easy, then 8 km at marathon pace', 'first 3 km easy, next 5 km steady, last 2 km easy',
      '2 km @ 5:30/km x 3', '3 km easy + 4 x 600 m', '2 miles + 4 x (1 mile T, 1 min rest) + 2 miles', '400 m, 800 m, 1200 m, 800 m, 400 m', '18/20 km', '300 km drive', "80% of last week's 20 km"]) assert.deepEqual(show(`Tue ${text}`), ['w1 Tue -'], text)
    for (const [text, n] of [['10 km with 2 km warm up and 2 km cool down', 10], ['10 km, first 2 km as warm up', 10], ['10 km tempo incl. 2 km warm up', 10], ['10 km tempo: 2 km warm up', 10], ['10 km (2 WU + 6 T + 2 CD)', 10], ['10 km = 2 km warm up + 6 km tempo + 2 km cool down', 10], ['10 km + 6 x 100 m strides', 10], ['3 km easy (10 km total today)', 10], ['10 km race (15 km total with WU and CD)', 15]]) assert.deepEqual(show(`Tue ${text}`), [`w1 Tue ${n}km`], text)
    assert.deepEqual(show('Tue 8 km easy, 32 km so far this week').slice(0, 1), ['w1 Tue 8km'])
    assert.deepEqual(readPlan('Tue 16 km - up 2 km from last week').rows.filter((row) => row.dist !== null).map((row) => row.dist), [16])
  })

  const read = (text) => show(text).filter((row) => !row.endsWith('-'))

  test('a warm-up or a cool-down takes no other run away', () => {
    const cases = [
      ['Run 11 km\nCool down 2 km\nRun 14 km', ['w1 11km', 'w1 14km']],
      ['Week 2\nEasy 6 km\nWarm up 2 km, 6x400m, cool down 2 km\nLong 14 km', ['w2 6km', 'w2 14km']],
      ['Run 6 km\nWarm up 2 km\nTempo 5 km\nCool down 2 km\nRun 15 km', ['w1 6km', 'w1 15km']],
      ['Run 6 km\nWarm up 2 km\nTempo 5 km\nRun 15 km', ['w1 6km', 'w1 15km']],
      ['Run 6 km\nTempo 5 km\nCool down 2 km\nRun 15 km', ['w1 6km', 'w1 15km']],
      ['Tue 5 km\nCool down 2 km\nLong 14 km', ['w1 Tue 5km', 'w1 14km']],
      ['Saturday\nLong 14 km\nCool down 2 km', ['w1 Sat 14km']],
      ['Thursday\nIntervals\nWarm up 2 km\n6x400 m\nCool down 2 km\nSunday\nLong 14 km', ['w1 Sun 14km']],
      ['Week 1\nEasy 6 km\nWU 2 km, 5 km @ 4:40, CD 2 km\nLong 16 km', ['w1 6km', 'w1 16km']],
      ['Week 1\nWednesday - 10 km\n- 2 km warm up\n- 6 km at marathon pace\n- 2 km cool down', ['w1 Wed 10km']],
    ]
    for (const [text, runs] of cases) assert.deepEqual(read(text), runs, text)
  })

  test('a sentence over two lines is one sentence', () => {
    const cases = [
      ['Week 1\nSun 18 km, the last\n5 km at race pace', ['w1 Sun 18km']],
      ['Tuesday 5 km, Thursday 5 km and Sunday\n10 km.', ['w1 Tue 5km', 'w1 Thu 5km', 'w1 Sun 10km']],
      ['On Tuesday run 6 km easy. On Thursday\nrun 8 km.', ['w1 Tue 6km', 'w1 Thu 8km']],
      // Here the days stand after their runs, and nothing is missing at the end of the line.
      ['Run 5 km on Tue, 12 km on Sun\n6 km easy', ['w1 Tue 5km', 'w1 Sun 12km', 'w1 6km']],
    ]
    for (const [text, runs] of cases) assert.deepEqual(read(text), runs, text)
  })

  test('a goal is no run of the week it stands under', () => {
    assert.deepEqual(read('Week 7: Sun 28 km\nGoal race: Mumbai Marathon 42.2 km, 16 weeks away'), ['w7 Sun 28km'])
    assert.deepEqual(read('Week 1: Sun 10 km\nTarget race: City Half Marathon, 8 weeks away'), ['w1 Sun 10km'])
    assert.deepEqual(read('Week 1\nSun 10 km\nWeek 2\nGoal race: half marathon'), ['w1 Sun 10km', 'w2 21.1km'])
    assert.deepEqual(read('Week 1: Sun 10 km\nWeek 2: Goal race: half marathon 21.1 km'), ['w1 Sun 10km', 'w2 21.1km'])
    assert.deepEqual(read('Week 1\nLong run 18 km (3 weeks to go)'), ['w1 18km'])
  })

  test('days by their first letters, where the line shows that they are days', () => {
    const cases = [
      ['W1: T 3 km, W 5 km, Th 3 km, Sat 8 km', ['w1 Tue 3km', 'w1 Wed 5km', 'w1 Thu 3km', 'w1 Sat 8km']],
      ['Week 1: Th 12 km, Sat 8 km', ['w1 Thu 12km', 'w1 Sat 8km']],
      ['Week 1: M 5 km, T 6 km, Th 6 km, Sa 12 km', ['w1 Mon 5km', 'w1 Tue 6km', 'w1 Thu 6km', 'w1 Sat 12km']],
      ['Week 1: Su 14 km, T 5 km, Th 6 km', ['w1 Sun 14km', 'w1 Tue 5km', 'w1 Thu 6km']],
      ['W 5 Thu 6 km, Sat 8 km', ['w5 Thu 6km', 'w5 Sat 8km']],
      // T and S can be two days each, and E, T, M, L are kinds of runs.
      ['Week 1: T 6 km, T 7 km, S 12 km', ['w1 6km', 'w1 7km', 'w1 12km']],
      ['W1: E 5 km, T 3 km, M 8 km, L 16 km', ['w1 5km', 'w1 3km', 'w1 8km', 'w1 16km']],
      ['Tue: T 5 km\nThu: T 6 km', ['w1 Tue 5km', 'w1 Thu 6km']],
      ['Di 5 km, Fr 6 km, Sa 8 km, So 12 km', ['w1 Tue 5km', 'w1 Fri 6km', 'w1 Sat 8km', 'w1 Sun 12km']],
    ]
    for (const [text, runs] of cases) assert.deepEqual(read(text), runs, text)
  })

  test('"Long run every Sunday" above the weeks gives their day', () => {
    assert.deepEqual(read('Long run every Sunday\nWk 1 - 10 km\nWk 2 - 12 km'), ['w1 Sun 10km', 'w2 Sun 12km'])
    assert.equal(readPlan('Long run progression (every Sunday)\nWk 1 - 10 km\nWk 2 - 12 km').needsBeside, false)
    assert.deepEqual(read('Rest every Sunday\nWeek 1: 10 km\nWeek 2: 12 km'), ['w1 10km', 'w2 12km'])
  })

  test('the technical lines of a calendar are no runs, and are not listed', () => {
    assert.deepEqual(show('VERSION:2.0\nPRODID:-//Plan 3.0//EN\nSEQUENCE:3\nWeek 1: Sun 10 km'), ['w1 Sun 10km'])
  })

  test('the distance of another week is an aside, and a name is no race', () => {
    const runs = (text) => readPlan(text).rows.filter((row) => row.dist !== null).map((row) => row.dist)
    for (const text of ['Sun 18 km. Next week 20 km.', 'Sun 18 km, was 16 km last week', 'Sun 18 km, up from 16 km last week', 'Sun 18 km, 40 km total with warm ups']) assert.deepEqual(runs(`Week 1\n${text}`), [18], text)
    for (const text of ['Wed core half', 'Mon stretch full', 'Sat half day']) assert.deepEqual(runs(`Week 1\n${text}`), [], text)
    assert.deepEqual(runs('Run 1: Mon 5 km\nRun 2: Wed 6 km'), [5, 6])
    assert.deepEqual(runs('Sun 15 km\nDelhi Half Marathon | Beginner | 2027\nSun 20 km'), [15, 20])
    assert.deepEqual(runs('Week 1\nTue 6 km drive-in park'), [6])
  })

  test('parts of which one is not written are not added', () => {
    for (const text of ['2 km warm up, 5 km tempo, cool down', '2 km WU, 10 min tempo, 2 km CD', '2 km WU, 4 x 1 km, 2 km CD', '5 km tempo + 2 km WU/CD', '10 km tempo, 2 km warm up', '5 km tempo, 2 km cool down', '9 km tempo: 3 km warm up, 6 km at pace, 2 km cool down', '10 km warm up 2 km, 6 km tempo, 2 km cool down', '2 km warm up, 5 km as 4 km easy, 3 km hard', 'a few laps of the 2 km loop', '10 laps of 400 m', '2 laps of 3.5 km', 'two laps of the 3.5 km park circuit', '2 times the 3.5 km loop', '3.5 km loop x 2']) assert.deepEqual(show(`Tue ${text}`), ['w1 Tue -'], text)
  })

  test('parts on lines of their own', () => {
    const runs = (text) => show(text).filter((row) => !row.endsWith('-'))
    assert.deepEqual(runs('Tuesday\n2 km easy\n4 km tempo\n2 km easy\nTotal: 8 km\nSunday\n12 km'), ['w1 Tue 8km', 'w1 Sun 12km'])
    assert.deepEqual(runs('Tue 8 km in all\n- 2 km easy\n- 4 km tempo\n- 2 km easy\nSun 12 km'), ['w1 Tue 8km', 'w1 Sun 12km'])
    assert.deepEqual(runs('Tue 8 km tempo\n2 km warm up, 4 km at pace, 2 km cool down\nSun 12 km'), ['w1 Tue 8km', 'w1 Sun 12km'])
    assert.deepEqual(runs('Tuesday\n5 km am\n6 km pm\nTotal: 11 km\nSunday\n12 km'), ['w1 Tue 5km', 'w1 Tue 6km', 'w1 Sun 12km'])
    assert.deepEqual(runs('Tuesday\n2 km warm up\n4 km tempo\n2 km cool down\nSunday\n12 km'), ['w1 Sun 12km'])
    assert.deepEqual(runs('Week 1\nTue: Run - Tempo\nWarm up 3 km easy\nMain set 6 km @ 88% threshold\nCool down 2 km easy\nThu: Run - Easy 9 km'), ['w1 Thu 9km'])
    assert.deepEqual(runs('Wednesday\n- 2 km easy\n- 6 km at marathon pace\n- 2 km easy\nSunday\n- 18 km easy'), ['w1 Sun 18km'])
    assert.deepEqual(runs('Tue 5 km\nWed I walked 12 km with the dog\nSun 12 km'), ['w1 Tue 5km', 'w1 Sun 12km'])
  })

  test('no session is read longer than it is written', () => {
    const random = seeded(2027)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const whole = (from, to) => from + Math.floor(random() * (to - from + 1))
    const WU = ['# warm up', '# WU', 'warm up #', '# easy warm up'], MAIN = ['# tempo', '# at threshold', '# steady', '# at pace', '# hard'], CD = ['# cool down', '# CD', 'cool down #']
    const NAMES = ['tempo run', 'session', '', 'progression', 'with the group', 'workout']
    const WHOLE = [(n, name, parts) => `${n} ${name}: ${parts.join(', ')}`, (n, name, parts) => `${n} ${name}, ${parts.join(', ')}`, (n, name, parts) => `${n} ${name}. ${parts.join(', ')}`, (n, name, parts) => `${n} ${name} - ${parts.join(', ')}`, (n, name, parts) => `${n} ${name} (${parts.join(', ')})`, (n, name, parts) => `${n} ${name} with ${parts.join(', ')}`, (n, name, parts) => `${n} ${name} as ${parts.join(', ')}`, (n, name, parts) => `${n} = ${parts.join(' + ')}`, (n, name, parts) => `${n} ${name}\n${parts.join(', ')}`, (n, name, parts) => `total ${n}: ${parts.join(', ')}`]
    const TOTAL = [(n, parts) => `${parts.join(', ')}, total ${n}`, (n, parts) => `${parts.join(' + ')} (${n} total)`, (n, parts) => `${parts.join(', ')}: ${n} in all`]
    const ONLY = [(_, parts) => parts.join(', '), (_, parts) => parts.join(' + '), (_, parts) => parts.join(', then ')]
    const count = { right: 0, unread: 0, fits: 0 }
    for (let i = 0; i < 1500; i++) {
      const unit = pick([' km', ' km', ' miles'])
      const say = (forms, n) => pick(forms).replace('#', n + unit)
      const [a, b, c] = [whole(1, 3), whole(3, 8), whole(1, 2)]
      const parts = [say(WU, a), say(MAIN, b), say(CD, c)]
      const kind = pick(['whole', 'total', 'only'])
      // The parts fit, fall short or go over.
      const n = a + b + c + pick([0, 0, 1, -1])
      const text = kind === 'whole' ? pick(WHOLE)(n + unit, pick(NAMES), parts) : kind === 'total' ? pick(TOTAL)(n + unit, parts) : pick(ONLY)(n, parts)
      const rows = readPlan(`Week 1\nTue ${text}\nSun 20${unit}`).rows.filter((row) => row.dist !== null && row.dow !== 6)
      if (kind === 'only') {
        assert.equal(rows.length, 0, text)
        continue
      }
      for (const row of rows) assert.equal(row.dist, n, text)
      assert.ok(rows.length < 2, text)
      count[rows.length ? 'right' : 'unread']++
      if (n >= a + b + c) count.fits += rows.length ? 0 : 1
    }
    assert.equal(count.fits, 0)
    assert.ok(count.right > 750, JSON.stringify(count))
  })

  test('the total of a week is no run', () => {
    for (const total of [', total 23 km', ' (23 km total)', ', 23 km in all', ' = 23 km', ', insgesamt 23 km']) for (const word of ['', ' easy', ' at marathon pace']) {
      assert.deepEqual(show(`Tue 5 km\nThu 6 km\nSun 12 km${word}${total}`), ['w1 Tue 5km', 'w1 Thu 6km', 'w1 Sun 12km'], word + total)
    }
    assert.deepEqual(show('Mon 5 km, total 5 km\nWed 6 km hills, total 11 km\nSat 12 km, total 23 km'), ['w1 Mon 5km', 'w1 Wed 6km', 'w1 Sat 12km'])
    for (const total of ['total volume 17 km', 'weekly mileage 17 km', '17 km for the week', 'total 17 km', '17 km overall', 'all in all 17 km']) assert.deepEqual(show(`Week 1: Wed 12 km, ${total}\nWeek 2: Wed 12 km, ${total}`), ['w1 Wed 12km', 'w2 Wed 12km'], total)
    assert.deepEqual(show('Week 1: Wed 12 km tempo, total 17 km'), ['w1 Wed 12km'])
    assert.deepEqual(show('Mon 4 km tempo\nFri 16 km tempo, 25 km in total'), ['w1 Mon 4km', 'w1 Fri 16km'])
    assert.deepEqual(show('Tue 4 km at pace, 8 km altogether\nSun 10 km steady. Total 18 km'), ['w1 Tue 8km', 'w1 Sun 10km'])
    assert.deepEqual(show('Sat relay: each runner does 6 km, team total 24 km'), ['w1 Sat 6km'])
  })

  test('over many plans no total of a week becomes a run, and hardly a run is too short', () => {
    const random = seeded(64)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const whole = (from, to) => from + Math.floor(random() * (to - from + 1))
    const DAY = [(p, n) => `${p} km tempo, total ${n} km`, (p, n) => `${p} km hills (${n} km total)`, (p, n) => `${n} km total: ${p} km fast`, (p, n) => `total ${n} km, ${p} km hard`, (p, n) => `${n} km incl. ${p} km at pace`, (p, n) => `${p} km threshold, ${n} km in all`, (p, n) => `${p} km tempo, ${n} km incl. warm up`]
    const WEEK = [(n) => `, total ${n} km`, (n) => ` (${n} km total)`, (n) => `, ${n} km overall`, (n) => ` = ${n} km`, (n) => `. Total ${n} km`]
    let [all, short, long, unread] = [0, 0, 0, 0]
    for (let i = 0; i < 1000; i++) {
      const runs = pick([[1, 6], [1, 3, 6], [0, 2, 4, 6]]).map((dow, k, days) => [dow, k === days.length - 1 ? whole(10, 18) : whole(6, 10), k === days.length - 1])
      const sum = runs.reduce((km, [, n]) => km + n, 0)
      const text = runs.map(([dow, n, isLast]) => `${DAYS[dow]} ${random() < 0.3 ? pick(DAY)(whole(3, n - 2), n) : `${n} km${pick(['', ' easy', ' tempo'])}${isLast && random() < 0.5 ? pick(WEEK)(sum) : ''}`}`).join('\n')
      const rows = readPlan(text).rows
      for (const [dow, n] of runs) {
        const dist = Math.max(...rows.filter((row) => row.dow === dow).map((row) => row.dist ?? 0))
        all++
        if (!dist) unread++
        else if (dist < n) short++
        else if (dist > n) long++
      }
    }
    assert.equal(long, 0)
    assert.ok(short <= 0.02 * all && unread <= 0.02 * all, `${short} too short and ${unread} unread of ${all}`)
  })
})
