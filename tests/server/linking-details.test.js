import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { StoreError } from '../../server/store/errors.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createBrowser, createTestApp, NOW, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const ago = (days) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString()
const daysAgo = (days, fields = {}) => makeRun({ providerRunId: `d${days}`, startAt: ago(days), ...fields })
const LATER = '2026-12-30T12:00:00.000Z'
const databaseStore = () => createSupabaseStore({ getClient: () => createFakeSupabase({ now: () => new Date(NOW) }) })
const last = (app, name, brand = 'coros') => app.brands[brand].named(name).at(-1)

describe('what a brand says about a link', () => {
  it('is kept without the characters for which Postgres refuses the whole row', async () => {
    const app = createTestApp({ store: databaseStore() })
    app.brands.coros.state.meta = { region: 'e\u0000u', scopes: ['run\ud83d', { '\u0000sleep': true }], since: 3, none: null }
    const browser = createBrowser(app)
    await browser.link()
    const [{ meta }] = await app.store.listConnections((await browser.me()).user.id)
    assert.deepEqual(meta, { region: 'eu', scopes: ['run\ufffd', { sleep: true }], since: 3, none: null })
  })
})

describe('when a link cannot be saved', () => {
  const failing = (app, error) => {
    app.store.upsertConnection = async () => { throw error }
  }

  it('leaves nothing of a new runner behind, and says to try again', async () => {
    const app = createTestApp({ store: databaseStore() })
    const { createUser } = app.store
    let made
    app.store.createUser = async (fields) => (made = await createUser.call(app.store, fields))
    failing(app, new StoreError('database'))
    const browser = createBrowser(app)
    assert.equal((await browser.link()).location, '/connect?error=ours')
    assert.equal(made.isDemo, false)
    assert.equal(await app.store.getUser(made.id), null)
    assert.equal((await browser.me()).user, null)
    assert.deepEqual(app.logs, [{ where: 'connect save coros', name: 'StoreError', code: 'database' }])
  })

  it('never deletes a runner who was already there', async () => {
    const app = createTestApp()
    const first = await signedIn(app)
    const { user } = await first.me()
    failing(app, new StoreError('database'))
    for (const browser of [first, createBrowser(app)]) {
      assert.equal((await browser.link()).location, '/connect?error=ours')
      assert.equal((await app.store.getUser(user.id))?.id, user.id)
    }
    assert.equal((await first.get('/runs')).json.runs.length, 1)
  })

  it('never signs a runner in to the account that took the watch a moment earlier', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    const before = await ben.me()
    const annId = (await ann.me()).user.id
    // Ann links the same Polar account between our look-up and our write.
    const { upsertConnection } = app.store
    app.store.upsertConnection = async (fields) => {
      app.store.upsertConnection = upsertConnection
      await upsertConnection.call(app.store, { ...fields, userId: annId })
      return upsertConnection.call(app.store, fields)
    }
    assert.equal((await ben.link('polar')).location, '/connect?error=already_linked')
    assert.deepEqual(await ben.me(), before)
  })

  it('has the consents saved, and in order, before the link exists', async () => {
    const app = createTestApp({ store: databaseStore() })
    const { addConsent, upsertConnection } = app.store
    app.store.addConsent = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return addConsent.apply(app.store, args)
    }
    let known
    app.store.upsertConnection = async (fields) => {
      known = (await app.store.listConsents(fields.userId)).map((item) => item.kind)
      return upsertConnection.call(app.store, fields)
    }
    await signedIn(app)
    assert.deepEqual(known, ['adult', 'storage'])
  })
})

describe('what comes back from the brand', () => {
  it('needs a code and an account id', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    let state = await browser.start()
    assert.equal((await browser.get(`/connect/coros/callback?state=${state}`)).location, '/connect?error=temporary')
    assert.equal(app.brands.coros.named('finishAuth').length, 0)
    assert.deepEqual(app.logs, [])
    for (const account of [null, undefined, '']) {
      app.brands.coros.state.account = account
      state = await browser.start()
      const response = await browser.get(`/connect/coros/callback?code=c&state=${state}`)
      assert.equal(response.location, '/connect?error=temporary')
      assert.match(response.headers['set-cookie'], /^sc_oauth=; .*Max-Age=0/)
    }
    assert.equal(await app.store.findConnection('coros', 'null'), null)
    assert.equal((await browser.me()).user, null)
    assert.equal(app.logs.length, 3)
    assert.equal(app.logs[0].where, 'connect finish coros')
  })

  it('goes to a brand we know, with the code it gave', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    assert.equal((await browser.get('/connect/nike/callback?code=c&state=s')).location, '/connect?error=not_ready')
    const state = await browser.start()
    await browser.get(`/connect/coros/callback?code=the%20code&state=${state}`)
    assert.equal(last(app, 'finishAuth').code, 'the code')
  })

  it('may have a number for an account id, and still finds the same runner', async () => {
    const app = createTestApp({ store: databaseStore() })
    app.brands.coros.state.account = 12345
    app.brands.coros.state.meta = undefined
    const first = createBrowser(app)
    const second = createBrowser(app)
    assert.equal((await first.link()).location, '/welcome')
    await second.link()
    assert.equal((await first.me()).user.id, (await second.me()).user.id)
    assert.deepEqual((await app.store.findConnection('coros', '12345')).meta, {})
  })

  it('may have a very long name', async () => {
    const app = createTestApp()
    const { finishAuth } = app.brands.coros.provider
    app.brands.coros.provider.finishAuth = async (args) => ({ ...(await finishAuth(args)), displayName: `${'x'.repeat(119)}\u{1f600}` })
    const browser = createBrowser(app)
    await browser.link()
    assert.equal((await browser.me()).user.displayName, `${'x'.repeat(119)}\ufffd`)
  })
})

describe('the first sync after linking', () => {
  it('keeps the runner\'s answers when it learns a new time zone', async () => {
    const app = createTestApp({ store: databaseStore() })
    const browser = await signedIn(app)
    await browser.put('/profile', { pastInjuries: ['knee'], utcOffsetMin: 60 })
    app.clock.now = LATER
    const { location } = await browser.get('/connect/coros/start?adult=1&storage=1&utcOffsetMin=330')
    await browser.get(`/connect/coros/callback?code=c&state=${new URL(location).searchParams.get('state')}`)
    const { profile } = (await browser.me()).user
    assert.deepEqual([profile.pastInjuries, profile.utcOffsetMin], [['knee'], 330])
    assert.equal(last(app, 'fetchRuns').utcOffsetMin, 330)
  })

  it('looks at the whole period again only when this brand left out detail lately', async () => {
    const poor = { detail: 'summary', efforts: [], splits: [] }
    const whole = '2026-10-01T12:00:00.000Z'
    const usual = '2026-12-16T10:00:00.000Z'
    for (const [runs, others, from] of [
      [[daysAgo(20)], [], usual],
      [[daysAgo(20)], [daysAgo(20, poor)], usual],
      [[daysAgo(100, poor), daysAgo(20)], [], usual],
      [[daysAgo(20, poor)], [], whole],
    ]) {
      const app = createTestApp({ store: databaseStore() })
      const browser = await signedIn(app, { runs })
      const { user } = await browser.me()
      await app.store.upsertRuns(user.id, others.map((run) => ({ ...run, provider: 'polar' })))
      app.clock.now = LATER
      await browser.link()
      assert.equal(last(app, 'fetchRuns').sinceIso, from)
    }
  })

  it('leaves the other brands alone', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = LATER
    await browser.link('polar')
    assert.equal(app.brands.coros.named('fetchRuns').length, 1)
    assert.equal(app.brands.polar.named('fetchRuns').length, 1)
  })

  it('does not undo the link when the database fails during it', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(20, { detail: 'summary' })] })
    app.clock.now = LATER
    for (const name of ['listRuns', 'listConnections']) {
      const original = app.store[name]
      app.store[name] = async () => { throw new Error('down') }
      const again = createBrowser(app)
      assert.equal((await again.link()).location, '/welcome')
      app.store[name] = original
      assert.equal((await again.me()).connections[0].status, 'active')
    }
    assert.ok(app.logs.every((entry) => entry.where === 'first sync' || entry.where === 'sync coros'))
    assert.ok(await browser.me())
  })
})

describe('marking races', () => {
  it('changes one run, and leaves every other race as it was', async () => {
    const app = createTestApp({ store: databaseStore() })
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(5)] })
    const { runs } = (await browser.get('/runs')).json
    for (const { id } of runs) await browser.put(`/runs/${id}`, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })
    const { run } = (await browser.put(`/runs/${runs[0].id}`, { isRace: false })).json
    assert.deepEqual(run, { ...runs[0], isRace: false, raceDistanceM: null, officialTimeSec: null })
    const after = (await browser.get('/runs')).json.runs
    assert.deepEqual(after.map((item) => [item.isRace, item.officialTimeSec]), [[false, null], [true, 1500], [true, 1500]])
  })

  it('clears a mark on the hidden copy completely, before it answers', async () => {
    const app = createTestApp({ store: databaseStore() })
    const browser = await signedIn(app, { runs: [daysAgo(1, { detail: 'summary', efforts: [], splits: [] })] })
    const [first] = (await browser.get('/runs')).json.runs
    await browser.put(`/runs/${first.id}`, { isRace: true, raceDistanceM: 10000, officialTimeSec: 2700 })
    app.brands.polar.state.runs = [daysAgo(1, { providerRunId: 'p' })]
    await browser.link('polar')
    const [kept] = (await browser.get('/runs')).json.runs
    assert.notEqual(kept.id, first.id)
    await browser.put(`/runs/${kept.id}`, { isRace: false })
    const { user } = await browser.me()
    const copies = await app.store.listRuns(user.id)
    assert.equal(copies.length, 2)
    assert.ok(copies.every((run) => !run.isRace && run.raceDistanceM === null && run.officialTimeSec === null))
  })

  it('says so when the run was deleted a moment ago', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const [{ id }] = (await browser.get('/runs')).json.runs
    app.store.updateRun = async () => null
    assert.equal((await browser.put(`/runs/${id}`, { isRace: true, raceDistanceM: 5000 })).status, 404)
  })

  it('finds a run by its id in capitals', async () => {
    const browser = await signedIn(createTestApp())
    const [{ id }] = (await browser.get('/runs')).json.runs
    assert.equal((await browser.get(`/runs/${id.toUpperCase()}`)).json.run.id, id)
  })
})

describe('Garmin data and AI wording', () => {
  const wording = async (setup) => {
    const app = createTestApp({
      env: { GROQ_API_KEY: 'key' },
      fetchImpl: async (url) =>
        url.includes('groq') ? Response.json({ choices: [{ message: { content: 'Fine.' } }] }) : new Response('', { status: 503 }),
    })
    const browser = await signedIn(app, { runs: [] })
    const { user } = await browser.me()
    await setup({ app, browser, user })
    await browser.put('/consents', { ai: true })
    const run = (await browser.get('/runs')).json.runs.find((item) => item.providerRunId === 'd30')
    return (await browser.post(`/runs/${run.id}/wording`)).json
  }
  const own = [30, 33, 36, 39].map((days) => daysAgo(days))

  it('leaves Garmin runs outside the compared period out of it', async () => {
    const reasonWith = (days) => wording(({ app, user }) => app.store.upsertRuns(user.id, [...own, daysAgo(days, { provider: 'garmin', providerRunId: 'g' })]))
    assert.equal((await reasonWith(5)).source, 'ai')
    assert.equal((await reasonWith(152)).source, 'ai')
    assert.equal((await reasonWith(149)).reason, 'brand_rules')
    // A second copy of this very run can start up to three minutes later.
    assert.equal((await reasonWith(30 - 170 / 86_400)).reason, 'brand_rules')
  })

  it('remembers that sleep may have come from a Garmin that is no longer linked', async () => {
    const slow = { timerSec: 3200, elapsedSec: 3260, sleepMin: 300 }
    const unlinked = await wording(async ({ app, browser, user }) => {
      await app.store.upsertRuns(user.id, own.map((run, i) => ({ ...run, sleepMin: 480, ...(i === 0 && slow) })))
      await browser.link('garmin')
      const { id } = (await browser.me()).connections.find((item) => item.provider === 'garmin')
      await browser.delete(`/connections/${id}?runs=keep`)
    })
    assert.equal(unlinked.reason, 'brand_rules')
    const noSleep = await wording(async ({ app, browser, user }) => {
      await app.store.upsertRuns(user.id, own)
      await browser.link('garmin')
    })
    assert.equal(noSleep.source, 'ai')
  })
})

describe('the sample runner', () => {
  it('is saved completely before the page opens it', async () => {
    const app = createTestApp({ store: databaseStore() })
    const { savePrediction, addCheckIn, updateRun } = app.store
    for (const [name, work] of Object.entries({ savePrediction, addCheckIn, updateRun })) {
      app.store[name] = async (...args) => {
        await new Promise((resolve) => setImmediate(resolve))
        return work.apply(app.store, args)
      }
    }
    const { buildDemoRunner } = await import('../../shared/demo.js')
    const demo = buildDemoRunner(NOW)
    const visitor = createBrowser(app)
    assert.deepEqual((await visitor.post('/demo')).json, { ok: true })
    const { user } = await visitor.me()
    assert.equal(user.displayName, demo.displayName)
    assert.deepEqual(user.profile, { ...user.profile, ...demo.profile })
    const [runs, checkIns, sleep, predictions] = await Promise.all(
      ['listRuns', 'listCheckIns', 'listSleep', 'listPredictions'].map((name) => app.store[name](user.id)),
    )
    const race = (list) => list.filter((run) => run.isRace).map((run) => [run.providerRunId, run.raceDistanceM, run.officialTimeSec]).sort()
    assert.deepEqual(race(runs), race(demo.runs))
    assert.deepEqual([runs.length, checkIns.length, sleep.length, predictions.length], [demo.runs.length, demo.checkIns.length, demo.sleep.length, demo.predictions.length])
    assert.ok(runs.every((run) => run.provider === 'demo' && (run.isRace || run.raceDistanceM === null)))
    const pains = (list) => list.map((item) => [item.at, item.pain, item.area ?? null, item.note ?? null]).sort()
    assert.deepEqual(pains(checkIns), pains(demo.checkIns.map((item) => ({ ...item, at: new Date(item.at).toISOString() }))))
    assert.deepEqual(
      predictions.map((item) => item.madeAt).sort(),
      demo.predictions.map((item) => new Date(item.madeAt ?? item.at).toISOString()).sort(),
    )
  })

  it('leaves nothing behind when it cannot be made, and keeps the earlier one', async () => {
    const app = createTestApp({ store: databaseStore() })
    const visitor = createBrowser(app)
    await visitor.post('/demo')
    const { user } = await visitor.me()
    const { createUser } = app.store
    let made
    app.store.createUser = async (fields) => (made = await createUser.call(app.store, fields))
    app.store.upsertSleep = async () => { throw new Error('down') }
    assert.equal((await visitor.post('/demo')).status, 500)
    assert.equal(await app.store.getUser(made.id), null)
    assert.equal((await visitor.me()).user.id, user.id)
  })
})

describe('the calls that are not from a browser', () => {
  it('answer a push and refuse it when Garmin is not set up', async () => {
    const env = { GARMIN_WEBHOOK_SECRET: 'hook' }
    const push = (app) => send(app.handler, 'POST', '/api/webhooks/garmin/hook', { body: {} })
    assert.deepEqual((await push(createTestApp({ env }))).json, { ok: true })
    assert.equal((await push(createTestApp({ env, getProvider: () => null }))).status, 404)
  })

  it('sync at night even when the old samples cannot be cleared', async () => {
    const app = createTestApp({ env: { CRON_SECRET: 'secret' } })
    await signedIn(app)
    app.clock.now = '2026-12-31T10:00:00.000Z'
    app.store.deleteDemoUsersBefore = async () => { throw new Error('down') }
    const response = await send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer secret' } })
    assert.deepEqual(response.json, { synced: 1, failed: 0, skipped: 0, demosDeleted: 0 })
    assert.deepEqual(app.logs, [{ where: 'demo clean-up', name: 'Error', code: null }])
  })
})
