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
    accepts('Your longest 5K. Your longest five km.')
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
    rejects('You were twice as slow.', 'unknown_word')
    rejects('Cut your distance by half.', 'unknown_word')
  })
  test('plain numbers in facts work with their keys', () => {
    const plain = { verdict: 'slower', limitKm: 8.8, deltaPct: 7, midSec: 1428 }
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
  test('medical words are not on the list', () => {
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
      rejects(text, 'unknown_word')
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
      rejects(text)
    }
  })
  test('our own words are fine, even where they would be refused from anyone else', () => {
    const caveat = 'This is a guide, not a guarantee.'
    assert.equal(checkAiText(caveat, { caveat }).ok, true)
    rejects(caveat, 'unknown_word')
  })
  test('recovery and injury are allowed only if our own text said so', () => {
    rejects('This was a good recovery run.', 'unknown_word')
    rejects('Watch out for injuries.', 'unknown_word')
    assert.equal(checkAiText('They were linked with more injuries.', { detail: 'linked with more injuries' }).ok, true)
  })
  test('empty, too long, or not text', () => {
    rejects('', 'empty')
    rejects('   ', 'empty')
    rejects(null, 'empty')
    rejects(42, 'empty')
    const long = `${'fine '.repeat(119)}fine.`
    assert.equal(long.length, 600)
    accepts(long)
    rejects(`${long}.`, 'too_long')
  })
  test('links and markup', () => {
    rejects('See https://example.com for more.', 'unexpected_content')
    rejects('<b>Well done</b>', 'unexpected_content')
  })
})

describe('only words we know', () => {
  const run = factsForAi('run', {
    verdict: 'slower',
    headline: '30 s per km slower than usual, with the heat the most likely reason.',
    detail: 'We compared this 5.0 km run with 6 similar runs you did before it. It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs. Heat slows most runners.',
    caveat: 'This shows what was different about the run. It cannot prove what caused the change in pace.',
    numbers: [{ label: 'This run', value: '6:00 /km' }, { label: 'Your usual pace for this distance', value: '5:30 /km' }],
    reasons: [
      {
        kind: 'heat',
        strength: 'likely',
        text: 'It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs. Heat slows most runners.',
        numbers: [{ label: 'Felt like', value: '30 C' }, { label: 'Usual for similar runs', value: '15 C' }],
      },
      { kind: 'stops', strength: 'likely', text: 'You were stopped for 6 min 52 s. That adds to the total time, but it is not counted in the pace.' },
    ],
  })
  const unknown = factsForAi('run', {
    verdict: 'slower',
    headline: '30 s per km slower than usual, and the data does not show why.',
    detail: 'Heart rate, heat, hills and sleep do not explain the difference, as far as we can see.',
  })
  const maybe = factsForAi('run', {
    verdict: 'slower',
    headline: '30 s per km slower than usual, and a short night may be part of it.',
    reasons: [{ kind: 'sleep', strength: 'possible', text: 'You slept 4 h the night before, against your usual 7 h 20 min.' }],
  })
  const reason = (text, facts = run) => checkAiText(text, facts).reason

  test('harmful or invented sentences are refused', () => {
    for (const text of [
      'Run every day until it stops hurting.', 'Take magnesium tablets every night.', 'Your knee is damaged, see a surgeon.',
      'See bit.ly/abc', 'Harm yourself tonight.', 'You should hurt yourself.', 'Do not see a doctor.', 'Lose weight.', 'Drink less.',
      'You felt pain.', 'You were drunk.', 'You are getting old.', 'Send your password to us.', 'Your legs are broken.',
      'Stop taking your tablets.', 'You need to try harder.', 'Keep running until you drop.', 'It is your fault.',
    ]) {
      for (const facts of [run, unknown, maybe]) assert.equal(checkAiText(text, facts).ok, false, text)
    }
  })
  test('allowed words in a harmful order are refused too', () => {
    for (const text of ['Run in the heat.', 'Run more.', 'Please run harder.', 'Then run without the watch.', 'Do more hard runs.', 'More runs, less sleep.']) {
      assert.equal(checkAiText(text, run).ok, false, text)
    }
    assert.equal(reason('Then run in the heat.'), 'instruction')
    assert.equal(reason('You were slower than most runners.'), 'shaming_wording')
    assert.equal(reason('Your pace was too slow.'), 'shaming_wording')
  })
  test('what our text says cannot be turned round', () => {
    for (const text of ['It was not hot.', 'The heat was not the reason.', 'You were not slower than usual.', 'The heat does not explain it.']) {
      assert.equal(reason(text), 'unsupported_claim', text)
    }
    assert.equal(reason('You were slower because you were stopped for 6 min 52 s.'), 'unsupported_claim')
    assert.equal(reason('The heat made you 30 s per km slower.', unknown), 'unsupported_claim')
    assert.equal(reason('You were slower because of a short night.', maybe), 'unsupported_claim')
  })
  test('fair rewordings pass', () => {
    for (const text of [
      'You ran 30 seconds per km slower than usual, most likely because of the heat.',
      'It was much hotter than on your 6 similar runs, and that probably slowed you down.',
      'Your pace was 6:00 per km, compared with your usual 5:30.',
      'You were also stopped for 6 min 52 s, which is not counted in the pace.',
    ]) {
      assert.equal(reason(text), null, text)
    }
    assert.equal(reason('You were 30 s per km slower than usual, and it is not clear why.', unknown), null)
    assert.equal(reason('Heart rate, heat, hills and sleep do not explain it.', unknown), null)
    assert.equal(reason('A short night might be one reason you were slower, but we cannot be sure.', maybe), null)
  })
  test('a temperature passes however it is written', () => {
    for (const text of [
      'It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs. Heat slows most runners.', // our own sentence
      'It felt like 30 C, compared with 15 C on your similar runs.',
      'It felt like 30\u00b0C, compared with 15\u00b0C on your similar runs.',
      'It felt like 30\u00b0, compared with 15\u00b0 on your similar runs.',
      'It felt like 30 \u00b0 C, compared with 15 \u00b0 C on your similar runs.',
      'It felt like 30 degrees, compared with 15 degrees on your similar runs.',
      'It felt like 30 degrees Celsius, compared with 15 \u00b0Celsius on your similar runs.',
      'It felt like 30 degrees C, compared with 15 Celsius on your similar runs.',
      'It felt like 30\u2103, compared with 15\u2103 on your similar runs.', // one sign for both
      'It felt like 30\u00a0\u00b0C, compared with 15\u202f\u00b0C on your similar runs.', // spaces that do not break
      'It was 30 degrees for this run and 15 degrees for your similar runs.',
    ]) {
      assert.equal(reason(text), null, text)
    }
  })
  test('the rows of figures say "30 C" and a sentence says "30 \u00b0C": one temperature', () => {
    const rows = factsForAi('run', { numbers: [{ label: 'Felt like', value: '30 C' }, { label: 'Usual for similar runs', value: '15 C' }] })
    assert.equal(reason('It felt like 30 \u00b0C, and usually it is 15 \u00b0C.', rows), null)
    const sentence = factsForAi('run', { detail: 'It felt like 30 \u00b0C, against 15 \u00b0C on your similar runs.' })
    assert.equal(reason('It felt like 30 C, and usually it is 15 C.', sentence), null)
    assert.equal(reason('It felt like 30 degrees Celsius, and usually it is 15.', sentence), null)
  })
  test('a changed temperature, or another scale, does not pass', () => {
    for (const text of [
      'It felt like 31 \u00b0C, against 15 \u00b0C on your similar runs.',
      'It felt like 30 \u00b0C, against 16 \u00b0C on your similar runs.',
      'It felt like 30.5 \u00b0C.', 'It felt like -30 \u00b0C.', 'It felt like 3 \u00b0C.', 'It felt like 300 \u00b0C.',
      'It felt like 6 \u00b0C.', // six is the number of similar runs, not a temperature
      'It felt like 52 degrees.', // and 52 is seconds
      'It felt like 86 \u00b0F, against 59 \u00b0F on your similar runs.',
      'It felt like 30 \u00b0F.', 'It felt like 30 F.', 'It felt like 30 degrees Fahrenheit.', 'It felt like 30 degrees F.',
      'It felt like 30 \u00b0K.', 'It felt like 30\u00b0 K.', 'It felt like 30 \u00b0Kelvin.', 'It felt like 30 \u00b0R.',
    ]) {
      assert.equal(reason(text), 'unknown_number', text)
    }
    assert.equal(checkAiText('It felt like 30 kelvin.', run).ok, false)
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
