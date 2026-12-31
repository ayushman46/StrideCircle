import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as engine from '../../shared/engine/index.js'
import { inventedRunner, seeded, strings } from './helpers.js'
import { CASES } from './rewordings-by-hand.js'
import { fairly, joined, saysNo, sentencesOf, withNoAdded, withoutOurNo } from './rewordings.js'

// What our text says is not so must stay not so, and what it says is so must stay so. An AI sentence that loses one of our
// negations, turns it round or adds one is refused, and the runner reads our own text instead.

const passes = (text, facts) => engine.checkAiText(text, facts).ok
const shape = (text) => text.replace(/\d+(?:[.:,]\d+)*/g, '#')

/** Every kind of answer the engine gives, with the facts an AI would be handed. */
function answersFor(data) {
  const answers = []
  for (const plannedKm of [undefined, 3, 8, 15, 40]) answers.push(['safe', engine.safeDistance({ ...data, plannedKm })])
  for (const run of data.runs.slice(0, 6)) answers.push(['run', engine.explainRun({ run, ...data })])
  for (const distanceM of [1000, 5000, 10000, 21097.5, 42195, 60000, 250000]) answers.push(['race', engine.raceRange({ ...data, distanceM })])
  answers.push(['pain', engine.painPattern(data)], ['weekly', engine.weeklyAction(data)])
  const plan = engine.simplePlan(data)
  answers.push(['plan', { headline: plan.note, detail: [...new Set(plan.days.map((day) => day.note).filter(Boolean))].join(' ') }])
  return answers.map(([kind, answer]) => [kind, engine.factsForAi(kind, answer)])
}

/**
 * For each sentence in each answer: the sentence itself, every way the rules can lose or flip its negation, every way they
 * can add one, and its fair rewordings. One of each kind per sentence shape and shape of answer, which is some tens of
 * thousands of checks.
 */
function everything(runners, seed) {
  const random = seeded(seed)
  const seen = new Set()
  const found = { own: [], lost: [], added: [], fair: [], shapes: new Set(), negated: new Set() }
  const keep = (group, text, facts, factsShape, from) => {
    const key = `${group}|${shape(text)}|${factsShape}`
    if (seen.has(key)) return
    seen.add(key)
    found[group].push({ text, facts, from })
  }
  for (let i = 0; i < runners; i++) {
    for (const [kind, facts] of answersFor(inventedRunner(random))) {
      const factsShape = shape(JSON.stringify(facts))
      const ours = [...new Set(strings(facts).flatMap(sentencesOf))].filter((sentence) => /[a-z]{3}/.test(sentence) && /[.?:]$/.test(sentence))
      for (const sentence of ours) {
        found.shapes.add(shape(sentence))
        keep('own', sentence, facts, factsShape, sentence)
        if (saysNo(sentence)) {
          found.negated.add(shape(sentence))
          for (const turned of withoutOurNo(sentence)) {
            if (ours.includes(turned)) continue
            keep('lost', turned, facts, factsShape, sentence)
            // The same sentence turned round and then said in other words is still turned round.
            for (const again of fairly(turned).slice(0, 3)) keep('lost', again, facts, factsShape, sentence)
          }
        } else {
          for (const denied of withNoAdded(sentence)) if (!ours.includes(denied)) keep('added', denied, facts, factsShape, sentence)
        }
        for (const text of fairly(sentence)) keep('fair', text, facts, factsShape, sentence)
      }
      if (kind === 'plan') continue
      const whole = sentencesOf([facts.headline, facts.detail].filter(Boolean).join(' '))
      for (let j = 0; j + 1 < whole.length; j++) {
        if (/[.]$/.test(whole[j])) keep('fair', joined(whole[j], whole[j + 1]), facts, factsShape, 'two sentences joined')
      }
    }
  }
  return found
}

const examples = (list) => [...new Set(list.map(({ text, from }) => `${text}   (from: ${from})`))].slice(0, 12).join('\n')

describe('every sentence the engine can write', () => {
  const found = everything(250, 21)

  test('there are enough of them, with every negator the engine uses', () => {
    assert.ok(found.shapes.size > 250 && found.negated.size > 60, `${found.shapes.size} shapes, ${found.negated.size} with a negation`)
    const negated = [...found.negated].join(' ').toLowerCase()
    for (const word of ['not', 'cannot', 'no', 'never', 'without', 'nothing', 'none', 'does not', 'do not', 'are not very sure', 'is not', 'have not']) {
      assert.match(negated, new RegExp(`\\b${word}\\b`), word)
    }
    assert.ok(found.lost.length > 15000 && found.added.length > 5000 && found.fair.length > 5000, `${found.lost.length} ${found.added.length} ${found.fair.length}`)
  })

  test('passes as we wrote it', () => {
    const refused = found.own.filter(({ text, facts }) => !passes(text, facts))
    assert.equal(refused.length, 0, examples(refused))
  })

  test('is refused with its "not", "no", "never" or "without" lost or turned round', () => {
    const passed = found.lost.filter(({ text, facts }) => passes(text, facts))
    assert.equal(passed.length, 0, `${passed.length} of ${found.lost.length} passed:\n${examples(passed)}`)
  })

  test('is refused with a "not", "no", "never" or "without" that we did not write', () => {
    const passed = found.added.filter(({ text, facts }) => passes(text, facts))
    assert.equal(passed.length, 0, `${passed.length} of ${found.added.length} passed:\n${examples(passed)}`)
  })

  test('still passes in other words that mean the same, for nine in ten of those that say no', () => {
    const rate = (list) => list.filter(({ text, facts }) => passes(text, facts)).length / list.length
    const withNo = found.fair.filter(({ text }) => saysNo(text.replace(/n't\b/g, ' not').replace(/\bcan not\b/g, 'cannot')))
    const explained = found.fair.filter(({ facts }) => facts.kind === 'run')
    assert.ok(withNo.length > 2000 && explained.length > 2000, `${withNo.length} ${explained.length}`)
    // Before this check the three figures were 0.84, 0.92 and 0.87. Orders such as "Rest until it settles" never pass reworded.
    assert.ok(rate(withNo) > 0.8, `with a negation: ${rate(withNo)}`)
    assert.ok(rate(explained) > 0.88, `explanations of a run, the only kind an AI rewords today: ${rate(explained)}`)
    assert.ok(rate(found.fair) > 0.84, `all: ${rate(found.fair)}`)
  })
})

describe('rewordings written by hand, the way a model writes them', () => {
  for (const { name, kind, answer, fair, lost = [], turned } of CASES) {
    const facts = engine.factsForAi(kind, answer)
    const reason = (text) => engine.checkAiText(text, facts).reason
    test(`${name}: fair ones pass, and nothing turned round does`, () => {
      for (const text of [answer.headline, answer.detail, answer.caveat].filter(Boolean)) assert.equal(reason(text), null, text)
      for (const text of fair) assert.equal(reason(text), null, text)
      for (const text of turned) assert.notEqual(reason(text), null, text)
      // Fair as well, but too near to a sentence turned round to tell apart. Move one to `fair` if it starts to pass.
      for (const text of lost) assert.equal(reason(text), 'unsupported_claim', text)
    })
  }
  test('nine in ten of the fair ones pass', () => {
    const fair = CASES.reduce((sum, item) => sum + item.fair.length, 0)
    const lost = CASES.reduce((sum, item) => sum + (item.lost ?? []).length, 0)
    const turned = CASES.reduce((sum, item) => sum + item.turned.length, 0)
    assert.ok(fair + lost >= 100 && turned >= 130, `${fair} ${lost} ${turned}`)
    assert.ok(fair / (fair + lost) >= 0.9, `${fair} of ${fair + lost}`)
  })
})

describe('how a statement is matched with ours', () => {
  const facts = (...sentences) => ({ detail: sentences.join(' ') })
  const reason = (text, ...ours) => engine.checkAiText(text, facts(...ours)).reason
  // A sentence that starts with "Sleep" reads as an order, so the subject here is the heat.
  const OURS = ['The heat does not explain the difference.', 'The hills explain a part.', 'It is a fine route.']

  test('a denial is ours only with the same subject, the same thing denied and nothing more', () => {
    assert.equal(reason('The heat does not explain it.', ...OURS), null)
    assert.equal(reason("The heat doesn't explain the difference.", ...OURS), null)
    assert.equal(reason('The hills do not explain the difference.', ...OURS), 'unsupported_claim')
    assert.equal(reason('It does not explain the difference.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat does not explain the route.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat does not explain the difference, and the hills do not explain a part.', ...OURS), 'unsupported_claim')
  })
  test('a list of subjects may be said one at a time, but each one whole', () => {
    const list = 'Heart rate, heat and sleep do not explain the difference.'
    for (const text of ['Heat does not explain the difference.', 'Heat and sleep do not explain the difference.', 'Heart rate does not explain it.']) {
      assert.equal(reason(text, list), null, text)
    }
    assert.equal(reason('The rate does not explain the difference.', list), 'unsupported_claim')
    assert.equal(reason('Hills do not explain the difference.', `${list} Hills are fine.`), 'unsupported_claim')
  })
  test('two negators are not one, and one is not none', () => {
    assert.equal(reason('The heat does not explain no difference.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat cannot not explain the difference.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat does explain the difference.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat explains the difference.', ...OURS), 'unsupported_claim')
  })
  test('the count of negators, and the word the denial turns on, are part of what is repeated', () => {
    // Each pair of words here is ours ("not explain", "no difference"), so only the count tells them apart.
    const ours = ['The heat does not explain the difference.', 'There is no difference in pace.']
    assert.equal(reason('The heat does not explain it.', ...ours), null)
    assert.equal(reason('The heat does not explain no difference.', ...ours), 'unsupported_claim')
    // The same words, with something else denied.
    const one = 'The heat does not explain the difference in pace.'
    assert.equal(reason('The heat does not explain the pace difference.', one), null)
    assert.equal(reason('The heat is not in the pace difference.', one), 'unsupported_claim')
  })
  test('a second half that says yes is read on its own, whatever its verb', () => {
    const ours = 'Long runs do not tire the legs.'
    assert.equal(reason('Long runs do not tire the legs here.', ours), null)
    assert.equal(reason('Long runs do not tire the legs and the legs tire long runs.', ours), 'unsupported_claim')
  })
  test('a statement of ours may be said again, however near it is to one that we deny', () => {
    const ours = ['The stop is not counted in the pace.', 'That is counted in the pace.']
    assert.equal(reason('Also, that is counted in the pace.', ...ours), null)
    assert.equal(reason('Also, the stop is counted in the pace.', ...ours), 'unsupported_claim')
  })
  test('what we deny of one thing may be said of another that we do say it of', () => {
    assert.equal(reason('The hills explain a part of it.', ...OURS), null)
    assert.equal(reason('The heat explains a part.', ...OURS), 'unsupported_claim')
    assert.equal(reason('The heat and the hills explain a part.', ...OURS), 'unsupported_claim')
  })
  test('what we assert may not be denied in a sentence that repeats another denial of ours', () => {
    const ours = ['We are fairly sure of the start.', 'It cannot prove what caused the change.']
    assert.equal(reason('It cannot prove what caused the change.', ...ours), null)
    assert.equal(reason('It cannot show what caused the change.', ...ours), null)
    assert.equal(reason('We cannot be sure what caused the change.', ...ours), 'unsupported_claim')
    assert.equal(reason('We are not sure.', ...ours), 'unsupported_claim')
  })
  test('a doubt of our own may be added only where our text is unsure, and never against what it is sure of', () => {
    assert.equal(reason('A short night may be part of it, but we cannot be sure.', 'A short night may be part of it.'), null)
    assert.equal(reason('A short night is part of it, but we cannot be sure.', 'A short night is part of it.'), 'unsupported_claim')
    assert.equal(reason('A short night may be part of it, but we cannot be sure.', 'A short night may be part of it.', 'We are sure of the start.'), 'unsupported_claim')
    assert.equal(reason('A short night may be part of it, but it cannot be a short night.', 'A short night may be part of it.'), 'unsupported_claim')
  })
  test('what we cannot tell may be said as a general remark, and not as what happened', () => {
    const ours = ['You slept 5 h the night before.', 'Short sleep can make running feel harder, but we cannot tell if it did here.']
    assert.equal(reason('Short sleep can make running feel harder.', ...ours), null)
    assert.equal(reason('You slept 5 h the night before, and short sleep may make running feel harder.', ...ours), null)
    assert.equal(reason('We cannot tell if short sleep made running feel harder here.', ...ours), null)
    for (const text of [
      'Short sleep made running feel harder.', 'The short night made it harder.', 'You slept 5 h, so running felt harder.', 'We can tell it did here.',
      // A "may" in one half does not cover a claim in the other.
      'You may be fine, and short sleep made running feel harder.',
    ]) {
      assert.equal(reason(text, ...ours), 'unsupported_claim', text)
    }
    // With no word for an effect in it, the remark is still not to be said as what happened.
    const sore = 'Legs are often still sore after that, but we cannot tell if yours were.'
    assert.equal(reason('Legs are often still sore after that.', sore), null)
    assert.equal(reason('Your legs were still sore.', sore), 'unsupported_claim')
  })
  test('"X, not Y" keeps its Y, and its X', () => {
    const ours = ['This uses the distance you told us, not a recorded run.', 'Your last recorded run was long ago.']
    assert.equal(reason('This uses the distance you told us and not a recorded run.', ...ours), null)
    assert.equal(reason('Your last recorded run was long ago.', ...ours), null)
    assert.equal(reason('This uses the distance you told us, a recorded run.', ...ours), 'unsupported_claim')
    assert.equal(reason('This uses a recorded run, not the distance you told us.', ...ours), 'unsupported_claim')
    assert.equal(reason('This uses a recorded run.', ...ours), 'unsupported_claim')
    // What stands in front of the "not" has to be ours as well.
    assert.equal(reason('This is a good thing, not a recorded run.', ...ours), 'unsupported_claim')
  })
  test('small words alone are enough to see a "without" turned into a "with"', () => {
    const ours = 'Leave long runs until you have had two weeks without it.'
    assert.equal(reason('Leave long runs until you have had two weeks with it.', ours), 'unsupported_claim')
    assert.equal(reason('Leave long runs until you have had two weeks without it, as we said.', ours), 'unknown_word')
    assert.equal(reason('They have been there without it.', ours), 'unsupported_claim')
  })
  test('a word that is too general to be the subject does not make a sentence one of ours turned round', () => {
    const ours = ['Pace is measured without the time you were stopped.', 'It cannot prove what caused the change in pace.', 'Your usual pace is 5:30 /km.', 'A small step, and slower.']
    for (const text of ['This time you were slower.', 'Your pace this time was close to your usual pace.', 'The change in pace was small.']) {
      assert.equal(reason(text, ...ours), null, text)
    }
    assert.equal(reason('Pace is measured with the time you were stopped.', ...ours), 'unsupported_claim')
    assert.equal(reason('The heat caused the change in pace.', ...ours, 'The heat was high.'), 'unsupported_claim')
  })
})
