import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { safeDistance } from '../../shared/engine/safe.js'
import { blamesWeather, brandsBehind, sourcesOf } from '../../src/lib/sources.js'
import { glue, layOut, planWords } from '../../src/lib/words.js'
import { SAMPLE_NOW, sampleRuns } from '../../src/sample/sampleRunner.js'

const numbers = [{ label: 'Longest run', value: '10.4 km' }]

describe('the order of an answer', () => {
  const open = { sure: null, sureTucked: false, tucked: [] }

  it('puts the reason first and the caution under it', () => {
    assert.deepEqual(layOut({ detail: 'why', caveat: 'but', numbers }), { ...open, lead: 'why', minor: 'but' })
  })

  it('never loses a sentence when there is no drawer to put it in', () => {
    const answer = { detail: 'why', caveat: 'but', numbers: [], rest: true }
    assert.deepEqual(layOut(answer, true), { ...open, lead: 'why', minor: 'but' })
    assert.deepEqual(layOut(answer, 'all'), { ...open, lead: 'why', minor: 'but' })
  })

  it('tucks the caution away in a short example', () => {
    assert.deepEqual(layOut({ detail: 'why', caveat: 'but', numbers }, true), { ...open, lead: 'why', minor: null, tucked: ['but'] })
  })

  it('tucks the reason away too in the shortest example, with how sure we are', () => {
    const answer = { detail: 'Why it is so. We are fairly sure.', sure: 'We are fairly sure.', caveat: 'but', numbers }
    assert.deepEqual(layOut(answer, 'all'), {
      lead: null,
      sure: 'We are fairly sure.',
      sureTucked: true,
      minor: null,
      tucked: ['Why it is so.', 'but'],
    })
  })
})

describe('how sure we are', () => {
  const sure = 'This uses 8 runs, so we are fairly sure.'

  it('gets a row of its own, and is said once', () => {
    const laid = layOut({ detail: `Why it is so. ${sure}`, sure, caveat: null, numbers })
    assert.deepEqual(laid, { lead: 'Why it is so.', sure, sureTucked: false, minor: null, tucked: [] })
  })

  it('leaves the sentence after it where it was', () => {
    const laid = layOut({ detail: `Why it is so. ${sure} We left out your 14 Jun recording.`, sure, numbers })
    assert.equal(laid.lead, 'Why it is so. We left out your 14 Jun recording.')
  })

  it('shows no row when the engine gives no sentence', () => {
    const laid = layOut({ detail: 'An ordinary run at your usual pace.', sure: null, numbers })
    assert.equal(laid.sure, null)
    assert.equal(laid.lead, 'An ordinary run at your usual pace.')
  })

  it('is in every answer about the sample runner, word for word as the engine wrote it', () => {
    const answer = safeDistance({ runs: sampleRuns, profile: {}, checkIns: [], nowIso: SAMPLE_NOW, plannedKm: 14 })
    const laid = layOut(answer)
    assert.ok(answer.detail.includes(answer.sure))
    assert.equal(laid.sure, answer.sure)
    assert.ok(!laid.lead.includes(answer.sure))
    assert.equal(`${laid.lead} ${laid.sure}`.length, answer.detail.length)
  })
})

describe('an answer to rest', () => {
  const checkIns = [{ id: 'c', at: SAMPLE_NOW, pain: 2, area: 'calf', side: 'left' }]
  const answer = safeDistance({ runs: sampleRuns, profile: {}, checkIns, nowIso: SAMPLE_NOW })

  it('leads with the pain and keeps the working with the numbers', () => {
    assert.equal(answer.rest, true)
    const laid = layOut(answer)
    assert.match(laid.lead, /^You reported left calf pain today\. Do not run until it has settled\./)
    assert.ok(!laid.lead.includes('10.4 km'), laid.lead)
    assert.equal(laid.tucked.length, 1)
    assert.match(laid.tucked[0], /^Your longest run in the last 30 days was 10\.4 km/)
    assert.equal(laid.sureTucked, true)
    assert.equal(laid.minor, answer.caveat)
    // Nothing stands under "do not run": the guide sentence is in the drawer with the working.
    assert.equal(laid.minor, null)
    assert.match(laid.tucked[0], /This is a guide, not a guarantee\./)
    assert.doesNotMatch(laid.lead, /guide/)
  })

  it('says every sentence of the engine once', () => {
    const laid = layOut(answer)
    const shown = [laid.lead, ...laid.tucked, laid.sure].join(' ')
    assert.equal(shown.length, answer.detail.length)
    for (const part of [laid.lead, ...laid.tucked, laid.sure]) assert.ok(answer.detail.includes(part), part)
  })

  it('shows everything in the open when the working cannot be told from the reason', () => {
    const odd = { detail: 'Rest today. It is the kind thing to do.', caveat: null, rest: true, numbers }
    assert.deepEqual(layOut(odd), { lead: odd.detail, sure: null, sureTucked: false, minor: null, tucked: [] })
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

  it('for a standard race far past the limit, gives the note about a race and never calls it a jump', () => {
    const { strong, rest } = ask(42.2)
    assert.match(strong, /^42\.2 km is far past today's guide of \d+\.\d km for a training run\.$/)
    assert.match(rest, /^A race you have trained for is a different case from a training run\. Your longest run in the past 16 weeks was .+ This guide cannot tell you whether to run it\.$/)
  })

  it('says "at the limit" when the plan is a little past the limit as shown', () => {
    const at = (km) => planWords({ planned: { km, jumpPct: 10, level: 'within' }, headline: '', limitKm: 10.1 }).strong
    assert.equal(at(10.12), 'At the limit: 10% longer than your longest recent run.')
    assert.equal(at(10.1), 'Inside the limit: 10% longer than your longest recent run.')
  })

  it('does not say "inside the limit" to somebody in pain', () => {
    const words = planWords({ planned: { jumpPct: -20, level: 'within' }, headline: 'Rest today.' }, true)
    assert.deepEqual(words, { strong: 'Rest today.', rest: 'That is 20% shorter than your longest recent run.' })
  })
})

describe('numbers and units', () => {
  it('keeps them on one line and changes nothing else', () => {
    assert.equal(glue('It felt like 29 °C over 8.1 km, 22 s per km slower.'), 'It felt like 29\u00a0°C over 8.1\u00a0km, 22\u00a0s per km slower.')
    assert.equal(glue('It felt like 29 C today.'), 'It felt like 29\u00a0C today.')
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
