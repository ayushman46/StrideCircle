import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkPlan } from '../../shared/engine/plan-check.js'
import { buildCheck as build, copyText, EXAMPLE_PLAN, parseDist } from '../../src/lib/plancheck.js'
import { forget, isSamePlan, keep, readKept } from '../../src/lib/plankeep.js'
import { AFTER_ILLNESS, AFTER_WEEK_OFF, answersBefore, buildRest as buildAnswer, MAYBE_BREAK, moveWeek, NO_MAKING_UP, restMore, restWords, weeksAhead, weeksBehind } from '../../src/lib/planrest.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })
const buildRest = (check, answers) => buildAnswer(check, { startWhen: '7', ...answers })

// A plan that is under way, checked against what was really run. Every plan and runner is invented.
const done = { how: 'done' }
const none = { how: 'none' }
const ran = (typed) => ({ how: 'other', typed })
const PLAN = ['Week 1: Tue 5 km, Sun 10 km', 'Week 2: Tue 5 km, Sun 11 km', 'Week 3: Tue 5 km, Sun 12 km', 'Week 4: Tue 5 km, Sun 13 km', 'Week 5: Tue 5 km, Sun 14 km', 'Week 6: Tue 5 km, Sun 10 km race'].join('\n')
const check = (text = PLAN, more = {}) => buildCheck({ text, longest: '10', ...more })
const rest = (from, past, feeling = 'fine', of = check(), start = '10', more = {}) => buildRest(of, { from, past, feeling, start, ...more })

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

  it('well again after an illness: no distance and no long run in the first week back, in any answer', () => {
    let seed = 11
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const pick = (list) => list[Math.floor(random() * list.length)]
    const seen = { back: 0, other: 0 }
    for (let round = 0; round < 600; round++) {
      const weeks = 4 + Math.floor(random() * 12)
      const named = random() < 0.7
      const day = (name) => (named ? `${name} ` : '')
      const long = () => `${6 + Math.floor(random() * 25)} km`
      const text = Array.from({ length: weeks }, (_, i) =>
        `Week ${i + 1}: ${[pick([`${day('Tue')}5 km`, 'Tue hill repeats 45 min', null]), pick([`${day('Thu')}9 km tempo`, null]), `${day('Sun')}${long()}${i === weeks - 1 && random() < 0.5 ? ' race' : ''}`].filter(Boolean).join(', ')}`).join('\n')
      const from = 2 + Math.floor(random() * (weeks - 1))
      const past = Object.fromEntries(Array.from({ length: weeks }, (_, i) => [i + 1, pick([done, done, none, ran(String(3 + Math.floor(random() * 15)))])]))
      const of = check(text, { beside: 'longest' })
      const answer = buildRest(of, { from, past, feeling: 'well', start: '10', lastRun: '2026-12-25', date: '2027-01-02' })
      const about = `${text}\n${from} ${JSON.stringify(past)}`
      assert.ok(answer.state, about)
      // The warning stands with the answer, above every distance, and in what is copied.
      assert.ok(restWords(answer).includes(AFTER_ILLNESS), about)
      assert.doesNotMatch(restWords(answer).join(' '), /\d ?km|carry on/i, about)
      assert.equal(answer.changed, '', about)
      for (const line of [...answer.next.map((run) => run.text), ...answer.later, ...answer.notes.flatMap((note) => note.lines)]) {
        if (new RegExp(`Week ${from}\\b`).test(line)) assert.doesNotMatch(line, /\d ?km/, `${about}\n${line}`)
      }
      if (answer.state === 'back') {
        seen.back++
        assert.equal(answer.next.length + answer.later.length + answer.notes.length, 0)
      } else {
        seen.other++
        const [before, ahead] = answer.copied.split('The week that comes next:')
        assert.ok(before.includes(AFTER_ILLNESS), about)
        // The rest opens once this week is reported.
        assert.doesNotMatch(ahead, /\d ?km/, about)
        assert.equal(answer.later.length + answer.notes.length, 0, about)
      }
    }
    assert.ok(seen.back > 30 && seen.other > 300, JSON.stringify(seen))
  })

  it('two weeks ill: the warning is there, and a race near it is talked over', () => {
    const answer = rest(5, { 1: done, 2: done, 3: none, 4: none }, 'well')
    assert.deepEqual([answer.state, restWords(answer).includes(AFTER_ILLNESS)], ['back', true])
    assert.ok(restMore(answer).some((line) => line.startsWith('The race is in week 6. A shorter race, a later one, or planned walk breaks')))
    assert.ok(!restWords(rest(5, { 1: done, 2: done, 3: none, 4: none })).includes(AFTER_ILLNESS))
  })

  it('after a week off the limit goes up one step for the week, and the caution stands above the list', () => {
    const of = check('Week 1: Sun 10 km\nWeek 2: Sun 10 km\nWeek 3: Tue 11 km, Thu 12 km, Sun 13 km\nWeek 4: Sun 13 km\nWeek 5: Sun 10 km')
    // In weeks that began on a Sunday there are 16 days between the two runs, and the day would be asked for.
    const began = { weekday: 0, today: 14 }
    const answer = rest(3, { 1: done, 2: none }, 'fine', check('Week 1: Sun 10 km\nWeek 2: Sun 10 km\nWeek 3: Tue 11 km, Thu 12 km, Sat 13 km\nWeek 4: Sun 13 km\nWeek 5: Sun 10 km'), '10', began)
    assert.deepEqual(answer.next.slice(0, 3).map((run) => run.text), ['Week 3, Tuesday: 11.0 km, as planned', 'Week 3, Thursday: 11.0 km, not 12.0 km', 'Week 3, Saturday: 11.0 km, not 13.0 km'])
    assert.match(answer.headline, /^3 runs ahead are too far now/)
    assert.ok(restWords(answer).includes(AFTER_WEEK_OFF) && !restMore(answer).includes(AFTER_WEEK_OFF))
    assert.equal(rest(3, { 1: done, 2: none }, 'fine', buildCheck({ text: answer.changed, longest: '10' }), '10', began).changed, '')
    assert.equal(rest(3, { 1: done, 2: done }, 'fine', of, '10', began).next[0].text, 'Week 3, Tuesday: 11.0 km, as planned')
  })

  it('hard sessions wait after a week off, and a session with no distance is not dropped', () => {
    const week = (number) => `Week ${number}: Tue hill repeats 45 min, Thu 10 km tempo, Sat 6 km easy, Sun 15 km`
    const answer = rest(4, { 1: done, 2: done, 3: none }, 'fine', check([1, 2, 3, 4, 5, 6].map(week).join('\n')), '15')
    assert.deepEqual(answer.next.map((run) => run.text), [
      'Week 4, Tuesday: a hard session in your plan. Leave it for later.', 'Week 4, Thursday: a hard session in your plan. Leave it for later.', 'Week 4, Saturday: 6.0 km, as planned', 'Week 4, Sunday: 15.0 km, as planned',
      'Week 5, Tuesday: no distance in your plan, so not checked.', 'Week 5, Thursday: 10.0 km, as planned', 'Week 5, Saturday: 6.0 km, as planned', 'Week 5, Sunday: 15.0 km, as planned',
    ])
  })

  describe('one week with no run in a plan that names no days', () => {
    const of = check(Array.from({ length: 8 }, (_, i) => `Week ${i + 1}: long run ${10 + i} km`).join('\n'))
    const past = { 1: done, 2: done, 3: done, 4: none }
    const asked = (lastRun, more = {}) => buildRest(of, { from: 5, past, feeling: 'fine', start: '10', lastRun, date: '2027-01-02', ...more })
    it('asks when the last run was, and says nothing of two weeks before that is known', () => {
      const open = asked('')
      assert.deepEqual([open.asksLast, open.waitsFor, open.state], [true, 'last', null])
      const unsure = asked('unsure')
      assert.deepEqual([unsure.state, unsure.next.length], ['back', 0])
      assert.match(unsure.basis, /^You may have gone two weeks with no run/)
    })
    it('two weeks ago is a break, and one day less is none', () => {
      const back = asked('2026-12-19')
      assert.equal(back.state, 'back')
      assert.match(back.basis, /^After two weeks or more with no run/)
      const answer = asked('2026-12-20')
      assert.equal(answer.next[0].text, 'Week 5: 13.2 km, not 14.0 km')
      assert.ok(answer.words.some((line) => /^This counts on a run before Sunday,? 3 January\./.test(line)), answer.words.join())
      assert.equal(asked('2027-01-03').lastBad, 'That day is still to come.')
    })
    it('with the day the plan started, the day has to agree with the answers', () => {
      // Week 1 began on Monday 30 November, so week 3 ends on 20 December and today is in week 5.
      const calendar = { today: 33, weekday: 0 }
      assert.equal(asked('2026-12-20', calendar).state, 'changed')
      assert.match(asked('2026-12-23', calendar).lastBad, /not in week 3/)
      assert.equal(asked('2026-12-18', calendar).state, 'back')
    })
    it('is not asked where the days are known, or cannot matter', () => {
      assert.equal(rest(4, { 1: done, 2: done, 3: none }).asksLast, false)
      assert.equal(asked('', { past: { ...past, 4: done } }).asksLast, false)
      const two = asked('', { past: { 1: done, 2: done, 3: none, 4: none } })
      assert.deepEqual([two.asksLast, two.state], [false, 'back'])
    })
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
    it('an answer comes back with its own week, on the same day and for the same lines only', () => {
      const of = check(sundays(10, 11, 12, 13, 14))
      const today = '2027-01-02'
      const given = { 1: done, 2: ran('8'), 3: none, 4: ran('6.5') }
      const back = moveWeek({ past: given, aside: null, from: 5, to: 3, check: of, today })
      assert.deepEqual(back.past, { 1: done, 2: ran('8') })
      assert.deepEqual(back.aside.past, { 3: none, 4: ran('6.5') })
      const four = moveWeek({ past: { ...back.past, 2: ran('9') }, aside: back.aside, from: 3, to: 4, check: of, today })
      assert.deepEqual(four.past, { 1: done, 2: ran('9'), 3: none })
      const five = moveWeek({ ...four, from: 4, to: 5, check: of, today })
      assert.deepEqual(five, { past: { ...given, 2: ran('9') }, aside: null })
      const nowhere = moveWeek({ past: given, aside: null, from: 5, to: null, check: of, today })
      assert.deepEqual(nowhere.past, {})
      assert.deepEqual(moveWeek({ ...nowhere, from: null, to: 5, check: of, today }).past, given)
      assert.deepEqual(moveWeek({ ...back, from: 3, to: 5, check: of, today: '2027-01-03' }).past, back.past)
      assert.deepEqual(moveWeek({ ...back, from: 3, to: 5, check: check(sundays(10, 11, 12, 9, 14)), today }).past, back.past)
    })
    it('says why when longer runs from before a break do not count, and only then', () => {
      const of = check(sundays(14, 16, 18, 20, 22, 24, 26, 20))
      const after = (past) => rest(6, { 1: done, 2: done, 3: done, ...past }, 'fine', of).words.includes(MAYBE_BREAK)
      // Nobody has said on which day of week 5 that run was.
      assert.equal(after({ 4: none, 5: ran('8') }), true)
      assert.equal(after({ 4: ran('8'), 5: ran('8') }), false)
      assert.equal(after({ 4: none, 5: done }), false)
      assert.equal(after({ 4: done, 5: done }), false)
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
    const plan = { text: PLAN, unit: null, dateOrder: null, beside: null, m: null, longest: '10', longestUnit: 'km', longestEarly: false, noRecent: false, when: '14', whenFor: '2026-12-07', startWhen: null, edits: { a: { off: true } }, start: '10', startBy: 'file', startRuns: [[-20, 10_000], [-3, 4000]], startUnit: 'km', startDay: '2026-12-07', held: { says: '[1]', day: '2026-12-07' }, started: '2026-12-07', from: 3, past: { 1: { ...done, typed: '', unit: 'km', day: '2026-12-07' }, 2: { ...ran('8'), file: true, day: '2026-12-14', first: 1, runs: [[2, 8000], [4, 3000]], unit: 'km' } }, told: { 1: { dist: 10, unit: 'km', on: '2026-12-06', next: true }, open: { from: 3, on: '2026-12-20' } } }
    assert.equal(readKept(), null)
    assert.equal(keep(plan), true)
    assert.deepEqual(readKept(), plan)
    keep({ ...plan, reminder: 'a1'.repeat(16) })
    assert.equal(readKept().reminder, 'a1'.repeat(16))
    keep({ ...plan, lastRun: 'unsure' })
    assert.equal(readKept().lastRun, 'unsure')
    keep({ ...plan, lastRun: 'x' })
    assert.deepEqual(readKept(), plan)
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
