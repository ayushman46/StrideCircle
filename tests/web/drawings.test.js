import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

// The components as they are written, drawn to a string. Vite only turns the JSX into JavaScript here.
let vite
const draw = async (name, props) =>
  renderToStaticMarkup(createElement((await vite.ssrLoadModule(`/src/components/${name}.jsx`)).default, props))
const count = (html, part) => html.split(part).length - 1

before(async () => {
  vite = await createServer({
    envDir: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
})
after(() => vite.close())

describe('how sure we are', () => {
  it('never fills every mark: the most we ever say is "fairly sure"', async () => {
    for (const [confidence, empty] of [['high', 1], ['medium', 2], ['low', 3]]) {
      const html = await draw('Sure', { confidence, text: 'We are fairly sure.' })
      const marks = /<span class="sure-marks" aria-hidden="true">(.*?)<\/span><p>/.exec(html)[1]
      assert.equal(count(marks, '<span'), 4, confidence)
      assert.equal(count(marks, 'class="off"'), empty, confidence)
    }
  })
})

describe('the race band', () => {
  it('fades out past both ends, because a race can end outside the range', async () => {
    const html = await draw('RangeLane', { lowSec: 3003, midSec: 3203, highSec: 3402 })
    const stops = [...html.matchAll(/<stop class="([^"]*)" offset="([^"]*)"/g)].map(([, name, at]) => [name, Number(at)])
    assert.deepEqual([stops[0], stops.at(-1)], [['band-out', 0], ['band-out', 1]])
    assert.ok(stops[1][1] > 0 && stops.at(-2)[1] < 1)
    assert.match(html, /<rect x="0" y="0" width="100%"/)
  })
})

describe('the distance lane', () => {
  const lane = (plannedKm, over = false) => draw('DistanceLane', { longestKm: 9.2, limitKm: 10.1, plannedKm, over })

  it('gives the plan as it was typed, never rounded across the limit', async () => {
    const html = await lane(10.15, true)
    assert.match(html, /Plan 10\.15 km, past the limit\./)
    assert.doesNotMatch(html, /10\.2/)
  })

  it('says "at" for a plan just past the limit as shown', async () => {
    assert.match(await lane(10.11), /Plan 10\.11 km, at the limit\./)
    assert.match(await lane(9), /Plan 9\.0 km, inside the limit\./)
  })
})

describe('the kilometres of a run', () => {
  it('shows at most twelve numbers under the marks, however long the run was', async () => {
    for (const length of [2, 12, 13, 24, 25, 42, 60, 61, 100, 161, 250]) {
      const splits = Array.from({ length }, (_, i) => ({ km: i + 1, sec: 300 + (i % 7), pausedSec: 0 }))
      const html = await draw('SplitsChart', { splits })
      const labels = count(html, 'class="split-text"')
      assert.ok(labels >= 1 && labels <= 12, `${length} km has ${labels} numbers`)
    }
  })
})
