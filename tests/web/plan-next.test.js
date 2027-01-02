import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildCheck } from '../../src/lib/plancheck.js'
import { nextRun, nextWords, weekUnderWay } from '../../src/lib/plannext.js'
import { buildRest } from '../../src/lib/planrest.js'

const PLAN = 'Week 1: Tue 5 km, Sun 8 km\nWeek 2: Tue 5 km, Sun 9 km\nWeek 3: Sun 14 km\nWeek 4: Sun 16 km race'
const DATED = '2026-12-14: 5 km\n2026-12-20: 8 km\n2026-12-22: 5 km\n2026-12-27: 9 km\n2026-12-29: 5 km\n2027-01-03: 10 km\n2027-01-10: 16 km'
const TODAY = '2027-01-02'
const ask = (text, own, { started = '', today = TODAY } = {}) => {
  const check = buildCheck({ text, when: '7', ...own })
  return nextRun({ check, rest: {}, from: null, started, today })
}
/** A plan under way by its dates: week 3 is next, and the weeks before it went as `past` says. */
const underWay = (past, { feeling = 'fine', start = '9', text = DATED } = {}) => {
  const check = buildCheck({ text })
  const rest = buildRest(check, { from: 3, past, feeling, start, startWhen: '7', startLast: '7', today: 19, date: TODAY })
  return { rest, next: nextRun({ check, rest, from: 3, started: '2026-12-14', today: TODAY }) }
}
const DONE = { 1: { how: 'done' }, 2: { how: 'done' } }

describe('the next long run of a shared plan', () => {
  it('past the guide: both distances, and whom to tell before which day', () => {
    const next = ask(PLAN, { longest: '6' }, { started: '2027-01-04' })
    assert.equal(next.headline, 'Your next long run: Sunday 10 January.')
    assert.equal(next.numbers, 'Plan: 8.0 km. Your guide: 6.6 km.')
    assert.equal(next.act, 'It is past your guide. Tell whoever shared the plan before Sunday 10 January.')
    assert.ok(next.lines.includes('It starts from your own number. It does not mean that the plan is wrong.'))
    assert.equal(next.assumed, null)
  })

  it('fits, and a bigger jump later is named in the same place', () => {
    const next = ask(PLAN, { longest: '8' })
    assert.equal(next.act, 'It fits, if you are well.')
    assert.equal(next.ill, 'Ill, or something hurts? Then do not go by this page.')
    assert.equal(next.numbers, 'Plan: 8.0 km. Your guide: 8.8 km.')
    assert.match(nextWords(next), /8\.8 km\. Ill, or something hurts\?/)
    assert.equal(next.later, 'A bigger jump comes later: week 3, Sunday, 14.0 km. That is 56% more.')
    assert.equal(ask('Week 1: Sun 8 km\nWeek 2: Sun 8 km', { longest: '8' }).later, null)
  })

  it('never says only that it fits while anything in the plan does not', () => {
    for (const text of [PLAN, 'Week 1: 8 km, 5 km\nWeek 2: 12 km race', 'Week 1: Tue 9 km, Sun 9.5 km\nWeek 2: Sun 9 km', 'Week 1: Sun 8 km\nWeek 9: Sun 8 km, Tue 4 km', 'Week 1: Sun 40 km\nWeek 2: Sun 44 km\nWeek 3: Sun 46 km'])
      for (const longest of ['6', '7.5', '8', '11', '40']) {
        const { result } = buildCheck({ text, longest, when: '7' })
        const next = ask(text, { longest })
        const bad = result.runs.filter((run) => run.state !== 'within')
        if (next.state === 'fits' && bad.length) assert.ok(next.later || next.lines.length, `${longest}: ${text}`)
      }
  })

  it('names a run before it that is past the guide', () => {
    const next = ask('Week 1: Tue 7 km, Sun 7.2 km', { longest: '6' })
    assert.equal(next.numbers, 'Plan: 7.2 km. Your guide: 6.6 km.')
    assert.equal(next.lines[0], 'A run before it is past your guide too: week 1, Tuesday. Plan: 7.0 km. Your guide: 6.6 km.')
  })

  it('says that it took the first week when nothing tells which one it is', () => {
    const next = ask(PLAN, { longest: '6' })
    assert.equal(next.headline, 'Your next long run: week 1, Sunday.')
    assert.equal(next.act, 'It is past your guide. Tell whoever shared the plan before that Sunday.')
    assert.equal(next.assumed, 'The plan does not say when it starts, so this is its first week, week 1.')
    assert.match(ask(PLAN, { longest: '6' }, { started: '2026-06-01' }).assumed, /^By its dates this plan is over/)
  })

  it('gives no distance with nothing to compare with', () => {
    const next = ask(PLAN, { noRecent: true })
    assert.equal(next.state, 'none')
    assert.doesNotMatch(nextWords({ ...next, later: null }), /\d(?:\.\d)? km/)
    assert.match(next.later, /14\.0 km|16\.0 km/)
    assert.match(nextWords(next), /begin with a short, easy run/)
  })

  it('works in miles and past a marathon, and frightens nobody with lines that a link left out', () => {
    assert.equal(ask(PLAN.replaceAll('km', 'mi'), { longest: '6' }).numbers, 'Plan: 8.0 mi. Your guide: 6.6 mi.')
    const far = ask('Week 1: Sun 50 km', { longest: '45' })
    assert.equal(far.state, 'beyond')
    assert.equal(far.numbers, 'Plan: 50.0 km.')
    assert.doesNotMatch(nextWords(ask(PLAN, { longest: '8', left: 3 })), /checked/)
    assert.match(nextWords(ask('Week 1: Thu 6 x 400 m, Sun 8 km', { longest: '8' })), /A line before it in that week could not be checked, and it may be a run too\./)
    assert.doesNotMatch(nextWords(ask('Week 1: Sun 8 km\nWeek 2: Thu 6 x 400 m, Sun 8 km', { longest: '8' })), /checked/)
  })

  it('under way by its dates, the next week is found, and nothing is said before the weeks behind are answered', () => {
    assert.equal(weekUnderWay(DATED, TODAY), 3)
    assert.equal(weekUnderWay(DATED, '2026-12-27'), 2)
    for (const [text, today] of [[DATED, '2026-12-10'], [DATED, '2026-12-16'], [DATED, '2027-03-01'], [PLAN, TODAY]]) assert.equal(weekUnderWay(text, today), null)
    assert.equal(ask(DATED, { longest: '9' }, { started: '2026-12-14' }), null)
    assert.equal(underWay({}).next, null)
  })

  it('under way, the figure is the one of the weeks ahead, and the day gone by is not next', () => {
    const fits = underWay(DONE)
    assert.equal(fits.next.headline, 'Your next long run: Sunday 3 January.')
    assert.equal(fits.next.numbers, 'Plan: 10.0 km. Your guide: 9.9 km.')
    const less = underWay({ 1: { how: 'other', typed: '6' }, 2: { how: 'other', typed: '6' } }, { start: '6' })
    const run = less.rest.result.runs.find((one) => one.dist === 10)
    assert.equal(less.next.numbers, `Plan: 10.0 km. Your guide: ${run.fit.toFixed(1)} km.`)
    assert.ok(less.next.later)
  })

  it('counts only runs the runner told us about, on any day of the week', () => {
    const start = { started: '2027-01-04' }
    // Nobody said that Tuesday's 5 km was run.
    for (const today of ['2027-01-02', '2027-01-04', '2027-01-08', '2027-01-10']) {
      assert.equal(ask('Week 1: Tue 5 km, Sun 8 km\nWeek 2: Sun 9 km', { noRecent: true }, { ...start, today }).state, 'none', today)
      const next = ask('Week 1: Mon 11 km, Sun 12 km\nWeek 2: Sun 12 km', { longest: '10' }, { ...start, today })
      assert.equal(next.numbers, 'Plan: 12.0 km. Your guide: 11.0 km.', today)
      assert.equal(next.state, 'past')
    }
    // Under way: the Tuesday of this week was not reported.
    const check = buildCheck({ text: 'Week 1: Sun 10 km\nWeek 2: Tue 11 km, Sun 12 km\nWeek 3: Sun 12 km' })
    const rest = buildRest(check, { from: 2, past: { 1: { how: 'done' } }, feeling: 'fine', start: '10', startWhen: '7', startLast: '7', today: 11, date: '2027-01-15' })
    assert.equal(nextRun({ check, rest, from: 2, started: '2027-01-04', today: '2027-01-15' }).numbers, 'Plan: 12.0 km. Your guide: 11.0 km.')
  })

  it('names the long run of the next week once the one of this week is gone', () => {
    const next = ask('Week 1: Sat 16 km, Sun 5 km\nWeek 2: Tue 5 km, Sun 17 km', { longest: '16' }, { started: '2027-01-04', today: '2027-01-10' })
    assert.equal(next.headline, 'Your next long run: Sunday 17 January.')
  })

  it('asks how old the longest run is where the whole check had no need to', () => {
    const text = 'Week 1: Mon 11 km, Sun 12 km\nWeek 2: Sun 12 km'
    const next = ask(text, { longest: '10', when: null })
    assert.equal(next.state, 'ask')
    assert.equal(next.numbers, null)
    assert.equal(ask(text, { longest: '10', when: '30' }).state, 'none')
    assert.equal(ask(text, { longest: '10', when: '14' }).state, 'past')
  })

  it('names a race that cannot be judged beside a smaller jump, and says why a longer run of one’s own does not count', () => {
    const race = ask('Week 1: Sun 5 km\nWeek 2: Sun 6 km\nWeek 8: Sun 21.1 km race', { longest: '5' })
    assert.match(race.later, /We cannot judge the race, week 8, Sunday, 21\.1 km\./)
    const plan = Array.from({ length: 7 }, (_, i) => `Week ${i + 1}: Sun ${i === 6 ? 14 : 12} km`).join('\n')
    assert.equal(ask(plan, { longest: '18' }).later, 'A bigger jump comes later: week 7, Sunday, 14.0 km. That is 17% more. By then your 18.0 km is more than 30 days ago, and the longest run before it in the plan is 12.0 km.')
  })

  it('a distance that is hardly one run counts for nothing until the runner says that it was one', () => {
    for (const [longest, unit, km] of [['180', 'km', 180], ['60.1', 'km', 60.1], ['41', 'mi', 65.98]]) {
      const text = `Week 1: Sun 8 ${unit}\nWeek 2: Sun 9 ${unit}`
      const open = buildCheck({ text, longest, when: '7' })
      assert.equal(open.result, null)
      assert.equal(open.waitsFor, 'longest')
      assert.equal(open.asksOne, Number(longest))
      const sure = buildCheck({ text, longest, when: '7', oneRun: [km] })
      assert.equal(sure.asksOne, null)
      assert.ok(sure.result)
    }
    for (const [longest, unit] of [['60', 'km'], ['40', 'mi']]) assert.ok(buildCheck({ text: `Week 1: Sun 8 ${unit}`, longest, when: '7' }).result)
    const check = buildCheck({ text: DATED })
    const go = (more) => buildRest(check, { from: 3, past: { 1: { how: 'other', typed: '90' }, 2: { how: 'done' } }, feeling: 'fine', start: '80', startWhen: '7', startLast: '7', today: 19, date: TODAY, ...more })
    assert.equal(go().startOne, 80)
    assert.equal(go().asked[0].one, 90)
    assert.equal(go().startBad || go().asked[0].bad, false)
    assert.equal(go().waitsFor, 'weeks')
    assert.equal(go({ oneRun: [80] }).startOne, null)
    assert.notEqual(go({ oneRun: [80, 90] }).waitsFor, 'weeks')
    assert.equal(go({ startBy: 'file' }).startOne, null)
  })

  it('ill, or back from a break: no next run, and the page answers as for everybody', () => {
    for (const feeling of ['bad', 'well']) assert.equal(underWay(DONE, { feeling }).next, null)
    const back = underWay({ 1: { how: 'none' }, 2: { how: 'none' } }, { start: '0' })
    assert.equal(back.rest.state, 'back')
    assert.equal(back.next, null)
  })
  it('uses plain words that blame nobody', () => {
    for (const longest of ['6', '8']) assert.doesNotMatch(nextWords(ask(PLAN, { longest })), /[!—–]|coach|mistake|\bsafe\b/i)
  })
})
