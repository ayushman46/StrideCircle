import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { safeDistance } from '../../shared/engine/index.js'
import { inventedRunner, seeded } from './helpers.js'

const PAIN = 'You reported pain in the last 7 days. Rest until it settles. If it keeps coming back, see a physiotherapist.'
const PHYSIO = 'Please see a physiotherapist first. Until then, rest or keep any run short and easy.'
// Pain in no named place may be anything, so a doctor is named first.
const anyone = (text) => text.replace('a physiotherapist', 'a doctor or a physiotherapist')
const REASONS = [PAIN, PHYSIO, anyone(PAIN), anyone(PHYSIO)]
const SAME_PLACE = /^Your \w+ is where you told us about a past injury\. In one study of 224 runners, those who had been injured before were about twice as likely to be injured again, so it is worth being extra careful with it\. /
const GUIDE = 'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently.'

const nowIso = '2026-05-20T08:00:00Z'
const runs = [4, 8, 12, 16].map((ago, index) => ({
  id: `r${index}`,
  provider: 'coros',
  sport: 'run',
  startAt: new Date(Date.parse(nowIso) - ago * 864e5).toISOString(),
  utcOffsetMin: 0,
  distanceM: 8000,
  elapsedSec: 2900,
  timerSec: 2900,
}))
const checkIn = (pain) => ({ id: 'c', at: '2026-05-18T08:00:00Z', pain, area: 'calf', side: 'left' })

test('says to rest when a runner was sore this week, and only then', () => {
  assert.equal(safeDistance({ runs, checkIns: [checkIn(2)], nowIso }).rest, true)
  assert.equal(safeDistance({ runs, checkIns: [checkIn(1)], nowIso }).rest, false)
  assert.equal(safeDistance({ runs, checkIns: [], nowIso }).rest, false)
  assert.equal(safeDistance({ runs: [], checkIns: [checkIn(2)], nowIso }).rest, true)
})

test('a rest answer opens with the pain, before how the distance was worked out', () => {
  const answer = safeDistance({ runs, checkIns: [checkIn(2)], nowIso })
  assert.equal(answer.headline, 'Rest today, or keep any run short and easy.')
  assert.equal(
    answer.detail,
    `${PAIN} Your longest run in the last 30 days was 8.0 km on 4 May. We add 10% to that. A bigger jump was linked with more injuries in one large study. This uses 4 runs from the last 30 days, so we are fairly sure of the starting point.`,
  )
  assert.equal(answer.caveat, GUIDE)
  assert.equal(answer.limitKm, 8.8)
  assert.deepEqual(answer.numbers.at(-1), { label: 'Guide once you are free of pain', value: '8.8 km' })
})

test('with no distance to work out, the pain still comes first', () => {
  const answer = safeDistance({ runs: [], checkIns: [checkIn(2)], nowIso })
  assert.equal(answer.detail, `${PAIN} We have no recent runs to work from. One number from you is enough to start.`)
  assert.equal(answer.caveat, null)
  const away = safeDistance({ runs: runs.map((run) => ({ ...run, startAt: '2026-03-01T08:00:00Z' })), checkIns: [checkIn(2)], nowIso })
  assert.equal(away.headline, 'Rest today, and start short once the pain has gone.')
  assert.equal(
    away.detail,
    `${PAIN} Your last run we know of was on 1 Mar. After a break we cannot give a fair distance, so begin with a short, easy run and build from there.`,
  )
  assert.equal(away.caveat, null)
})

test('pain that needs a physiotherapist opens the answer in the same way', () => {
  const stopped = { id: 'c', at: '2026-05-10T08:00:00Z', pain: 3, area: 'calf', side: 'left' } // ten days ago
  const answer = safeDistance({ runs, checkIns: [stopped], nowIso })
  assert.equal(answer.rest, true)
  assert.ok(answer.detail.startsWith(`${PHYSIO} Your longest run in the last 30 days was 8.0 km`))
  assert.equal(answer.caveat, GUIDE)
})

test('a niggle is not a reason to rest: it opens the headline, and the detail stays where it was', () => {
  const answer = safeDistance({ runs, checkIns: [checkIn(1)], nowIso })
  assert.equal(answer.headline, 'You reported a calf niggle. Keep today short and easy, well under 8.8 km.')
  assert.ok(answer.detail.startsWith('Your longest run in the last 30 days was 8.0 km'))
  assert.equal(answer.caveat, GUIDE)
})

describe('rest, for 2,000 invented runners', () => {
  const random = seeded(53)
  const answers = Array.from({ length: 2000 }, () => inventedRunner(random)).map((input) => ({
    answer: safeDistance(input),
    // The same runner without a single check-in: what the answer is made of when nothing hurts.
    calm: safeDistance({ ...input, checkIns: [] }),
  }))
  const reasonIn = ({ detail }) => REASONS.find((text) => detail.startsWith(`${text} `)) ?? null
  const each = (check) => {
    for (const [i, pair] of answers.entries()) {
      try {
        check(pair)
      } catch (error) {
        error.message = `runner ${i}, ${pair.answer.status}: ${error.message}\n${pair.answer.detail}\n${pair.answer.caveat}`
        throw error
      }
    }
  }

  test('every kind of rest answer comes up often enough for this to mean something', () => {
    const count = { ...Object.fromEntries(REASONS.map((reason) => [reason, 0])), limit: 0, none: 0, calm: 0 }
    for (const { answer } of answers) {
      if (!answer.rest) count.calm += 1
      else {
        count[reasonIn(answer)] += 1
        count[answer.limitKm === null ? 'none' : 'limit'] += 1
      }
    }
    for (const [kind, seen] of Object.entries(count)) assert.ok(seen >= 20, `${kind}: ${seen}`)
  })
  test('`rest` is true exactly when the detail opens with the reason to rest', () => {
    each(({ answer }) => assert.equal(reasonIn(answer) !== null, answer.rest))
  })
  test('the reason is said once, and never again in the caution', () => {
    each(({ answer }) => {
      const text = `${answer.detail} ${answer.caveat ?? ''}`
      const said = REASONS.reduce((sum, reason) => sum + text.split(reason).length - 1, 0)
      assert.equal(said, answer.rest ? 1 : 0)
      if (answer.rest) assert.doesNotMatch(answer.caveat ?? '', /pain|physiotherapist|\brest\b/i)
    })
  })
  test('it stands before any of the 10% working', () => {
    each(({ answer }) => {
      if (!answer.rest || answer.limitKm === null) return
      const reason = reasonIn(answer)
      assert.equal(answer.detail.indexOf('Your longest run in the last 30 days was '), reason.length + 1)
      assert.ok(answer.detail.indexOf('We add 10% to that.') > reason.length)
    })
  })
  test('what follows is word for word the detail this runner would get without pain', () => {
    each(({ answer, calm }) => {
      const reason = reasonIn(answer)
      assert.equal(answer.detail, reason ? `${reason} ${calm.detail}` : calm.detail)
    })
  })
  test('the caution of a rest answer is the guide sentence, after an old injury in the same place, or nothing when there is no distance', () => {
    let samePlace = 0
    each(({ answer }) => {
      if (!answer.rest) return
      if (SAME_PLACE.test(answer.caveat ?? '')) samePlace += 1
      assert.equal(answer.caveat?.replace(SAME_PLACE, '') ?? null, answer.limitKm === null ? null : GUIDE)
    })
    assert.ok(samePlace >= 10, `in the place of an old injury: ${samePlace}`)
  })
  test('pain changes the words and never a number', () => {
    each(({ answer, calm }) => {
      for (const key of ['limitKm', 'longestKm', 'longestRunId', 'longestAt', 'basis', 'confidence', 'sure', 'planned']) {
        assert.deepEqual(answer[key], calm[key], key)
      }
      assert.deepEqual(answer.numbers.map((row) => row.value), calm.numbers.map((row) => row.value))
    })
  })
})

test('a past injury adds caution without changing the number', () => {
  const plain = safeDistance({ runs, checkIns: [], nowIso })
  const hurtBefore = safeDistance({ runs, checkIns: [], nowIso, profile: { pastInjuries: ['knee'] } })
  assert.equal(hurtBefore.limitKm, plain.limitKm)
  assert.equal(hurtBefore.limitKm, 8.8)
  assert.match(hurtBefore.caveat, /past injury/)
  assert.doesNotMatch(plain.caveat, /past injury/)
})
