import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildCheck } from '../../src/lib/plancheck.js'
import { lostWords } from '../../src/lib/planedits.js'
import { buildRest } from '../../src/lib/planrest.js'

// Corrections that a runner made in a plan, kept in the browser, and read again by a later version. Every plan is invented.

// What the version of 1 January 2027 called the rows of these plans: [name, line, week, day], as its own code gave them.
const BEFORE = [
  ['Week 1: Tue 5 km, Thu strength, Sun 10 km\nWeek 2: Tue 6 km, Thu 6 x 400 m, Sun 11.5 km', [['1.0.0', 1, 1, 1], ['1.1.1', 1, 1, 3], ['1.2.2', 1, 1, 6], ['2.3.0', 2, 2, 1], ['2.4.1', 2, 2, 3], ['2.5.2', 2, 2, 6]]],
  ['Half marathon plan, 8 weeks\n\nWeek 1\nMon: Strength 30 min\nTue: 5 km easy\nThu: 45 min\nSun: 10 km long run\n\nWeek 2:\nMon: gym\nTue: 6 km easy\nSun: 12 km long run\nGood luck!',
    [['1.0.0', 1, 1, null], ['4.1.0', 4, 1, 0], ['5.2.0', 5, 1, 1], ['6.3.0', 6, 1, 3], ['7.4.0', 7, 1, 6], ['10.5.0', 10, 2, 0], ['11.6.0', 11, 2, 1], ['12.7.0', 12, 2, 6], ['13.8.0', 13, 2, null]]],
  ['Hi Sam, here is your plan!\nW3: Monday 5 mi, Saturday rest, Sunday 9 mi\nW4: Monday 5 mi, Sunday half marathon race', [['1.0.0', 1, 1, null], ['2.1.0', 2, 3, 0], ['2.2.1', 2, 3, 6], ['3.3.0', 3, 4, 0], ['3.4.1', 3, 4, 6]]],
]

describe('a correction kept by an older version', () => {
  it('stays with its line in a plan that is written plainly', () => {
    for (const [text, rows] of BEFORE) for (const [name, line, week, pos] of rows) {
      const check = buildCheck({ text, longest: '9', edits: { [name]: { dist: '7' } } })
      assert.deepEqual(check.rows.filter((row) => row.edited).map((row) => [row.line, row.week, row.pos, row.dist]), [[line, week, pos, 7]], `${name} of ${text}`)
      assert.deepEqual(check.lost, {})
    }
  })

  it('is dropped, and that is said, where it could be another line now', () => {
    // '2.3.0' was Thursday once.
    for (const text of ['Hafta 1 - Mon 4 km, Thu 6 km\nHafta 2 - Mon 5 km, Thu 6 km', 'Week 1: Tue 5 km, Sun 10 km (not 12 km)\nWeek 2: Sun 11 km']) {
      const check = buildCheck({ text, longest: '9', edits: { '2.2.0': { dist: '7' }, '1.0.0': {} } })
      assert.ok(check.rows.every((row) => !row.edited))
      assert.deepEqual(check.lost, { '2.2.0': { dist: '7' } })
    }
    assert.equal(lostWords({}), null)
    assert.match(lostWords({ a: {} }), /1 of your changes belongs to\. It does not count now/)
    assert.match(lostWords({ a: {}, b: {} }), /2 of your changes belong to\. They do not count now/)
  })
})

describe('the name of a row', () => {
  const PLAN = 'Hi Sam, here is your plan!\nWeek 1: Tue 5 km, Thu strength, Sun 10 km\nWeek 2: Tue 6 km, Sun 11 km'
  it('says its line, week and day, so that no other row can take its correction', () => {
    assert.deepEqual(buildCheck({ text: PLAN }).rows.map((row) => row.id), ['l2w1d1n1of1', 'l2w1d6n1of1', 'l3w2d1n1of1', 'l3w2d6n1of1'])
    for (const id of ['l3w1d1n1of1', 'l2w1d1n1of2', 'l2w1d2n1of1']) assert.deepEqual(Object.keys(buildCheck({ text: PLAN, edits: { [id]: { off: true } } }).lost), [id])
  })
  it('a strength day with a distance of the runner is a run again', () => {
    const check = buildCheck({ text: PLAN, longest: '9', edits: { l2w1d3n1of1: { dist: '4' } } })
    assert.deepEqual(check.rows.map((row) => row.dist), [5, 4, 10, 6, 11])
    assert.equal(check.skipped, 0)
  })
  it('holds when our changes go into the text, and what was not placed is not forgotten', () => {
    const text = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 6 km, Sun 18 km\nWeek 3: Tue 6 km, Sun 19 km'
    const edits = { l2w2d1n1of1: { pos: 2 }, '9.9.0': { off: true } }
    const rest = buildRest(buildCheck({ text, longest: '9', when: '7', edits }), { from: 2, past: { 1: { how: 'done', typed: '' } }, start: '9', startWhen: '7', feeling: 'fine' })
    assert.ok(rest.changed)
    assert.deepEqual(rest.edits, { '9.9.0': { off: true }, l2w2d1n1of1: { pos: 2 } })
    const after = buildCheck({ text: rest.changed, longest: '9', when: '7', edits: rest.edits })
    assert.deepEqual([after.rows.filter((row) => row.edited).map((row) => [row.line, row.pos, row.dist]), Object.keys(after.lost)], [[[2, 2, 6]], ['9.9.0']])
  })
})
