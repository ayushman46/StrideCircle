import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { honestRecords, raceRange, scorePredictions } from '../../shared/engine/index.js'
import { ago, effort, inventedRunner, makeRun, NOW, seeded } from './helpers.js'

const race = (runs, distanceM, profile = {}) => raceRange({ runs, profile, distanceM, nowIso: NOW })
const five = (days, more = {}) => makeRun({ id: 'five', startAt: ago(days), distanceM: 6000, efforts: [effort(5000, 1500)], ...more })
const raced = (days, more = {}) => makeRun({ id: 'raced', startAt: ago(days), isRace: true, raceDistanceM: 5000, officialTimeSec: 1500, ...more })
const range = (answer) => [answer.lowSec, answer.midSec, answer.highSec]

const COURSE = 'This assumes a flat course, cool weather and a steady start. Hills, heat or a fast start will cost time.'
const EASY = 'Most people race faster than they train, so we left room at the fast end. A race result will narrow this.'
// A range too wide to plan on names the result that would narrow it in its detail, so the caution does not say it again.
const EASY_WIDE = EASY.replace(' A race result will narrow this.', '')
const AWAY = 'You have no recorded runs from the last 30 days. After a break, expect to be slower than this until you have built back up.'
const SHORT = (km) => `Your longest recent run is ${km} km, less than half the race distance, so the last part may be harder than this suggests.`
/** Eight everyday runs, more than a minute per km slower than the 5 km in `five`: beside them that effort was a hard one. */
const everyday = (more = {}) => Array.from({ length: 8 }, (_, i) => makeRun({ startAt: ago(5 + i * 4), distanceM: 6000, pace: 365, ...more }))

describe('what a race estimate says', () => {
  test('from a training run that was clearly a hard one for this runner', () => {
    const answer = race([...everyday(), five(3)], 5000)
    assert.equal(answer.headline, 'Your training points to a 5 km race in 23:29 to 25:50.')
    assert.equal(answer.sure, 'We are moderately sure, because it comes from a training run.')
    assert.equal(answer.detail, `This comes from your fastest 5 km without stopping, 25:00 on 27 Jun. ${answer.sure}`)
    assert.equal(answer.caveat, COURSE)
    assert.deepEqual(answer.numbers.map((row) => row.value), ['23:29', '24:40', '25:50', '5 km in 25:00', '27 Jun'])
    assert.deepEqual([range(answer), answer.confidence], [[1409, 1480, 1550], 'medium'])
    assert.deepEqual(range(race([...everyday(), five(3)], 10000)), [2892, 3086, 3295])
  })

  test('from a training run we cannot place yet: a wider range, with room at the fast end', () => {
    const answer = race([five(3)], 5000)
    assert.equal(answer.headline, 'A fair range for a 5 km race is 21:14 to 25:35, from the few runs we have.')
    assert.equal(answer.sure, 'We are not very sure, because we cannot tell yet how hard that run was for you.')
    assert.equal(answer.detail, `This comes from your fastest 5 km without stopping, 25:00 on 27 Jun. ${answer.sure}`)
    assert.equal(answer.caveat, `${EASY} ${COURSE}`)
    assert.deepEqual(answer.numbers.map((row) => row.value), ['21:14', '23:30', '25:35', '5 km in 25:00', '27 Jun'])
    assert.deepEqual([range(answer), answer.confidence], [[1274, 1410, 1535], 'low'])
    assert.deepEqual(range(race([five(3)], 10000)), [2615, 2940, 3244])
    // Runs that are all at the pace of the effort: we know this runner, and have not seen them go hard.
    const same = race(everyday({ pace: 305, efforts: [effort(5000, 1500)] }), 5000)
    // More than a fifth of the middle time between the two ends: said plainly, with the one result that would help.
    assert.match(same.headline, /^A 5 km race could take you anywhere from 19:\d+ to 25:\d+\. That is too wide to plan on\.$/)
    assert.equal(same.sure, 'We are not very sure, because we have not seen you run hard lately.')
    assert.equal(same.detail, `This comes from your fastest 5 km without stopping, 25:00 on 25 Jun. ${same.sure} A recent 5 km race result would narrow it most, when you are ready to run one.`)
    const narrower = race(everyday({ pace: 330, efforts: [effort(5000, 1500)] }), 5000)
    assert.match(narrower.headline, /^A fair range for a 5 km race is \d+:\d+ to \d+:\d+, as we have not seen you run hard\.$/)
    assert.equal(same.caveat, `${EASY_WIDE} ${COURSE}`)
    assert.equal(narrower.caveat, `${EASY} ${COURSE}`)
  })

  test('from a race, on the runner\'s own date', () => {
    const answer = race([raced(3, { utcOffsetMin: 780 })], 5000)
    assert.equal(answer.headline, 'You can honestly aim for a 5 km race in 24:06 to 25:54.')
    assert.equal(answer.detail, 'This comes from your 5 km race, 25:00 on 28 Jun. We are fairly sure, because it comes from a recent race of a similar length.')
    assert.equal(answer.sure, 'We are fairly sure, because it comes from a recent race of a similar length.')
    assert.equal(answer.caveat, COURSE)
    assert.deepEqual([range(answer), answer.confidence], [[1446, 1500, 1554], 'high'])
  })

  test('from a race the runner told us about', () => {
    const answer = race([], 10000, { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-06-01' } })
    assert.match(answer.detail, /^This comes from the 10 km race you told us about, 50:00 on 1 Jun\. We are fairly sure/)
    assert.equal(answer.caveat, COURSE)
  })

  test('names the two doubts that matter most', () => {
    const half = race([raced(3)], 21097.5)
    assert.match(half.headline, /for a half marathon in/)
    assert.match(half.detail, /We are not very sure, because your longest recent run is under half the race distance and the race is a very different distance\.$/)
    assert.equal(half.caveat, `${SHORT('5.0')} ${COURSE}`)
    const old = race([five(50)], 5000)
    assert.match(old.detail, /because we cannot tell yet how hard that run was for you and we have no runs from the last 30 days\. A recent 5 km race result would narrow it most, when you are ready to run one\.$/)
    assert.equal(old.caveat, `${AWAY} ${EASY_WIDE} ${COURSE}`)
    // A hard effort, but an old one, and nothing since.
    const hard = race([...everyday().map((run, i) => ({ ...run, startAt: ago(40 + i) })), five(50)], 5000)
    assert.match(hard.detail, /because it comes from a training run and we have no runs from the last 30 days\.$/)
    assert.deepEqual([hard.confidence, hard.caveat], ['low', `${AWAY} ${COURSE}`])
  })

  test('uses a or an', () => {
    const names = [8000, 11000, 18000, 12000, 80000].map((m) => race([five(3)], m).headline.match(/\b(an? \d+)/i)[1].toLowerCase())
    assert.deepEqual(names, ['an 8', 'an 11', 'an 18', 'a 12', 'an 80'])
    assert.match(race([...everyday(), five(3)], 8000).headline, /^Your training points to an 8 km race in /)
  })

  test('asks for the shortest run that would do', () => {
    const ask = (runs, m) => race(runs, m).detail
    assert.match(ask([five(3)], 42195), /^Run 10 km or further .* Your recent efforts are too short/)
    assert.match(ask([], 5000), /^Run 1 mile or further .* We have no recent effort to work from yet\.$/)
    assert.match(ask([], 22500), /^Run 5 km or further/)
    assert.match(ask([], 22510), /^Run 10 km or further/)
    assert.equal(raceRange({ runs: [five(3)], distanceM: 5000 }).headline, 'Pick a race distance first.')
  })

  test('asks in plain words for every distance, however long', () => {
    const REST = ' without stopping, or tell us a race result from the last 90 days. We have no recent effort to work from yet.'
    for (const [m, run] of [
      [500, '1 mile'], [5000, '1 mile'], [7242, '1 mile'], [7243, '5 km'], [22500, '5 km'], [45000, '10 km'], [45001, 'a half marathon'],
      [50000, 'a half marathon'], [94938, 'a half marathon'], [94939, 'a marathon'], [100000, 'a marathon'], [189877, 'a marathon'],
    ]) {
      assert.equal(race([], m).detail, `Run ${run} or further${REST}`, String(m))
    }
    assert.equal(race([], 50000).headline, 'We need a longer recent run before we can estimate a 50 km race.')
    // No run we time is longer than a marathon, so past four and a half marathons only a race result can help.
    // The distance is rounded up, so that a race of exactly that length is enough.
    const far = race([], 270000)
    assert.equal(far.headline, 'We need a long race result before we can estimate a 270 km race.')
    assert.equal(far.detail, 'Tell us a race result of 60.0 km or further from the last 90 days. We have no recent effort to work from yet.')
    assert.match(race([five(3)], 200000).detail, /^Tell us a race result of 44\.5 km or further from the last 90 days\. Your recent efforts are too short/)
    assert.match(race([], 189878).detail, /^Tell us a race result of 42\.2 km or further/)
    const told = (km) => race([], 200000, { declaredRace: { distanceM: km * 1000, timeSec: km * 400, date: ago(5) } }).status
    assert.deepEqual([told(44.5), told(44.4)], ['ok', 'needs_input'])
    for (const m of [500, 5000, 50000, 100000, 270000]) assert.doesNotMatch(`${race([], m).headline} ${race([], m).detail}`, /[a-z,] (?:Half|Marathon)/, String(m))
  })

  test('names a marathon and a half marathon in small letters inside a sentence', () => {
    const half = (more) => makeRun({ startAt: ago(3), distanceM: 21200, timerSec: 6300, efforts: [effort(21097.5, 6300)], ...more })
    assert.match(race([half()], 21097.5).detail, /^This comes from your fastest half marathon without stopping, 1:45:00 on 27 Jun\./)
    assert.match(race([half({ isRace: true, raceDistanceM: 21097.5, officialTimeSec: 6300 })], 42195).detail, /^This comes from your half marathon race, 1:45:00 on 27 Jun\./)
    const told = race([], 42195, { declaredRace: { distanceM: 42195, timeSec: 14400, date: '2026-06-01' } })
    assert.match(told.detail, /^This comes from the marathon race you told us about, 4:00:00 on 1 Jun\./)
    assert.equal(told.numbers[3].value, 'Marathon in 4:00:00')
    assert.match(race([makeRun({ startAt: ago(3), distanceM: 1700, timerSec: 480, efforts: [effort(1609.34, 450)] })], 5000).detail, /^This comes from your fastest 1 mile without stopping, 7:30 on/)
  })
})

describe('how sure a race estimate is', () => {
  const doubts = (runs, m, profile) => {
    const { detail } = race(runs, m, profile)
    return ['training run', 'very different distance', '45 days old', 'under half', 'last 30 days'].filter((words) => detail.includes(words))
  }
  test('two doubts are joined so that "it" is the estimate, and never the run named just before', () => {
    const sure = (runs, m) => race(runs, m).sure.replace('We are not very sure, because ', '')
    const SHORT_RUNS = 'your longest recent run is under half the race distance'
    assert.equal(sure([...everyday(), five(3)], 21097.5), `it comes from a training run and ${SHORT_RUNS}.`)
    assert.equal(sure([raced(3, { sport: 'treadmill' })], 10500), `it was on a treadmill and ${SHORT_RUNS}.`)
    assert.equal(sure([...everyday({ sport: 'treadmill' }), five(3, { sport: 'treadmill' })], 5000), 'it comes from a training run and it was on a treadmill.')
    // Without "it" the more important doubt stays in front.
    assert.equal(sure([raced(3)], 21097.5), `${SHORT_RUNS} and the race is a very different distance.`)
    assert.equal(sure([five(50)], 5000), 'we cannot tell yet how hard that run was for you and we have no runs from the last 30 days.')
    // Whoever the runner: one "and", no comma, and "it" only at the start of the reason or straight after another "it".
    const random = seeded(31)
    let joined = 0
    for (let i = 0; i < 600; i++) {
      const input = inventedRunner(random)
      for (const distanceM of [5000, 10000, 21097.5, 42195]) {
        const answer = raceRange({ ...input, distanceM })
        if (answer.confidence !== 'low' || answer.status !== 'ok') continue
        assert.match(answer.sure, /^We are not very sure, because [^,.]+\.$/)
        const parts = answer.sure.slice('We are not very sure, because '.length, -1).split(' and ')
        assert.ok(parts.length <= 2, answer.sure)
        if (parts.length === 2) joined += 1
        if (parts[1]?.startsWith('it ')) assert.ok(parts[0].startsWith('it '), answer.sure)
      }
    }
    assert.ok(joined > 200, `${joined} joined sentences`)
  })
  test('age counts after 45 days, a break after 30', () => {
    const busy = makeRun({ startAt: ago(1) })
    assert.deepEqual(doubts([raced(45), busy], 5000), [])
    assert.deepEqual(doubts([raced(46), busy], 5000), ['45 days old'])
    assert.deepEqual(doubts([raced(30)], 5000), [])
    assert.deepEqual(doubts([raced(31)], 5000), ['last 30 days'])
    assert.deepEqual(doubts([makeRun({ startAt: ago(35) })], 5000, { declaredRace: { distanceM: 5000, timeSec: 1500, date: ago(5) } }), [])
  })
  test('distance counts from well over double, or under half', () => {
    const long = makeRun({ startAt: ago(1), distanceM: 15000 })
    assert.deepEqual(doubts([raced(3), long], 11800), [])
    assert.deepEqual(doubts([raced(3), long], 12000), ['very different distance'])
    assert.deepEqual(doubts([raced(3), long], 2200), [])
    assert.deepEqual(doubts([raced(3), long], 2000), ['very different distance'])
  })
  test('the longest run may be recorded, told or a race, but not old', () => {
    const at = (distanceM, more = [], profile) => doubts([raced(3, { distanceM: 4990 }), ...more], distanceM, profile).includes('under half')
    assert.equal(at(9990), false) // under 10 km the longest run says little
    assert.equal(at(10000), true)
    assert.equal(at(9999), true)
    assert.equal(at(11000, [makeRun({ startAt: ago(89), distanceM: 5500 })]), false)
    assert.equal(at(11000, [makeRun({ startAt: ago(91), distanceM: 5500 })]), true)
    const told = (days) => ({ declaredLongestKm: 6, declaredLongestAt: ago(days) })
    assert.equal(at(11000, [], told(90)), false)
    assert.equal(at(11000, [], told(91)), true)
    assert.equal(at(11000, [], { declaredLongestKm: 6 }), true)
    const race10 = (date) => ({ declaredRace: { distanceM: 10000, date } })
    assert.equal(at(11000, [], race10(ago(90))), false)
    assert.equal(at(11000, [], race10(ago(91))), true)
    assert.equal(at(11000, [], { declaredRace: { date: ago(3) } }), true)
  })
})

describe('which efforts count', () => {
  const basis = (runs, m = 5000, profile = {}) => {
    const answer = race(runs, m, profile)
    return answer.basis && [answer.basis.kind, answer.basis.distanceM, answer.basis.sec]
  }
  test('up to four and a half times the distance', () => {
    assert.deepEqual(basis([five(3)], 22500), ['effort', 5000, 1500])
    assert.equal(basis([five(3)], 22600), null)
  })
  test('from 1,500 m up', () => {
    const run = (distanceM) => [raced(3, { distanceM, raceDistanceM: distanceM, officialTimeSec: 330 })]
    assert.deepEqual(basis(run(1500), 1500), ['race', 1500, 330])
    assert.equal(basis(run(1490), 1500), null)
  })
  test('a marked race without an official time is judged by the watch', () => {
    const run = (more) => raced(3, { distanceM: 5060, officialTimeSec: null, efforts: [effort(1609.34, 470), effort(5000, 1510)], ...more })
    assert.deepEqual(basis([run()]), ['race', 5000, 1510])
    assert.deepEqual(basis([run({ raceDistanceM: null })]), ['race', 5000, 1510])
    assert.deepEqual(basis([run({ raceDistanceM: 4900 })])[0], 'effort')
    assert.deepEqual(basis([run({ isRace: false })]), ['effort', 5000, 1510])
    // An official time no human could run is a typing mistake.
    assert.deepEqual(basis([run({ officialTimeSec: 151 })]), ['race', 5000, 1510])
  })
  test('an official time replaces that distance and longer, never the shorter efforts', () => {
    const run = raced(3, { distanceM: 10100, raceDistanceM: 10000, officialTimeSec: 3000, efforts: [effort(5000, 1300), effort(10000, 2900)] })
    assert.deepEqual(basis([run]), ['effort', 5000, 1300])
    assert.deepEqual(basis([{ ...run, efforts: [effort(10000, 2900)] }]), ['race', 10000, 3000])
    assert.deepEqual(basis([{ ...run, efforts: [effort(5000, 1300)] }], 10000)[2], 1300)
    assert.deepEqual(basis([{ ...run, raceDistanceM: null }], 10000)[1], 5000)
  })
  test('a told race needs a distance, a time and a fair date', () => {
    const told = (fields) => basis([], 5000, { declaredRace: { distanceM: 5000, timeSec: 1500, date: ago(10), ...fields } })
    assert.deepEqual(told({}), ['declared', 5000, 1500])
    assert.deepEqual(told({ date: ago(90) }), ['declared', 5000, 1500])
    assert.deepEqual(told({ date: ago(-1) }), ['declared', 5000, 1500])
    for (const fields of [{ distanceM: null }, { timeSec: null }, { date: null }, { date: ago(90, -1) }, { date: ago(-1.1) }, { timeSec: 300 }]) {
      assert.equal(told(fields), null, JSON.stringify(fields))
    }
    assert.deepEqual(range(race([], 5000, { declaredRace: { distanceM: 5000, timeSec: 1500, date: ago(-1) } })), [1448, 1500, 1552])
  })
})

describe('best times and scores', () => {
  test('of two equal times the first one keeps the record', () => {
    const runs = [makeRun({ id: 'b', startAt: ago(3), efforts: [effort(5000, 1500)] }), makeRun({ id: 'a', startAt: ago(9), efforts: [effort(5000, 1500)] })]
    const [record] = honestRecords({ runs }).records
    assert.deepEqual([record.nonstop.runId, record.watch.runId, record.differs], ['a', 'a', false])
  })
  test('a watch time without a pause figure hides nothing', () => {
    const [record] = honestRecords({ runs: [makeRun({ efforts: [{ distanceM: 5000, nonstopSec: 1500, watchSec: 1500 }] })] }).records
    assert.equal(record.watch.pausedSec, 0)
  })
  test('an unbroken time without a watch time is still a record', () => {
    const [record] = honestRecords({ runs: [makeRun({ efforts: [effort(5000, 1500, null)] })] }).records
    assert.deepEqual([record.nonstop.sec, record.watch, record.differs], [1500, null, false])
  })

  const guess = (fields = {}) => ({ distanceM: 5000, lowSec: 1490, highSec: 1510, madeAt: ago(20), ...fields })
  const score = (races, predictions = [guess()]) => scorePredictions({ races, predictions })
  test('newest race first, with everything the page shows', () => {
    const races = [raced(12, { id: 'old' }), raced(5, { id: 'new', officialTimeSec: 1530 })]
    const { items, hits, total } = score(races)
    assert.deepEqual([hits, total], [1, 2])
    assert.deepEqual(items.map((item) => item.raceRunId), ['new', 'old'])
    assert.deepEqual(items[0], {
      raceRunId: 'new', distanceM: 5000, date: ago(5), utcOffsetMin: 0, lowSec: 1490, highSec: 1510, actualSec: 1530, inside: false, missSec: 20, missPct: 1.3, reconstructed: false,
    })
  })
  test('a race is not scored without a time, and the watch stands in for a missing official one', () => {
    const watch = { officialTimeSec: null, efforts: [effort(1000, 290), effort(5000, 1500)] }
    assert.equal(score([raced(5, watch)]).items[0].actualSec, 1500)
    assert.equal(score([raced(5, { officialTimeSec: null, efforts: [effort(1000, 290)] })]).total, 0)
    assert.equal(score([raced(5, { ...watch, raceDistanceM: 4950 })], [guess({ distanceM: 4950 })]).items[0].actualSec, 1500)
    assert.equal(score([raced(5, { ...watch, raceDistanceM: 4890 })], [guess({ distanceM: 4890 })]).total, 0)
    assert.equal(score([raced(5, { isRace: false })]).total, 0)
    assert.equal(score([raced(5, { raceDistanceM: null })]).items[0].distanceM, 5000)
  })
  test('an estimate counts only for its own distance, and only when it is whole', () => {
    assert.equal(score([raced(5)], [guess({ distanceM: 5049 })]).total, 1)
    assert.equal(score([raced(5)], [guess({ distanceM: 5060 })]).total, 0)
    for (const fields of [{ lowSec: null }, { highSec: null }, { distanceM: null }, { madeAt: null }]) assert.equal(score([raced(5)], [guess(fields)]).total, 0)
    for (const name of ['at', 'createdAt', 'day', 'date']) assert.equal(score([raced(5)], [guess({ madeAt: undefined, [name]: ago(20) })]).total, 1)
  })
  test('of several estimates worked out afterwards, the latest counts', () => {
    const later = (days, lowSec) => guess({ madeAt: ago(days), lowSec, reconstructed: true })
    assert.equal(score([raced(5)], [later(9, 1400), later(7, 1450), later(8, 1420)]).items[0].lowSec, 1450)
  })
})
