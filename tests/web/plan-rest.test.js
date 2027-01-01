import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkPlan } from '../../shared/engine/plan-check.js'
import { buildCheck, copyText, EXAMPLE_PLAN, parseDist } from '../../src/lib/plancheck.js'
import { forget, isSamePlan, keep, readKept } from '../../src/lib/plankeep.js'
import { AFTER_ILLNESS, AFTER_WEEK_OFF, answersBefore, buildRest, NO_MAKING_UP, weeksAhead, weeksBehind } from '../../src/lib/planrest.js'

// A plan that is under way, checked against what was really run. Every plan and runner is invented.
const done = { how: 'done' }
const none = { how: 'none' }
const ran = (typed) => ({ how: 'other', typed })
const PLAN = ['Week 1: Tue 5 km, Sun 10 km', 'Week 2: Tue 5 km, Sun 11 km', 'Week 3: Tue 5 km, Sun 12 km', 'Week 4: Tue 5 km, Sun 13 km', 'Week 5: Tue 5 km, Sun 14 km', 'Week 6: Tue 5 km, Sun 10 km race'].join('\n')
const check = (text = PLAN, more = {}) => buildCheck({ text, longest: '10', ...more })
const rest = (from, past, feeling = 'fine', of = check(), start = '10') => buildRest(of, { from, past, feeling, start })

describe('the rest of a plan', () => {
  it('asks only for the weeks that still count, and takes none as done without an answer', () => {
    assert.deepEqual(weeksAhead(check()), [2, 3, 4, 5, 6])
    assert.equal(rest(null, {}).waitsFor, 'week')
    assert.deepEqual(rest(3, { 1: done }).asked.map(({ week, open }) => [week, open]), [[1, false], [2, true]])
    assert.equal(rest(3, { 1: done }).waitsFor, 'weeks')
    assert.equal(rest(3, { 1: done, 2: ran('far') }).asked[1].bad, true)
    assert.equal(rest(3, { 1: done, 2: done }, null).waitsFor, 'feeling')
    const long = check(Array.from({ length: 12 }, (_, i) => `Week ${i + 1}: Sun 10 km`).join('\n'))
    assert.deepEqual(rest(9, {}, 'fine', long).asked.map(({ week }) => week), [4, 5, 6, 7, 8])
  })

  it('a plan run as written: change nothing', () => {
    const answer = rest(3, { 1: done, 2: done })
    assert.deepEqual([answer.state, answer.headline, answer.changed, answer.later], ['same', 'Carry on with your plan as it is.', '', []])
    assert.deepEqual(answer.next.map((run) => run.text), ['Week 3, Tuesday: 5.0 km, as planned', 'Week 3, Sunday: 12.0 km, as planned', 'Week 4, Tuesday: 5.0 km, as planned', 'Week 4, Sunday: 13.0 km, as planned'])
    assert.deepEqual(answer.notes.map((note) => note.title), ['The race is inside the guide.'])
  })

  it('shorter weeks bring the weeks ahead down, one step a week, and leave the weeks behind alone', () => {
    const answer = rest(3, { 1: ran('8'), 2: ran('8') })
    // The run typed in for the time before the plan was 10 km, and still counts for weeks 3 and 4.
    assert.equal(answer.headline, '3 runs ahead are too far now. The first is in week 3.')
    assert.deepEqual(answer.next.filter((run) => run.changed).map((run) => run.text), ['Week 3, Sunday: 11.0 km, not 12.0 km', 'Week 4, Sunday: 12.1 km, not 13.0 km'])
    assert.ok(answer.words.includes(NO_MAKING_UP))
    assert.equal(answer.changed.split('\n').slice(0, 2).join('\n'), PLAN.split('\n').slice(0, 2).join('\n'))
    assert.ok(answer.changed.includes('Week 3: Tue 5 km, Sun 11 km'))
    // With the changes taken over, the same answers leave nothing to change.
    const again = buildRest(check(answer.changed, { edits: answer.edits }), { from: 3, past: { 1: ran('8'), 2: ran('8') }, feeling: 'fine', start: '10' })
    assert.equal(again.state, 'same')
  })

  it('runs from before two weeks off do not count: no distance, then a build from the first week back', () => {
    const off = rest(5, { 1: done, 2: done, 3: none, 4: none })
    assert.equal(off.state, 'back')
    assert.doesNotMatch(JSON.stringify([off.headline, off.basis, off.words, off.next, off.later, off.changed]), /\d ?km/)
    const back = rest(6, { 1: done, 2: done, 3: none, 4: none, 5: ran('4') })
    assert.equal(back.next[0].text, 'Week 6, Tuesday: 4.4 km, not 5.0 km', '14 days before, 11 km was run, and it does not count')
    assert.deepEqual(back.notes.map((note) => [note.far, note.title]), [[true, 'The weeks before it do not build up to the race.']])
  })

  it('one week off is no reason for a new plan, but the first run back is short', () => {
    const answer = rest(4, { 1: done, 2: done, 3: none })
    assert.ok(answer.words.includes(AFTER_WEEK_OFF) && answer.words.includes(NO_MAKING_UP))
    assert.ok(rest(4, { 1: done, 2: done, 3: done }, 'well').words.includes(AFTER_ILLNESS))
  })

  it('ill or in pain: no distance at all', () => {
    const answer = rest(4, { 1: done, 2: done, 3: done }, 'bad')
    assert.deepEqual([answer.state, answer.asked, answer.next, answer.changed, answer.copied], ['bad', [], [], '', ''])
  })

  it('after the last week there is nothing left', () => assert.equal(rest(7, { 2: done, 3: done, 4: done, 5: done, 6: done }).state, 'done'))

  it('a distance given to a line that had none is changed where it stands', () => {
    const text = 'Week 1: Sun 10 km\nWeek 2: Sun 90 min\nWeek 3: Sun 5 km'
    const row = check(text).rows.find((one) => one.dist === null)
    const answer = rest(2, { 1: ran('6') }, 'fine', buildCheck({ text, longest: '6', edits: { [row.id]: { dist: '14' } } }), '0')
    assert.deepEqual(answer.edits, { [row.id]: { dist: '6.6' } })
  })

  it('no run ahead is ever longer, and the changed plan fits, for 400 invented histories', () => {
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let round = 0; round < 400; round++) {
      const from = 2 + Math.floor(random() * 9)
      const past = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, [done, none, ran(String(3 + Math.floor(random() * 15)))][Math.floor(random() * 3)]]))
      const of = check(EXAMPLE_PLAN, { longest: '11' })
      const answer = rest(from, past, 'fine', of, '11')
      if (!answer.result) continue
      for (const run of answer.result.runs) assert.ok(run.fit <= run.dist && run.week >= from)
      if (!answer.changed) continue
      const again = rest(from, past, 'fine', check(answer.changed, { longest: '11' }), '11')
      assert.ok(['same', 'notes'].includes(again.state), `${from} ${JSON.stringify(past)}`)
    }
  })

  describe('what a review found', () => {
    const sundays = (...list) => list.map((dist, i) => `Week ${i + 1}: Sun ${dist}${/[a-z]/.test(dist) ? '' : ' km'}`).join('\n')
    it('never says carry on when a race, a last run or an ultra ahead is past the guide', () => {
      const last = rest(2, { 1: ran('3') }, 'fine', check(sundays(10, 16)), '0')
      assert.equal(last.headline, 'No training run ahead has to change, but look at week 2.')
      assert.equal(last.next[0].text, 'Week 2, Sunday: 16.0 km, past the guide')
      assert.equal(last.notes[0].far, true)
      const ultra = rest(3, { 1: done, 2: done }, 'fine', check(sundays(38, 39, 60, 20)), '39')
      assert.ok(ultra.notes.some((note) => note.lines[0].includes('cannot judge')))
      const early = rest(2, { 1: ran('4') }, 'fine', check('Week 1: Sun 10 km\nWeek 2: Sun 15 km race\nWeek 3: Sun 4 km\nWeek 4: Sun 4 km race'), '0')
      assert.equal(early.notes.filter((note) => note.open)[0].title, 'The weeks before it do not build up to the race.')
    })
    it('counts a break up to the first run ahead', () => {
      assert.equal(rest(4, { 1: done, 2: done, 3: none }, 'fine', check(sundays(10, 11, 12, 12, 12, 10))).state, 'back')
    })
    it('a rest week ahead does not hide a break, and a run that we could not read ends one', () => {
      const past = { 1: done, 2: done, 3: none }
      const week4 = (line) => `Week 1: Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 12 km\nWeek 4: ${line}\nWeek 5: Sun 12 km\nWeek 6: Sun 10 km`
      for (const line of ['rest', 'Sun cycling 50 km', 'Sun 50 min']) assert.equal(rest(4, past, 'fine', check(week4(line))).state, 'back', line)
      assert.notEqual(rest(4, past, 'fine', check(week4('Mon 50 min easy'))).state, 'back')
    })
    it('a line with only a time in a plan with dates does not end a break', () => {
      const of = check('2027-01-05 5 km\n2027-01-06 9 km\n2027-01-14 10 km\n2027-01-22 13 km\n2027-02-02 50 min easy\n2027-02-08 13 km')
      assert.equal(rest(3, { 1: done, 2: none }, 'fine', of, '0').state, 'back')
    })
    it('an answer never goes over to another week', () => {
      const past = { 1: done, 2: done, 3: done, 4: done }
      assert.deepEqual(Object.keys(answersBefore(past, 5, 3)), ['1', '2'])
      assert.deepEqual(Object.keys(answersBefore(past, 3, 4)), ['1', '2'])
      assert.deepEqual(answersBefore(past, null, 3), {})
      const lines = sundays(10, 11, 12, 13, 14)
      assert.equal(weeksBehind(check(lines), 3), weeksBehind(check(lines.replace('13 km', '12 km')), 3))
      assert.notEqual(weeksBehind(check(lines), 3), weeksBehind(check(lines.split('\n').slice(1).join('\n')), 3))
    })
    it('asks about first and last weeks that it could not read, and for a distance in them', () => {
      const of = check(sundays('50 min', '50 min', '50 min', 10, 11, 12, 12, '40 min'))
      assert.deepEqual(rest(5, {}, 'fine', of).asked.map(({ week }) => week), [1, 2, 3, 4])
      assert.equal(rest(5, { 1: done, 2: ran('8'), 3: ran('8'), 4: done }, 'fine', of).asked[0].open, true)
      assert.equal(weeksAhead(of).at(-1), 8)
      assert.equal(rest(8, { 3: ran('5'), 4: done, 5: done, 6: done, 7: done }, 'fine', of).headline, 'We could not read a distance in the weeks ahead.')
    })
    it('asks for the run before the plan as its own question, and only while it can count', () => {
      assert.deepEqual([rest(3, { 1: done, 2: done }, 'fine', check(), '').waitsFor, rest(3, {}, 'fine', check(), 'x').startBad], ['weeks', true])
      const long = check(sundays(6, 7, 8, 8, 8, 8, 8))
      assert.equal(rest(6, {}, 'fine', long, '').asksStart, false)
    })
    it('reads “8 km” in a plan in miles as kilometres', () => assert.equal(parseDist('8 km', undefined, 'mi'), 4.97))
    it('hours, repeats, sprints and big numbers are not miles', () => {
      const of = buildCheck({ text: 'Tue 8 m run\nWed 4 x 50 m\nThu 20 m sprints\nSat 45 m easy\nSun 1 h 30 m easy', longest: '8', m: 'miles' })
      assert.deepEqual(of.rows.filter((row) => row.dist !== null).map((row) => row.dist), [8])
    })
    it('a shared distance goes down for every run that it stands for', () => {
      const text = 'Week 1: Sun 5 km\nWeek 2: Mon, Wed, Fri: 8 km\nWeek 3: Sun 5 km'
      const friday = check(text).rows.filter((row) => row.dist === 8)[2]
      const answer = rest(2, { 1: ran('5') }, 'fine', check(text, { edits: { [friday.id]: { week: 1 } } }), '0')
      assert.ok(answer.changed.includes('Mon, Wed, Fri: 5.5 km'), answer.changed)
    })
    it('a distance that could not be read stays for the runner to put right', () => {
      const row = check().rows.at(-3)
      const answer = rest(3, { 1: ran('8'), 2: ran('8') }, 'fine', check(PLAN, { edits: { [row.id]: { dist: 'abc' } } }))
      assert.equal(answer.edits[row.id].dist, 'abc')
    })
    it('a changed word leaves the same plan, another plan does not', () => {
      assert.equal(isSamePlan(PLAN, PLAN.replace('12 km', '11 km')), true)
      assert.equal(isSamePlan(PLAN, sundays(20, 22, 24, 26, 28, 30)), false)
    })
  })

  it('says nothing that it cannot know', () => {
    for (const answer of [rest(3, { 1: ran('8'), 2: none }), rest(3, { 1: done, 2: done })]) assert.doesNotMatch(answer.copied, /\b(?:safe|safely|guarantee\w*|prevent\w*)\b|!|—/i)
    assert.ok(copyText(check()))
  })

  it('without `from` the engine answers as it did', () => {
    const runs = check().rows
    assert.deepEqual(checkPlan({ runs, longest: 10, unit: 'km' }), checkPlan({ runs, longest: 10, unit: 'km', from: null, ran: { 1: 3 } }))
  })
})

describe('a plan kept in the browser', () => {
  const store = new Map()
  const local = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
  const using = (value, work) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { value, configurable: true })
    try { work() } finally { if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage }
  }
  it('comes back as it was, goes when told, and broken data counts as nothing', () => using(local, () => {
    const plan = { text: PLAN, unit: null, dateOrder: null, beside: null, m: null, longest: '10', longestUnit: 'km', longestEarly: false, noRecent: false, edits: { a: { off: true } }, start: '10', startBy: 'file', startRuns: [[-20, 10_000], [-3, 4000]], startUnit: 'km', startDay: '2026-12-07', held: { says: '[1]', day: '2026-12-07' }, started: '2026-12-07', from: 3, past: { 1: { ...done, typed: '', unit: 'km', day: '2026-12-07' }, 2: { ...ran('8'), file: true, day: '2026-12-14', first: 1, runs: [[2, 8000], [4, 3000]], unit: 'km' } } }
    assert.equal(readKept(), null)
    assert.equal(keep(plan), true)
    assert.deepEqual(readKept(), plan)
    keep({ ...plan, reminder: 'a1'.repeat(16) })
    assert.equal(readKept().reminder, 'a1'.repeat(16))
    keep({ ...plan, reminder: 'x\r\nATTENDEE:y' })
    assert.deepEqual(readKept(), plan, 'a name we did not make is no name')
    for (const bad of ['{', '[]', '{"v":2,"text":"x"}', '{"v":1,"text":""}']) { store.set('stride-plan', bad); assert.equal(readKept(), null) }
    store.set('stride-plan', '{"v":1,"text":"x","unit":"stone","from":"3","past":[1]}')
    assert.deepEqual([readKept().unit, readKept().from, readKept().past], [null, null, {}])
    store.set('stride-plan', JSON.stringify({ v: 1, text: 'x', past: { 1: { how: 'other', typed: 8 } } }))
    assert.deepEqual(readKept().past, { 1: { how: 'other', typed: '', unit: null, day: null } })
    store.set('stride-plan', JSON.stringify({ v: 1, text: 'x', start: '9', started: 'soon' }))
    assert.deepEqual([readKept().startBy, readKept().started], ['own', null], 'a plan kept before run files could be read')
    for (const runs of [[[4, 5000], [1, 3000]], [[0, 5000], [7, 3000]], [[1]], 'x', [[0.5, 2000]], [[1, -3]], [], [[1, 2000], [1, 1000]]]) {
      store.set('stride-plan', JSON.stringify({ v: 1, text: 'x', start: '9', startBy: 'file', startRuns: [[3, 9000]], startDay: '2026-12-07', past: { 1: { how: 'other', typed: '8', file: true, first: 0, runs, day: '2026-12-07' } } }))
      assert.deepEqual([readKept().startRuns, readKept().start, readKept().past], [null, '', { 1: { how: null, typed: '' } }], 'without good runs it is asked again')
    }
    keep({ ...plan, text: ' ' })
    assert.equal(store.size, 0, 'an emptied plan is not left behind')
    keep(plan)
    forget()
    assert.equal(store.size, 0)
  }))
  it('a browser that allows no storage says so', () => using({ getItem() { throw new Error('no') }, setItem() { throw new Error('no') }, removeItem() { throw new Error('no') } }, () => {
    assert.deepEqual([readKept(), keep({ text: 'x' })], [null, false])
    forget()
  }))
})
