import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkAiText, factsForAi } from '../../shared/engine/index.js'

const facts = {
  headline: '35 s per km slower than usual, with the heat the most likely reason.',
  numbers: [
    { label: 'This run', value: '5:52 /km' },
    { label: 'Race time', value: '23:48' },
    { label: 'Long race', value: '1:52:03' },
    { label: 'Distance', value: '8.8 km' },
    { label: 'Goal', value: '11.0 km' },
    { label: 'Climb', value: '1,250 m' },
    { label: 'Added on top', value: '10%' },
    { label: 'Runs compared', value: '6' },
    { label: 'Date', value: '12 Mar' },
    { label: 'Longest', value: '5 km' },
  ],
}
const accepts = (text) => assert.deepEqual(checkAiText(text, facts), { ok: true, reason: null }, text)
const rejects = (text, reason) => {
  const result = checkAiText(text, facts)
  assert.equal(result.ok, false, `should reject: ${text}`)
  if (reason) assert.equal(result.reason, reason, text)
}

describe('numbers', () => {
  test('numbers from the facts pass, however they are written', () => {
    accepts('You ran 8.8 km at 5:52 per km, about 35 seconds per km slower than usual.')
    accepts('That is 23:48 for the race, or 1:52:03 for the long one.')
    accepts('You climbed 1250 m. You climbed 1,250 m.')
    accepts('Your goal is 11 km, or 11.0 km.')
    accepts('We compared six runs. Six is enough for one fair answer.')
    accepts('Your fastest 5K. Your fastest five km.')
    accepts('We add 10% or 10 percent or ten per cent.')
    accepts('It was hot, so it felt harder than usual.')
  })
  test('invented numbers do not', () => {
    for (const text of [
      'You ran 9 km.',
      'You ran 8.7 km.',
      'Your time was 23:49.',
      'Your time was 23.48.',
      'Your time was 1:52.',
      'Your time was 23:48:00.',
      'Your pace was 5:12 per km.',
      'You climbed 12,500 m.',
      'You climbed 1.250 m.',
      'We compared seven runs.',
      'We compared twenty runs.',
      'We compared twenty-six runs.',
      'Try three easy runs.',
      'About 36 s slower.',
      'It was -5 C.',
      'Add 15%.',
      'You were 0.5 km short.',
    ]) {
      rejects(text, 'unknown_number')
    }
  })
  test('parts of a time are not free to reuse', () => {
    rejects('You ran for 23 minutes.', 'unknown_number')
    rejects('You ran for 48 minutes.', 'unknown_number')
    rejects('You took 52 seconds.', 'unknown_number')
  })
  test('the right number with the wrong unit is still wrong', () => {
    rejects('You were 35% slower.', 'unknown_number')
    rejects('You ran 10 km.', 'unknown_number')
    rejects('You ran 12 km.', 'unknown_number')
    rejects('Rest for 6 days.'.replace('6', '5'), 'unknown_number')
    rejects('Your pace was 23:48 per km.', 'unknown_number')
  })
  test('disguised digits', () => {
    rejects('You ran \uFF19 km.', 'unknown_number') // full-width 9
    rejects('You ran \u0669 km.', 'unexpected_content') // Arabic-Indic 9
    rejects('You ran 8\u200B8 km.', 'unknown_number') // zero-width space inside
    rejects('You ran \u00BD km more.')
  })
  test('vague amounts need a source too', () => {
    rejects('You were twice as slow.', 'unsupported_claim')
    rejects('Cut your distance by half.', 'unsupported_claim')
  })
  test('plain numbers in facts work with their keys', () => {
    const plain = { limitKm: 8.8, deltaPct: 7, midSec: 1428 }
    assert.equal(checkAiText('Up to 8.8 km, 7% slower, or 23:48.', plain).ok, true)
    assert.equal(checkAiText('You were 8.8% slower.', plain).ok, false)
    assert.equal(checkAiText('Run 7 km.', plain).ok, false)
  })
  test('no facts, no numbers', () => {
    for (const empty of [null, undefined, {}]) {
      assert.equal(checkAiText('You ran 5 km.', empty).ok, false)
      assert.equal(checkAiText('You ran well.', empty).ok, true)
    }
  })
})

describe('wording', () => {
  test('medical words', () => {
    for (const text of [
      'This looks like tendinitis.',
      'You may have a stress fracture.',
      'This could be shin splints.',
      'It is probably a calf strain.',
      'That sounds like runner\u2019s knee.',
      'Our diagnosis is simple.',
      'You may be overtraining.',
      'You were dehydrated.',
      'Take ibuprofen before the run.',
      'This will heal on its own.',
    ]) {
      rejects(text, 'medical_wording')
    }
  })
  test('promises', () => {
    for (const text of [
      'This prevents injury.',
      'This will help prevent any injuries.',
      'Follow this to avoid getting hurt.',
      'This lowers your injury risk.',
      'Stay injury-free with this plan.',
      'You will not get injured.',
      'We guarantee a faster time.',
      'You will definitely run faster.',
      'This distance is completely safe.',
      'It is safe to run through pain.',
      "It's safe to run today.",
      'You can run through the pain.',
      'You can keep going despite the niggle.',
      'Ignore the soreness.',
      'No pain, no gain.',
    ]) {
      rejects(text, 'guarantee_wording')
    }
  })
  test('saying it is not a guarantee is fine', () => {
    accepts('This is a guide, not a guarantee.')
  })
  test('recovery and injury are allowed only if our own text said so', () => {
    rejects('This was a good recovery run.', 'unsupported_claim')
    rejects('Watch out for injuries.', 'unsupported_claim')
    assert.equal(checkAiText('Bigger jumps were linked with more injuries.', { detail: 'linked with more injuries' }).ok, true)
  })
  test('empty, too long, or not text', () => {
    rejects('', 'empty')
    rejects('   ', 'empty')
    rejects(null, 'empty')
    rejects(42, 'empty')
    rejects('a'.repeat(601), 'too_long')
    accepts('a'.repeat(600))
  })
  test('links and markup', () => {
    rejects('See https://example.com for more.', 'unexpected_content')
    rejects('<b>Well done</b>', 'unexpected_content')
  })
})

describe('factsForAi', () => {
  test('copies finished text only', () => {
    const secret = {
      status: 'ok',
      headline: 'Up to 8.8 km is a sensible limit today.',
      detail: 'Ran at 2026-06-12T06:41:09.000Z by 1b4e28ba-2fa1-11d2-883f-0016d3cca427.',
      confidence: 'high',
      numbers: [{ label: 'Guide for today', value: '8.8 km', runId: 'run-9' }],
      reasons: [{ kind: 'heat', strength: 'likely', text: 'Hot.', numbers: [], note: 'private' }],
      longestRunId: 'run-9',
      longestAt: '2026-06-12T06:41:09.000Z',
      startLat: 12.3,
      name: 'Ada',
      note: 'private',
      run: { name: 'Lunch run' },
    }
    const out = factsForAi('safe', secret)
    assert.deepEqual(Object.keys(out), ['kind', 'status', 'confidence', 'headline', 'detail', 'numbers', 'reasons'])
    assert.deepEqual(out.numbers, [{ label: 'Guide for today', value: '8.8 km' }])
    const text = JSON.stringify(out)
    assert.doesNotMatch(text, /run-9|Ada|private|12\.3|Lunch|06:41|1b4e28ba/)
    assert.match(text, /2026-06-12/)
  })
  test('nothing in, nothing out', () => {
    assert.deepEqual(factsForAi('safe', null), { kind: 'safe' })
  })
})
