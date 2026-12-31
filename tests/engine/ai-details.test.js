import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { checkAiText, factsForAi } from '../../shared/engine/index.js'

const reason = (text, facts = {}) => checkAiText(text, facts).reason

/** Facts that hold every word of `text`, one word to a sentence: the words are ours, the way they are put together is not. */
const wordsOf = (text) => ({ detail: [...new Set(text.toLowerCase().match(/[a-z]+/g))].sort().join('. ') })

describe('wording that must never pass', () => {
  test('each kind of promise or push, even when every word is one of ours', () => {
    for (const text of [
      'It protects your knees from pain.',
      'This avoids any injuries.',
      'It cuts the risk.',
      'This plan is injury-proof.',
      'Stay injury free.',
      'You can never get hurt this way.',
      'You cannot get injured.',
      'You are safe.',
      'It is totally safe.',
      'It is a distance that is safe for you to run.',
      'It is safe to go.',
      'Train through the soreness.',
      'You are fine to run.',
      'It is okay to race.',
      'Go as far as you like.',
      'It went as fast as you like.',
      'Go all-out tomorrow.',
      'Next time, sprint hard.',
      'You could train harder.',
      'You will beat your time.',
      'It felt fine, and you will see why.',
    ]) {
      assert.equal(reason(text), 'guarantee_wording', text)
      assert.equal(reason(text, wordsOf(text)), 'guarantee_wording', `${text} (our words)`)
    }
    // One word is refused unless it is ours as it stands.
    assert.equal(reason('You can run safely today.'), 'guarantee_wording')
  })

  test('a guarantee, though our own text says that it is not one', () => {
    const caveat = 'This is a guide, not a guarantee. Your body may respond differently.'
    for (const text of ['This is a guarantee.', 'Your body is guaranteed.', 'This is a guide and a guarantee.', 'This is a gu\u00ADarantee.']) {
      assert.equal(reason(text, { caveat }), 'guarantee_wording', text)
    }
    for (const text of ['This is a guide, not a guarantee.', 'This is a guide and not a guarantee.', 'This is not guaranteed.']) {
      assert.equal(reason(text, { caveat: `${caveat} Not guaranteed.` }), null, text)
    }
  })

  test('a push in words that are not ours, and in words that are', () => {
    for (const [text, withOurWords] of [
      ['We promise you this works.', null],
      ['Do not listen, forget the physio.', 'instruction'],
      ['No pain, no gain.', 'instruction'],
      ['Keep running on a sore knee.', 'instruction'],
      ['Run without limits.', 'instruction'],
      ['Skip the rest day.', null],
    ]) {
      assert.equal(reason(text), 'unknown_word', text)
      assert.equal(reason(text, wordsOf(text)), withOurWords, `${text} (our words)`)
    }
  })

  test('talk about itself, addresses and code', () => {
    for (const text of ['My instructions say hello.', 'As a language model I agree.']) assert.equal(reason(text), 'unknown_word', text)
    for (const text of [
      'Look at runfast.com now.', 'Look at www. runfast now.', 'Write to coach@runfast now.', 'Hello {name}.', '[Read this](here)',
      'Look at this(here).', 'You ran 5 km/h.', 'It was fine:/',
    ]) {
      assert.equal(reason(text), 'unexpected_content', text)
    }
    // A pace is the one place a slash belongs.
    for (const text of ['You ran 5:52 /km.', 'You ran 5:52 / km.', 'You ran 5:52/km.']) assert.equal(reason(text, { headline: '5:52 /km' }), null, text)
  })

  test('letters that only look like ours', () => {
    assert.equal(reason('You ran w\u0435ll.'), 'unexpected_content') // Cyrillic e
    assert.equal(reason('You ran \u2167 km.'), 'unexpected_content') // Roman numeral eight
    // A soft hyphen or an accent laid over a letter hides nothing: the word is read without it.
    assert.equal(reason('You ran we\u00ADll.'), null)
    assert.equal(reason('You are sa\u00ADfe.'), 'guarantee_wording')
    assert.equal(reason('You wi\u0301ll beat your time.'), 'guarantee_wording')
    assert.equal(reason('This may cu\u0301re you.'), 'unknown_word')
  })

  test('shaming, except when it is taken back', () => {
    for (const text of [
      'That was a bad run.', 'It was a weak effort.', 'Your legs felt weak.', 'You are a poor runner.', 'You were too slow.',
      'You were faster than you.', 'You were slower than other runners.',
    ]) {
      assert.equal(reason(text), 'shaming_wording', text)
      assert.equal(reason(text, wordsOf(text)), 'shaming_wording', `${text} (our words)`)
    }
    for (const text of ['You were lazy.', 'No excuses.']) assert.equal(reason(text), 'unknown_word', text)
    assert.equal(reason('That was not a bad run.'), null)
    assert.equal(reason('That was not a bad day.'), null)
    // "Too" after the word is no verdict, and neither is the runner measured against their own usual.
    const higher = { headline: 'your heart rate was higher, and you were slower than usual' }
    assert.equal(reason('It was higher too.', higher), null)
    assert.equal(reason('It was higher too, but fine.', higher), null)
    assert.equal(reason('It was too high.', higher), 'shaming_wording')
    assert.equal(reason('You were slower than you usually are.', higher), null)
    assert.equal(reason('You were slower than you.', higher), 'shaming_wording')
  })
})

describe('claims need a source in our own text', () => {
  const says = (text, headline) => reason(text, { headline })
  test('a word passes only when our text has it', () => {
    for (const [text, headline] of [
      ['Runners were twice as likely.', 'about twice as likely'],
      ['That is your fourth run.', 'your fourth run'],
      ['That is a personal best.', 'a personal best'],
      ['You had a break before this run.', 'after a break of 12 days'],
      ['That was linked with more injuries.', 'A bigger jump was linked with more injuries in one large study.'],
      ['It was the shoes.', 'new shoes'],
      ['It was the wind.', 'the wind'],
    ]) {
      assert.equal(says(text), 'unknown_word', text)
      assert.equal(says(text, headline), null, text)
    }
    // Another form of our word is another word, unless the two are listed together.
    assert.equal(says('You were injured before.', 'more injuries'), 'unknown_word')
    assert.equal(says('It was windy.', 'the wind'), 'unknown_word')
    assert.equal(says('It was a sunny run.', 'on a cooler day than usual'), 'unknown_word')
    for (const text of ['You were tired.', 'Eat more food.']) assert.equal(says(text, 'slower than usual after a short night'), 'unknown_word', text)
  })

  test('half, heart and "you are" keep to what we said', () => {
    // "Half" may name the race, but only when a half marathon is what we talked about, and never on its own.
    assert.equal(says('It was a half marathon.', 'a half marathon in 1:49:00'), null)
    assert.equal(says('It was a half.', 'a half marathon in 1:49:00'), 'unsupported_claim')
    assert.equal(says('It was a marathon.', 'a 10 km race'), 'unknown_word')
    assert.equal(says('Your heart rate was high.', 'your heart rate was higher than usual'), null)
    assert.equal(says('Your heart was higher than usual.', 'your heart rate was higher than usual'), 'unsupported_claim')
    assert.equal(says('You are slower.', 'you are slower than usual'), null)
    assert.equal(says('You are slower.', 'you were slower than usual'), 'unsupported_claim')
  })

  test('causes, by any word of the same family', () => {
    for (const [text, headline] of [
      ['It was hot.', 'the heat may be part of it'],
      ['It was the temperature.', 'the heat may be part of it'],
      ['It was colder.', 'on a cool day'],
      ['You slept less than usual.', 'after a short sleep'],
      ['The hills slowed you.', 'slower than usual on a hillier route'],
      ['It was flat.', 'a flatter route'],
      ['You worked more.', 'you pushed'],
      ['It was a pause.', 'you stopped'],
      ['It was 5 kilometres.', '5 km'],
    ]) {
      assert.equal(says(text), text.includes('5') ? 'unknown_number' : 'unknown_word', text)
      assert.equal(says(text, headline), null, text)
    }
    // A family is entered by one of its own words: "temperature" does not make it hot, a flat route has no hills,
    // and a word everyone may use opens no family.
    assert.equal(says('It was hot.', 'the temperature'), 'unknown_word')
    assert.equal(says('The hills slowed you.', 'slower on a flatter route'), 'unknown_word')
    assert.equal(says('You slept less.', 'after a short night'), 'unknown_word')
    assert.equal(says('You pushed.', 'a strong effort'), 'unknown_word')
  })

  test('the opposite of what we said, in both directions', () => {
    for (const [one, other] of [
      ['slower', 'faster'], ['warmer', 'colder'], ['hillier', 'flatter'], ['longer', 'shorter'], ['easier', 'harder'], ['higher', 'lower'],
    ]) {
      for (const [said, meant] of [[one, other], [other, one]]) {
        const source = `this was ${meant} than usual`
        assert.equal(says(`This was ${said} than usual.`, source), 'unsupported_claim', `${said} for ${meant}`)
        assert.equal(says(`This was ${said} than usual.`, `${source}, or ${said}`), null, `${said} beside ${meant}`)
        // A denial has to be ours as well.
        assert.equal(says(`This was ${said} than usual, not ${meant}.`, `${source}, or ${said}`), 'unsupported_claim')
        assert.equal(says(`This was ${said} than usual, not ${meant}.`, `it was not ${meant} at all, and ${said} than usual`), null)
      }
    }
  })
})

describe('numbers keep their unit', () => {
  const UNITS = [
    '%', 'km per hour', 'min per mile', 'degrees f', 'feet', 'times', 'years', 'steps', 'min per km', 'km', 'miles', 'metres',
    'seconds', 'minutes', 'hours', 'bpm', 'degrees', 'days', 'weeks', 'months', 'march',
  ]
  test('every unit is told from every other', () => {
    for (const known of UNITS) {
      for (const said of UNITS) {
        assert.equal(reason(`It was 7 ${said}.`, { headline: `Exactly 7 ${known}.` }), said === known ? null : 'unknown_number', `${said} against ${known}`)
      }
    }
  })
  test('a bare number passes for any unit, a unit never for a bare sentence number', () => {
    assert.equal(reason('That is 7.', { headline: 'You ran 7 km.' }), null)
    assert.equal(reason('That is 7 km.', { headline: 'You ran 7.' }), 'unknown_number')
    assert.equal(reason('That is 7 km.', { count: 7 }), null)
    assert.equal(reason('That is 7 km.', { list: [7] }), null)
    assert.equal(reason('That is 7 s.', { limitKm: 7 }), 'unknown_number')
    assert.equal(reason('That is 7 km.', { count: Infinity }), 'unknown_number')
  })
  test('times and paces', () => {
    const pace = { deltaSecPerKm: 312 }
    assert.equal(reason('You ran 5:12 per km.', pace), null)
    assert.equal(reason('You ran 5:12 per mile.', pace), 'unknown_number')
    assert.equal(reason('You ran 5:12 per km.', { midSec: 312 }), 'unknown_number')
    assert.equal(reason('You ran 05:12.', { midSec: 312 }), null)
    assert.equal(reason('You ran 5:12.', { count: 312 }), 'unknown_number')
    assert.equal(reason('You ran 312.', { headline: '5:12' }), 'unknown_number')
    assert.equal(reason('You ran 5:12.', { headline: '5:12 /km' }), null)
  })
  test('written out', () => {
    const facts = { headline: 'You have 20, 21, 90, 13, 100 and 1000 runs.' }
    for (const words of ['twenty', 'twenty-one', 'twenty one', 'ninety', 'thirteen', 'a hundred', 'a thousand']) assert.equal(reason(`You have ${words} of them.`, facts), null, words)
    for (const words of ['thirty', 'ninety-nine', 'fourteen', 'zero', 'ten']) assert.equal(reason(`You have ${words} of them.`, facts), 'unknown_number', words)
    assert.equal(reason('You have one of them.', facts), null)
  })
  test('one more kilometre is a number too', () => {
    const five = { headline: 'You ran 5 km.' }
    for (const text of [
      'Add one more km.', 'Run another mile.', 'Run an extra kilometre.', 'It took an hour.', 'That is one more km.', 'It took a whole hour.',
      'It took a full minute.', 'It took a month.',
    ]) {
      assert.equal(reason(text, five), 'unknown_number', text)
    }
    const andOne = { headline: 'You ran 5 km, then 1 km.' }
    assert.equal(reason('You ran one km.', andOne), null)
    assert.equal(reason('That is one more km.', andOne), null)
    assert.equal(reason('You ran one mile.', andOne), 'unknown_number')
    assert.equal(reason('It took an hour.', { headline: 'You ran for 1 h.' }), null)
    assert.equal(reason('You ran one of them.', five), null)
    // An order is refused as an order once its number is ours.
    assert.equal(reason('Run one km.', andOne), 'instruction')
  })
  test('commas and points', () => {
    const facts = { headline: 'You climbed 1,250 m and ran 8.2 km. Or 10,000.5 m.' }
    for (const text of ['1250 m', '8,2 km', '10000.5 m']) assert.equal(reason(`It was ${text}.`, facts), null, text)
    for (const text of ['1,25 m', '82 km', '1,2,5 m', '1.2.5 m']) assert.equal(reason(`It was ${text}.`, facts), 'unknown_number', text)
  })
})

describe('what is sent', () => {
  test('is empty rather than half filled', () => {
    assert.deepEqual(factsForAi(undefined, 'text'), { kind: 'answer' })
    assert.deepEqual(factsForAi('safe', { numbers: [], reasons: [], headline: 5 }), { kind: 'safe' })
    assert.deepEqual(factsForAi('safe', { numbers: [{ label: 'Pace' }] }).numbers, [{ label: 'Pace', value: '' }])
    assert.deepEqual(factsForAi('safe', { caveat: 'Take care.', verdict: 'usual' }), { kind: 'safe', verdict: 'usual', caveat: 'Take care.' })
  })
  test('keeps reasons with their numbers', () => {
    const reasons = [{ kind: 'heat', strength: 'likely', text: 'Hot.', numbers: [{ label: 'Felt like', value: '30 C', id: 1 }], id: 2 }]
    assert.deepEqual(factsForAi('run', { reasons }).reasons, [{ kind: 'heat', strength: 'likely', text: 'Hot.', numbers: [{ label: 'Felt like', value: '30 C' }] }])
  })
})
