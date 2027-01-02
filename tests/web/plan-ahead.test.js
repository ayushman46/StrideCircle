import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildAhead, missable, OUR_RULE } from '../../src/lib/planahead.js'
import { buildCheck as build } from '../../src/lib/plancheck.js'
import { heldDay, planNow } from '../../src/lib/planfill.js'
import { buildRest as buildAnswer } from '../../src/lib/planrest.js'
import { seeded } from '../engine/helpers.js'
import { FAR_RACE_PLAN as EXAMPLE_PLAN } from '../support/plans.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })
const buildRest = (check, answers) => buildAnswer(check, { startWhen: '7', ...answers })

// What the page says about a change further ahead. Every plan and runner is invented.
const DONE = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { how: 'done' }]))
const DAY_MS = 86_400_000
const iso = (ms) => new Date(ms).toISOString().slice(0, 10)
const english = (ms, options) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options })

/** The answer for a plan that went as written up to week `from`, as the page asks for it. */
function ahead(text, from, change, { started = null, today = '2027-01-02', feeling = 'fine', past = DONE, start = '11' } = {}) {
  const check = buildCheck({ text, longest: '11' })
  const given = { past, start, startBy: 'own', startUnit: check.unit, startDay: null }
  const now = planNow({ check, files: null, from, given, started, held: heldDay(check, today, null, from), today })
  const rest = buildRest(check, { from, feeling, ...given, weekday: now.weekday, today: now.today, date: today })
  return { check, rest, answer: buildAhead(check, rest, change, { started: now.calendar ? now.started : '' }) }
}
const runsOf = (text) => buildCheck({ text, longest: '11' }).rows.filter((row) => row.dist !== null).map(({ week, pos, dist, race }) => [week, pos, dist, race])

describe('a change further ahead, in words', () => {
  it('a race two weeks later: what is done twice, what gets shorter, and whose rule it is', () => {
    const { answer } = ahead(EXAMPLE_PLAN, 6, { kind: 'later', weeks: 2 })
    assert.equal(answer.headline, '2 more weeks before the race.')
    assert.deepEqual(answer.changes, [
      'Weeks 5 and 6 of your plan are done twice.',
      'Week 6, Sunday: 15.4 km in place of 16.0 km.',
      'Week 10, Sunday: 18.7 km in place of 20.0 km.',
    ])
    assert.deepEqual(answer.weeks.map((week) => week.title), ['Week 6', 'Week 7. Your plan’s week 5 again', 'Week 8. Your plan’s week 6 again', 'Week 9. Your plan’s week 7', 'Week 10. Your plan’s week 8', 'Week 11. Your plan’s week 9', 'Week 12. Your plan’s week 10'])
    assert.match(answer.rule, /our own simple choice, not a finding/)
    assert.ok(answer.copied.includes(answer.rule))
  })

  it('a race two weeks sooner: the page says that the plan no longer builds up to it', () => {
    const { answer } = ahead(EXAMPLE_PLAN, 6, { kind: 'earlier', weeks: 2 })
    assert.equal(answer.headline, 'With this change, the plan no longer builds up to the race.')
    assert.ok(answer.changes.includes('Week 7, left out: 6.0 km, 10.0 km, 17.0 km.'))
    assert.ok(answer.changes.includes('The longest training run ahead is then 15.4 km. Without this change it is 18.5 km.'))
    assert.ok(answer.notes.some((note) => note.far))
  })

  it('a change that does not fit gives no weeks and no distance', () => {
    const { answer } = ahead(EXAMPLE_PLAN, 6, { kind: 'earlier', weeks: 4 })
    assert.deepEqual([answer.fits, answer.weeks, answer.text, answer.canUse], [false, [], '', false])
    assert.doesNotMatch(JSON.stringify(answer), /\d ?km/)
  })

  it('two weeks away: the runs that fall out are named, and no distance is given for after them', () => {
    const { answer } = ahead(EXAMPLE_PLAN, 6, { kind: 'away', week: 7, weeks: 2 })
    assert.equal(answer.headline, 'No distances for the weeks after 2 weeks away.')
    assert.deepEqual(answer.weeks.map((week) => week.week), [6])
    assert.deepEqual([answer.text, answer.canUse], ['', false])
    assert.ok(answer.changes.includes('Week 8, left out: 6.0 km, 8.0 km, 20.0 km.'))
  })

  it('lines with no distance go along, and are named when their week is left out', () => {
    const { answer } = ahead(EXAMPLE_PLAN, 2, { kind: 'away', week: 2, weeks: 1 })
    assert.ok(answer.changes[0].includes('Thu 6 x 400 m'))
    assert.ok(answer.text.startsWith('An invented plan: 10 weeks to a half marathon\nWeek 1: Tue 5 km, Thu 6 km, Sun 12 km\nWeek 2: away\n'))
    assert.ok(answer.text.includes('Thu 40 min easy') && answer.isWhole)
  })

  it('is not there for a runner who is ill, hurt, just back from a break, or has not answered', () => {
    const change = { kind: 'later', weeks: 1 }
    const off = { ...DONE, 4: { how: 'none' }, 5: { how: 'none' } }
    for (const more of [{ feeling: 'bad' }, { feeling: 'well' }, { feeling: null }, { past: {} }, { past: off }]) {
      const { rest, answer } = ahead(EXAMPLE_PLAN, 6, change, more)
      assert.deepEqual([rest.given, missable(rest), answer], [undefined, [], null])
    }
  })

  it('a week away in a plan that names no days can be two weeks with no run: no distance after it', () => {
    const text = ['8, 12', '8, 13', '8, 14', '8, 15', '8, 16', '6, 10', '5, race 21.1'].map((line, i) => `Week ${i + 1}: ${line.split(', ').map((one) => `${one} km`).join(', ')}`).join('\n')
    const { answer } = ahead(text, 3, { kind: 'away', week: 4, weeks: 1 })
    assert.deepEqual([answer.back, answer.text, answer.weeks.map((week) => week.week)], [true, '', [3]])
    assert.ok(answer.lines.some((line) => line.startsWith('We do not know the day of every run')))
    assert.equal(ahead(text, 3, { kind: 'later', weeks: 1 }).answer.back, false)
  })

  it('the first week back is easy: its hard sessions are left for later, and its runs go up one step at most', () => {
    const text = ['Tue 5 km, Sun 10 km', 'Tue 5 km, Sun 10 km', 'Tue 5 km, Sun 11 km', 'Tue 8 km tempo, Thu 6 x 400 m, Fri 11.5 km, Sun 12 km', 'Tue 5 km, Sun 12 km', 'Sun race 21.1 km'].map((line, i) => `Week ${i + 1}: ${line}`).join('\n')
    const { answer } = ahead(text, 2, { kind: 'away', week: 3, weeks: 1 }, { start: '10' })
    const back = answer.weeks.find((week) => week.week === 4)
    assert.deepEqual(back.runs.map((run) => run.text), ['Tuesday: a hard session in your plan. Leave it for later.', 'Friday: 11.0 km, not 11.5 km', 'Sunday: 11.0 km, not 12.0 km'])
    assert.deepEqual(back.other, ['Not checked: Thu 6 x 400 m. A hard session. Leave it for later.'])
  })

  it('the race day is right over a year end, a leap day and a change of clocks', () => {
    for (const [started, from, today, weeks, day] of [
      ['2026-11-02', 6, '2026-12-08', 2, 'Sunday 24 January 2027'],
      ['2026-10-26', 6, '2026-12-01', -1, 'Sunday 27 December 2026'],
      ['2027-12-27', 6, '2028-02-01', 1, 'Sunday 12 March 2028'],
      ['2027-12-20', 6, '2028-01-25', 1, 'Sunday 5 March 2028'],
      ['2028-02-28', 2, '2028-03-07', 4, 'Sunday 4 June 2028'],
    ]) {
      const { answer } = ahead(EXAMPLE_PLAN, from, { kind: weeks > 0 ? 'later' : 'earlier', weeks: Math.abs(weeks) }, { started, today })
      const expected = Date.parse(started) + (9 + weeks) * 7 * DAY_MS + 6 * DAY_MS
      assert.ok(answer.lines.some((line) => line.replace(',', '').includes(`The race is then on ${english(expected, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(',', '')}`)), `${day}: ${answer.lines.join(' ')}`)
      assert.equal(english(expected, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(',', ''), day)
    }
  })

  it('hundreds of plans, with and without dates: the new text reads back as it was shown, with nothing past the guide', () => {
    const random = seeded(90)
    const pick = (most) => Math.floor(random() * most)
    const seen = { dated: 0, plain: 0 }
    for (let i = 0; i < 300; i++) {
      const unit = random() < 0.3 ? 'mi' : 'km'
      const last = 4 + pick(12)
      const from = 2 + pick(last - 2)
      const dated = random() < 0.5
      // Around New Year and around a leap day.
      const begin = Date.parse(random() < 0.5 ? '2026-11-20' : '2027-12-28') + pick(50) * DAY_MS
      const days = [0, 2 + pick(2), 6].filter((_, at) => at !== 1 || random() < 0.7)
      let top = 11
      const lines = []
      const runs = []
      for (let week = 1; week <= last; week++) {
        top *= 1 + random() * 0.1
        const dist = days.map((day) => Math.round(top * (day === 6 ? (week % 4 ? 1 : 0.7) : 0.5) * 10) / 10)
        const race = week === last
        days.forEach((day, at) => runs.push([(week - 1) * 7 + day, dist[at]]))
        if (dated) lines.push(...days.map((day, at) => `${english(begin + ((week - 1) * 7 + day) * DAY_MS, { day: 'numeric', month: 'short', year: 'numeric' }).replace('Sept', 'Sep')}: ${race && day === 6 ? 'race ' : ''}${dist[at]} ${unit}`))
        else lines.push(`Week ${week}: ${days.map((day, at) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][day]} ${race && day === 6 ? 'race ' : ''}${dist[at]} ${unit}`).join(', ')}`)
      }
      const change = [{ kind: 'away', week: from + pick(2), weeks: 1 }, { kind: 'later', weeks: 1 + pick(4) }, { kind: 'earlier', weeks: 1 + pick(4) }][pick(3)]
      const today = iso(begin + ((from - 1) * 7 - 1) * DAY_MS)
      const text = lines.join('\n')
      const { answer, rest } = ahead(text, from, change, { today })
      const told = `${i} ${JSON.stringify(change)} from ${from}\n${text}\n---\n${answer?.text}`
      assert.ok(rest.given, told)
      if (!answer.fits || answer.back) continue
      assert.ok(answer.canUse, told)
      seen[dated ? 'dated' : 'plain']++
      // The same runs, in the same weeks, and the weeks behind as they were.
      const read = runsOf(answer.text)
      assert.deepEqual(read.filter(([week]) => week < from), runsOf(text).filter(([week]) => week < from), told)
      assert.equal(read.filter(([week]) => week >= from).length, answer.weeks.flatMap((week) => week.runs).length, told)
      assert.equal(read.at(-1)[3], true, told)
      // Asked again with the new plan in the box, no run has to change.
      const again = ahead(answer.text, from, change, { today })
      assert.deepEqual(again.rest.result.fit.changes, [], told)
      if (!dated) continue
      // Each date is the day of the old run, moved by whole weeks.
      const moved = { away: 0, later: change.weeks, earlier: -change.weeks }[change.kind]
      const end = begin + ((last - 1 + moved) * 7 + 6) * DAY_MS
      assert.ok(answer.text.split('\n').at(-1).replaceAll(',', '').startsWith(english(end, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replaceAll(',', '')), told)
    }
    assert.ok(seen.dated > 50 && seen.plain > 50, JSON.stringify(seen))
  })

  it('no word promises anything', () => {
    for (const change of [{ kind: 'away', week: 7, weeks: 1 }, { kind: 'away', week: 7, weeks: 3 }, { kind: 'later', weeks: 4 }, { kind: 'earlier', weeks: 1 }, { kind: 'earlier', weeks: 4 }]) {
      const { answer } = ahead(EXAMPLE_PLAN, 6, change)
      assert.doesNotMatch(JSON.stringify(answer), /\bsafe|prevent|guarantee|\boptimal|!|—/i)
      if (answer.fits) assert.ok(answer.copied.includes(OUR_RULE[change.kind]))
    }
  })
})

describe('a new order that begins with a week with no run', () => {
  const TEXT = 'Week 1: 5 km, 11 km\nWeek 2: rest\nWeek 3: 5 km, 12 km\nWeek 4: 5 km, 13 km\nWeek 5: 6 km, 13 km\nWeek 6: 6 km, 14 km\nWeek 7: 5 km, race 10 km'
  // Week 3 was run and week 4 was not. The plan names no days, so the page asked for the last run: 26 December, nine days before week 5.
  const check = buildCheck({ text: TEXT, longest: '11', when: '7' })
  const rest = buildRest(check, { from: 5, past: { 1: { how: 'done' }, 2: { how: 'none' }, 3: { how: 'done' }, 4: { how: 'none' } }, feeling: 'fine', start: '11', startWhen: '7', today: 28, date: '2027-01-04', lastRun: '2026-12-26' })

  it('gives no distance two weeks or more after the last run, whatever was said about the next week of the plan as it is', () => {
    assert.ok(rest.given.isGap && rest.given.until)
    for (const kind of ['later', 'earlier']) {
      for (const weeks of [1, 2, 3, 4]) {
        const answer = buildAhead(check, rest, { kind, weeks }, { started: '2026-12-07' })
        if (!answer.fits || answer.back) continue
        const next = Math.min(...answer.weeks.filter((week) => week.runs.length).map((week) => week.week))
        assert.equal(next, 5, `${kind} ${weeks}: ${answer.weeks.map((week) => week.title)}`)
      }
    }
  })
})
