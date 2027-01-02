import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { explainRun, raceRange, safeDistance } from '../../shared/engine/index.js'
import { ago, effort, inventedRunner, makeRun, NOW, seeded, weather } from './helpers.js'

// `sure` is the sentence in `detail` that says how sure we are, on its own, so a page can show it apart from the reason.
// It is never a second wording: the same sentence stays in `detail`, and it always says what `confidence` says.

const SAYS = {
  high: /\bfairly sure\b/,
  medium: /\bmoderately sure\b/,
  // Three ways to say that we know little: of a reason, of a distance the runner typed in, and of a change nothing explains.
  low: /\bnot very sure\b|\brough guide\b|\bnot guessing further\b/,
}
const ANY = /\bsure\b|\brough guide\b|\bnot guessing further\b/
const DISTANCES = [5000, 10000, 21097.5, 42195]

/** Every answer that has a `confidence`, for one runner: today's distance, four race distances and the latest three runs. */
function answersFor(input) {
  return [
    ['safe', safeDistance(input)],
    ['safe', safeDistance({ ...input, plannedKm: 12 })],
    ...DISTANCES.map((distanceM) => ['race', raceRange({ ...input, distanceM })]),
    ...input.runs.slice(0, 3).map((run) => ['run', explainRun({ run, runs: input.runs, checkIns: input.checkIns })]),
  ]
}

describe('how sure we are, for 2,000 invented runners', () => {
  const random = seeded(31)
  const all = Array.from({ length: 2000 }, () => inventedRunner(random)).flatMap(answersFor)
  const each = (check) => {
    for (const [kind, answer] of all) {
      try {
        check(kind, answer)
      } catch (error) {
        error.message = `${kind}, ${answer.status}, ${answer.confidence}: ${error.message}\n${answer.detail}`
        throw error
      }
    }
  }

  test('every way of being sure, and of saying nothing, comes up often enough for this to mean something', () => {
    const count = {}
    for (const [kind, answer] of all) {
      const key = `${kind} ${answer.sure === null ? 'none' : answer.confidence}`
      count[key] = (count[key] ?? 0) + 1
    }
    for (const kind of ['safe', 'race', 'run']) {
      for (const level of ['high', 'medium', 'low', 'none']) {
        assert.ok(count[`${kind} ${level}`] >= 50, `${kind} ${level}: ${count[`${kind} ${level}`] ?? 0}`)
      }
    }
  })

  test('the field is always there: one whole sentence, or null', () => {
    each((kind, { sure }) => {
      assert.ok(sure === null || typeof sure === 'string')
      if (sure !== null) assert.match(sure, /^[A-Z][^.!?]+\.$/)
    })
    for (const [, answer] of all) assert.ok(Object.hasOwn(answer, 'sure'))
  })

  test('the sentence stands word for word in the detail, once', () => {
    each((kind, { sure, detail }) => {
      if (sure === null) return
      assert.equal(detail.split(sure).length, 2)
      // As a sentence of its own, not as part of a longer one.
      const at = detail.indexOf(sure)
      assert.ok(at === 0 || detail.slice(at - 2, at) === '. ')
      assert.ok(at + sure.length === detail.length || detail[at + sure.length] === ' ')
    })
  })

  test('it says what `confidence` says, and nothing of another level', () => {
    each((kind, { sure, confidence }) => {
      if (sure === null) return
      for (const level of Object.keys(SAYS)) {
        if (level === confidence) assert.match(sure, SAYS[level])
        else assert.doesNotMatch(sure, SAYS[level])
      }
    })
  })

  test('null means the detail has no such sentence, and only where it should have none', () => {
    each((kind, answer) => {
      if (answer.sure !== null) return assert.equal(answer.status, 'ok')
      assert.doesNotMatch(answer.detail, ANY)
      if (answer.status !== 'ok') return
      // The one finished answer without it: an ordinary run, with plenty to compare it with.
      assert.deepEqual([kind, answer.verdict, answer.confidence], ['run', 'usual', 'high'])
    })
  })

  test('a detail holds no other sentence on how sure we are', () => {
    each((kind, { sure, detail }) => {
      if (sure !== null) assert.doesNotMatch(detail.replace(sure, ''), ANY)
    })
  })
})

describe('the exact sentences', () => {
  const steady = (count) => Array.from({ length: count }, (_, i) => makeRun({ startAt: ago(2 + i * 3), distanceM: 8000 }))
  const safe = (input) => safeDistance({ runs: [], profile: {}, checkIns: [], nowIso: NOW, ...input })

  test('the distance for today', () => {
    assert.equal(safe({ runs: steady(4) }).sure, 'This uses 4 runs from the last 30 days, so we are fairly sure of the starting point.')
    assert.equal(safe({ runs: steady(2) }).sure, 'This uses 2 runs from the last 30 days, so we are only moderately sure.')
    assert.equal(safe({ runs: steady(1) }).sure, 'This uses 1 run from the last 30 days, so we are only moderately sure.')
    const told = safe({ profile: { declaredLongestKm: 9, declaredLongestAt: ago(3) } })
    assert.equal(told.sure, 'This uses the distance you told us, not a recorded run, so take it as a rough guide.')
    assert.equal(told.confidence, 'low')
    assert.equal(safe({}).sure, null)
    assert.equal(safe({ runs: [makeRun({ startAt: ago(50) })] }).sure, null)
  })

  test('the detail is the same text as before, with the sentence still in it', () => {
    const answer = safe({ runs: steady(4) })
    assert.equal(
      answer.detail,
      'Your longest run in the last 30 days was 8.0 km on 19 Jun. We add 10% to that. Runs more than 10% longer were linked with more overuse injuries in one large study. This uses 4 runs from the last 30 days, so we are fairly sure of the starting point.',
    )
    assert.ok(answer.detail.endsWith(answer.sure))
  })

  test('a race time', () => {
    const race = (runs, distanceM = 5000) => raceRange({ runs, profile: {}, distanceM, nowIso: NOW })
    const raced = makeRun({ startAt: ago(6), isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
    const high = race([raced])
    assert.equal(high.sure, 'We are fairly sure, because it comes from a recent race of a similar length.')
    assert.equal(high.detail, `This comes from your 5 km race, 25:00 on 24 Jun. ${high.sure}`)
    assert.equal(race([{ ...raced, sport: 'treadmill' }]).sure, 'We are moderately sure, because it was on a treadmill.')
    assert.equal(
      race([raced], 21097.5).sure,
      'We are not very sure, because your longest recent run is under half the race distance and the race is a very different distance.',
    )
    assert.match(race([makeRun({ startAt: ago(6), efforts: [effort(5000, 1650)] })]).sure, /^We are not very sure, because .+\.$/)
    assert.equal(race([]).sure, null)
    assert.equal(raceRange({}).sure, null)
  })

  test('why a run went the way it did', () => {
    const history = (count) =>
      Array.from({ length: count }, (_, i) =>
        makeRun({ startAt: ago(10 + i * 4), pace: 328 + (i % 3) * 2, weather: weather(14 + (i % 3)), elevationGainM: 20, sleepMin: 440 }),
      )
    const explain = (fields, count = 6) => {
      const run = makeRun({ startAt: ago(1), weather: weather(15), elevationGainM: 20, sleepMin: 440, ...fields })
      return explainRun({ run, runs: [...history(count), run], checkIns: [] })
    }
    assert.equal(explain({ pace: 360, elevationGainM: 200 }).sure, 'We are fairly sure, because there are plenty of similar runs to compare with.')
    assert.equal(explain({ pace: 360, elevationGainM: 200 }, 4).sure, 'We are moderately sure, because there are only a few similar runs to compare with.')
    assert.equal(explain({ pace: 360, sleepMin: 300 }).sure, 'We are not very sure, because we cannot measure how much that mattered.')
    assert.equal(explain({ pace: 400 }).sure, 'We are not guessing further, because many everyday things never show up in the data.')
    assert.equal(explain({ pace: 330 }, 4).sure, 'We are moderately sure, because there are only a few similar runs to compare with.')
    // An ordinary run with plenty to compare it with: nothing to add, so no sentence and no field.
    const usual = explain({ pace: 330 })
    assert.deepEqual([usual.verdict, usual.confidence, usual.sure], ['usual', 'high', null])
    assert.equal(explain({ pace: 330 }, 2).sure, null)
  })
})
