import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { MAX_CHARS, readPlan } from '../../shared/engine/plan-read.js'
import { seeded } from './helpers.js'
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
          const started = performance.now()
          readPlan(text)
          tries.push(Math.round(performance.now() - started))
        } while (tries.at(-1) >= 500 && tries.length < 3)
        assert.ok(tries.at(-1) < 500, `${JSON.stringify(before + piece)}: ${tries.join(', ')} ms`)
      }
    }
  })
})
