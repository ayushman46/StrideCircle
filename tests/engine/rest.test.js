import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { safeDistance } from '../../shared/engine/index.js'
import { inventedRunner, seeded } from './helpers.js'

// The reason not to run: what was reported and when, then what to do. Pain in no named place may be anything, so a
// doctor is named first.
const SAID = 'You reported [a-zA-Z ]*pain (?:today|yesterday|\\d+ days ago)\\.'
const WHOM = '(a doctor or )?a physiotherapist'
const KINDS = {
  sore: new RegExp(`^${SAID} Do not run until it has settled\\. Then check in without pain\\. (?:If it keeps coming back, see ${WHOM}\\.|If it still hurts, see ${WHOM}\\. You have not told us since that day that it has gone\\. If somebody has seen it already, go by what they told you\\.)`),
  seen: new RegExp(`^${SAID} Do not run until ${WHOM} has seen it, or until it has gone and you have checked in without pain(?:, tomorrow at the earliest)?\\.(?: You have not told us since that day that it has gone\\. If somebody has seen it already, go by what they told you\\.)?`),
  // Not a reason to rest: pain that stopped a run, and a check-in without pain since.
  later: new RegExp(`^${SAID} If it has not gone, do not run, and see ${WHOM}\\.`),
}
const PAIN = 'You reported left calf pain 2 days ago. Do not run until it has settled. Then check in without pain. If it keeps coming back, see a physiotherapist.'
const PHYSIO = 'You reported left calf pain 10 days ago. Do not run until a physiotherapist has seen it, or until it has gone and you have checked in without pain.'
const SAME_PLACE = /^Your \w+ is where you told us about a past injury\. In one study of 224 runners, those who had been injured before were about twice as likely to be injured again, so it is worth being extra careful with it\. /
const GUIDE = 'This is a guide, not a guarantee. It comes from one large study of other runners, and your body may respond differently. It knows your runs, not your health.'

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
  assert.equal(answer.headline, 'Do not run until it has settled.')
  assert.equal(
    answer.detail,
    `${PAIN} Your longest run in the last 30 days was 8.0 km on 4 May. We add 10% to that. Runs more than 10% longer were linked with more overuse injuries in one large study. ${GUIDE} This uses 4 runs from the last 30 days, so we are fairly sure of the starting point.`,
  )
  // Nothing stands under "do not run": the guide sentence is about the distance, and is with how it was worked out.
  assert.equal(answer.caveat, null)
  assert.equal(answer.limitKm, 8.8)
  assert.deepEqual(answer.numbers.at(-1), { label: 'Guide once you are free of pain', value: '8.8 km' })
})

test('with no distance to work out, the pain still comes first', () => {
  const answer = safeDistance({ runs: [], checkIns: [checkIn(2)], nowIso })
  assert.equal(answer.detail, `${PAIN} We have no recent runs to work from. One number from you is enough to start.`)
  assert.equal(answer.caveat, null)
  const away = safeDistance({ runs: runs.map((run) => ({ ...run, startAt: '2026-03-01T08:00:00Z' })), checkIns: [checkIn(2)], nowIso })
  assert.equal(away.headline, 'Do not run until it has settled.')
  assert.equal(
    away.detail,
    `${PAIN} Your last run we know of was on 1 Mar. After a break we cannot give a fair distance.`,
  )
  assert.equal(away.caveat, null)
})

test('pain that needs a physiotherapist opens the answer in the same way', () => {
  const stopped = { id: 'c', at: '2026-05-10T08:00:00Z', pain: 3, area: 'calf', side: 'left' } // ten days ago
  const answer = safeDistance({ runs, checkIns: [stopped], nowIso })
  assert.equal(answer.rest, true)
  assert.equal(answer.headline, 'Do not run today. Please see a physiotherapist first.')
  assert.ok(answer.detail.startsWith(`${PHYSIO} Your longest run in the last 30 days was 8.0 km`))
  assert.equal(answer.caveat, null)
  assert.ok(answer.detail.includes(GUIDE))
  assert.doesNotMatch(`${answer.headline} ${answer.detail}`, /short and easy/)
})

test('a niggle is not a reason to rest: it opens the headline, and the detail stays where it was', () => {
  const answer = safeDistance({ runs, checkIns: [checkIn(1)], nowIso })
  assert.equal(answer.headline, 'You reported a little left calf pain. Keep today short and easy: 4.8 km or less.')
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
  const kindOf = ({ detail }) => Object.keys(KINDS).find((kind) => KINDS[kind].test(detail)) ?? null
  const reasonIn = ({ detail }) => Object.values(KINDS).map((kind) => kind.exec(detail)?.[0]).find(Boolean) ?? null
  const withDoctor = (answer) => /a doctor or a physiotherapist/.test(reasonIn(answer) ?? '')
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
    const count = { sore: 0, seen: 0, later: 0, 'sore, a doctor': 0, 'seen, a doctor': 0, limit: 0, none: 0, calm: 0 }
    for (const { answer } of answers) {
      const kind = kindOf(answer)
      if (kind) count[kind] += 1
      if (kind && kind !== 'later' && withDoctor(answer)) count[`${kind}, a doctor`] += 1
      if (!answer.rest) count.calm += 1
      else count[answer.limitKm === null ? 'none' : 'limit'] += 1
    }
    for (const [kind, seen] of Object.entries(count)) assert.ok(seen >= 20, `${kind}: ${seen}`)
  })
  test('`rest` is true exactly when the detail opens with the reason to rest', () => {
    each(({ answer }) => assert.equal(['sore', 'seen'].includes(kindOf(answer)), answer.rest))
  })
  test('the reason is said once, and never again in the caution', () => {
    each(({ answer }) => {
      const text = `${answer.detail} ${answer.caveat ?? ''}`
      const said = text.split('Do not run until').length - 1
      assert.equal(said, answer.rest ? 1 : 0)
      // And a rest answer never says "short and easy", in the headline or under it.
      if (answer.rest) assert.doesNotMatch(`${answer.headline} ${text}`, /short and easy|keep it easy/i)
      if (answer.rest) assert.doesNotMatch(answer.caveat ?? '', /pain|physiotherapist|\brest\b/i)
    })
  })
  test('it stands before any of the 10% working', () => {
    each(({ answer }) => {
      if (!answer.rest || answer.limitKm === null) return
      const reason = reasonIn(answer)
      assert.equal(answer.detail.indexOf('Your longest run in the last 30 days was '), reason.length + 1)
      assert.ok(answer.detail.search(/We (?:normally )?add 10% to that\./) > reason.length)
    })
  })
  test('what follows is word for word the detail this runner would get without pain', () => {
    each(({ answer, calm }) => {
      const reason = reasonIn(answer)
      // But for one clause: nobody is told to begin with a short, easy run in the breath after being told not to run.
      let plain = /^(?:Do not run|You reported)/.test(answer.headline) ? calm.detail.replace(', so begin with a short, easy run and build from there', '') : calm.detail
      // And the guide sentence, which a rest answer keeps with the working and not under "do not run".
      if (answer.rest && answer.limitKm !== null) plain = plain.replace(/one large study\. (Your longest run went up .*? finding of the study\. )?/, `$&${GUIDE} `)
      assert.equal(answer.detail, reason ? `${reason} ${plain}` : plain)
    })
  })
  test('the caution of a rest answer is an old injury in the same place or nothing, and the guide sentence is with the working', () => {
    let samePlace = 0
    each(({ answer }) => {
      if (!answer.rest) return
      if (SAME_PLACE.test(`${answer.caveat} `)) samePlace += 1
      assert.equal((answer.caveat ? `${answer.caveat} ` : '').replace(SAME_PLACE, ''), '')
      assert.equal(answer.detail.split(GUIDE).length - 1, answer.limitKm === null ? 0 : 1)
    })
    assert.ok(samePlace >= 10, `in the place of an old injury: ${samePlace}`)
  })
  test('pain changes the words and never a number of the limit; a short day adds its own figure below it', () => {
    each(({ answer, calm }) => {
      for (const key of ['limitKm', 'longestKm', 'longestRunId', 'longestAt', 'basis', 'confidence', 'sure']) {
        assert.deepEqual(answer[key], calm[key], key)
      }
      const { short, ...planned } = answer.planned ?? {}
      assert.deepEqual(planned, calm.planned ?? {})
      assert.equal(typeof short, answer.shortKm !== null && answer.planned ? 'boolean' : 'undefined')
      const own = (row) => row.label !== 'Short for you today'
      assert.deepEqual(answer.numbers.filter(own).map((row) => row.value), calm.numbers.map((row) => row.value))
      assert.equal(answer.numbers.every(own), answer.shortKm === null)
      assert.equal(calm.shortKm, null)
      if (answer.shortKm !== null) assert.ok(answer.shortKm > 0 && answer.shortKm <= Math.max(0.1, answer.limitKm))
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
