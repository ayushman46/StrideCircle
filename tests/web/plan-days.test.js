import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { carriedWords, keptCheck, lookAt, withStart, withWeek } from '../../src/lib/keptplan.js'
import { calendarRuns } from '../../src/lib/plancalendar.js'
import { buildAhead } from '../../src/lib/planahead.js'
import { buildCheck, copyText } from '../../src/lib/plancheck.js'
import { dayNumber, isoOf, NOTHING_GIVEN, planNow, startWords } from '../../src/lib/planfill.js'
import { buildRest, MAYBE_BREAK } from '../../src/lib/planrest.js'

// Which runs count on a real day, however they came in: typed, from files, or kept from before the start. Every plan and runner is invented.
const file = (iso, km) => ({ startAt: `${iso}T07:00:00.000Z`, utcOffsetMin: 0, distanceM: km * 1000, source: 'x' })
const done = { how: 'done', typed: '' }
const none = { how: 'none', typed: '' }
const keep = (more) => ({ text: '', longest: '', longestUnit: 'km', when: null, noRecent: false, edits: {}, from: null, past: {}, ...NOTHING_GIVEN, started: null, held: null, told: {}, startWhen: null, ...more })
const DISTANCE = /\d(?:\.\d+)?\s(?:km|mi)\b/

describe('a run that a break has ended', () => {
  const PLAN = 'Week 1: Tue 5 km, Sat 12 km\nWeek 2: Tue 5 km, Sat 13 km\nWeek 3: Tue 5 km, Sun 20 km\nWeek 4: Tue 5 km, Sun 21 km\nWeek 5: Tue 5 km, Sun 22 km'
  const kept = keep({ text: PLAN, longest: '18', when: '21', longestOn: '2027-01-15', started: '2027-01-18' })
  const today = '2027-02-01'
  const check = keptCheck(kept)
  const now = { ...withWeek(kept, 3, { check, today }), past: { 1: done, 2: done } }
  const runs = [file('2026-12-28', 18), file('2027-01-16', 12), file('2027-01-19', 5), file('2027-01-23', 12), file('2027-01-26', 5), file('2027-01-30', 13)]
  const withRuns = (start, startWhen) => {
    const page = planNow({ check, files: { runs }, from: 3, given: { ...now, start }, started: now.started, held: null, today })
    return { page, rest: buildRest(check, { from: 3, feeling: 'fine', ...page.answers, startWhen, weekday: page.weekday, today: page.today, date: today }) }
  }

  it('is not moved to a newer day when run files come to a number that was typed', () => {
    assert.equal(now.start, '18')
    // Also where the answer about its age does not fit what the files say.
    for (const when of ['21', '14', '7', '30']) {
      const { page, rest } = withRuns(now.start, when)
      assert.match(rest.basis, /The longest run we count is 13\.0 km, in week 2\.$/)
      assert.ok(rest.next.some(({ text }) => text === 'Week 3, Sunday: 14.3 km, not 20.0 km'), when)
      assert.match(startWords(page.found.before, false, page.answers.start, 'km'), /12\.0 km, on Saturday,? 16 January\. A longer one, 18\.0 km on Monday,? 28 December, was before two weeks with no run in your files, so we do not count it\.$/)
      // The next day the files are gone, and what was kept says the same.
      const later = lookAt({ ...now, ...page.answers, startWhen: when }, check, { today, feeling: 'fine' }).rest
      assert.equal(later.basis, rest.basis)
    }
  })

  it('another longer run of the runner has a day of its own, which is asked for', () => {
    assert.equal(withRuns('15', null).rest.waitsFor, 'when')
    assert.match(withRuns('15', '7').rest.basis, /15\.0 km, from before the plan/)
    assert.match(withRuns('15', '30').rest.basis, /13\.0 km, in week 2/)
  })
})

describe('a run that is too old by then', () => {
  const PLAN = 'Week 1: Sun 15 km\nWeek 2: Sat 20 km\nWeek 3: Sun 20 km\nWeek 4: Sun 21 km'
  it('gives no distance in a plan under way', () => {
    const at = keep({ text: PLAN, longest: '15', when: '30', from: 2, past: { 1: none }, start: '15', startBy: 'own', startUnit: 'km', startWhen: '30', started: '2027-01-04', lastRun: '2027-01-02' })
    const { rest } = lookAt(at, keptCheck(at), { today: '2027-01-12', feeling: 'fine' })
    assert.equal(rest.state, 'back')
    assert.doesNotMatch(JSON.stringify([rest.headline, rest.basis, rest.next, rest.later, rest.words]), DISTANCE)
  })

  it('before the start it still flags a run that is further, and gives no distance for it, on the page or in the file', () => {
    const at = keep({ text: PLAN.replace('15 km', '18 km'), longest: '15', when: '30', longestOn: '2027-01-02', started: '2027-01-04' })
    const check = keptCheck(at)
    assert.equal(check.headline, 'Look at this run first: week 1, Sunday, 18.0 km.'.replace('Look at this run first', check.result.flags.length === 1 ? 'One run to look at' : 'Look at this run first'))
    assert.match(copyText(check), /Your longest run, 15\.0 km, may be more than 30 days old by then\..*We give no distance/)
    assert.doesNotMatch(copyText(check), /16\.5/)
    assert.deepEqual(check.result.fit.changes, [])
    for (const changed of [true, false]) assert.deepEqual(calendarRuns({ check, result: check.result, changed, started: at.started, today: '2027-01-02' }).events, [])
  })

  it('a start that is known makes it as old as it will really be', () => {
    const text = 'Week 1: Sun 10 km\nWeek 2: Sun 11 km'
    const on = (started, when) => keptCheck(keep({ text, longest: '10', when, longestOn: '2027-01-02', started }))
    assert.equal(on('2027-01-04', '7').result.runs[0].before, 10)
    // Said 30 days before the start: it is from the 30 days before that.
    assert.equal(on('2027-02-01', '30').result.runs[0].state, 'none')
    // The run stays where it was when the plan moves: 7 days before 4 January are 28 before the 25th, and too old for its Sunday.
    const moved = (started) => keptCheck(keep({ text, longest: '10', when: '7', whenFor: '2027-01-04', longestOn: '2027-01-02', started })).result.runs[0]
    assert.deepEqual([moved('2027-01-04').before, moved('2027-01-18').before, moved('2027-01-25').fitState], [10, 10, 'none'])
    // "Up to 7 days before" cannot be: the plan is 23 days away.
    assert.equal(on('2027-01-25', '7').result.runs[0].fitState, 'none')
  })
})

describe('a plan that does not start on a Monday', () => {
  it('asks for the last run when two weeks are possible by the real days', () => {
    const at = keep({ text: 'Plan starts Sun 10 Jan\nWeek 1: Sun 10 km\nWeek 2: Sun 10 km\nWeek 3: Sun 10.5 km', longest: '14', when: '14', from: 2, past: { 1: none }, start: '14', startBy: 'own', startUnit: 'km', startWhen: '14' })
    const look = (lastRun) => lookAt({ ...at, lastRun }, keptCheck(at), { today: '2027-01-22', feeling: 'fine' }).rest
    assert.equal(look().waitsFor, 'last')
    assert.equal(look('2027-01-02').state, 'back')
    assert.equal(look('2027-01-09').state, 'same')
  })
})

it('the note on what was said goes with the number', () => {
  const startSaid = { on: '2026-12-26', old: false }
  assert.match(carriedWords({ startSaid, start: '12' }), /^You told us this/)
  assert.equal(carriedWords({ startSaid, start: '' }), null)
})

it('random starts, files, typed runs and empty weeks: no distance past 10% over the true runs of the 30 days before, by their real days', () => {
  let a = 7
  const random = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648 }
  const int = (from, to) => from + Math.floor(random() * (to - from + 1))
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const seen = { judged: 0, back: 0, asked: 0, files: 0, pre: 0, none: 0 }
  for (let n = 0; n < 2500; n++) {
    const begin = dayNumber('2026-11-02') + int(0, 60)
    const weekday = (begin + 3) % 7
    const weeks = int(3, 6)
    const plan = Array.from({ length: weeks }, () => [...new Set([int(0, 6), int(0, 6)])].sort().map((pos) => ({ pos, dist: int(4, 24) })))
    const text = plan.map((runs, i) => `Week ${i + 1}: ${runs.map(({ pos, dist }) => `${names[pos]} ${dist} km`).join(', ')}`).join('\n')
    const from = int(2, weeks)
    const now = begin + (from - 1) * 7 + int(0, 6)
    // What was really run, with weeks off in it.
    const off = int(-20, 20)
    const length = int(0, 30)
    const truth = Array.from({ length: now - begin + 45 }, (_, i) => begin - 45 + i).filter((day) => (day < begin + off || day > begin + off + length) && random() < 0.3).map((day) => ({ day, dist: int(3, 20) }))
    const most = (one, two) => Math.max(0, ...truth.filter(({ day }) => day >= one && day <= two).map(({ dist }) => dist))
    const check = (dist, day, before, what) => {
      const all = [...truth.filter((run) => run.day < day), ...before].filter((run) => run.day < day && run.day >= day - 30)
      const note = () => JSON.stringify({ what, text, begin: isoOf(begin), now: isoOf(now), from, day: isoOf(day), dist, runs: truth.map((run) => `${isoOf(run.day)} ${run.dist}`) })
      assert.ok(all.length > 0, `nothing to compare with ${note()}`)
      assert.ok(dist <= Math.max(...all.map((run) => run.dist)) * 1.1 + 1e-6, `past the rule ${note()}`)
    }
    const bucket = (days) => ['7', '14', '21'].find((one) => days <= Number(one)) ?? '30'
    const free = (state, run) => (run.kind !== 'run' && state === 'past') || state === 'beyond' || state === 'none'
    const realOf = (run) => begin + (run.week - 1) * 7 + ((run.pos - weekday + 7) % 7)

    // Before the start: the longest run of the 30 days before the day it was said.
    const saidOn = begin - int(0, 20)
    const early = most(saidOn - 30, saidOn - 1)
    if (early) {
      const on = Math.max(...truth.filter((run) => run.day < saidOn && run.day >= saidOn - 30 && run.dist === early).map((run) => run.day))
      const first = keptCheck(keep({ text, longest: String(early), when: bucket(begin - on), longestOn: isoOf(saidOn), started: isoOf(begin) }))
      const runs = calendarRuns({ check: first, result: first.result, changed: true, started: isoOf(begin), today: isoOf(saidOn) })
      const known = truth.filter((run) => run.day < saidOn)
      const before = []
      const all = truth.splice(0, truth.length, ...known)
      for (const run of first.result.runs) {
        if (!free(run.fitState, run)) { seen.pre++; check(run.fit, realOf(run), before, 'before the start') }
        before.push({ day: realOf(run), dist: run.fit })
      }
      before.length = 0
      for (const event of runs.events) {
        if (!free(event.state, { kind: event.last || event.race ? 'last' : 'run' })) check(event.dist, dayNumber(event.day), before, 'file before the start')
        before.push({ day: dayNumber(event.day), dist: event.dist })
      }
      truth.splice(0, truth.length, ...known, ...all.filter((run) => run.day >= saidOn))
    }

    const first = keptCheck(keep({ text, noRecent: true }))
    const weekOf = (week) => most(begin + (week - 1) * 7, Math.min(begin + week * 7, now) - 1)
    const start = most(begin - 30, begin - 1)
    // Typed by hand, all of it or only the start, with every run in files or none.
    const useFiles = random() < 0.5
    const typedAll = !useFiles || random() < 0.3
    const past = Object.fromEntries(Array.from({ length: from - 1 }, (_, i) => [i + 1, weekOf(i + 1)]).filter(([, dist]) => typedAll || !dist).map(([week, dist]) => [week, dist ? { how: 'other', typed: String(dist), unit: 'km' } : none]))
    const given = { ...NOTHING_GIVEN, past, ...((typedAll || !start || random() < 0.5) && { start: String(random() < 0.3 ? Math.max(start, most(begin - 45, begin - 1)) : start), startBy: 'own', startUnit: 'km' }) }
    const own = Number(given.start)
    const page = planNow({ check: first, files: useFiles ? { runs: truth.filter(({ day }) => day < now).map(({ day, dist }) => file(isoOf(day), dist)) } : null, from, given, started: isoOf(begin), held: null, today: isoOf(now) })
    const last = Math.max(-Infinity, ...truth.filter(({ day }) => day < now).map(({ day }) => day))
    const ownDay = Math.max(-Infinity, ...truth.filter(({ day, dist }) => day < begin && dist === own).map(({ day }) => day))
    const more = { startWhen: null, lastRun: '' }
    let rest
    for (let i = 0; i < 4; i++) {
      rest = buildRest(first, { from, feeling: 'fine', ...page.answers, ...more, weekday, today: page.today, date: isoOf(now) })
      if (rest.waitsFor === 'when') more.startWhen = bucket(begin - ownDay)
      else if (rest.waitsFor === 'last') { seen.asked++; more.lastRun = last === -Infinity ? 'unsure' : isoOf(last) }
      else break
    }
    if (!rest.result) { seen[rest.state === 'back' ? 'back' : 'none']++; continue }
    if (useFiles) seen.files++
    const isSaid = rest.words.some((line) => line.startsWith('This counts on a run before'))
    const before = []
    const reals = rest.result.runs.map((run) => ({ ...run, on: Math.max(now, realOf(run)) })).sort((one, two) => one.on - two.on)
    if (!isSaid && truth.length) assert.ok(reals[0].on - last < 14, `a break that nobody was asked about ${JSON.stringify({ text, begin: isoOf(begin), now: isoOf(now), from, past, last: isoOf(last), start: given.start, useFiles })}`)
    for (const run of reals) {
      if (!free(run.fitState, run)) { seen.judged++; check(run.fit, run.on, before.filter((one) => one.day < run.on), 'under way') }
      before.push({ day: run.on, dist: run.fit })
    }
  }
  for (const [what, number] of Object.entries(seen)) assert.ok(what === 'none' || number > 100, `${what} ${number}`)
})

describe('a plan with no start day', () => {
  const text = (last) => `Week 1: Sun 18 km\nWeek 2: Sun 8 km\nWeek 3: Sun 8 km\nWeek 4: Sun 8 km\nWeek 5: Sun 8 km\nWeek 6: ${last}`
  const rest = (last, more) => buildRest(buildCheck({ text: text(last), longest: '17', when: '7' }), { from: 6, past: { 1: done, 2: done, 3: done, 4: done, 5: done }, feeling: 'fine', start: '17', startWhen: '7', date: '2027-02-07', ...more })

  it('asks for the day where weeks that begin on another weekday give less, and only there', () => {
    assert.deepEqual([rest('Mon 18 km, Sun 10 km').waitsFor, rest('Mon 18 km, Sun 10 km').state], ['start', null])
    // Begun on a Sunday, the 18 km are 36 days old on that Monday.
    assert.equal(rest('Mon 18 km, Sun 10 km', { weekday: 6, today: 35 }).next[0].text, 'Week 6, Monday: 11.0 km, not 18.0 km')
    assert.equal(rest('Mon 18 km, Sun 10 km', { weekday: 0, today: 35 }).next[0].text, 'Week 6, Monday: 18.0 km, as planned')
    assert.equal(rest('Sun 8.8 km').next[0].text, 'Week 6, Sunday: 8.8 km, as planned')
    assert.equal(rest('Mon 18 km, Sun 10 km', { feeling: 'well' }).state, 'easy', 'no distance, so no question')
  })

  it('a change further ahead waits for that day too, where it gives less', () => {
    const check = buildCheck({ text: 'Week 1: Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 11 km\nWeek 4: Sun 11 km\nWeek 5: Sat 9 km, Sun 12 km\nWeek 6: Sun 11 km\nWeek 7: Sun 11 km', longest: '10', when: '7' })
    const ahead = (week, more) => buildAhead(check, buildRest(check, { from: 3, past: { 1: done, 2: done }, feeling: 'fine', start: '10', startWhen: '7', date: '2027-01-18', ...more }), { kind: 'away', weeks: 1, week }, { started: more ? '2027-01-04' : '' })
    // From the Sunday of week 3 to the Saturday of week 5 there are 13 days, or 20 in weeks that began on a Sunday.
    const open = ahead(4)
    assert.deepEqual([open.fits, open.headline, open.weeks, open.canUse], [false, 'We need the day your plan started.', [], false])
    assert.equal(ahead(4, { weekday: 0, today: 14 }).headline, 'Carry on with week 5 when you are back.')
  })

  it('thousands of invented runners, begun on any weekday: no answer given without the day goes past the guide', () => {
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    const seen = { shown: 0, asked: 0 }
    for (let round = 0; round < 2500; round++) {
      const long = 8 + next() * 10
      const plan = Array.from({ length: 7 }, (_, week) => (week && next() < 0.1 ? [] : NAMES.flatMap((name, pos) => (next() < (pos > 4 ? 0.7 : 0.3) ? [{ name, pos, dist: Math.round(long * (0.4 + next() * 0.9) * 10) / 10 }] : []))))
      const from = 2 + Math.floor(next() * 5)
      const check = buildCheck({ text: plan.map((runs, i) => `Week ${i + 1}: ${runs.map((run) => `${run.name} ${run.dist} km`).join(', ') || 'rest'}`).join('\n'), longest: long.toFixed(1), when: '7' })
      if (!plan[0].length || !check.rows.some((row) => row.week >= from && row.dist)) continue
      const past = Object.fromEntries(plan.slice(0, from - 1).map((runs, i) => [i + 1, runs.length ? done : none]))
      const rest = buildRest(check, { from, past, feeling: 'fine', start: long.toFixed(1), startWhen: '7', startLast: '7', lastRun: 'unsure', date: '2027-02-01' })
      if (rest.waitsFor === 'start') seen.asked++
      if (!rest.result) continue
      seen.shown++
      for (let weekday = 0; weekday < 7; weekday++) {
        const day = (week, pos) => (week - 1) * 7 + ((pos - weekday + 7) % 7)
        const runs = [{ day: -7, dist: Number(long.toFixed(1)) }, ...plan.slice(0, from - 1).flatMap((list, i) => list.map(({ pos, dist }) => ({ day: day(i + 1, pos), dist }))), ...rest.result.runs.map((run) => ({ day: day(run.week, run.pos), dist: run.fit, judged: run.kind === 'run' && run.fitState !== 'none' }))]
        for (const run of runs.filter(({ judged }) => judged)) {
          const before = Math.max(0, ...runs.filter((one) => one.day < run.day && one.day >= run.day - 30).map(({ dist }) => dist))
          assert.ok(run.dist <= before * 1.1 + 1e-6, `round ${round}, weekday ${weekday}: ${JSON.stringify(run)} after ${before}\n${check.rows.map(({ text }) => text).join('\n')}`)
        }
      }
    }
    assert.ok(seen.shown > 1000 && seen.asked > 100, JSON.stringify(seen))
  })
})

describe('two weeks with no run between the longest run and the first week of the plan', () => {
  const check = buildCheck({ text: 'Week 1: Tue 5 km, Sun 16 km\nWeek 2: Tue 5 km, Sat 18 km\nWeek 3: Sun 19 km', longest: '18', when: '14' })
  const rest = (more) => buildRest(check, { from: 2, past: { 1: { how: 'other', typed: '3' } }, feeling: 'fine', start: '18', startWhen: '14', weekday: 0, today: 7, date: '2027-01-11', ...more })
  const saturday = (more) => rest(more).next[1]?.text

  it('are asked about where the days do not say, and a run before them does not count', () => {
    assert.deepEqual([rest().waitsFor, rest().asksNear], ['near', true])
    assert.equal(saturday({ startLast: '7' }), 'Week 2, Saturday: 18.0 km, as planned')
    const old = rest({ startLast: '14' })
    assert.equal(old.next[1].text, 'Week 2, Saturday: 3.3 km, not 18.0 km')
    assert.ok(old.words.includes(MAYBE_BREAK))
    assert.match(old.changed, /Sat 3\.3 km/)
  })
  it('are not asked about where the days say it', () => {
    // At most 7 days before the plan and 7 days into it.
    assert.deepEqual([rest({ startWhen: '7' }).asksNear, saturday({ startWhen: '7' })], [false, 'Week 2, Saturday: 18.0 km, as planned'])
    const files = (days) => rest({ startRuns: days.map(([day, km]) => [day, km * 1000]) })
    assert.deepEqual([files([[-14, 18], [-3, 5]]).waitsFor, files([[-14, 18], [-3, 5]]).next[1].text], [null, 'Week 2, Saturday: 18.0 km, as planned'])
    assert.deepEqual([files([[-14, 18]]).waitsFor, files([[-14, 18]]).next[1].text], [null, 'Week 2, Saturday: 3.3 km, not 18.0 km'])
    // As far as in the week before: nothing of the answer hangs on that run.
    assert.equal(rest({ past: { 1: { how: 'other', typed: '17' } } }).asksNear, false)
    assert.equal(rest({ feeling: 'well' }).asksNear, false)
  })
  it('the answer is kept with the plan, and goes with another longest run', () => {
    const kept = keep({ text: 'Week 1: Sun 16 km\nWeek 2: Sat 18 km\nWeek 3: Sun 19 km', from: 2, past: { 1: { how: 'other', typed: '3' } }, start: '18', startBy: 'own', startWhen: '14', startLast: '14' })
    const look = lookAt(kept, keptCheck(kept), { today: '2027-01-11', feeling: 'fine' })
    assert.equal(look.rest.next[0].text, 'Week 2, Saturday: 3.3 km, not 18.0 km')
    assert.equal(withStart(kept, keptCheck(kept), look, '17').startLast, undefined)
  })
})

it('a hard session of a week that is done again after an empty week is not counted as run', () => {
  const check = buildCheck({ text: 'Week 1: Tue 2.9 km, Sun 5.2 km\nWeek 2: Tue 2.1 km, Sat 3.1 km\nWeek 3: Sun 3.4 km\nWeek 4: Fri 2 km tempo, Sat 3 km\nWeek 5: rest\nWeek 6: Wed 2.5 km, Sun 3.6 km\nWeek 7: Thu 2 km, Fri 2.4 km, Sat 3.8 km', longest: '4.6', when: '30' })
  const typed = (km) => ({ how: 'other', typed: km })
  const rest = buildRest(check, { from: 6, past: { 1: none, 2: typed('3.1'), 3: typed('3.4'), 4: done, 5: none }, feeling: 'fine', start: '4.6', startWhen: '30', weekday: 0, today: 35, date: '2027-11-01' })
  const ahead = buildAhead(check, rest, { kind: 'later', weeks: 2 }, { started: '2027-09-27' })
  // Week 4 stands again in week 6, without its Friday: then 14 days lie between its Saturday and the one before.
  assert.deepEqual([ahead.fits, ahead.headline, ahead.weeks], [false, 'We cannot check this change.', []])
})
