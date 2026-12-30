import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { safeDistance } from '../../shared/engine/safe.js'
import { blamesWeather, brandsBehind, sourcesOf } from '../../src/lib/sources.js'
import { glue, layOut, planWords } from '../../src/lib/words.js'
import { SAMPLE_NOW, sampleRuns } from '../../src/sample/sampleRunner.js'

const numbers = [{ label: 'Longest run', value: '10.4 km' }]

describe('the order of an answer', () => {
  it('puts the reason first and the caution under it', () => {
    assert.deepEqual(layOut({ detail: 'why', caveat: 'but', numbers }), { lead: 'why', minor: 'but', tucked: null })
  })

  it('puts the pain first when the answer is to rest', () => {
    const answer = { detail: 'how the distance was worked out', caveat: 'You reported pain.', numbers, rest: true }
    assert.deepEqual(layOut(answer), { lead: 'You reported pain.', minor: null, tucked: answer.detail })
  })

  it('never loses a sentence when there is no drawer to put it in', () => {
    const answer = { detail: 'why', caveat: 'but', numbers: [], rest: true }
    assert.deepEqual(layOut(answer, true), { lead: 'why', minor: 'but', tucked: null })
  })

  it('tucks the caution away in a short example', () => {
    assert.deepEqual(layOut({ detail: 'why', caveat: 'but', numbers }, true), { lead: 'why', minor: null, tucked: 'but' })
  })
})

describe('a planned distance', () => {
  const ask = (plannedKm) =>
    planWords(safeDistance({ runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW, plannedKm }))

  it('says it fits in one line', () => {
    assert.deepEqual(ask(8), { strong: 'Inside the limit: 23% shorter than your longest recent run.', rest: null })
  })

  it('says how big the jump is, without repeating the limit', () => {
    const { strong, rest } = ask(14)
    assert.equal(strong, '14.0 km is a big jump today.')
    assert.equal(rest, 'Past the limit: 35% longer than your longest recent run.')
  })

  it('does not say "inside the limit" to somebody in pain', () => {
    const words = planWords({ planned: { jumpPct: -20, level: 'within' }, headline: 'Rest today.' }, true)
    assert.deepEqual(words, { strong: 'Rest today.', rest: 'That is 20% shorter than your longest recent run.' })
  })
})

describe('numbers and units', () => {
  it('keeps them on one line and changes nothing else', () => {
    assert.equal(glue('It felt like 29 C over 8.1 km, 22 s per km slower.'), 'It felt like 29\u00a0C over 8.1\u00a0km, 22\u00a0s per km slower.')
    assert.equal(glue('Your usual pace, 6:05 /km.'), 'Your usual pace, 6:05\u00a0/km.')
    assert.equal(glue('On 14 Jun, 3 Cats'), 'On 14 Jun, 3 Cats')
  })
})

describe('who is named for the data', () => {
  const weather = { tempC: 28 }

  it('names Open-Meteo for real weather and Polar for its runs', () => {
    assert.deepEqual(sourcesOf({ provider: 'polar', weather }), { brand: 'Polar', openMeteo: true })
    assert.deepEqual(sourcesOf({ provider: 'coros', weather: null }), { brand: null, openMeteo: false })
  })

  it('names Garmin beside its runs', () => {
    assert.equal(sourcesOf({ provider: 'garmin', weather: null }).brand, 'Garmin')
  })

  it('names the linked brands that ask for it under an answer from many runs', () => {
    const linked = (...ids) => ({ connections: ids.map((provider) => ({ provider })) })
    assert.equal(brandsBehind(linked('polar', 'coros', 'garmin', 'garmin')), 'Garmin and Polar')
    assert.equal(brandsBehind(linked('coros')), '')
    assert.equal(brandsBehind(undefined), '')
  })

  it('names nobody for the made-up runs of the sample', () => {
    assert.deepEqual(sourcesOf({ provider: 'demo', weather }), { brand: null, openMeteo: false })
  })

  it('knows when the weather is given as a reason', () => {
    assert.equal(blamesWeather({ headline: '20 s slower.', reasons: [{ kind: 'heat' }] }), true)
    assert.equal(blamesWeather({ headline: '9 s per km faster than usual, on a cooler day than usual.', reasons: [] }), true)
    assert.equal(blamesWeather({ headline: 'About your usual pace.', reasons: [{ kind: 'hills' }] }), false)
  })
})
