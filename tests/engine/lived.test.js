// Situations a runner lives through, read as that runner reads them: page by page, and day by day. Invented data only.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkInTime, painPattern, raceRange, safeDistance, simplePlan, weeklyAction } from '../../shared/engine/index.js'
import { ago, DAY, effort, makeRun, NOW } from './helpers.js'

const run = (days, km = 8, more = {}) => makeRun({ startAt: ago(days), distanceM: km * 1000, pace: 360, ...more })
/** Three runs a week for eight weeks, the last one a day and a half ago. */
const regular = (km = 8, first = 1.5) => Array.from({ length: 24 }, (_, i) => run(first + (i * 7) / 3, km))
const pain = (days, level, area = 'knee') => ({ id: `p${days}-${level}-${area}`, at: ago(days), pain: level, area, side: null })
const none = (days) => ({ id: `n${days}`, at: ago(days), pain: 0, area: null, side: null })
const chest = (days, clearedDays = null) => ({
  id: `c${days}`, at: ago(days), pain: 0, area: 'chest', side: null, clearedAt: clearedDays === null ? null : ago(clearedDays),
})
const at = (days) => new Date(Date.parse(NOW) + days * DAY).toISOString()
const restNotes = (plan) => [...new Set(plan.days.filter((day) => day.kind === 'rest').map((day) => day.note))]

describe('a rest day of the plan fits the advice of the week', () => {
  test('after pain that made somebody stop, no day offers a walk: every day says not to run', () => {
    const plan = simplePlan({ runs: regular(), checkIns: [pain(0.1, 3)], nowIso: NOW })
    assert.match(plan.note, /^No runs planned\. Please see a physiotherapist first\./)
    assert.equal(plan.days.length, 7)
    assert.deepEqual(restNotes(plan), ['Do not run.'])
  })
  test('the same while a sore place asks for no runs, on every one of its 7 days', () => {
    for (let day = 0; day <= 7; day += 1) {
      const plan = simplePlan({ runs: regular(), checkIns: [pain(0, 2, 'calf')], nowIso: at(day) })
      assert.deepEqual(restNotes(plan), ['Do not run.'], `day ${day}`)
    }
  })
  test('with pain and no run to start from, the days say what the week says: wait', () => {
    const plan = simplePlan({ runs: regular(8, 40), checkIns: [pain(8, 2, 'hip'), none(1)], nowIso: NOW })
    assert.equal(plan.note, 'No runs planned yet. Start short once the pain has gone.')
    assert.deepEqual(restNotes(plan), ['Do not run until the pain has gone.'])
  })
  test('between short or easy runs after pain, a walk is only for when it does not hurt', () => {
    for (const checkIns of [[pain(1, 1)], [pain(1, 3), none(0.5)], [pain(9, 2), none(1)], [pain(16, 2), none(5)]]) {
      const plan = simplePlan({ runs: regular(), checkIns, nowIso: NOW })
      assert.ok(plan.days.some((day) => day.km > 0))
      assert.deepEqual(restNotes(plan), ['Rest, or a walk if it does not hurt.'])
    }
  })
  test('a week without pain keeps its rest days as they were', () => {
    assert.deepEqual(restNotes(simplePlan({ runs: regular(), checkIns: [], nowIso: NOW })), ['Rest, or a walk if you feel like it.'])
    assert.deepEqual(restNotes(simplePlan({ runs: regular(), checkIns: [pain(25, 2), none(20)], nowIso: NOW })), ['Rest, or a walk if you feel like it.'])
  })
})

describe('pain, and no run in the last 30 days', () => {
  const away = regular(8, 40)
  test('the pain card says to wait, as Today, the week and the plan do', () => {
    const input = { runs: away, checkIns: [pain(8, 2, 'hip'), none(1)], profile: {}, nowIso: NOW }
    assert.equal(safeDistance(input).headline, 'You reported hip pain. Start short once it has gone.')
    assert.equal(weeklyAction(input).headline, 'Start short once the pain has gone.')
    assert.equal(
      painPattern(input).detail,
      'You reported hip pain 8 days ago. Wait until it has gone. Then start with short, easy runs, and check in after each one.',
    )
  })
  test('pain that should be seen keeps its last sentence', () => {
    const card = painPattern({ runs: away, checkIns: [pain(13, 3, 'achilles'), none(10)], profile: {}, nowIso: NOW })
    assert.match(card.detail, /Wait until it has gone\. .* If it has not gone, do not run, and see a physiotherapist\.$/)
  })
  test('a longest run the runner typed in is a run to start from, in the card as on Today', () => {
    const profile = { declaredLongestKm: 10, declaredLongestAt: ago(3) }
    const input = { runs: away, checkIns: [pain(8, 2, 'hip'), none(1)], profile, nowIso: NOW }
    assert.match(safeDistance(input).headline, /Keep today short and easy/)
    assert.match(painPattern(input).detail, /Keep runs short and easy, and stop if it hurts\./)
  })
})

describe('the race page beside pain', () => {
  const withEffort = [...regular(), run(12, 10, { pace: 300, efforts: [effort(5000, 1450), effort(10000, 3000)] })]
  test('a race tomorrow with a sore knee: the range stays, and says it is no reason to race', () => {
    const input = { runs: withEffort, checkIns: [pain(0.1, 2)], profile: {}, nowIso: NOW }
    assert.equal(safeDistance(input).headline, 'Do not run until it has settled.')
    const race = raceRange({ ...input, distanceM: 21097.5 })
    assert.equal(race.status, 'ok')
    assert.match(race.caveat, /^You reported knee pain today\. This range is what your runs point to\. It does not say that you should race\. /)
    // The same range as without the pain: the words change, the sum does not.
    const calm = raceRange({ ...input, checkIns: [], distanceM: 21097.5 })
    assert.deepEqual([race.lowSec, race.midSec, race.highSec], [calm.lowSec, calm.midSec, calm.highSec])
    assert.doesNotMatch(calm.caveat, /You reported/)
  })
  test('with no effort on file, it does not ask a runner who is told not to run for an unbroken run', () => {
    const input = { runs: regular(), checkIns: [pain(0.1, 3, 'shin')], profile: {}, nowIso: NOW, distanceM: 10000 }
    assert.equal(
      raceRange(input).detail,
      'You reported shin pain today, so this can wait. Once you are running as usual again, run 5 km or further without stopping, or tell us a race result from the last 90 days. We have no recent effort to work from yet.',
    )
    assert.match(raceRange({ ...input, checkIns: [] }).detail, /^Run 5 km or further without stopping, or tell us a race result/)
    // Pain that only keeps hard efforts away changes nothing here: an unbroken easy run is not a hard effort.
    assert.match(raceRange({ ...input, checkIns: [pain(24, 2), none(20)] }).detail, /^Run 5 km or further/)
  })
})

describe('after a doctor has cleared the runner', () => {
  const CLEARED = 'You told us a doctor has cleared you to run. If the doctor told you something different from this, go by what the doctor said. '
  test('Today says for 3 weeks that it knows, and that the doctor comes first', () => {
    const input = (clearedDays) => ({ runs: regular(), checkIns: [chest(clearedDays + 1, clearedDays)], profile: {}, nowIso: NOW })
    for (const days of [0, 1, 10, 20.9]) {
      const safe = safeDistance(input(days))
      assert.equal(safe.status, 'ok')
      assert.ok(safe.caveat.startsWith(CLEARED), `${days} days: ${safe.caveat}`)
    }
    assert.doesNotMatch(safeDistance(input(21.1)).caveat, /doctor/)
    assert.doesNotMatch(safeDistance({ ...input(1), checkIns: [] }).caveat, /doctor/)
  })
  test('the week does not say that nothing in the data asks for a change', () => {
    const cleared = weeklyAction({ runs: regular(), checkIns: [chest(1, 0.5)], profile: {}, nowIso: NOW })
    assert.equal(cleared.kind, 'keep_going')
    assert.equal(
      cleared.detail,
      'You recorded 12 runs in the last 4 weeks. You told us a doctor has cleared you to run. Leave hard efforts for later, and go by what the doctor said.',
    )
    assert.match(weeklyAction({ runs: regular(), checkIns: [chest(30, 22)], profile: {}, nowIso: NOW }).detail, /nothing in your data asks for a change/)
  })
  test('a place that was sore before the stop is still what the answers go by', () => {
    const input = { runs: regular(), checkIns: [pain(3, 2, 'shin'), chest(2, 0.1)], profile: {}, nowIso: NOW }
    assert.equal(safeDistance(input).headline, 'Do not run until it has settled.')
    assert.equal(safeDistance(input).caveat, null)
  })
})

describe('"short" while pain asks for short runs', () => {
  // 8 km three times a week, and one 16 km run two days ago.
  const jumped = [run(2, 16), ...regular(8, 4)]
  const input = (plannedKm) => ({ runs: jumped, checkIns: [pain(0.2, 1, 'calf')], profile: {}, nowIso: NOW, plannedKm })
  test('a run longer than the usual one is not called short because one run was twice as long', () => {
    assert.equal(safeDistance(input(9)).headline, 'You reported a little calf pain. 9.0 km is too far today: keep it short and easy.')
    assert.equal(safeDistance(input(4.8)).headline, 'You reported a little calf pain. 4.8 km is short for you, but stop if it hurts.')
  })
  test('every run the plan gives is one that Today calls short, and one a little longer is not', () => {
    for (const runs of [jumped, regular(), regular(3), [run(1, 30), ...regular(14, 3)], [run(29.5, 3), ...regular(8)]]) {
      const base = { runs, checkIns: [pain(0.2, 1, 'calf')], profile: {}, nowIso: NOW }
      const days = simplePlan(base).days.filter((day) => day.km > 0)
      assert.ok(days.length >= 2)
      for (const { km } of days) {
        assert.match(safeDistance({ ...base, plannedKm: km }).headline, /is short for you, but stop if it hurts\.$/, `${km} km`)
      }
      const most = Math.max(...runs.map((r) => r.distanceM)) / 1000
      assert.match(safeDistance({ ...base, plannedKm: most }).headline, /is too far today: keep it short and easy\.$/)
    }
  })
  test('the figure in the headline is the one the drawing and the numbers get, and the full limit waits', () => {
    const answer = safeDistance(input())
    assert.equal(answer.shortKm, 4.8)
    assert.match(answer.headline, /: 4\.8 km or less\.$/)
    const value = (label) => answer.numbers.find((row) => row.label === label)?.value
    assert.equal(value('Short for you today'), '4.8 km')
    // 16 km was a new longest this week, so the limit is held there.
    assert.equal(value('Guide once you are free of pain'), '16.0 km')
    assert.equal(value('Guide for today'), undefined)
    assert.deepEqual([4.8, 4.9].map((km) => safeDistance(input(km)).planned.short), [true, false])
    // Easy days and days to rest keep to the limit they had, or to none.
    for (const checkIns of [[], [pain(9, 1)], [pain(0.2, 3)]]) assert.equal(safeDistance({ ...input(), checkIns }).shortKm, null)
  })
})

// Until a clinician has decided, the stricter reading: pain that stopped a run is not over the same day.
describe('pain that made me stop this morning, and "no pain" this evening', () => {
  const TODAY = 'You checked in without pain today. After pain like this, the same day is too soon to count, so do not run today. If it has gone tomorrow, check in without pain again.'
  const read = (input) => ({ safe: safeDistance(input), weekly: weeklyAction(input), pain: painPattern(input), plan: simplePlan(input) })
  const stopped = pain(0.1, 3)

  test('before any other check-in, the words promise tomorrow and not today', () => {
    const { safe, weekly, pain: card, plan } = read({ runs: regular(), checkIns: [stopped], nowIso: NOW })
    assert.match(safe.detail, /^You reported knee pain today\. Do not run until a physiotherapist has seen it, or until it has gone and you have checked in without pain, tomorrow at the earliest\. /)
    for (const text of [card.detail, weekly.detail]) assert.match(text, /Until then, do not run\. If it has gone tomorrow, check in without pain\.$/)
    assert.equal(plan.note, 'No runs planned. Please see a physiotherapist first. If it has gone tomorrow, check in without pain.')
  })
  test('"None" the same day changes nothing, and the result of that check-in says that today stays without running', () => {
    const before = read({ runs: regular(), checkIns: [stopped], nowIso: NOW })
    const after = read({ runs: regular(), checkIns: [stopped, none(0.05)], nowIso: NOW })
    assert.equal(after.pain.care.stage, 'rest')
    assert.equal(after.safe.headline, 'Do not run today. Please see a physiotherapist first.')
    assert.deepEqual([after.safe.detail, after.plan.days], [before.safe.detail, before.plan.days])
    // What the Check in page shows after saving is the pain card.
    assert.ok(after.pain.detail.endsWith(`Until then, do not run. ${TODAY}`), after.pain.detail)
    assert.ok(after.weekly.detail.endsWith(TODAY))
    assert.equal(after.plan.note, `No runs planned. Please see a physiotherapist first. ${TODAY}`)
  })
  test('the next morning that check-in still does not count, the words are the usual ones, and a new one does count', () => {
    const next = read({ runs: regular(), checkIns: [stopped, none(0.05)], nowIso: at(0.8) })
    assert.equal(next.pain.care.stage, 'rest')
    assert.match(next.pain.detail, /You reported pain that made you stop a run yesterday\..* If the pain has gone, check in without pain\.$/)
    assert.doesNotMatch(`${next.safe.detail} ${next.plan.note}`, /tomorrow|too soon/)
    const settled = read({ runs: regular(), checkIns: [stopped, none(0.05), none(-0.75)], nowIso: at(0.8) })
    assert.equal(settled.pain.care.stage, 'short')
  })
  test('the day is the runner\'s own: an hour after midnight where they live is the next day', () => {
    const late = { id: 'late', at: '2026-06-30T09:00:00.000Z', pain: 3, area: 'knee', side: null }
    const free = { id: 'free', at: '2026-06-30T11:00:00.000Z', pain: 0, area: null, side: null }
    const far = regular().map((item) => ({ ...item, utcOffsetMin: 840 })) // 23:00 and 01:00 there
    assert.equal(painPattern({ runs: regular(), checkIns: [late, free], nowIso: NOW }).care.stage, 'rest')
    assert.equal(painPattern({ runs: far, checkIns: [late, free], nowIso: NOW }).care.stage, 'short')
  })
  test('sore and a little are as they were: a later check-in without pain counts, also the same day', () => {
    assert.equal(painPattern({ runs: regular(), checkIns: [pain(0.1, 2), none(0.05)], nowIso: NOW }).care.stage, 'short')
    assert.equal(painPattern({ runs: regular(), checkIns: [pain(0.1, 1), none(0.05)], nowIso: NOW }).care.stage, 'no_hard')
    assert.doesNotMatch(painPattern({ runs: regular(), checkIns: [pain(0.1, 2)], nowIso: NOW }).detail, /tomorrow/)
  })
})

describe('"no pain" about a run that is not the newest', () => {
  const runs = regular() // the newest 1.5 days ago, the one before it 3.83 days ago
  const [newest, older] = runs
  const stage = (checkIns, more = {}) => painPattern({ runs, checkIns, nowIso: NOW, ...more }).care.stage

  test('is kept under the start of that run; one about the newest run, or about no run, is kept under now', () => {
    const ask = (more) => checkInTime({ pain: 0, area: null, newest, nowIso: NOW, ...more })
    assert.equal(ask({ run: older }), older.startAt)
    assert.equal(ask({ run: newest }), NOW)
    assert.equal(ask({ run: null }), NOW)
    // The second watch's copy of the newest run is the newest run.
    assert.equal(ask({ run: { ...newest, id: 'copy', startAt: new Date(Date.parse(newest.startAt) - 120_000).toISOString() } }), NOW)
    // Pain, and a yes to the chest question, are about now whatever run they are tied to.
    assert.equal(ask({ run: older, pain: 2, area: 'knee' }), NOW)
    assert.equal(ask({ run: older, area: 'chest' }), NOW)
  })
  test('it settles nothing, for sore as for pain that stopped a run, while one about the newest run does', () => {
    for (const level of [2, 3]) {
      const hurt = pain(5, level)
      const aboutOlder = { id: 'o', at: checkInTime({ pain: 0, run: older, newest, nowIso: NOW }), runId: older.id, pain: 0, area: null }
      const aboutNewest = { id: 'n', at: checkInTime({ pain: 0, run: newest, newest, nowIso: NOW }), runId: newest.id, pain: 0, area: null }
      assert.equal(stage([hurt]), 'rest')
      assert.equal(stage([hurt, aboutOlder]), 'rest', `pain ${level}`)
      assert.equal(stage([hurt, aboutNewest]), 'short', `pain ${level}`)
      assert.equal(stage([hurt, none(0.01)]), 'short', `pain ${level}`)
      for (const answer of [safeDistance, simplePlan, weeklyAction, raceRange]) {
        const ask = (checkIns) => answer({ runs, checkIns, profile: {}, distanceM: 10000, nowIso: NOW })
        assert.deepEqual(ask([hurt, aboutOlder]), ask([hurt]), answer.name)
      }
    }
  })
  test('a run that arrives later does not undo what was settled, and a shorter history does not either', () => {
    const hurt = pain(5, 2)
    const aboutNewest = { id: 'n', at: ago(1), runId: newest.id, pain: 0, area: null }
    const arrived = run(1.2, 5) // started before that check-in, synced after it
    assert.equal(painPattern({ runs: [...runs, arrived], checkIns: [hurt, aboutNewest], nowIso: NOW }).care.stage, 'short')
    assert.equal(painPattern({ runs: [newest], checkIns: [hurt, aboutNewest], nowIso: NOW }).care.stage, 'short')
    assert.equal(painPattern({ runs: [], checkIns: [hurt, aboutNewest], nowIso: NOW }).care.stage, 'short')
    const aboutOlder = { id: 'o', at: older.startAt, runId: older.id, pain: 0, area: null }
    assert.equal(painPattern({ runs: [older], checkIns: [hurt, aboutOlder], nowIso: NOW }).care.stage, 'rest')
  })
})

describe('small words that could mislead', () => {
  test('an ultra runner with a little pain is not told "well under" a distance of 60 km and more', () => {
    const runs = [run(2, 62), run(5, 20), run(8, 25), run(11, 30), run(15, 40), run(19, 22)]
    const input = { runs, checkIns: [pain(1, 1)], profile: {}, nowIso: NOW }
    const safe = safeDistance(input)
    assert.equal(safe.limitKm, 68.2)
    assert.equal(safe.headline, 'You reported a little knee pain. Keep today short and easy: 16.5 km or less.')
    assert.doesNotMatch(safe.headline, /well under|68/)
    assert.ok(simplePlan(input).days.every((day) => (day.km ?? 0) <= 16.5))
  })
  test('for somebody who runs 2 km the figure is still one they can run, and the plan stays inside it', () => {
    for (const km of [0.3, 1, 2]) {
      const input = { runs: regular(km), checkIns: [pain(1, 1)], profile: {}, nowIso: NOW }
      const [, said] = /short and easy: ([\d.]+) km or less\.$/.exec(safeDistance(input).headline)
      assert.ok(Number(said) >= 0.1 && Number(said) <= km * 0.6 + 1e-9, `${km} km: ${said}`)
      assert.ok(simplePlan(input).days.every((day) => (day.km ?? 0) <= Number(said)), `${km} km`)
    }
  })
  test('nobody back from a break in the last 3 weeks is asked whether they are easing off before a race', () => {
    const before = Array.from({ length: 20 }, (_, i) => run(36 + i * 2.3, i % 3 ? 10 : 16))
    const back = [run(2, 6), run(6, 6), run(11, 5), run(15, 5)]
    const weekly = weeklyAction({ runs: [...back, ...before], checkIns: [], profile: {}, nowIso: NOW })
    assert.doesNotMatch(`${weekly.headline} ${weekly.detail}`, /easing off|Keep to your own plan/)
    // Without the break the same long runs are what easing off looks like, and the question stands.
    const bridge = [run(18, 8), run(21, 8), run(24, 8), run(27, 8), run(30, 8), run(33, 8)]
    assert.match(weeklyAction({ runs: [...back, ...bridge, ...before], checkIns: [], profile: {}, nowIso: NOW }).detail, /If you are easing off before a race, keep to your plan\./)
  })
  test('Today says how to settle a recording that was held back, in the words of Race and Records', () => {
    const SETTLE = ' If it was a race, open it and choose “This was a race”.'
    const fast = run(1, 10, { pace: 181.8, timerSec: 1818 })
    const input = { runs: [fast], checkIns: [], profile: {}, nowIso: NOW }
    assert.ok(safeDistance(input).detail.endsWith(`whether one this fast was on foot.${SETTLE}`), safeDistance(input).detail)
    assert.ok(raceRange({ ...input, distanceM: 10000 }).detail.includes(SETTLE))
  })
  test('the caution under a distance says what the site does not know, and under "do not run" there is none', () => {
    const calm = safeDistance({ runs: regular(), checkIns: [], profile: {}, nowIso: NOW })
    assert.ok(calm.caveat.endsWith('your body may respond differently. It knows your runs, not your health.'))
    for (const checkIns of [[pain(1, 2)], [pain(1, 3)]]) {
      const rest = safeDistance({ runs: regular(), checkIns, profile: {}, nowIso: NOW })
      assert.equal(rest.caveat, null)
      assert.match(rest.detail, /one large study\. This is a guide, not a guarantee\..* It knows your runs, not your health\. This uses /)
    }
  })
})
