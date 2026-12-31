import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { StoreError } from '../../server/store/errors.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { makeFit } from '../providers/helpers.js'
import { createBrowser, createTestApp, NOW, providerError, send } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

// COROS asks for no more than one poll an hour of one account, and gives out 50 files in 24 hours. Here the real
// COROS module talks to a stand-in server, which writes down every request for a tool and may fail in many ways.

const FILE_TOOL = 'queryActivityFitFileDownloadUrls'
const at = (minutes) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString()
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
const hang = () => new Promise(() => {})

const stores = {
  memory: (now) => createMemoryStore({ now }),
  supabase: (now) => {
    const fake = createFakeSupabase({ now })
    return createSupabaseStore({ getClient: () => fake, now })
  },
}

const corosApp = ({ makeStore = stores.memory, runs = 3, limits = {} } = {}) => {
  const clock = { now: NOW }
  const app = createTestApp({ store: makeStore(() => new Date(clock.now)), limits })
  // One clock for the app and its store.
  Object.defineProperty(app.clock, 'now', {
    get: () => clock.now,
    set: (value) => {
      clock.now = value
    },
  })
  const activities = Array.from({ length: runs }, (_, i) => ({ id: `run-${i}`, start: at(-60 * (12 * i + 3)) }))
  const coros = { tools: [], fails: null }
  const fetchImpl = async (url, init) => {
    const { host, pathname } = new URL(url)
    if (host === 'files.coros-cdn.com') {
      return new Response(makeFit({ start: activities.find(({ id }) => pathname === `/${id}.fit`).start, seconds: 60 }))
    }
    const { id, method, params } = JSON.parse(init.body)
    const tool = method === 'tools/call' ? params.name : null
    if (tool) coros.tools.push({ tool, at: clock.now })
    const broken = await coros.fails?.({ tool, method, asked: coros.tools.length })
    if (broken) return broken
    const reply = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { headers: { 'Content-Type': 'application/json' } })
    if (method === 'initialize') return reply({ protocolVersion: '2025-11-25', capabilities: {}, serverInfo: {} })
    if (!tool) return new Response(null, { status: 202 })
    const say = (text, extra) => reply({ content: [{ type: 'text', text }], ...extra })
    if (tool === FILE_TOOL) return say(`https://files.coros-cdn.com/${params.arguments.labelId}.fit`)
    const day = (iso) => iso.slice(0, 10).replaceAll('-', '')
    const inside = activities.filter(({ start }) => day(start) >= params.arguments.startDate && day(start) <= (params.arguments.endDate ?? '9'))
    return say(`Sport Records (${inside.length} records)\n\n${inside.map(({ id: label, start }, i) =>
      `${i + 1}. Run(100) — ${start.slice(0, 10)}\n   labelId: ${label} | sportType: 100 | startTimestamp: ${Date.parse(start) / 1000}`).join('\n\n')}`)
  }
  const { fetchRuns, strictInterval, minSyncIntervalSec, filesPerDay, filesPerSync } =
    createProviders({ fetchImpl, env: {}, sleep: async () => {} }).getProvider('coros')
  Object.assign(app.brands.coros.provider, { fetchRuns, strictInterval, minSyncIntervalSec, filesPerDay, filesPerSync })
  app.brands.coros.state.meta = { mcpUrl: 'https://mcp.coros.com/mcp', revocationEndpoint: 'https://mcp.coros.com/oauth2/revoke' }
  const browser = createBrowser(app)
  return {
    app, coros, browser, clock, activities,
    files: () => coros.tools.filter(({ tool }) => tool === FILE_TOOL).length,
    sync: async () => (await browser.post('/sync')).json.results[0].status,
    count: async () => (await browser.get('/runs')).json.runs.length,
  }
}

const NOT_SERVED = {
  'the connection is refused': () => {
    throw refused()
  },
  'the server is down': () => new Response('', { status: 503 }),
  'opening the session fails': ({ method }) => method === 'initialize' && new Response('', { status: 500 }),
  'the tools are down': ({ tool }) => tool && new Response('', { status: 502 }),
}
const SERVED = {
  'the tool answers that it cannot': ({ tool }) =>
    tool && new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -1, message: 'internal' } }), { headers: { 'Content-Type': 'application/json' } }),
  'our own time ran out while a tool was at work': ({ tool }) => tool && hang(),
  'the connection was cut while a tool was at work': ({ tool }) => {
    if (tool) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
  },
  'the runs were listed and the files were down': ({ tool }) => tool === FILE_TOOL && new Response('', { status: 503 }),
  'we were asked to slow down before any tool was at work': ({ method }) => method === 'initialize' && new Response('', { status: 429 }),
  'the runs were listed and then we were asked to slow down': ({ tool }) => tool === FILE_TOOL && new Response('', { status: 429 }),
}
const limits = { firstSyncMs: 250, syncMs: 250 }

for (const [name, makeStore] of Object.entries(stores)) {
  describe(`one COROS poll an hour, ${name} store`, () => {
    for (const [what, fails] of Object.entries(NOT_SERVED)) {
      it(`lets the runner try again soon when ${what}`, async () => {
        const { app, coros, browser, sync, count } = corosApp({ makeStore, limits: { ...limits, firstSyncMs: 5000, syncMs: 5000 } })
        coros.fails = fails
        await browser.link()
        app.clock.now = at(4)
        assert.equal(await sync(), 'too_soon')
        app.clock.now = at(5)
        assert.equal(await sync(), 'error')
        // Linking again is a clean slate, minutes after a poll that never got through.
        coros.fails = null
        app.clock.now = at(6)
        await browser.link()
        assert.equal(await count(), 3)
        // That one was served, so now the hour counts.
        app.clock.now = at(65)
        assert.equal(await sync(), 'too_soon')
        app.clock.now = at(66)
        assert.equal(await sync(), 'ok')
      })
    }

    for (const [what, fails] of Object.entries(SERVED)) {
      it(`keeps to the hour when ${what}`, async () => {
        const { app, coros, browser, sync, count } = corosApp({ makeStore, limits: what.startsWith('our own') ? limits : {} })
        coros.fails = fails
        await browser.link()
        const polled = coros.tools.length
        assert.equal(polled > 0, !what.includes('before any tool'))
        const link = async () => (await app.store.listConnections((await browser.me()).user.id))[0]
        assert.equal((await link()).syncFreeAt, at(60))
        coros.fails = null
        for (const minutes of [5, 10, 59]) {
          app.clock.now = at(minutes)
          assert.equal(await sync(), 'too_soon')
          await browser.link()
          assert.equal((await link()).syncClaimedAt, null) // nothing was begun
        }
        assert.equal(coros.tools.length, polled)
        app.clock.now = at(60)
        assert.equal(await sync(), 'ok')
        assert.equal(await count(), 3)
      })
    }

    it('keeps to the hour after a poll that worked, also when the runner unlinks or deletes the account in between', async () => {
      const { app, coros, browser, sync, count } = corosApp({ makeStore })
      await browser.link()
      assert.equal(await count(), 3)
      const polled = coros.tools.length
      app.clock.now = at(10)
      await browser.link()
      const { connections } = await browser.me()
      assert.equal((await browser.delete(`/connections/${connections[0].id}`)).status, 200)
      app.clock.now = at(20)
      await browser.link()
      assert.equal(coros.tools.length, polled)
      assert.equal((await browser.delete('/me', { confirm: 'DELETE' })).status, 200)
      app.clock.now = at(30)
      await browser.link()
      assert.equal(coros.tools.length, polled)
      app.clock.now = at(60)
      assert.equal(await sync(), 'ok')
      assert.equal(await count(), 3)
    })
  })

  describe(`50 COROS files a day, ${name} store`, () => {
    it('has the files on the books before COROS is asked for any, and counts those of a sync we cut off', async () => {
      const { app, coros, browser, files, sync } = corosApp({ makeStore, runs: 80, limits: { firstSyncMs: 1500, syncMs: 1500 } })
      const { countHit } = app.store
      const booked = []
      app.store.countHit = (key, windowSec, by) => {
        if (windowSec > 86_400) booked.push([by, files()])
        return countHit(key, windowSec, by)
      }
      const { fetchRuns } = app.brands.coros.provider
      const allowed = []
      app.brands.coros.provider.fetchRuns = (args) => (allowed.push(args.maxFiles), fetchRuns(args))
      coros.fails = () => files() === 7 && hang() // the seventh file never comes
      await browser.link()
      assert.equal(files(), 7)
      assert.deepEqual(booked, [[40, 0], [-33, 7]])
      coros.fails = null
      for (const hour of [1, 2, 3, 4]) {
        app.clock.now = at(60 * hour)
        await sync()
      }
      assert.equal(files(), 50)
      assert.deepEqual(allowed, [40, 40, 3, 0, 0])
      // Never more than 50 in any 24 hours, over three days of trying every hour.
      app.clock.now = at(5 * 60)
      for (let hour = 5; hour < 72; hour += 1) {
        app.clock.now = at(60 * hour)
        await sync()
      }
      const times = coros.tools.filter(({ tool }) => tool === FILE_TOOL).map((call) => Date.parse(call.at))
      const most = Math.max(...times.map((from) => times.filter((time) => time >= from && time < from + 86_400_000).length))
      assert.equal(most, 50)
      assert.ok(times.length >= 80)
    })
  })
}

for (const [name, makeStore] of Object.entries(stores)) {
  describe(`why a sync waits and until when, ${name} store`, () => {
    const press = async (browser) => (await browser.post('/sync')).json.results[0]
    const shown = async (browser) => (await browser.me()).connections[0].wait

    it('says nothing in the account while every run is here, and gives the time when asked for a check', async () => {
      const { browser, app } = corosApp({ makeStore })
      await browser.link()
      assert.equal(await shown(browser), null)
      app.clock.now = at(20)
      const result = await press(browser)
      assert.equal(result.status, 'too_soon')
      assert.deepEqual(result.wait, { reason: 'hourly', until: at(60), runs: 'all' })
      app.clock.now = at(60)
      assert.equal('wait' in (await press(browser)), false)
    })

    it('names the hour after the runs were deleted and the watch linked again, until they are back', async () => {
      const { browser, app, count, sync } = corosApp({ makeStore })
      await browser.link()
      const { connections: [{ id }] } = await browser.me()
      assert.equal((await browser.delete(`/connections/${id}?runs=delete`)).status, 200)
      app.clock.now = at(10)
      await browser.link()
      assert.equal(await count(), 0)
      const wait = { reason: 'hourly', until: at(60), runs: 'none' }
      assert.deepEqual(await shown(browser), wait)
      assert.deepEqual((await press(browser)).wait, wait)
      app.clock.now = at(60)
      assert.equal(await shown(browser), null)
      assert.equal(await sync(), 'ok')
      assert.equal(await count(), 3)
      assert.equal(await shown(browser), null)
    })

    it('says after a new link that kept its runs that all we know of are here', async () => {
      const { browser, app } = corosApp({ makeStore })
      await browser.link()
      app.clock.now = at(10)
      await browser.link()
      assert.deepEqual(await shown(browser), { reason: 'hourly', until: at(60), runs: 'all' })
    })

    it('names the hour while the day has files left, and the day once they are used up', async () => {
      const { browser, app, files } = corosApp({ makeStore, runs: 60 })
      await browser.link()
      assert.equal(files(), 40)
      assert.deepEqual(await shown(browser), { reason: 'hourly', until: at(60), runs: 'some' })
      app.clock.now = at(60)
      const second = await press(browser)
      assert.equal(files(), 50)
      assert.deepEqual([second.status, second.moreToCome, second.wait.reason, second.wait.runs], ['ok', true, 'files', 'some'])
      assert.deepEqual(await shown(browser), second.wait)
      // The time is the first at which a file can be had: none at the poll an hour before it, and then at once.
      app.clock.now = new Date(Date.parse(second.wait.until) - 3_600_000).toISOString()
      assert.deepEqual([(await press(browser)).status, files()], ['ok', 50])
      app.clock.now = second.wait.until
      const last = await press(browser)
      assert.deepEqual([last.status, files()], ['ok', 60])
      assert.equal(await shown(browser), null)
    })

    it('does not name the files of the day once no run is missing any more', async () => {
      const { browser, app, activities } = corosApp({ makeStore, runs: 60 })
      await browser.link()
      app.clock.now = at(60)
      assert.equal((await press(browser)).wait.reason, 'files')
      activities.splice(50) // the runner deleted the ten oldest in the COROS app
      app.clock.now = at(120)
      assert.deepEqual([(await press(browser)).status, await shown(browser)], ['ok', null])
      assert.deepEqual((await press(browser)).wait, { reason: 'hourly', until: at(180), runs: 'all' })
    })

    for (const [what, lost] of [['only the runs', ['upsertRuns']], ['anything at all', ['upsertRuns', 'updateConnection', 'setWait', 'countHit']]]) {
      it(`does not blame the brand when our database no longer saves ${what} after COROS has answered`, async () => {
        const { browser, app, coros } = corosApp({ makeStore })
        await browser.link()
        app.clock.now = at(60)
        const healthy = { ...app.store }
        const { fetchRuns } = app.brands.coros.provider
        app.brands.coros.provider.fetchRuns = async (args) => {
          const answer = await fetchRuns(args)
          for (const name of lost) app.store[name] = async () => { throw new StoreError('database', '57P01') }
          return answer
        }
        const result = await press(browser)
        Object.assign(app.store, healthy)
        app.brands.coros.provider.fetchRuns = fetchRuns
        assert.deepEqual([result.status, result.message], ['error', 'Something went wrong on our side, so new runs are not here yet. Try again later.'])
        assert.deepEqual(app.logs.filter(({ where }) => /^sync coros/.test(where)), [{ where: 'sync coros, on our side', name: 'StoreError', code: 'database' }])
        // The hour still stands, and what the page says about it does not name COROS as the reason either.
        const wait = { reason: 'unfinished', until: at(120), runs: 'all' }
        assert.deepEqual(result.wait, wait)
        assert.deepEqual(await shown(browser), wait)
        const polled = coros.tools.length
        app.clock.now = at(90)
        const again = await press(browser)
        assert.deepEqual([again.status, again.wait, coros.tools.length], ['too_soon', wait, polled])
        app.clock.now = at(120)
        assert.equal((await press(browser)).status, 'ok')
        assert.equal(await shown(browser), null)
      })
    }

    it('says it was us when the database is down before COROS is asked, and still names COROS when COROS is down', async () => {
      const { browser, app, coros } = corosApp({ makeStore })
      await browser.link()
      app.clock.now = at(60)
      const { claimSync } = app.store
      app.store.claimSync = async () => { throw new StoreError('database', '08006') }
      assert.match((await press(browser)).message, /^Something went wrong on our side/)
      app.store.claimSync = claimSync
      // Any fault of our own after the answer counts as ours too, not only one of the database.
      const { upsertRuns } = app.store
      app.store.upsertRuns = async () => { throw new TypeError('a mistake in our code') }
      const polled = coros.tools.length
      assert.match((await press(browser)).message, /^Something went wrong on our side/)
      assert.ok(coros.tools.length > polled)
      app.store.upsertRuns = upsertRuns
      app.clock.now = at(120)
      coros.fails = NOT_SERVED['the server is down']
      assert.equal((await press(browser)).message, 'We could not reach the watch brand. Try again later.')
      assert.equal(app.logs.at(-1).where, 'sync coros')
    })

    it('passes on a pause the brand asked for, and names no reason when the pause is only ours', async () => {
      const { browser, app } = corosApp({ makeStore })
      const { provider } = app.brands.polar
      const { fetchRuns } = provider
      provider.minSyncIntervalSec = 900 // as the real one has
      provider.fetchRuns = async () => { throw Object.assign(providerError('rate_limited'), { retryAfterSec: 1800 }) }
      await browser.link('polar')
      const wait = await shown(browser)
      assert.deepEqual([wait.reason, wait.until >= at(30), wait.runs], ['asked', true, 'none'])
      app.clock.now = at(31)
      provider.fetchRuns = async () => { throw providerError('temporary') }
      const failed = await press(browser)
      assert.deepEqual([failed.status, failed.wait], ['error', null])
      provider.fetchRuns = fetchRuns
      assert.deepEqual([(await press(browser)).status, await shown(browser)], ['too_soon', null])
    })

    it('answers as before when the waits cannot be read, and sends no key or account id', async () => {
      const { browser, app } = corosApp({ makeStore, runs: 60 })
      await browser.link()
      const { connections } = await browser.me()
      assert.deepEqual(Object.keys(connections[0].wait).sort(), ['reason', 'runs', 'until'])
      app.store.getWait = async () => { throw new Error('private words') }
      const me = await browser.me()
      assert.equal(me.connections[0].wait, null)
      assert.equal(JSON.stringify(app.logs).includes('private words'), false)
    })
  })

  describe(`one nightly job at a time, ${name} store`, () => {
    const setUp = () => {
      const clock = { now: NOW }
      const now = () => new Date(clock.now)
      const store = makeStore(now)
      const env = { CRON_SECRET: 'cron-secret', SESSION_SECRET: 'one secret for every instance'.repeat(2) }
      const make = () => createTestApp({ env, store, now })
      const start = (app) => send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer cron-secret' } })
      return { clock, store, apps: [make(), make()], start }
    }
    const IDLE = { synced: 0, failed: 0, skipped: 0, demosDeleted: 0, alreadyRunning: true }

    it('does nothing on a second start, on whichever instance, and works again once the first is over', async () => {
      const { store, apps: [one, two], start } = setUp()
      const { deleteDemoUsersBefore } = store
      let finish
      let cleaned = 0
      store.deleteDemoUsersBefore = async (...args) => {
        cleaned += 1
        if (cleaned === 1) await new Promise((resolve) => (finish = resolve))
        return deleteDemoUsersBefore(...args)
      }
      const first = start(one)
      while (!finish) await new Promise((resolve) => setImmediate(resolve))
      for (const app of [two, one]) assert.deepEqual((await start(app)).json, IDLE)
      assert.equal(cleaned, 1)
      finish()
      assert.equal('alreadyRunning' in (await first).json, false)
      assert.equal('alreadyRunning' in (await start(two)).json, false)
      assert.equal(cleaned, 2)
    })

    it('gives the job back when it fails, and takes it over from one that was ended from outside', async () => {
      const { clock, store, apps: [one, two], start } = setUp()
      const { listActiveConnections } = store
      store.listActiveConnections = async () => { throw new Error('down') }
      assert.equal((await start(one)).status, 500)
      let release
      store.listActiveConnections = () => new Promise((resolve) => (release = resolve))
      const lost = start(one)
      // Until that job really waits for the list: a fixed pause was too short on a busy machine.
      for (const end = Date.now() + 5000; !release; await new Promise((resolve) => setImmediate(resolve))) {
        assert.ok(Date.now() < end, 'the first job did not start')
      }
      store.listActiveConnections = listActiveConnections
      clock.now = new Date(Date.parse(NOW) + 299_000).toISOString()
      assert.deepEqual((await start(two)).json, IDLE)
      clock.now = new Date(Date.parse(NOW) + 300_000).toISOString()
      assert.equal('alreadyRunning' in (await start(two)).json, false)
      release([])
      await lost
    })

    it('is not started by a call without the secret', async () => {
      const { apps: [one, two], start } = setUp()
      assert.equal((await send(one.handler, 'GET', '/api/cron/sync')).status, 401)
      assert.equal('alreadyRunning' in (await start(two)).json, false)
    })
  })
}

describe('booking files', () => {
  /** A brand with a file limit whose syncs the test ends by hand. */
  const manual = (options) => {
    const app = createTestApp(options)
    const waiting = []
    const { provider } = app.brands.coros
    Object.assign(provider, {
      filesPerDay: 50,
      filesPerSync: 40,
      fetchRuns: (args) => new Promise((resolve, reject) => waiting.push({ args, resolve: (used) => resolve({ runs: [], filesUsed: used }), reject })),
    })
    const until = async (count) => {
      for (const end = Date.now() + 5000; waiting.length < count; await new Promise((resolve) => setImmediate(resolve))) {
        assert.ok(Date.now() < end, `sync ${count} did not start`)
      }
    }
    return { app, waiting, until }
  }

  it('gives two syncs of one account at the same moment no more than the day has', async () => {
    const { waiting, until, app } = manual()
    const [one, two] = [createBrowser(app), createBrowser(app)]
    const links = [one.link()]
    await until(1)
    links.push(two.link()) // a clean slate, while the first sync is still at work
    await until(2)
    assert.ok(waiting[0].args.maxFiles + waiting[1].args.maxFiles <= 50)
    waiting[0].resolve(3)
    waiting[1].resolve(4)
    await Promise.all(links)
    app.clock.now = at(60)
    const third = one.post('/sync')
    await until(3)
    assert.equal(waiting[2].args.maxFiles, 40)
    waiting[2].resolve(40)
    await third
    app.clock.now = at(120)
    const fourth = one.post('/sync')
    await until(4)
    assert.equal(waiting[3].args.maxFiles, 3)
    waiting[3].resolve(0)
    await fourth
  })

  it('keeps everything on the books when nobody can say what was used', async () => {
    const { app, waiting, until } = manual()
    const browser = createBrowser(app)
    const link = browser.link()
    await until(1)
    waiting[0].reject(providerError('temporary'))
    await link
    app.clock.now = at(60)
    const next = browser.post('/sync')
    await until(2)
    assert.equal(waiting[1].args.maxFiles, 10)
    waiting[1].resolve(0)
    await next
  })

  it('knows what was used when we stop waiting for a brand module that does not stop by itself', async () => {
    const app = createTestApp({ limits: { firstSyncMs: 60 } })
    const seen = []
    Object.assign(app.brands.coros.provider, {
      filesPerDay: 50,
      filesPerSync: 40,
      strictInterval: true,
      fetchRuns: (args) => {
        seen.push(args)
        if (seen.length > 1) return { runs: [], filesUsed: 0 }
        Object.assign(args.usage, { files: 7, polled: true })
        return hang()
      },
    })
    const browser = createBrowser(app)
    await browser.link()
    assert.equal(seen[0].signal.aborted, true) // and it is told to ask for nothing more
    app.clock.now = at(5)
    assert.equal((await browser.post('/sync')).json.results[0].status, 'too_soon')
    app.clock.now = at(60)
    await browser.post('/sync')
    // 43 are left and one sync takes 40. After two more of those, only what the 7 leave.
    seen.length = 1
    app.brands.coros.provider.fetchRuns = (args) => (seen.push(args), { runs: [], filesUsed: 40 })
    app.clock.now = at(120)
    await browser.post('/sync')
    app.clock.now = at(180)
    await browser.post('/sync')
    assert.deepEqual(seen.map((args) => args.maxFiles), [40, 40, 3])
  })

  it('keeps the hour when the brand module cannot say whether it was reached', async () => {
    const app = createTestApp()
    Object.assign(app.brands.coros.provider, { strictInterval: true })
    app.brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    const browser = createBrowser(app)
    await browser.link()
    app.brands.coros.state.fail = {}
    app.clock.now = at(30)
    await browser.link()
    assert.equal(app.brands.coros.named('fetchRuns').length, 1)
    app.clock.now = at(60)
    assert.equal((await browser.post('/sync')).json.results[0].status, 'ok')
  })

  it('asks the brand for nothing when the count cannot be read, and gives the files back', async () => {
    const { app, waiting, until } = manual()
    const { getHits } = app.store
    app.store.getHits = async () => {
      throw new Error('no database')
    }
    const browser = createBrowser(app)
    await browser.link()
    assert.equal(waiting.length, 0)
    app.store.getHits = getHits
    app.clock.now = at(5)
    const next = browser.post('/sync')
    await until(1)
    assert.equal(waiting[0].args.maxFiles, 40)
    // A gift that cannot be saved costs files, not the sync.
    const { countHit } = app.store
    app.store.countHit = async (key, windowSec, by) => {
      if (by < 0) throw new Error('no database')
      return countHit(key, windowSec, by)
    }
    waiting[0].resolve(3)
    assert.equal((await next).json.results[0].status, 'ok')
    assert.ok(app.logs.some((entry) => JSON.stringify(entry).includes('files')))
  })

  it('does not poll twice when the runner links again while a sync is running, and lets the new link try when that got nowhere', async () => {
    const { app, waiting, until } = manual()
    Object.assign(app.brands.coros.provider, { strictInterval: true })
    // The moment between the look at the hour and the claim, when both syncs saw it free.
    const { getWait } = app.store
    app.store.getWait = async (key) => (waiting.length === 1 ? null : getWait(key))
    const browser = createBrowser(app)
    const first = browser.link()
    await until(1)
    await browser.link()
    assert.equal(waiting.length, 1)
    waiting[0].args.usage.polled = false
    waiting[0].reject(providerError('temporary'))
    await first
    app.store.getWait = getWait
    const next = browser.post('/sync')
    await until(2)
    waiting[1].resolve(0)
    assert.equal((await next).json.results[0].status, 'ok')
  })

  it('counts a sync that runs over the full hour in the hour it ends', async () => {
    const { app, waiting, until } = manual()
    app.clock.now = '2026-12-30T10:59:59.000Z'
    const browser = createBrowser(app)
    const link = browser.link()
    await until(1)
    waiting[0].resolve(40)
    await link
    // Files asked for at 11:00:10 on the 30th still count at 11:00:05 on the 31st.
    app.clock.now = '2026-12-31T11:00:05.000Z'
    const next = browser.post('/sync')
    await until(2)
    assert.equal(waiting[1].args.maxFiles, 10)
    waiting[1].resolve(0)
    await next
  })
})
