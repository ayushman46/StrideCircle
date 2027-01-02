import assert from 'node:assert/strict'
import { after, before, describe, it, mock } from 'node:test'
import { ageOf, carriedWords, keptCheck, longestKnown, lookAt, weekAnswer, weekNow, withPast, withStart, withTold, withWeek } from '../../src/lib/keptplan.js'
import { waitsWords } from '../../src/lib/planahead.js'
import { dayNumber, isoOf } from '../../src/lib/planfill.js'
import { keep, readKept } from '../../src/lib/plankeep.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { AFTER_ILLNESS, BREAK_RULE, buildRest, FEELINGS, MAYBE_BREAK, toldBy } from '../../src/lib/planrest.js'

// What we said of a week before it was run, and what "As planned" can mean a week later. Every plan and runner is invented.
const MONDAY = '2026-11-30'
const day = (number) => isoOf(dayNumber(MONDAY) + number)
const done = { how: 'done', typed: '' }
const asPlan = { how: 'plan', typed: '' }
const none = { how: 'none', typed: '' }
const ran = (typed) => ({ how: 'other', typed })
const LONG = [10, 11, 12, 13, 15, 16, 17, 18, 12, 21]
const plan = (long = LONG) => long.map((km, i) => `Week ${i + 1}: Tue 5 km, Sun ${km} km`).join('\n')
const store = new Map()
const EMPTY = { unit: null, dateOrder: null, beside: null, m: null, longest: '10', longestUnit: 'km', longestEarly: false, noRecent: false, when: '7', edits: {}, start: '10', startBy: 'own', startRuns: null, startUnit: 'km', startDay: null, startWhen: '7', started: MONDAY, held: null, from: null, past: {}, told: {} }
const kept = (more) => ({ ...EMPTY, text: plan(), ...more })

before(() => { globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) } })
after(() => { delete globalThis.localStorage; mock.timers.reset() })

/** One visit: the runner answers what is open (`past`), says how they are, and the plan is kept. The next visit reads it back. */
function visit(from, next, today, past, feeling) {
  mock.timers.reset()
  mock.timers.enable({ apis: ['Date'], now: new Date(`${today}T11:00:00`) })
  const check = keptCheck(from)
  let at = withWeek(from, next, { check, today })
  for (const [week, how] of Object.entries(past)) at = withPast(at, check, lookAt(at, check, { today }), week, how)
  const look = lookAt(at, check, { today, feeling })
  at = withTold(at, look, check, today)
  assert.equal(keep(at), true)
  return { at: readKept(), rest: look.rest, answer: weekAnswer(look.rest, check, next), item: (week) => look.rest.asked.find((one) => one.week === week) }
}
const BEHIND = { 1: done, 2: done, 3: done }

describe('“As planned” after another answer than the plan', () => {
  it('a runner who was ill for two weeks and then ran short and easy is never counted with the planned 16 km', () => {
    const six = visit(kept({ from: 4, past: { 1: done, 2: done, 3: done } }), 6, day(35), { 4: none, 5: none }, 'well')
    assert.equal(six.answer.headline, 'Start again with a short, easy run.')
    const seven = visit(six.at, 7, day(42), { 6: done }, 'fine')
    assert.deepEqual([seven.item(6).choice, seven.item(6).open, seven.rest.waitsFor], [null, true, 'weeks'])
    const said = visit(six.at, 7, day(42), { 6: ran('5') }, 'fine')
    assert.equal(said.answer.headline, 'Week 7, Sunday: 5.5 km, not 17.0 km.')
    assert.match(said.rest.basis, /The longest run we count is 5\.0 km, in week 6\.$/)
  })

  it('in every other state where we gave no distance: ill for a week, hurt, one empty week, a last day nobody knows', () => {
    for (const [past, feeling] of [[{ 4: done }, 'well'], [{ 4: done }, 'bad'], [{ 4: none }, 'fine']]) {
      const five = visit(kept({ from: 4, past: BEHIND }), 5, day(28), past, feeling)
      assert.equal(visit(five.at, 6, day(35), { 5: done }, 'fine').item(5).choice, null, `${JSON.stringify(past)} ${feeling}`)
    }
    const unnamed = kept({ beside: 'longest', text: LONG.map((km, i) => `Week ${i + 1}: ${km} km`).join('\n'), from: 4, past: BEHIND, started: null, lastRun: 'unsure' })
    const unsure = visit({ ...unnamed, from: 5, past: { ...BEHIND, 4: none } }, 5, day(28), {}, 'fine')
    assert.equal(unsure.rest.state, 'back')
    assert.equal(visit(unsure.at, 6, day(35), {}, 'fine').item(5).choice, null)
  })

  it('a shorter distance that we gave is the one that the answer names and counts', () => {
    const five = visit(kept({ from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'fine')
    assert.equal(five.answer.headline, 'Week 5, Sunday: 14.3 km, not 15.0 km.')
    const six = visit(five.at, 6, day(35), { 5: done }, 'fine')
    assert.deepEqual([six.item(5).choice, six.item(5).planned], [14.3, 15])
    assert.equal(six.answer.headline, 'Week 6, Sunday: 15.7 km, not 16.0 km.')
    assert.match(six.rest.copied, /Week 5: longest run 14\.3 km, as we said/)
  })

  it('a runner who kept to the plan all the same can say so by its distance, and it counts', () => {
    const five = visit(kept({ from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'fine')
    const six = visit(five.at, 6, day(35), { 5: asPlan }, 'fine')
    assert.deepEqual([six.item(5).how, six.item(5).open], ['plan', false])
    assert.equal(six.at.past[5].how, 'plan', 'it is kept')
    assert.match(six.rest.basis, /The longest run we count is 15\.0 km, in week 5\.$/)
    assert.match(six.rest.copied, /Week 5: as planned, longest 15\.0 km/)
    // Not where we gave no distance: then the runner's own is asked for.
    const well = visit(kept({ from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'well')
    assert.equal(visit(well.at, 6, day(35), { 5: asPlan }, 'fine').rest.waitsFor, 'weeks')
  })

  it('the week after one that is empty in the plan, as after “Use this plan” for a week away, is asked for too', () => {
    const away = plan([10, 11, 12, 13, 14, 15, 16, 17, 12, 21]).replace(/Week 6:.*/, 'Week 6: away')
    const five = visit(kept({ text: away, from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'fine')
    const eight = visit(five.at, 8, day(49), { 5: done, 6: none }, 'fine')
    assert.deepEqual([5, 6, 7].map((week) => eight.item(week).choice), [14, null, null])
  })

  it('a plan that stood stays “As planned”, also several weeks later', () => {
    const text = plan([10, 11, 12, 13, 14, 15, 16, 17, 12, 21])
    const five = visit(kept({ text, from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'fine')
    const eight = visit(five.at, 8, day(49), { 5: done, 6: done, 7: done }, 'fine')
    assert.deepEqual([5, 6, 7].map((week) => eight.item(week).choice), [14, 15, 16])
  })

  it('looking at last week’s answer once more, a week later, does not give the distance back', () => {
    const five = visit(kept({ from: 4, past: BEHIND }), 5, day(28), { 4: done }, 'well')
    const again = visit(five.at, 5, day(35), {}, 'fine')
    assert.equal(visit(again.at, 6, day(35), {}, 'fine').item(5).choice, null)
    const sameDay = visit(five.at, 5, day(28), {}, 'fine')
    assert.equal(visit(sameDay.at, 6, day(35), {}, 'fine').item(5).choice, 14.3, 'a slip of the finger, put right at once')
  })

  it('a plan kept before this was written down asks for the distance, also where a week after an empty one was “as planned”', () => {
    const old = { ...kept({ from: 7, past: { 3: done, 4: none, 5: none, 6: done } }) }
    delete old.told
    store.set('stride-plan', JSON.stringify({ v: 1, ...old }))
    const at = readKept()
    const { asked } = lookAt(withWeek(at, 8), keptCheck(at), { today: day(49) }).rest
    assert.deepEqual(asked.map(({ week, choice, open }) => [week, choice, open]), [[3, 12, false], [4, 13, false], [5, 15, false], [6, null, true], [7, null, true]])
  })

  it('what is kept does not tell an illness from a question left open', () => {
    const records = ['well', 'bad', null].map((feeling) => {
      visit(kept({ from: 4, past: BEHIND }), 5, day(28), { 4: done }, feeling)
      return store.get('stride-plan')
    })
    assert.equal(new Set(records).size, 1)
  })

  it('without an answer of ours before it, a week can be as planned', () => {
    const check = buildCheck({ text: plan(), longest: '10', when: '7' })
    const { asked } = buildRest(check, { from: 7, past: { 2: done, 3: done, 4: none, 5: none, 6: done }, feeling: 'fine' })
    assert.equal(asked.at(-1).choice, 16)
  })
})

it('the longest run that counts is never longer than what the runner said or accepted by its number, for 600 invented histories', () => {
  let seed = 5
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const int = (from, to) => from + Math.floor(random() * (to - from + 1))
  const pick = (list) => list[Math.floor(random() * list.length)]
  const seen = { shown: 0, shorter: 0, refused: 0 }
  for (let round = 0; round < 600; round++) {
    const weeks = int(5, 12)
    let long = int(6, 14)
    const named = random() < 0.7
    const text = Array.from({ length: weeks }, (_, i) => {
      long = Math.max(4, long + pick([1, 1, 2, 3, 5, -3]))
      return random() < 0.07 ? `Week ${i + 1}: rest` : named ? `Week ${i + 1}: Tue 5 km, Sun ${long} km` : `Week ${i + 1}: 5 km, ${long} km`
    }).join('\n')
    const start = int(0, 14)
    let at = kept({ text, start: String(start), started: random() < 0.6 ? MONDAY : null })
    const said = [start]
    const check = keptCheck(at)
    if (!check.rows.some((row) => row.dist !== null)) continue
    const last = Math.max(...check.rows.map((row) => row.week))
    let was = null
    for (let next = int(2, 4); next <= last; next += pick([1, 1, 1, 2, 3])) {
      const today = day((next - 1) * 7 + int(0, 2))
      // The last visit, seen again on this day, must not give anything back.
      if (was !== null && random() < 0.2) at = visit(at, was, today, {}, pick(['fine', 'well'])).at
      const asked = lookAt(withWeek(at, next, { check, today }), check, { today }).rest.asked.filter((item) => item.open)
      const answers = Object.fromEntries(asked.map(({ week, choice, planned }) => {
        const answer = choice === null && random() < 0.3 ? done : pick([...(choice ? [done, done] : []), ...(choice && choice < planned ? [asPlan] : []), none, ran(String(int(3, 20)))])
        // "As planned" is accepted by the number beside it, and only where it is offered.
        if (answer === done && choice === null) seen.refused++
        said.push(answer === asPlan ? planned : answer === done ? (choice ?? 0) : Number(answer.typed || 0))
        return [week, answer]
      }))
      if (random() < 0.2) at = { ...at, lastRun: 'unsure' }
      const { at: after, rest } = visit(at, next, today, answers, pick(['fine', 'fine', 'well', 'bad']))
      at = after
      was = next
      for (const { choice, planned } of rest.asked) if (choice !== null && choice < planned) seen.shorter++
      if (!rest.given) continue
      seen.shown++
      const most = Math.max(...said)
      const counted = rest.result.runs.find((run) => run.week === next)?.fitBefore ?? 0
      assert.ok(counted <= most + 0.001, `round ${round}, week ${next}: ${counted} counted, ${most} said\n${text}\n${JSON.stringify(said)}`)
    }
  }
  assert.ok(seen.shown > 400 && seen.shorter > 50 && seen.refused > 50, JSON.stringify(seen))
})

describe('the words around a break', () => {
  const rest = (from, past, feeling = 'fine', text = plan(), more = {}) => buildRest(buildCheck({ text, longest: '10', when: '7' }), { from, past, feeling, start: '10', startWhen: '7', ...more })
  it('one empty week and then a run: “two weeks with no run” is possible and not certain', () => {
    const one = rest(6, { ...BEHIND, 4: none, 5: ran('5') })
    assert.ok(one.words.includes(MAYBE_BREAK) && !one.words.includes(BREAK_RULE))
    const two = rest(6, { 1: done, 2: done, 3: none, 4: none, 5: ran('5') })
    assert.ok(two.words.includes(BREAK_RULE) && !two.words.includes(MAYBE_BREAK))
  })
  it('a distance with three decimals is not a break', () => {
    const answer = rest(4, { 1: ran('10.129'), 2: ran('10.129'), 3: ran('10.129') })
    assert.ok(!answer.words.includes(MAYBE_BREAK) && !answer.words.includes(BREAK_RULE))
  })
  it('the middle answer is for an illness and for pain, and asks for the same care', () => {
    assert.equal(FEELINGS[1].label, 'Well again, after being ill or hurt')
    assert.match(AFTER_ILLNESS, /^After being ill or hurt, begin with a short, easy run\./)
  })
  it('says why a change ahead cannot be asked yet, and when it can', () => {
    for (const answer of [rest(5, { ...BEHIND, 4: done }, 'well'), rest(6, { ...BEHIND, 4: none, 5: none })]) assert.match(waitsWords(answer), /^Away for a while, or a new race day\? .* after your first week back\./)
    for (const answer of [rest(5, { ...BEHIND, 4: done }), rest(5, { ...BEHIND, 4: done }, 'bad'), rest(5, {}), rest(11, { 6: done, 7: done, 8: done, 9: done, 10: done })]) assert.equal(waitsWords(answer), null)
  })
  it('two empty weeks that are still ahead are a break too', () => {
    // The day is known: in weeks that began on a Sunday these would be other days.
    const monday = { weekday: 0, today: 21 }
    const empty = plan().replace(/Week 6:.*/, 'Week 6: rest').replace(/Week 7:.*/, 'Week 7: rest')
    const { runs } = rest(4, BEHIND, 'fine', empty, monday).result
    assert.deepEqual(runs.filter((run) => run.week === 8).map((run) => [run.dist, run.fitState, run.fit]), [[5, 'none', 5], [18, 'past', 5.5]])
    const one = rest(4, BEHIND, 'fine', plan().replace(/Week 6:.*/, 'Week 6: rest'), monday).result.runs
    assert.equal(one.find((run) => run.week === 7).fitState, 'within', 'Sunday to Tuesday of the week after next is nine days')
  })
})

describe('the longest run from the first check', () => {
  const first = (more) => kept({ from: null, start: '', startBy: null, startUnit: null, startWhen: null, started: null, longestOn: day(-2), ...more })
  const look = (of, next, today) => {
    const at = withWeek(of, next, { check: keptCheck(of), today })
    return { at, rest: lookAt(at, keptCheck(at), { today }).rest }
  }
  it('is reused with its age a week later, and says from when it is', () => {
    const { at, rest } = look(first(), 2, day(7))
    assert.deepEqual([at.start, at.startWhen, rest.asksWhen, rest.startBad], ['10', '7', false, false])
    assert.equal(carriedWords(at), 'You told us this on 28 November. Change it if it is not right.')
    const typed = withStart(at, keptCheck(at), lookAt(at, keptCheck(at), { today: day(7) }), '8')
    assert.deepEqual([typed.start, typed.startWhen, carriedWords(typed)], ['8', null, null])
  })
  it('its age is asked for again when the plan began later than that, and a run that is too old is not taken', () => {
    const late = look(first(), 2, day(21))
    const answered = { ...late.at, past: { 1: done } }
    assert.deepEqual([late.at.start, late.at.startWhen, lookAt(answered, keptCheck(answered), { today: day(21) }).rest.waitsFor], ['10', null, 'when'])
    const old = look(first(), 2, day(50))
    assert.deepEqual([old.at.start, old.rest.waitsFor], ['', 'weeks'])
    assert.equal(carriedWords(old.at), 'What you told us on 28 November is now from more than 30 days before week 1, so it no longer counts. We ask again.')
  })
  it('a run that may lie inside the plan is not taken for one from before it', () => {
    assert.equal(look(first({ when: null, started: MONDAY, longestOn: day(5) }), 2, day(7)).at.start, '')
    assert.equal(look(first({ when: null, longestOn: day(7) }), 2, day(7)).at.start, '')
  })
  it('a run that the first check brought down is not “As planned” with its full distance', () => {
    const { rest } = look(first({ text: plan([10, 20, 21, 22]) }), 3, day(14))
    assert.deepEqual(rest.asked.map(({ choice }) => choice), [10, 11])
  })
})

describe('the card of a kept plan', () => {
  it('“Not over yet” holds for that day', () => {
    const of = kept({ started: null, from: 5, still: day(35) })
    const at = (today) => weekNow(of, keptCheck(of), { today, since: day(28) })
    assert.deepEqual([at(day(35)), at(day(36)).next], [{ next: 5, sure: true, starts: null }, 6])
  })
  it('a finished plan counts its longest run as the rest of the page does, without runs from before a break', () => {
    const known = (past, long = [18, 20, 10, 10, 10]) => {
      const of = kept({ text: plan(long), from: 6, past })
      const look = lookAt(of, keptCheck(of), { today: day(35) })
      return longestKnown(look, keptCheck(of), ageOf(look.now, keptCheck(of), { from: 6, since: null }, day(35)))
    }
    assert.equal(known({ 1: done, 2: done, 3: none, 4: none, 5: ran('5') }), 5)
    assert.equal(known({ 1: done, 2: done, 3: done, 4: none, 5: ran('5') }, [18, 20, 19, 10, 10]), 5, 'the days are not known')
    assert.equal(known({ 1: done, 2: done, 3: done, 4: done, 5: ran('5') }), 20)
  })
  it('a record that was changed by hand cannot stop a page: what is out of range counts as nothing', () => {
    for (const bad of [{ week: { a: 1 } }, { pos: { a: 1 } }, { week: 1e7 }, { week: 'x' }, { pos: -400 }, { off: {} }, { race: 'x' }, { dist: 5 }]) {
      store.set('stride-plan', JSON.stringify({ v: 1, ...kept({ from: 5, edits: { '1.0.0': bad } }) }))
      assert.deepEqual(readKept().edits, { '1.0.0': {} }, JSON.stringify(bad))
    }
    for (const more of [{ from: 1e7 }, { from: -3 }]) { store.set('stride-plan', JSON.stringify({ v: 1, ...kept(more) })); assert.equal(readKept().from, null) }
    store.set('stride-plan', JSON.stringify({ v: 1, ...kept({ from: 5, lastRun: '2027-99-99', still: 'x', longestOn: '2027-02-31', told: { x: {}, 1e9: { dist: 3 }, 5: { dist: 'x', on: 7 }, open: { from: -1 } } }) }))
    const { lastRun, still, longestOn, told } = readKept()
    assert.deepEqual([lastRun, still, longestOn, told], [undefined, undefined, undefined, { 5: { dist: null, unit: null, on: null, next: false } }])
  })
  it('a plan with our changes in it is known as such after a reload', () => {
    keep(kept({ isFitted: true }))
    assert.equal(readKept().isFitted, true)
  })
  it('toldBy changes nothing while a question is open', () => {
    const told = {}
    assert.equal(toldBy(told, { state: null }, null, { from: 3, today: MONDAY }), told)
  })
})
