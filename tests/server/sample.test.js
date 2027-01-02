import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sessionCookieName, signSession } from '../../server/lib/session.js'
import { createStore } from '../../server/store/index.js'
import { createSampleStore } from '../../server/store/sample.js'
import { makeRun } from './helpers/data.js'
import { BASE, createBrowser, createTestApp, NOW, send } from './helpers/app.js'

const SESSION_COOKIE = sessionCookieName(true)

const SECRET = 's'.repeat(48)
const HOUR_MS = 3_600_000
const later = (hours) => new Date(Date.parse(NOW) + hours * HOUR_MS).toISOString()

/** One server instance. Every one has its own memory and shares only the secret with the others. */
const createInstance = (options = {}, at = NOW) => {
  const clock = { now: at }
  const store = createSampleStore({ now: () => new Date(clock.now), ...options })
  const app = createTestApp({
    store,
    now: () => new Date(clock.now),
    env: { STORE: 'sample', NODE_ENV: 'production', SESSION_SECRET: SECRET, TOKEN_ENCRYPTION_KEY: undefined, DEMO_MODE: undefined, CRON_SECRET: 'cron', GARMIN_WEBHOOK_SECRET: 'hook' },
  })
  return { ...app, clock }
}

/** The same browser, now answered by another instance. */
const moveTo = (app, browser) => {
  const moved = createBrowser(app)
  for (const [name, value] of browser.jar) moved.jar.set(name, value)
  return moved
}

describe('STORE=sample', () => {
  it('gives the same runner on an instance that never saw them', async () => {
    const [one, two] = [createInstance(), createInstance()]
    const first = createBrowser(one)
    assert.equal((await first.post('/demo')).status, 201)
    const second = moveTo(two, first)
    const me = await second.me()
    assert.deepEqual(me, await first.me())
    assert.deepEqual([me.user.isDemo, me.onboarded, me.demoAvailable, me.sampleOnly], [true, true, true, true])

    const { runs } = (await first.get('/runs')).json
    assert.ok(runs.length > 10)
    const race = runs.find((run) => run.isRace)
    for (const path of ['/today', '/today?plannedKm=12', '/runs', `/runs/${runs[0].id}`, `/runs/${race.id}`, '/race?distanceM=5000', '/records', '/plan', '/checkins']) {
      const [a, b] = [await first.get(path), await second.get(path)]
      assert.equal(a.status, 200, path)
      assert.deepEqual(b.json, a.json, path)
    }
    assert.equal((await second.get('/race?distanceM=5000')).json.history.total, 1)
    assert.deepEqual((await second.get('/export')).json, (await first.get('/export')).json)
    assert.deepEqual([one.logs, two.logs, one.requests, two.requests], [[], [], [], []])
  })

  it('starts the sample runner\'s days where the visitor is, not where the server is', async () => {
    // 00:50 on 31 December in India. For the server it is still 19:20 on the 30th.
    const AT = '2026-12-30T19:20:00.000Z'
    const open = async (body, instance = createInstance({}, AT)) => {
      const browser = createBrowser(instance)
      assert.equal((await browser.post('/demo', body)).status, 201)
      return browser
    }
    const firstDay = async (browser) => (await browser.get('/plan')).json.plan.days[0].dateIso
    const india = await open({ utcOffsetMin: 330 })
    assert.equal(await firstDay(india), '2026-12-31') // was 2026-12-30
    const { runs } = (await india.get('/runs')).json
    assert.ok(runs.length > 10 && runs.every((run) => run.utcOffsetMin === 330 && run.startAt <= AT))
    assert.equal((await india.me()).user.profile.utcOffsetMin, 330)
    assert.equal((await india.get('/today')).json.safe.status, 'ok')
    assert.equal((await india.get('/race?distanceM=5000')).json.history.total, 1)
    // The runs are at the same hours of the visitor's day as they are for a visitor in UTC.
    const utc = await open(undefined)
    assert.equal(await firstDay(utc), '2026-12-30')
    const hours = (list, offsetMin) => list.map((run) => new Date(Date.parse(run.startAt) + offsetMin * 60_000).toISOString().slice(11, 16))
    assert.deepEqual(hours(runs, 330), hours((await utc.get('/runs')).json.runs, 0))

    // Another instance builds the same runner from the cookie alone, zone included.
    const elsewhere = moveTo(createInstance({}, AT), india)
    for (const path of ['/plan', '/today', '/runs', '/race?distanceM=5000', '/records', '/checkins', '/me']) {
      assert.deepEqual((await elsewhere.get(path)).json, (await india.get(path)).json, path)
    }
    // West of UTC it can still be the day before.
    const hawaii = await open({ utcOffsetMin: -600 }, createInstance({}, '2026-12-31T05:00:00.000Z'))
    assert.equal(await firstDay(hawaii), '2026-12-30')
    // Anything that is not a real zone is ignored, and the sample follows UTC as it did.
    for (const utcOffsetMin of [100000, -721, 5.5, '330', null, {}, 'Asia/Kolkata']) {
      assert.equal(await firstDay(await open({ utcOffsetMin })), '2026-12-30', JSON.stringify(utcOffsetMin))
    }
    // A zone the visitor did not sign cannot be put into the cookie afterwards.
    const [name, value] = [...india.jar][0]
    const forged = createBrowser(createInstance({}, AT))
    const [payload, signature] = value.split('.')
    const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), tz: 0 })).toString('base64url')
    forged.jar.set(name, `${changed}.${signature}`)
    assert.equal((await forged.me()).user, null)
  })

  it('builds one runner when a page asks for everything at once', async () => {
    const first = createBrowser(createInstance())
    await first.post('/demo')
    const second = moveTo(createInstance(), first)
    const answers = await Promise.all(['/runs', '/today', '/checkins', '/runs', '/export'].map((path) => second.get(path)))
    assert.deepEqual(answers.map((item) => item.status), [200, 200, 200, 200, 200])
    const counts = [answers[0].json.runs, answers[3].json.runs, answers[4].json.runs].map((runs) => runs.length)
    assert.equal(new Set(counts).size, 1)
    assert.ok(counts[0] > 10)
  })

  it('lets a visitor change things, on whichever instance answers', async () => {
    const instances = [createInstance(), createInstance()]
    const first = createBrowser(instances[0])
    await first.post('/demo')
    const second = moveTo(instances[1], first)
    const [run] = (await first.get('/runs')).json.runs
    for (const browser of [second, first]) {
      const added = await browser.post('/checkins', { runId: run.id, pain: 1, area: 'knee' })
      assert.equal(added.status, 201)
      const other = browser === first ? second : first
      assert.deepEqual((await other.delete(`/checkins/${added.json.checkIn.id}`)).json, { ok: true })
      assert.equal((await browser.put(`/runs/${run.id}`, { isRace: true, raceDistanceM: 5000 })).status, 200)
      assert.equal((await browser.put('/profile', { goalDistanceM: 21097.5 })).status, 200)
      assert.equal((await browser.put('/consents', { storage: true })).status, 200)
      assert.deepEqual((await browser.post('/sync')).json, { results: [] })
    }
    assert.deepEqual((await second.post('/logout')).json, { ok: true, everywhere: false })
    assert.equal((await second.me()).user, null)
    assert.deepEqual((await first.delete('/me', { confirm: 'DELETE' })).json, { ok: true, unconfirmed: [] })
    assert.equal((await first.get('/runs')).status, 401)
    assert.deepEqual(instances.flatMap((app) => app.logs), [])
  })

  describe('a chest check-in, with several instances that share only the cookie', () => {
    const PATHS = ['/today', '/today?plannedKm=5', '/plan', '/race', '/race?distanceM=42195', '/checkins']
    /** Whether every answer about running on this path is the stop. */
    const stopped = ({ json }, path) => {
      if (path.startsWith('/today')) return [json.safe.status, json.weekly.kind, json.pain.status].join() === 'stop,medical_stop,stop'
      if (path === '/plan') return json.plan.status === 'stop' && json.plan.days.length === 0
      if (path.startsWith('/race')) return json.race.status === 'stop'
      return json.pain.status === 'stop'
    }
    /** One visitor, whose every request may be answered by another instance. `next` picks it. */
    const visitor = async (count = 4, skew = () => 0) => {
      const instances = Array.from({ length: count }, (_, index) => createInstance({}, new Date(Date.parse(NOW) + skew(index)).toISOString()))
      const browsers = [createBrowser(instances[0])]
      await browsers[0].post('/demo')
      for (const app of instances.slice(1)) browsers.push(moveTo(app, browsers[0]))
      // One jar for them all, as one browser has: a cookie set by any instance goes to the next request, wherever it lands.
      for (const browser of browsers) browser.jar = browsers[0].jar
      let turn = 0
      const on = (index) => {
        const call = (method, path, options) => {
          const cookie = [...browsers[0].jar].map(([name, value]) => `${name}=${value}`).join('; ')
          return send(instances[index].handler, method, `/api${path}`, {
            ...options,
            headers: { 'sec-fetch-site': 'same-origin', cookie, ...(method !== 'GET' && { origin: BASE }) },
          }).then((response) => {
            const set = response.headers['set-cookie']
            if (set) browsers[0].jar.set(SESSION_COOKIE, decodeURIComponent(set.split(';')[0].split('=')[1]))
            return response
          })
        }
        return { get: (path) => call('GET', path), post: (path, body) => call('POST', path, { body }), delete: (path) => call('DELETE', path) }
      }
      return { instances, on, next: () => on(turn++ % count), jar: browsers[0].jar }
    }

    it('stops every answer on every instance, at once', async () => {
      const { instances, on, next } = await visitor(4)
      const saved = await on(1).post('/checkins', { pain: 1, area: 'chest' })
      assert.equal(saved.status, 201)
      // The answer to the save itself is right, whichever instance took it.
      assert.equal(saved.json.pain.status, 'stop')
      assert.match(saved.headers['set-cookie'], /^__Host-sc_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure$/)
      for (let round = 0; round < 3; round += 1) {
        for (const path of PATHS) {
          const answer = await next().get(path)
          assert.ok(stopped(answer, path), `${path} in round ${round}`)
        }
      }
      // Every instance lists it, as the same check-in.
      const lists = await Promise.all(instances.map((_, index) => on(index).get('/checkins')))
      const chest = lists.map(({ json }) => json.checkIns.filter((item) => item.area === 'chest'))
      assert.deepEqual(chest.map((items) => items.length), [1, 1, 1, 1])
      assert.deepEqual(chest.map(([item]) => item), Array(4).fill(saved.json.checkIn))
      assert.deepEqual(instances.flatMap((app) => app.logs), [])
    })

    it('stops again at a second yes within a minute of the first, once a doctor had cleared that one', async () => {
      const { instances, on, next } = await visitor(3)
      const chest = (await on(0).post('/checkins', { pain: 0, unwell: true })).json.checkIn
      for (const app of instances) app.clock.now = new Date(Date.parse(NOW) + 20_000).toISOString()
      assert.notEqual((await on(0).post(`/checkins/${chest.id}/clear`, { doctor: true })).json.pain.status, 'stop')
      for (const app of instances) app.clock.now = new Date(Date.parse(NOW) + 40_000).toISOString()
      const again = await on(0).post('/checkins', { pain: 0, unwell: true })
      assert.equal(again.json.pain.status, 'stop')
      assert.notEqual(again.json.checkIn.id, chest.id)
      for (let turn = 0; turn < 3; turn += 1) {
        for (const path of PATHS) assert.ok(stopped(await next().get(path), path), path)
      }
      // Cleared as well, and then sore, none, sore: no instance may take the second for the first.
      assert.notEqual((await on(1).post(`/checkins/${again.json.checkIn.id}/clear`, { doctor: true })).json.pain.status, 'stop')
      for (const [at, pain] of [[42, 2], [44, 0], [46, 2]]) {
        for (const app of instances) app.clock.now = new Date(Date.parse(NOW) + at * 1000).toISOString()
        await on(2).post('/checkins', pain ? { pain, area: 'knee' } : { pain })
      }
      for (let index = 0; index < 3; index += 1) assert.equal((await on(index).get('/today')).json.safe.rest, true, `instance ${index}`)
    })

    it('answers requests sent at the same time, to the same and to other instances', async () => {
      const { on } = await visitor(3)
      await on(0).get('/today') // instance 0 knows the runner, 1 and 2 never saw them
      await on(2).post('/checkins', { pain: 3, area: 'chest' })
      const asked = [0, 0, 1, 1, 2, 2, 0, 1].flatMap((index) => PATHS.map((path) => ({ index, path })))
      const answers = await Promise.all(asked.map(({ index, path }) => on(index).get(path)))
      for (const [i, answer] of answers.entries()) assert.ok(stopped(answer, asked[i].path), `${asked[i].path} on ${asked[i].index}`)
      const counts = await Promise.all([0, 1, 2].map((index) => on(index).get('/checkins')))
      assert.deepEqual(counts.map(({ json }) => json.checkIns.filter((item) => item.area === 'chest').length), [1, 1, 1])
    })

    it('keeps the stop when a request from before the check-in arrives after it', async () => {
      const { on, jar } = await visitor(2)
      const before = jar.get(SESSION_COOKIE)
      await on(0).post('/checkins', { pain: 2, area: 'chest' })
      const after = jar.get(SESSION_COOKIE)
      // The old cookie and the new one, at the same moment, on both instances. The old one must not take the stop away.
      const ask = (index, token, path) => {
        jar.set(SESSION_COOKIE, token)
        return on(index).get(path)
      }
      const mixed = await Promise.all([ask(0, before, '/today'), ask(0, after, '/today'), ask(1, before, '/today'), ask(1, after, '/today')])
      assert.ok(stopped(mixed[1], '/today') && stopped(mixed[3], '/today'))
      jar.set(SESSION_COOKIE, after)
      for (const index of [0, 1, 0, 1]) assert.ok(stopped(await on(index).get('/plan'), '/plan'))
    })

    it('is right when the instances\' clocks differ by a few seconds', async () => {
      const { next, on } = await visitor(3, (index) => [0, -4000, 3000][index])
      await on(0).post('/checkins', { pain: 1, area: 'chest' })
      for (const path of [...PATHS, ...PATHS]) assert.ok(stopped(await next().get(path), path), path)
    })

    it('takes it away on every instance when the runner removes it', async () => {
      const { instances, on, next } = await visitor(4)
      const { checkIn } = (await on(0).post('/checkins', { pain: 1, area: 'chest' })).json
      for (const index of [0, 1, 2, 3]) assert.ok(stopped(await on(index).get('/today'), '/today'))
      // Not removed without the question about a doctor, on any instance.
      assert.equal((await on(3).delete(`/checkins/${checkIn.id}`)).json.error.code, 'needs_doctor')
      // Cleared on an instance other than the one that saved it: the answers come back everywhere, and it stays listed.
      const cleared = await on(2).post(`/checkins/${checkIn.id}/clear`, { doctor: true })
      assert.equal(cleared.json.pain.status, 'watch')
      for (const index of [0, 1, 2, 3]) {
        const { json } = await on(index).get('/checkins')
        assert.deepEqual(json.checkIns.filter((item) => item.area === 'chest').map((item) => item.clearedAt), [cleared.json.checkIn.clearedAt])
        assert.ok(!stopped(await on(index).get('/today'), '/today'))
      }
      const removed = await on(1).delete(`/checkins/${checkIn.id}`)
      assert.deepEqual(removed.json, { ok: true })
      for (let round = 0; round < 2; round += 1) {
        for (const path of PATHS) {
          const answer = await next().get(path)
          assert.ok(!stopped(answer, path), `${path} in round ${round}`)
        }
      }
      const lists = await Promise.all(instances.map((_, index) => on(index).get('/checkins')))
      assert.deepEqual(lists.map(({ json }) => json.checkIns.filter((item) => item.area === 'chest').length), [0, 0, 0, 0])
      assert.equal(lists[1].json.pain.status, 'watch') // the sample's own calf message is back
      // And a new one after that stops again, everywhere.
      await on(3).post('/checkins', { pain: 2, area: 'chest' })
      for (const index of [0, 1, 2, 3]) assert.ok(stopped(await on(index).get('/today'), '/today'))
    })

    it('holds two of them apart: removing one leaves the other, everywhere', async () => {
      const { instances, on } = await visitor(3)
      const [run] = (await on(0).get('/runs')).json.runs
      const first = (await on(0).post('/checkins', { pain: 1, area: 'chest' })).json.checkIn
      const second = (await on(1).post('/checkins', { runId: run.id, pain: 3, area: 'chest', effort: 9 })).json.checkIn
      assert.notEqual(first.id, second.id)
      const lists = await Promise.all(instances.map((_, index) => on(index).get('/checkins')))
      for (const { json } of lists) {
        assert.deepEqual(json.checkIns.filter((item) => item.area === 'chest').map((item) => item.id).sort(), [first.id, second.id].sort())
        assert.equal(json.pain.count, 2)
      }
      assert.equal((await on(2).get(`/runs/${run.id}`)).json.checkIn.id, second.id)
      await on(2).post(`/checkins/${first.id}/clear`, { doctor: true })
      await on(2).delete(`/checkins/${first.id}`)
      for (const index of [0, 1, 2]) {
        const { json } = await on(index).get('/checkins')
        assert.deepEqual(json.checkIns.filter((item) => item.area === 'chest').map((item) => item.id), [second.id])
        assert.equal(json.pain.status, 'stop')
      }
      await on(1).post(`/checkins/${second.id}/clear`, { doctor: true })
      for (const index of [0, 1, 2]) assert.ok(!stopped(await on(index).get('/today'), '/today'))
    })

    it('keeps the cookie small, signed, and no longer-lived than before', async () => {
      const { instances, on, jar } = await visitor(2)
      const plain = jar.get(SESSION_COOKIE).length
      for (let i = 0; i < 12; i += 1) {
        instances[0].clock.now = later(i / 10)
        const { json } = await on(0).post('/checkins', { pain: 1 + (i % 3), area: 'chest' })
        await on(0).post(`/checkins/${json.checkIn.id}/clear`, { doctor: true })
        await on(0).delete(`/checkins/${json.checkIn.id}`)
        instances[0].clock.now = later(i / 10 + 0.05)
        await on(0).post('/checkins', { pain: 1 + (i % 3), area: 'chest', note: 'x'.repeat(400) })
      }
      assert.ok(jar.get(SESSION_COOKIE).length < plain + 700, `${jar.get(SESSION_COOKIE).length} characters`)
      assert.ok(stopped(await on(1).get('/today'), '/today'))
      // Nothing of the note travels in it.
      const payload = JSON.parse(Buffer.from(jar.get(SESSION_COOKIE).split('.')[0], 'base64url').toString('utf8'))
      assert.deepEqual(Object.keys(payload).sort(), ['exp', 'gone', 'iat', 'sample', 'stop', 'uid'])
      assert.ok(!JSON.stringify(payload).includes('xxx'))
      // Any number of other check-ins leaves the stops in, and the whole cookie well under what a browser keeps.
      const full = jar.get(SESSION_COOKIE)
      for (let i = 0; i < 20; i += 1) {
        instances[0].clock.now = later(1.5 + i / 10)
        await on(0).post('/checkins', { pain: 1 + (i % 3), area: 'foot', side: 'right', effort: 9, note: 'y'.repeat(400) })
      }
      const more = JSON.parse(Buffer.from(jar.get(SESSION_COOKIE).split('.')[0], 'base64url').toString('utf8'))
      assert.deepEqual([more.stop, more.said.length], [payload.stop, 8])
      assert.ok(!JSON.stringify(more).includes('yyy'))
      assert.ok(jar.get(SESSION_COOKIE).length < 3000, `${jar.get(SESSION_COOKIE).length} characters`)
      assert.ok(stopped(await on(1).get('/today'), '/today'))
      jar.set(SESSION_COOKIE, full)
      // An altered cookie is no session at all.
      const [body, signature] = jar.get(SESSION_COOKIE).split('.')
      const forged = Buffer.from(JSON.stringify({ ...payload, stop: [], gone: payload.stop.map((item) => [item[0]]) })).toString('base64url')
      jar.set(SESSION_COOKIE, `${forged}.${signature}`)
      assert.equal((await on(1).get('/today')).status, 401)
      jar.set(SESSION_COOKIE, `${body}.${signature}`)
      // It still ends a day after the sample began.
      instances[1].clock.now = later(25)
      assert.equal((await on(1).get('/today')).status, 401)
    })

    it('gives no distance on any instance after sore pain, and the way back after it has gone', async () => {
      const { instances, on, next, jar } = await visitor(4)
      const [run] = (await on(0).get('/runs')).json.runs
      const before = (await on(0).get('/today')).json.safe
      assert.equal(before.rest, false)
      const { checkIn } = (await on(0).post('/checkins', { runId: run.id, pain: 2, area: 'knee', side: 'left', effort: 6, note: 'secret' })).json
      for (let turn = 0; turn < 8; turn += 1) {
        const { safe } = (await next().get('/today')).json
        assert.deepEqual([safe.rest, safe.headline], [true, 'Do not run until it has settled.'], `turn ${turn}`)
        assert.ok((await next().get('/plan')).json.plan.days.every((day) => day.kind === 'rest'))
      }
      for (const index of [1, 2, 3]) {
        const copy = (await on(index).get('/checkins')).json.checkIns.find((item) => item.id === checkIn.id)
        assert.deepEqual(copy, { ...checkIn, note: null })
      }
      assert.ok(!Buffer.from(jar.get(SESSION_COOKIE).split('.')[0], 'base64url').toString('utf8').includes('secret'))
      // It has gone, said on another instance: short runs everywhere.
      instances.forEach((app) => { app.clock.now = later(0.01) })
      await on(2).post('/checkins', { pain: 0 })
      for (const index of [0, 1, 2, 3]) assert.match((await on(index).get('/today')).json.safe.headline, /^You reported left knee pain\. Keep today short/)
      // Removed again on a third, with every other check-in: the first answer is back everywhere.
      for (const { id } of (await on(3).get('/checkins')).json.checkIns.slice(0, 2)) await on(3).delete(`/checkins/${id}`)
      for (const index of [0, 1, 2, 3]) assert.equal((await on(index).get('/today')).json.safe.headline, before.headline)
    })

    it('sends no such cookie to a runner with a real store', async () => {
      const app = createTestApp({ env: { DEMO_MODE: '1' } })
      const browser = createBrowser(app)
      await browser.post('/demo')
      const saved = await browser.post('/checkins', { pain: 1, area: 'chest' })
      assert.equal(saved.headers['set-cookie'], undefined)
      assert.equal((await browser.post(`/checkins/${saved.json.checkIn.id}/clear`, { doctor: true })).headers['set-cookie'], undefined)
      assert.equal((await browser.delete(`/checkins/${saved.json.checkIn.id}`)).headers['set-cookie'], undefined)
    })
  })

  it('ends after a day, with the same runs until then', async () => {
    const one = createInstance()
    const first = createBrowser(one)
    const { headers } = await first.post('/demo')
    assert.match(headers['set-cookie'], /Max-Age=86400; Secure$/)
    const { runs } = (await first.get('/runs')).json
    const next = await moveTo(createInstance({}, later(23)), first).get('/runs')
    assert.deepEqual(next.json.runs, runs)
    assert.equal(next.headers['set-cookie'], undefined)
    one.clock.now = later(25)
    assert.equal((await first.get('/runs')).status, 401)
    assert.equal((await moveTo(createInstance({}, later(25)), first).me()).user, null)
  })

  it('brings back only sessions it marked and signed itself', async () => {
    const uid = '00000000-0000-4000-8000-000000000001'
    const times = { iat: Date.parse(NOW), exp: Date.parse(later(5)) }
    const open = async (token) => {
      const browser = createBrowser(createInstance())
      browser.jar.set(SESSION_COOKIE, token)
      return (await browser.me()).user
    }
    assert.equal((await open(signSession({ uid, ...times, sample: true }, SECRET))).id, uid)
    assert.equal(await open(signSession({ uid, ...times }, SECRET)), null) // a real runner's cookie
    assert.equal(await open(signSession({ uid, ...times, sample: true }, 'z'.repeat(48))), null)
    // And with a real store, the mark is worth nothing.
    const real = createTestApp({ env: { SESSION_SECRET: SECRET } })
    const browser = createBrowser(real)
    browser.jar.set(SESSION_COOKIE, signSession({ uid, ...times, sample: true }, SECRET))
    assert.equal((await browser.me()).user, null)
    assert.equal((await browser.me()).sampleOnly, false)
  })

  it('refuses every way in for a real runner, and stores nothing', async () => {
    const app = createInstance()
    const writes = []
    for (const name of ['createUser', 'upsertConnection', 'updateConnection', 'upsertRuns', 'upsertSleep', 'addConsent', 'saveProviderClient', 'savePrediction']) {
      const real = app.store[name]
      app.store[name] = function record(...args) {
        writes.push(name)
        return real.apply(this, args)
      }
    }
    app.brands.garmin.provider.parseWebhook = () => assert.fail('a push was read')
    const browser = createBrowser(app)
    const { providers } = (await browser.get('/providers')).json
    assert.ok(providers.length && providers.every((item) => item.status === 'needs_setup' && item.note === 'Linking is not open yet.'))
    for (const brand of ['coros', 'polar', 'fitbit', 'garmin', 'nonsense']) {
      for (const headers of [{}, { 'sec-fetch-site': 'none' }, { 'sec-fetch-site': 'same-origin' }]) {
        const start = await browser.get(`/connect/${brand}/start?adult=1&storage=1`, { headers })
        assert.deepEqual([start.status, start.location, start.headers['set-cookie']], [302, '/connect?error=not_ready', undefined])
      }
      const back = await browser.get(`/connect/${brand}/callback?code=c&state=s`)
      assert.equal(back.location, '/connect?error=not_ready')
    }
    const push = await send(app.handler, 'POST', '/api/webhooks/garmin/hook', { body: { runs: [{ providerUserId: 'x', run: makeRun() }] } })
    assert.equal(push.status, 404)
    const cron = await send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer cron' } })
    assert.deepEqual(cron.json, { synced: 0, failed: 0, skipped: 0, demosDeleted: 0 })
    assert.equal((await browser.post('/sync')).status, 401)
    assert.deepEqual(writes, [])
    assert.deepEqual(Object.values(app.brands).flatMap((brand) => brand.calls), [])
    assert.deepEqual(app.requests, [])
  })

  it('refuses real data in the store itself, whatever a route does', async () => {
    const store = createSampleStore()
    const refused = { code: 'sample_only' }
    await assert.rejects(store.createUser({ displayName: 'Real', isDemo: false }), refused)
    await assert.rejects(store.createUser({}), refused)
    const { id } = await store.createUser({ isDemo: true })
    await assert.rejects(store.upsertConnection({ userId: id, provider: 'coros', providerUserId: 'c', tokens: 't' }), refused)
    await assert.rejects(store.upsertRuns(id, [makeRun()]), refused)
    await assert.rejects(store.saveProviderClient('coros', 'v'), refused)
    assert.deepEqual(await store.listRuns(id), [])
  })

  it('holds a limited number of runners, and brings an old one back when it returns', async () => {
    const app = createInstance({ maxRunners: 3 })
    const browsers = []
    for (let i = 0; i < 5; i += 1) {
      browsers.push(createBrowser(app))
      await browsers[i].post('/demo')
      await browsers[0].me() // keeps coming back, so it is never the one to go
    }
    const ids = browsers.map((browser) => JSON.parse(Buffer.from(browser.jar.get(SESSION_COOKIE).split('.')[0], 'base64url')).uid)
    const held = async () => (await Promise.all(ids.map(async (id) => (await app.store.listRuns(id)).length > 0))).map(Number)
    assert.deepEqual(await held(), [1, 0, 0, 1, 1])
    assert.ok((await browsers[1].get('/runs')).json.runs.length > 10)
    assert.equal((await held()).reduce((a, b) => a + b), 3)

    app.clock.now = later(24.5)
    await createBrowser(app).post('/demo')
    assert.deepEqual(await held(), [0, 0, 0, 0, 0])
  })

  it('does not let one visitor fill the memory', async () => {
    const app = createInstance({ maxAdded: 30 })
    const browser = createBrowser(app)
    await browser.post('/demo')
    const before = (await browser.get('/checkins')).json.checkIns.length
    for (let i = 0; i < 100; i += 1) {
      if (i % 20 === 0) app.clock.now = later(i / 20) // stays under the limit on writing
      assert.equal((await browser.post('/checkins', { pain: 1, area: 'knee', note: 'x'.repeat(500) })).status, 201)
      assert.ok([200, 429].includes((await browser.put('/consents', { storage: true })).status))
    }
    const { checkIns } = (await browser.get('/checkins')).json
    assert.ok(checkIns.length >= before && checkIns.length <= 30)
    assert.deepEqual(app.logs, [])
  })

  it('is chosen by name only', () => {
    assert.ok(createStore({ STORE: 'sample', NODE_ENV: 'production' }))
    assert.throws(() => createStore({ NODE_ENV: 'production' }), /Set STORE=neon in production/)
  })

  it('runs as the real Vercel function in production with two settings', { timeout: 30_000 }, async (t) => {
    const code = `
      import { createServer } from 'node:http'
      const { default: handler } = await import('./api/index.js')
      createServer(handler).listen(0, '127.0.0.1', function () { console.log(this.address().port) })
    `
    const launch = async () => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        env: { PATH: process.env.PATH, NODE_ENV: 'production', VERCEL: '1', STORE: 'sample', SESSION_SECRET: SECRET, APP_BASE_URL: BASE },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      t.after(() => child.kill())
      const [port] = await once(child.stdout, 'data')
      return `http://127.0.0.1:${String(port).trim()}/api`
    }
    const [one, two] = await Promise.all([launch(), launch()])
    const demo = await fetch(`${one}/demo`, { method: 'POST', headers: { origin: BASE } })
    assert.equal(demo.status, 201)
    const headers = { cookie: demo.headers.get('set-cookie').split(';')[0] }
    const read = async (base, path) => (await fetch(`${base}${path}`, { headers })).json()
    const { runs } = await read(one, '/runs')
    assert.deepEqual((await read(two, '/runs')).runs, runs)
    assert.equal((await read(two, `/runs/${runs[3].id}`)).run.id, runs[3].id)
    assert.equal((await read(two, '/me')).sampleOnly, true)
    const start = await fetch(`${two}/connect/coros/start?adult=1&storage=1`, { headers, redirect: 'manual' })
    assert.equal(start.headers.get('location'), '/connect?error=not_ready')
  })
})
