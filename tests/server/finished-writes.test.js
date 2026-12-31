import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createMemoryStore } from '../../server/store/memory.js'
import { createBrowser, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

const ago = (days, sec = 0) => new Date(Date.parse(NOW) - days * 86_400_000 + sec * 1000).toISOString()
const daysAgo = (days, fields = {}) => makeRun({ providerRunId: `d${days}`, startAt: ago(days), ...fields })

/**
 * A store whose calls take a moment, as a real database does, and one of them much longer. `open` holds the calls that are still busy.
 * On Vercel the server may stop as soon as it has answered, so whatever is still open then is lost.
 */
function slowStore(slowest, broken) {
  const store = createMemoryStore({ now: () => new Date(NOW) })
  const open = []
  const used = new Set()
  const slow = new Proxy(store, {
    get: (target, name) => (typeof target[name] !== 'function' ? target[name] : async (...args) => {
      if (name === broken) throw new Error('down')
      open.push(name)
      used.add(name)
      try {
        await new Promise((resolve) => { if (name === slowest) setTimeout(resolve, 40); else setImmediate(resolve) })
        return await target[name](...args)
      } finally {
        open.splice(open.indexOf(name), 1)
      }
    }),
  })
  return { slow, open, used }
}

/** An app that checks after every answer that nothing is still being written. */
function strictApp(slowest, broken) {
  const { slow, open, used } = slowStore(slowest, broken)
  const app = createTestApp({ store: slow, env: { GARMIN_WEBHOOK_SECRET: 'hook', CRON_SECRET: 'secret' } })
  const { handler } = app
  app.handler = async (req, res) => {
    const end = res.end.bind(res)
    res.end = (value) => {
      assert.deepEqual(open, [], `${req.method} ${req.url} answered too early`)
      return end(value)
    }
    return handler(req, res)
  }
  return { ...app, used }
}

describe('an answer is sent only when everything is stored', () => {
  const each = (writes, scenario, broken) => Promise.all(writes.map(async (slowest) => {
    const app = strictApp(slowest, broken)
    await scenario(app)
    assert.ok(app.used.has(slowest), `${slowest} was never asked for, so nothing was learned about it`)
  }))

  it('for linking, linking again and choosing', () => each(['nameUser', 'mergeProfile', 'addConsent', 'updateConnection', 'upsertRuns', 'savePrediction'], async (app) => {
    const browser = await signedIn(app, { runs: [daysAgo(1, { detail: 'summary', efforts: [], splits: [] }), daysAgo(3)] })
    assert.equal((await browser.post('/sync')).status, 200)
    assert.equal((await browser.link()).status, 302)
    assert.equal((await browser.put('/profile', { utcOffsetMin: 330 })).status, 200)
    assert.deepEqual((await browser.put('/consents', { storage: true })).json.consents.storage, true)
    const start = await browser.get('/connect/coros/start?adult=1&storage=1&utcOffsetMin=60')
    const state = new URL(start.location).searchParams.get('state')
    assert.equal((await browser.get(`/connect/coros/callback?code=c&state=${state}`)).status, 302)
  }))

  it('for a race on both copies of a run, check-ins and removal', () => each(['updateRun', 'addCheckIn', 'updateConnection', 'deleteRunsByProvider', 'deleteUser'], async (app) => {
    const browser = await signedIn(app, { runs: [daysAgo(1, { detail: 'summary', efforts: [], splits: [] })] })
    const [first] = (await browser.get('/runs')).json.runs
    assert.equal((await browser.put(`/runs/${first.id}`, { isRace: true, raceDistanceM: 10000, officialTimeSec: 2700 })).status, 200)
    app.brands.polar.state.runs = [daysAgo(1, { providerRunId: 'p' })]
    await browser.link('polar')
    const [kept] = (await browser.get('/runs')).json.runs
    assert.equal((await browser.put(`/runs/${kept.id}`, { isRace: false })).status, 200)
    const added = await browser.post('/checkins', { runId: kept.id, effort: 5, pain: 0 })
    assert.equal(added.status, 201)
    app.brands.polar.state.account = 'second-watch'
    await browser.link('polar')
    const { connections } = await browser.me()
    assert.equal(connections.length, 3)
    for (const { id, provider } of connections) assert.equal((await browser.delete(`/connections/${id}?runs=${provider === 'polar' ? 'delete' : 'keep'}`)).status, 200)
    assert.equal((await browser.delete('/me', { confirm: 'DELETE' })).status, 200)
  }))

  it('for the sample runner, opened twice', () => each(['mergeProfile', 'upsertRuns', 'upsertSleep', 'updateRun', 'addCheckIn', 'savePrediction', 'deleteUser'], async (app) => {
    const browser = createBrowser(app)
    assert.equal((await browser.post('/demo')).status, 201)
    assert.equal((await browser.post('/demo')).status, 201)
  }))

  it('for a sync that needs a new link, the nightly job and a push', () => each(['updateConnection', 'upsertRuns', 'upsertSleep', 'savePrediction', 'claimSync', 'updateRun'], async (app) => {
    app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 420 }]
    const browser = await signedIn(app, { runs: [daysAgo(1)] })
    app.clock.now = '2026-12-30T12:00:00.000Z'
    app.brands.coros.state.fail = { fetchRuns: providerError('reconnect') }
    assert.deepEqual((await browser.post('/sync')).json.results.map((item) => item.status), ['reconnect'])
    assert.equal((await browser.me()).connections[0].status, 'reconnect')
    await browser.link('garmin')
    const pushed = await send(app.handler, 'POST', '/api/webhooks/garmin/hook', {
      body: { runs: [{ providerUserId: 'garmin-account', run: makeRun({ provider: 'garmin', startAt: ago(5) }) }], sleep: [{ providerUserId: 'garmin-account', date: ago(5).slice(0, 10), minutes: 400 }] },
    })
    assert.equal(pushed.status, 200)
    app.clock.now = '2026-12-31T10:00:00.000Z'
    assert.equal((await send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer secret' } })).status, 200)
    const left = await send(app.handler, 'POST', '/api/webhooks/garmin/hook', { body: { disconnected: ['garmin-account'] } })
    assert.equal(left.status, 200)
    assert.deepEqual((await browser.get('/runs')).json.runs.map((run) => run.sleepMin), [420, 400])
  }))

  it('for a link that could not be saved', () => each(['deleteUser'], async (app) => {
    assert.equal((await createBrowser(app).link()).status, 302)
    assert.ok(app.used.has('deleteUser'))
  }, 'upsertConnection'))

  it('for a sample runner that could not be made', () => each(['deleteUser'], async (app) => {
    assert.equal((await createBrowser(app).post('/demo')).status, 500)
    assert.ok(app.used.has('deleteUser'))
  }, 'addCheckIn'))
})

describe('the copy that is not shown', () => {
  it('stands for the same run, not for another one that started nearer', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(1)] })
    // The second watch saw the same run 100 seconds later, and a third one a short warm-up just after that.
    app.brands.polar.state.runs = [daysAgo(1, { providerRunId: 'copy', startAt: ago(1, 100), detail: 'summary', efforts: [], splits: [] })]
    await browser.link('polar')
    const { user } = await browser.me()
    await app.store.upsertRuns(user.id, [makeRun({ provider: 'fitbit', providerRunId: 'short', startAt: ago(1, 110), distanceM: 900, efforts: [], splits: [], elapsedSec: 300, timerSec: 300, pausedSec: 0 })])
    const stored = await app.store.listRuns(user.id)
    const idOf = (provider) => stored.find((run) => run.provider === provider).id
    assert.deepEqual((await browser.get('/runs')).json.runs.map((run) => run.id).sort(), [idOf('coros'), idOf('fitbit')].sort())
    assert.equal((await browser.get(`/runs/${idOf('polar')}`)).json.run.id, idOf('coros'))
  })
})
