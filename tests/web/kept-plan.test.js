import assert from 'node:assert/strict'
import { after, before, describe, it, mock } from 'node:test'
import { hasKept } from '../../src/lib/keptkey.js'
import { markRoom } from '../../src/lib/keptroom.js'
import { ageOf, canFinish, canStart, changesDone, endedOn, firstLines, keptCheck, longestKnown, lookAt, namedChanges, openedAt, plannedLine, startsLine, weekAnswer, weekNow, weekTitle, withChanges, withPast, withStart, withWeek } from '../../src/lib/keptplan.js'
import { keys } from '../../src/lib/keys.js'
import { dayNumber, dayProblem, filesNotice, fillFromRuns, isoOf } from '../../src/lib/planfill.js'
import { keep, keepOpen, isForNext, keptSince, openNext, readKept, readOpen } from '../../src/lib/plankeep.js'
import { NOT_NOW } from '../../src/lib/planrest.js'
import { answered, openSite } from './draw-page.js'

// The card of a kept plan on the front page. Every plan and runner is invented.
const store = new Map()
const MONDAY = '2026-11-30'
const LONG = [10, 11, 12, 13, 14, 15, 16, 17, 12, 21]
const plan = (long = LONG, line = (week, km) => `Week ${week}: Tue 5 km, Sun ${km} km`) => long.map((km, i) => line(i + 1, km)).join('\n')
const EMPTY = { unit: null, dateOrder: null, beside: null, m: null, longest: '10', longestUnit: 'km', longestEarly: false, noRecent: false, edits: {}, start: '10', startBy: 'own', startRuns: null, startUnit: 'km', startDay: null, started: MONDAY, held: null, from: null, past: {}, told: {} }
const done = { how: 'done', typed: '' }
const asPlanned = (weeks) => Object.fromEntries(Array.from({ length: weeks }, (_, i) => [i + 1, { ...done, unit: 'km', day: null }]))
const kept = (more = {}) => ({ ...EMPTY, text: plan(), ...more })
const day = (number, from = MONDAY) => isoOf(dayNumber(from) + number)
const now = (of, today, since = null) => weekNow(of, keptCheck(of), { today, since })
/** The answer once every open week has `how` and the runner is `feeling`. */
function answerOf(of, today, { how = done, feeling = 'fine', since = null } = {}) {
  const check = keptCheck(of)
  const { next } = weekNow(of, check, { today, since })
  let at = withWeek(of, next)
  for (const item of lookAt(at, check, { today }).rest.asked) if (item.open) at = withPast(at, check, lookAt(at, check, { today }), item.week, how)
  const look = lookAt(at, check, { today, feeling })
  return { at, check, next, look, answer: weekAnswer(look.rest, check, next) }
}

before(() => {
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) }
})
after(() => { delete globalThis.localStorage; mock.timers.reset() })

describe('which week the card is about', () => {
  it('asks how long before the plan the longest run was, when the answer changes with it, and not again once it is said', () => {
    const old = kept({ text: plan([5, 5, 15, 5, 5]), start: '15', from: 2, past: asPlanned(1) })
    const look = (of) => lookAt(of, keptCheck(of), { today: day(7), feeling: 'fine' })
    assert.deepEqual([look(old).rest.asksWhen, look(old).rest.waitsFor, look(old).rest.state], [true, 'when', null])
    assert.equal(look({ ...old, startWhen: '7' }).rest.result.flags.length, 0)
    assert.deepEqual(look({ ...old, startWhen: '21' }).rest.result.flags.map((run) => run.week), [3])
    const said = { ...old, startWhen: '7' }
    assert.equal(withStart(said, keptCheck(said), look(said), '14').startWhen, null, 'another distance is another run')
  })

  it('goes by the day the plan started, up to one past the last', () => {
    const at = (number, more) => now(kept(more), day(number))
    assert.deepEqual(at(3), { next: null, sure: true, starts: null }, 'the first week has nothing behind it')
    assert.equal(at(7).next, 2)
    assert.equal(at(35, { from: 5 }).next, 6)
    assert.equal(at(34, { from: 5 }).next, 5)
    assert.equal(at(34, { from: 6 }).next, 6, 'said on the last day of week 5')
    assert.equal(at(69, { from: 10 }).next, 10)
    assert.equal(at(70, { from: 10 }).next, 11)
    assert.equal(at(400, { from: 3 }).next, 11)
    assert.deepEqual(now(kept({ started: null, held: null, text: plan(LONG, (week, km) => `${14 + week} January 2027: ${km} km`) }), '2027-01-02').starts, '2027-01-15')
    assert.equal(startsLine('2027-01-15'), 'By its dates, your plan starts on Friday 15 January.')
  })

  it('without that day it counts from when the runner said which week comes next, and is not sure', () => {
    const at = (number, from = 5) => now(kept({ started: null, from }), day(number), MONDAY)
    assert.deepEqual([0, 2, 3, 6, 7, 13, 14, 21].map((number) => at(number).next), [5, 5, 6, 6, 6, 6, 7, 8])
    assert.deepEqual([at(2).sure, at(3).sure], [true, false])
    assert.equal(at(300).next, 11)
    assert.equal(at(300, 11).next, 11)
    assert.deepEqual(now(kept({ started: null, from: 5 }), day(9)), { next: 6, sure: false, starts: null }, 'kept before that day was kept')
    assert.equal(at(300, null).next, null, 'nobody said that it has started')
    assert.equal(at(-4).next, 5, 'a clock that was put back')
  })

  it('a plan kept before week 1: with the day it goes by the calendar after 1, 2 and 6 weeks, and without it nobody can tell', () => {
    const starts = '2027-01-11'
    const at = (weeks, started) => now(kept({ started }), day(7 * weeks, '2027-01-02'), '2027-01-02')
    assert.deepEqual(at(0, starts), { next: null, sure: true, starts })
    assert.deepEqual(at(1, starts), { next: null, sure: true, starts })
    assert.deepEqual(at(2, starts), { next: null, sure: true, starts: null }, 'week 1 has begun and is not over')
    assert.deepEqual([now(kept({ started: starts }), '2027-01-17').next, now(kept({ started: starts }), '2027-01-18').next, at(6, starts).next], [null, 2, 5])
    assert.deepEqual([1, 2, 6].map((weeks) => at(weeks, null).next), [null, null, null])
    const late = lookAt(withWeek(kept({ started: starts }), 5), keptCheck(kept()), { today: day(42, '2027-01-02') })
    assert.deepEqual(late.rest.asked.filter((item) => item.open).map((item) => item.week), [1, 2, 3, 4], 'each week is asked about')
    assert.equal(startsLine(starts, false), 'Your plan starts on Monday 11 January.')
  })

  it('a date with no year is the one still to come, and stays once the plan is kept', () => {
    const text = plan(LONG, (week, km) => `${week === 1 ? '11 January' : week === 2 ? '18 January' : week === 3 ? '25 January' : `${week * 7 - 27} February`}: ${km} km`).split('\n').slice(0, 6).join('\n')
    const of = kept({ text, started: null, held: null })
    assert.equal(now(of, '2027-01-02').starts, '2027-01-11')
    const { held } = lookAt(of, keptCheck(of), { today: '2027-01-02' })
    assert.equal(now({ ...of, held }, '2027-01-26').next, 3)
    assert.equal(now({ ...of, held }, '2027-06-26').next, 7, 'over, and not next year’s')
  })

  it('a start day in words is the same day, and an older record of the plan’s day still holds', () => {
    const of = kept({ text: `Starts Mon 4 Jan\n${plan()}`, started: null, held: null })
    assert.deepEqual([now(of, '2027-01-02').starts, now(of, '2027-01-12').next], ['2027-01-04', 2])
    const wrong = kept({ text: `Starts Tue 4 Jan\n${plan()}`, started: null, held: null })
    assert.deepEqual(now(wrong, '2027-01-02'), { next: null, sure: false, starts: null }, 'another weekday than that day has: nobody knows')
    const old = kept({ text: plan(LONG.slice(0, 6), (week, km) => `${week * 7 - 6 < 32 ? `${week * 7 - 6} January` : `${week * 7 - 37} February`}: ${km} km`), started: null, from: 3, past: asPlanned(2) })
    const check = keptCheck(old)
    const says = JSON.stringify([...['week', 'y', 'm', 'd', 'is'].map((name) => check.read.starts[name]), 1])
    assert.equal(lookAt({ ...old, held: { says, day: '2026-12-28' } }, check, { today: '2027-01-20' }).now.started, '2026-12-28')
  })

  it('a week that is not over by the runner’s word stays for that day, with a start day too', () => {
    const of = kept({ from: 5, still: day(35) })
    assert.deepEqual([now(of, day(35)), now(of, day(36)).next], [{ next: 5, sure: true, starts: null }, 6])
    assert.equal(now(kept({ still: day(7) }), day(7)).next, null)
  })

  it('Plan check opens on the week that is next, and leaves the plan alone where no day says so', () => {
    const of = kept({ from: 3, past: asPlanned(2), lastRun: 'unsure' })
    const opened = openedAt(of, { today: day(42), since: day(14) })
    assert.deepEqual([opened.from, Object.keys(opened.past), opened.lastRun], [7, ['1', '2'], undefined])
    assert.equal(openedAt(of, { today: day(15), since: day(14) }), of)
    for (const other of [{ started: null }, { started: null, from: null }, { from: null, started: day(50) }]) assert.equal(openedAt({ ...of, ...other }, { today: day(42), since: day(14) }).from, other.from === null ? null : 3)
  })

  it('a start day that cannot be right is said, and files with runs in weeks that are said to be ahead give no answer', () => {
    const check = keptCheck(kept())
    const problem = (started, from = null, today = '2027-01-02') => dayProblem(check, { started, from, today })
    assert.deepEqual([problem('2027-01-11'), problem('2026-12-07'), problem('2026-12-07', 3)], [null, null, null])
    assert.equal(problem(''), 'Choose the day, with its year.')
    assert.match(problem('2030-01-11'), /more than two years away/)
    assert.equal(problem('2026-01-12'), 'By that day your plan ended on 22 March 2026. Check the year.')
    assert.match(problem('2027-01-11', 3), /still to come/)
    assert.match(problem('2026-12-28', 4), /cannot be behind you/)
    const run = (number) => ({ startAt: `${day(number)}T08:00:00Z`, utcOffsetMin: 0, distanceM: 9000 })
    const notice = (days, from, today = 45) => {
      const found = fillFromRuns({ runs: days.map(run), check, from, started: MONDAY, today: day(today) })
      return filesNotice({ found, check, from, started: MONDAY, today: day(today) })
    }
    assert.deepEqual([notice([1, 8, 15, 22, 29, 36, 43], 3).week, notice([1, 8, 43], 7), notice([1, 8], 3)], [7, null, null])
    assert.match(notice([1, 8, 15, 22, 29, 36, 43], 3).text, /^Your files have runs from weeks 3 to 6, and you chose week 3 as the next one\. So we give no answer yet\./)
    assert.equal(notice([1, 66], 3, 80).label, 'The plan is over')
  })

  it('names the week and its longest run', () => {
    const check = keptCheck(kept())
    assert.deepEqual([weekTitle(check, 6), plannedLine(check, 6), weekTitle(check, 11)], ['Week 6 of 10', 'Planned longest run: 15.0 km.', 'Your plan is over'])
    assert.equal(weekTitle(keptCheck(kept({ text: 'Week 4: 10 km\nWeek 5: 11 km' })), 5), 'Week 5')
    assert.equal(canStart(keptCheck(kept({ text: 'Week 1: 5, 8\nWeek 2: 5, 9' }))), false, 'no unit: that question comes first')
  })

  it('asks every week that passed, and takes none as done', () => {
    const of = kept({ from: 5, past: asPlanned(4) })
    const at = withWeek(of, now(of, day(49)).next)
    const { rest } = lookAt(at, keptCheck(of), { today: day(49), feeling: 'fine' })
    assert.deepEqual(rest.asked.filter((item) => item.open).map((item) => item.week), [5, 6, 7])
    assert.equal(weekAnswer(rest, keptCheck(of), 8), null)
    assert.equal(withWeek(of, 5), of)
  })
})

describe('the one answer', () => {
  it('asks for the longest run before the plan while it can still count', () => {
    const of = kept({ start: '', startBy: null, startUnit: null })
    const check = keptCheck(of)
    const at = withWeek(of, now(of, day(7)).next)
    const look = lookAt(at, check, { today: day(7), feeling: 'fine' })
    assert.deepEqual([at.from, look.rest.asksStart, look.rest.waitsFor, canFinish(look.now, check, 2), canFinish(look.now, check, 3)], [2, true, 'weeks', true, false])
    const given = withStart(at, check, look, '10')
    assert.deepEqual([given.start, given.startBy, given.startUnit], ['10', 'own', 'km'])
  })

  const ordinary = (more, options) => answerOf(kept({ from: 5, past: asPlanned(4), ...more }), day(35), options)
  it('the week stays as planned, or the run that changes', () => {
    const same = ordinary()
    assert.equal(same.answer.headline, 'Week 6 stays as planned.')
    assert.deepEqual([same.answer.runs, same.look.rest.changed], [[], ''])
    const shorter = ordinary({}, { how: { how: 'other', typed: '9' } })
    assert.equal(shorter.answer.headline, 'Week 6, Sunday: 14.3 km, not 15.0 km.')
    assert.ok(shorter.answer.lines.some((line) => line.startsWith('Do not add the runs you missed')))
    const used = withChanges(shorter.at, shorter.look)
    const named = namedChanges(shorter.check, keptCheck(used))
    assert.equal(named[0], 'Week 6, Sunday: 14.3 km, not 15.0 km')
    assert.equal(named.length, shorter.look.rest.result.fit.changes.length, 'each run that changes, by name')
    assert.equal(changesDone(named.slice(0, 1)), 'Done. Your plan now says week 6, Sunday: 14.3 km, not 15.0 km.')
    const again = lookAt(used, keptCheck(used), { today: day(35), feeling: 'fine' })
    assert.equal(weekAnswer(again.rest, keptCheck(used), 6).headline, 'Week 6 stays as planned.')
    assert.equal(plannedLine(keptCheck(used), 6), 'Planned longest run: 14.3 km.')
  })

  it('ill or in pain, just well again, or after a break: no distance', () => {
    const bad = ordinary({}, { feeling: 'bad' }).answer
    assert.deepEqual([bad.headline, bad.lines, bad.distances], [NOT_NOW.headline, NOT_NOW.lines, false])
    const well = ordinary({}, { feeling: 'well' })
    assert.equal(well.answer.headline, 'Start with a short, easy week.')
    const back = answerOf(kept({ from: 5, past: asPlanned(4) }), day(42), { how: { how: 'none', typed: '' } })
    assert.equal(back.answer.headline, 'Start again with a short, easy run.')
    for (const { answer, look } of [{ answer: bad, look: ordinary({}, { feeling: 'bad' }).look }, well, back]) {
      assert.doesNotMatch(JSON.stringify(answer), /\d ?(?:km|mi)\b/)
      assert.ok(!look.rest.changed)
    }
  })

  it('a race past the guide, a hard session after a week off, and a line we could not read are not called planned', () => {
    const race = answerOf(kept({ from: 9, past: asPlanned(8), text: `${plan(LONG.slice(0, 9))}\nWeek 10: Sun 30 km race` }), day(63)).answer
    assert.equal(race.headline, 'Look at week 10 before you run it.')
    assert.ok(race.lines.includes('The weeks before it do not build up to the race.'))
    const text = plan().replace('Week 6: Tue 5 km', 'Week 6: Tue 5 km tempo').replace('Week 6: Tue 5 km tempo, Sun 15 km', 'Week 6: Tue 5 km tempo, Thu 5 km, Sun 12 km')
    const hard = ordinary({ text }, { how: { how: 'none', typed: '' } }).answer
    assert.equal(hard.headline, 'Week 6 stays as planned, but for its hard sessions.')
    assert.deepEqual(hard.runs, ['Week 6, Tuesday: a hard session in your plan. Leave it for later.'])
    const unread = ordinary({ text: plan().replace('Week 6: Tue 5 km', 'Week 6: Tue easy run 40 min') }).answer
    assert.equal(unread.headline, 'No run in week 6 that we could read is too far.')
  })
})

describe('a plan that has not begun', () => {
  const PAST = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km'
  const lines = (more) => firstLines(keptCheck(kept({ text: PAST, ...more })), 1).join(' ')
  it('says what the first check says of week 1', () => {
    assert.equal(lines({ longest: '8', when: '7' }), 'Week 1, Sunday: 8.8 km, not 12.0 km. The longest run we count is 8.0 km, from before the plan.')
    assert.equal(lines({ longest: '12', when: '7' }), 'Week 1. Planned longest run: 12.0 km.')
  })
  it('names no distance where there is nothing to compare with, or not yet', () => {
    for (const more of [{ longest: '', noRecent: true }, { longest: '' }]) assert.doesNotMatch(lines(more), /\d\s?km/)
  })
})

describe('the end of a plan', () => {
  const end = (more, options = {}, number = 70) => {
    const of = kept({ from: 10, past: asPlanned(9), ...more })
    const result = answerOf(of, day(number), options)
    const said = { from: of.from, since: options.since ?? null }
    return { ...result, known: longestKnown(result.look, result.check, ageOf(result.look.now, result.check, said, day(number))) }
  }
  it('knows the longest run of the past 30 days by the answers, or says nothing', () => {
    assert.equal(end().known, 21)
    assert.equal(end({}, { how: { how: 'none', typed: '' } }).known, 17)
    assert.equal(end({ past: { ...asPlanned(8), 9: { how: 'none', typed: '', unit: 'km', day: null } } }, { how: { how: 'none', typed: '' } }).known, null, 'two weeks with no run')
    assert.equal(end({}, {}, 130).known, null, 'long ago')
    assert.equal(end({ started: null }).known, null, 'no day to count from')
    assert.equal(end({ started: null }, { since: day(63) }).known, 21)
    assert.equal(end({ started: null }, { since: day(3) }).known, null)
    assert.equal(endedOn({ from: 10, since: day(3) }, 11, day(70)), day(10), 'the day it was over, and not the day somebody looked')
  })

  it('gives it to the next check, without the plan that is over', () => {
    store.clear()
    keep(kept({ from: 11 }))
    openNext('21', 'km', null)
    assert.deepEqual([isForNext(null), isForNext('somebody'), readKept().from], [true, false, 11], 'the plan that is over stays')
    assert.deepEqual([readOpen(null).text, readOpen(null).longest, readOpen(null).longestUnit, readOpen('somebody')], ['', '21', 'km', null])
    keepOpen(null, null)
  })
})

describe('what is kept', () => {
  it('is found by the front page under the same name, and damaged data is nothing', () => {
    store.clear()
    assert.equal(hasKept(), false)
    keep(kept())
    assert.equal(hasKept(), true)
    for (const bad of ['{', '[]', 'null', '{"v":2,"text":"x"}']) { store.set('stride-plan', bad); assert.deepEqual([hasKept(), readKept(), keptSince()], [false, null, null]) }
    const local = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked') }, configurable: true })
    try { assert.deepEqual([hasKept(), readKept(), keptSince(), keep(kept())], [false, null, null, false]) } finally { Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true, writable: true }) }
  })

  it('holds the day on which the next week was said, and no feeling', () => {
    store.clear()
    mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 2, 12) })
    keep(kept({ from: 5 }))
    mock.timers.setTime(new Date(2027, 0, 9, 12).getTime())
    keep(kept({ from: 5, lastRun: 'unsure' }))
    assert.equal(keptSince(), '2027-01-02', 'the week is the same')
    keep(kept({ from: 6 }))
    assert.equal(keptSince(), '2027-01-09')
    assert.doesNotMatch(store.get('stride-plan'), /feeling|fine|bad/)
    store.set('stride-plan', JSON.stringify({ v: 1, ...kept(), since: 'soon' }))
    assert.equal(keptSince(), null)
    mock.timers.reset()
  })
})

/** Numbers that are the same in every run. */
function dice(seed) {
  let state = seed
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32 }
  return { next, int: (from, to) => from + Math.floor(next() * (to - from + 1)), pick: (list) => list[Math.floor(next() * list.length)] }
}
const textOf = (html) => html.replace(/<[^>]+>/g, '').replaceAll('&#x27;', '’').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim()

describe('one runner, one answer: the card and Plan check', () => {
  let site
  // Plan check asks how the runner is with a tap. Here it starts with the answer, and the rest of the page is as it is.
  const START = 'const [feeling, setFeeling] = useState(null)'
  const feels = { name: 'feels', enforce: 'pre', transform: (code, id) => {
    if (!id.endsWith('/pages/PlanCheck.jsx')) return null
    assert.ok(code.includes(START), 'Plan check begins without an answer to "How are you now?"')
    return code.replace(START, 'const [feeling, setFeeling] = useState(globalThis.feelingNow)')
  } }
  before(async () => { site = await openSite('Europe/Madrid', [feels]) })
  after(async () => { await site.close(); delete globalThis.feelingNow; mock.timers.reset() })
  const nobody = () => answered([[keys.me, { user: null, demoAvailable: true }], [keys.stop, { stop: null }]])

  it('say the same of 400 invented plans, whatever was run', async () => {
    const seen = {}
    for (let seed = 1; seed <= 400; seed++) {
      const { next, int, pick } = dice(seed)
      const unit = pick(['km', 'km', 'mi'])
      const weeks = int(4, 12)
      const style = pick(['days', 'days', 'plain', 'dated'])
      let long = int(6, 14)
      const begins = MONDAY
      const lines = Array.from({ length: weeks }, (_, i) => {
        long = Math.max(4, long + pick([1, 1, 2, 3, -3]))
        const race = i === weeks - 1 && next() < 0.5 ? ' race' : ''
        const head = style === 'dated' ? `Week ${i + 1}, ${isoOf(dayNumber(begins) + i * 7)}` : `Week ${i + 1}`
        return style === 'plain' ? `${head}: 5 ${unit}, ${long} ${unit}${race}` : `${head}: Tue 5 ${unit}${next() < 0.2 ? ' tempo' : ''}, ${next() < 0.1 ? 'Thu easy run 40 min, ' : ''}Sun ${long} ${unit}${race}`
      })
      const from = int(2, weeks - 1)
      const passed = int(0, 3)
      const knows = style === 'dated' || next() < 0.6
      const today = isoOf(dayNumber(begins) + (from - 1 + passed) * 7 + int(0, 6))
      mock.timers.enable({ apis: ['Date'], now: new Date(`${today}T11:00:00Z`) })
      const answer = () => pick([done, done, { how: 'other', typed: String(int(3, 20)) }, { how: 'none', typed: '' }])
      // What was said of each week, by this version or by none: some of it a shorter run, or no distance at all.
      const told = Object.fromEntries(Array.from({ length: weeks }, (_, i) => [i + 1, { dist: pick([99, 99, 99, int(4, 12), null]), unit, on: isoOf(dayNumber(today) - 7), next: false }]))
      store.clear()
      keep(kept({ text: lines.join('\n'), started: style === 'dated' ? null : knows ? begins : null, start: String(int(0, 14)), startUnit: unit, longest: '', longestUnit: null, from, past: Object.fromEntries(Array.from({ length: from - 1 }, (_, i) => [i + 1, { ...answer(), unit }])), ...(seed % 5 && { told }) }), isoOf(dayNumber(today) - passed * 7))

      // What the card does with its taps.
      let at = readKept()
      const check = keptCheck(at)
      const week = weekNow(at, check, { today, since: keptSince() }).next
      if (knows) assert.equal(week, Math.min(weeks + 1, from + passed), `seed ${seed}`)
      if (week > weeks) { mock.timers.reset(); continue }
      at = withWeek(at, week)
      for (const item of lookAt(at, check, { today }).rest.asked) if (item.open) at = withPast(at, check, lookAt(at, check, { today }), item.week, answer())
      if (lookAt(at, check, { today }).rest.asksLast) at = { ...at, lastRun: pick(['unsure', isoOf(dayNumber(today) - int(8, 20))]) }
      keep(at)
      const feeling = pick(['fine', 'fine', 'fine', 'well', 'bad'])
      let look = lookAt(at, check, { today, feeling })
      seen.choice = (seen.choice ?? 0) + look.rest.asked.filter(({ planned, choice }) => choice < planned).length
      let said = weekAnswer(look.rest, check, week)

      for (const turn of ['answer', 'changed']) {
        globalThis.feelingNow = feeling
        const html = await site.draw('pages/PlanCheck.jsx', nobody())
        const part = html.slice(html.indexOf('plan-rest-first'), html.indexOf('plan-entry'))
        const answerPart = part.slice(part.indexOf('class="rest-answer"'))
        const headline = /<h3[^>]*>(.*?)<\/h3>/s.exec(answerPart)
        const where = `seed ${seed}, ${turn}`
        assert.equal(headline ? textOf(headline[1]) : null, look.rest.headline, where)
        assert.match(part, new RegExp(`<option value="${week}" selected="">`), where)
        seen[look.rest.state] = (seen[look.rest.state] ?? 0) + 1
        if (!said) { assert.equal(look.rest.state, null, where); break }
        // Every distance the card names for a run stands in the same words on Plan check.
        const listed = [...answerPart.matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((found) => textOf(found[1]))
        const ours = listed.filter((line) => new RegExp(`^Week ${week}\\b`).test(line))
        for (const line of said.runs) assert.ok(ours.includes(line), `${where}: ${line}`)
        const shorter = ours.filter((line) => /, not \d/.test(line))
        if (shorter.length === 1) assert.equal(said.headline, `${shorter[0]}.`, where)
        else if (shorter.length) for (const line of shorter) assert.ok(said.runs.includes(line), `${where}: ${line}`)
        else assert.doesNotMatch(said.headline, /, not \d/, where)
        if (said.headline === `Week ${week} stays as planned.`) assert.ok(ours.length && ours.every((line) => line.endsWith(', as planned')), `${where}: ${ours}`)
        if (!said.distances) assert.doesNotMatch(JSON.stringify(said), /\d ?(?:km|mi)\b/, where)
        assert.equal(answerPart.includes('Use these changes in my plan'), Boolean(look.rest.changed), where)
        if (!look.rest.changed) break
        // And once the changes are in the plan.
        at = withChanges(at, look)
        keep(at)
        const after = keptCheck(at)
        look = lookAt(at, after, { today, feeling })
        said = weekAnswer(look.rest, after, week)
      }
      mock.timers.reset()
    }
    for (const state of ['same', 'changed', 'notes', 'back', 'bad', 'choice']) assert.ok(seen[state] > 10, `${state}: ${seen[state]}`)
  })

  it('the card itself: the week, its question, and nothing for broken data or a runner who was stopped', async () => {
    mock.timers.enable({ apis: ['Date'], now: new Date(`${day(35)}T11:00:00Z`) })
    const draw = async (me = { user: null, demoAvailable: true }, stop = null) => site.draw('components/KeptPlan.jsx', answered([[keys.me, me], [keys.stop, { stop }]]))
    store.clear()
    keep(kept({ from: 5, past: asPlanned(4), told: { 5: { dist: 14, unit: 'km', on: day(28), next: true } } }))
    const html = await draw()
    assert.match(html, /<h2[^>]*>Week 6 of 10<\/h2>/)
    assert.match(textOf(html), /Planned longest run: 15\.0 km\. ?How did week 5 go\?/)
    assert.doesNotMatch(html, /How are you now|week 4|streak|badge|score/i)
    assert.equal(await draw({ user: { id: 'u' } }, { headline: 'Stop running', checkInIds: [] }), '')
    assert.equal(await draw({ user: { id: 'u' } }), '<div></div>', 'nothing before Today has answered')
    store.set('stride-plan', '{"v":1,"text":5}')
    assert.equal(await draw(), '')
    mock.timers.reset()
  })
})

describe('the room for the card', () => {
  it('goes by what the card will say today, and is none without a plan', () => {
    const names = new Set()
    const html = { classList: { [Symbol.iterator]: () => names.values(), add: (...all) => all.forEach((one) => names.add(one)), remove: (one) => names.delete(one) } }
    const had = [globalThis.document, globalThis.location]
    globalThis.document = { documentElement: html }
    globalThis.location = { pathname: '/' }
    mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 4, 12) })
    try {
      const room = (more) => { store.set('stride-plan', JSON.stringify({ v: 1, ...kept(more) })); names.delete('has-kept'); markRoom(); return [...names].join(' ') }
      const start = (days) => isoOf(dayNumber('2027-01-04') - days)
      for (const [more, state] of [
        [{ from: null, started: start(-3) }, 'before'], [{ from: null, started: start(2) }, 'first'], [{ from: null, started: null }, 'noday'],
        [{ from: 5, started: start(35) }, 'ask'], [{ from: 6, started: start(35) }, 'feel'], [{ from: 10, started: start(70) }, 'over'], [{ from: 11, started: start(70) }, 'done'],
        [{ from: 2, started: start(21), span: [1, 3] }, 'over'], [{ from: 5, started: null, since: start(7) }, 'ask'], [{ from: 5, started: null, since: start(0) }, 'feel'],
      ]) assert.equal(room(more), `has-kept kept-${state}`, JSON.stringify(more))
      store.clear()
      names.clear()
      markRoom()
      assert.equal(names.size, 0)
    } finally {
      mock.timers.reset()
      ;[globalThis.document, globalThis.location] = had
    }
  })
})
