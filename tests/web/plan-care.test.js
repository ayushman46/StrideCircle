import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkPlan } from '../../shared/engine/plan-check.js'
import { safeDistance } from '../../shared/engine/safe.js'
import { keptCheck, lookAt, weekAnswer } from '../../src/lib/keptplan.js'
import { waitsWords } from '../../src/lib/planahead.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { buildRest, toldBy } from '../../src/lib/planrest.js'
import { painOf } from '../../src/lib/words.js'

// The more careful reading, wherever the answers leave something open. Every plan and runner is invented.
const done = { how: 'done', typed: '' }
const none = { how: 'none', typed: '' }
const ran = (typed) => ({ how: 'other', typed })
const TEXT = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 6 km, Sun 12 km\nWeek 4: Tue 6 km, Thu tempo 8 km, Sun 13 km\nWeek 5: Tue 6 km, Sun 14 km'
const check = buildCheck({ text: TEXT, longest: '10', when: '7' })
const rest = (from, past, more) => buildRest(check, { from, past, feeling: 'fine', start: '10', startWhen: '7', date: '2026-12-14', ...more })
const DISTANCE = /\d(?:\.\d+)?\s(?:km|mi)\b/

describe('a typed distance, on a day of its week that nobody knows', () => {
  const past = { 1: ran('10'), 2: none }
  it('before an empty week: the day of the last run is asked for, with and without the day the plan started', () => {
    for (const more of [{}, { today: 14 }]) {
      assert.equal(rest(3, past, more).waitsFor, 'last')
      const unsure = rest(3, past, { ...more, lastRun: 'unsure' })
      assert.equal(unsure.state, 'back')
      assert.doesNotMatch(JSON.stringify([unsure.headline, unsure.basis, unsure.next, unsure.later]), DISTANCE)
      // The Monday of week 1 is 14 days ago, its Sunday 8.
      assert.equal(rest(3, past, { ...more, lastRun: '2026-11-30' }).state, 'back')
      const sunday = rest(3, past, { ...more, lastRun: '2026-12-06' })
      assert.match(sunday.basis, /The longest run we count is 10\.0 km, in week 1\./)
    }
  })

  it('two weeks between it and the run after it are possible: the runs before them do not count', () => {
    const of = buildCheck({ text: TEXT.replace('Sun 12', 'Sat 12'), longest: '10', when: '7' })
    const answer = buildRest(of, { from: 4, past: { 1: ran('18'), 2: none, 3: ran('6') }, feeling: 'fine', start: '10', startWhen: '7', today: 21, date: '2026-12-21' })
    assert.match(answer.basis, /The longest run we count is 6\.0 km, in week 3\./)
    assert.ok(answer.words.some((line) => line.startsWith('We do not know every day on which you ran.')))
  })

  it('it counts for 30 days from the first day of its week, and no longer', () => {
    const runs = [1, 2, 3, 4].map((week) => ({ id: `a${week}`, week, pos: 6, dist: 6 }))
    const on = (pos) => checkPlan({ runs: [...runs, { id: 'next', week: 5, pos, dist: 12, training: true }], from: 5, first: 1, ran: { 1: 12 } }).runs[0].before
    assert.deepEqual([2, 3].map(on), [12, 6])
  })

  it('the day that was asked for is the last run, and not the day of the longest', () => {
    const real = { weeks: { 1: { first: 6, last: 6, runs: [[0, 12]] } }, weekday: 0, today: 14 }
    const on = (pos) => checkPlan({ runs: [{ id: 'a', week: 3, pos: 0, dist: 5 }, { id: 'b', week: 5, pos, dist: 12, training: true }], from: 3, first: 1, ran: { 1: 12, 2: 0 }, real }).runs
    assert.equal(on(2)[0].state, 'within')
    assert.equal(on(3)[1].state, 'none', 'two weeks with no run stand before it')
  })
})

describe('well again, after being ill or hurt', () => {
  it('only the easy restart, and one line that the rest opens once that week is reported', () => {
    const answer = rest(3, { 1: done, 2: done }, { feeling: 'well' })
    assert.equal(answer.basis, 'Week 3 is for short, easy runs, whatever the plan says. Tell us how it went, and the weeks after it open.')
    assert.deepEqual(answer.next.map(({ id }) => id), ['easy'])
    assert.deepEqual([answer.later, answer.notes, answer.changed, answer.result, answer.given], [[], [], '', undefined, undefined])
    assert.doesNotMatch(JSON.stringify([answer.headline, answer.next, answer.words]), DISTANCE)
    assert.doesNotMatch(answer.copied.split('The week that comes next:')[1], DISTANCE)
    assert.doesNotMatch(answer.copied, /Week [45]/)
  })
})

describe('little pain that holds the limit of Today down', () => {
  const now = Date.parse('2026-12-14T10:00:00Z')
  const ago = (days) => new Date(now - days * 86_400_000).toISOString()
  const runs = [2, 5, 9, 12, 16].map((days, i) => ({ id: `r${i}`, startAt: ago(days), utcOffsetMin: 0, distanceM: i ? 6200 : 10000, movingSec: i ? 2232 : 3600, source: 'sample', type: 'run' }))
  const safe = (daysAgo, pain = 1) => safeDistance({ runs, profile: {}, checkIns: [{ id: 'c', at: ago(daysAgo), pain, area: 'knee', side: 'left' }], nowIso: new Date(now).toISOString() })

  it('is the short run at first, then the limit itself, and nothing once only hard efforts are kept away', () => {
    const [short, easy, later] = [safe(0), safe(8), safe(16)]
    assert.ok(short.shortKm > 0)
    assert.deepEqual([short.painKm, easy.painKm, later.painKm], [short.shortKm, easy.limitKm, null])
    assert.deepEqual(painOf(short), { km: short.shortKm, said: short.headline })
    assert.equal(painOf(later), null)
  })

  it('no run of the week that comes next goes past it, the weeks after it wait, and the copied text says the same', () => {
    const pain = { km: 3.7, said: 'You reported a little knee pain. Keep today short and easy: 3.7 km or less.' }
    const answer = rest(4, { 1: done, 2: done, 3: done }, { pain })
    assert.equal(answer.headline, 'Keep week 4 easy, with no run over 3.7 km.')
    assert.deepEqual(answer.next.map(({ text }) => text), [
      'Week 4, Tuesday: 3.7 km or less, not 6.0 km',
      'Week 4, Thursday: a hard session in your plan. Leave it for later.',
      'Week 4, Sunday: 3.7 km or less, not 13.0 km',
    ])
    assert.match(answer.basis, /The weeks after it wait for your next check-in\.$/)
    assert.deepEqual([answer.later, answer.changed, answer.result, answer.given], [[], '', undefined, undefined])
    assert.ok(answer.copied.includes(`Today says: ${pain.said}`))
    assert.doesNotMatch(answer.copied, /Week 5/)
    assert.match(waitsWords(answer), /once Today no longer holds your limit down/)
    // A week later the plan's distances are not "as planned".
    const told = toldBy({}, answer, check, { from: 4, today: '2026-12-21' })
    assert.equal(rest(5, { 1: done, 2: done, 3: done, 4: done }, { told }).asked.at(-1).choice, null)
  })

  it('a plan in miles gets that limit in miles, rounded down', () => {
    const miles = buildCheck({ text: TEXT.replaceAll('km', 'mi'), longest: '10', when: '7' })
    const answer = buildRest(miles, { from: 3, past: { 1: done, 2: done }, feeling: 'fine', start: '10', startWhen: '7', pain: { km: 5, said: '' } })
    assert.match(answer.headline, /no run over 3\.1\d? mi\.$/)
  })

  it('the card of a kept plan says the same, and ill or after a break there is still no distance', () => {
    const pain = { km: 3.7, said: '' }
    const kept = { text: TEXT, unit: null, dateOrder: null, beside: null, m: null, longest: '10', longestUnit: 'km', longestEarly: false, noRecent: false, when: '7', edits: {}, start: '10', startBy: 'own', startRuns: null, startUnit: 'km', startDay: null, startWhen: '7', started: null, held: null, from: 3, past: { 1: done, 2: done }, told: {} }
    const of = keptCheck(kept)
    const card = weekAnswer(lookAt(kept, of, { today: '2026-12-14', feeling: 'fine', pain }).rest, of, 3)
    assert.deepEqual([card.headline, card.runs], ['Keep week 3 easy, with no run over 3.7 km.', ['Week 3, Tuesday: 3.7 km or less, not 6.0 km', 'Week 3, Sunday: 3.7 km or less, not 12.0 km']])
    for (const more of [{ feeling: 'bad' }, { past: { 1: none, 2: none }, start: '0' }]) {
      const answer = rest(3, { 1: done, 2: done }, { pain, ...more })
      assert.ok(['bad', 'back'].includes(answer.state))
      assert.doesNotMatch(JSON.stringify([answer.headline, answer.basis, answer.next]), DISTANCE)
    }
  })
})
