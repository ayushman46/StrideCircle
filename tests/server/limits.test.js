import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addressGroup } from '../../server/lib/guards.js'
import { oauthCookieName } from '../../server/lib/session.js'
import { StoreError } from '../../server/store/errors.js'
import { createServiceClient, createSupabaseStore } from '../../server/store/supabase.js'
import { createBrowser, createTestApp, send, signedIn } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const OAUTH_COOKIE = oauthCookieName(false)

/** Server instances of one site: the same settings and the same database, nothing else in common. */
const createInstances = (count, env = {}) => {
  const first = createTestApp({ env: { VERCEL: '1', CRON_SECRET: 'cron', ...env } })
  return [first, ...Array.from({ length: count - 1 }, () => createTestApp({ store: first.store, env: first.env }))]
}
const from = (address) => ({ headers: { 'x-real-ip': address } })
const down = async () => {
  throw new StoreError('database', '57P01')
}

describe('limits across server instances', () => {
  it('counts one address once, whichever instance answers', async () => {
    const apps = createInstances(4)
    const statuses = []
    for (let i = 0; i < 12; i += 1) {
      statuses.push((await createBrowser(apps[i % 4]).post('/demo', undefined, from('203.0.113.7'))).status)
    }
    assert.deepEqual(statuses, [...Array(10).fill(201), 429, 429])
    assert.equal((await createBrowser(apps[0]).post('/demo', undefined, from('203.0.113.8'))).status, 201)
  })

  it('lets exactly the allowed number through when all ask at the same moment', async () => {
    const apps = createInstances(5)
    const start = (app) => createBrowser(app).get('/connect/coros/start?adult=1&storage=1', from('203.0.113.7'))
    const answers = await Promise.all(Array.from({ length: 50 }, (_, i) => start(apps[i % 5])))
    assert.equal(answers.filter((item) => item.location.startsWith('https://brand.example/')).length, 30)
    assert.equal(answers.filter((item) => item.location === '/connect?error=too_many').length, 20)
  })

  it('accepts each sign-in once, even on another instance and with a copied cookie', async () => {
    const [one, two] = createInstances(2)
    const browser = createBrowser(one)
    const state = await browser.start()
    const thief = createBrowser(two)
    thief.jar.set(OAUTH_COOKIE, browser.jar.get(OAUTH_COOKIE))
    const path = `/connect/coros/callback?code=c&state=${state}`
    assert.equal((await browser.get(path)).location, '/welcome')
    assert.equal((await thief.get(path)).location, '/connect?error=state')
    assert.equal(two.brands.coros.named('finishAuth').length, 0)
  })

  it('stores no address and no account id, and clears old counts every night', async () => {
    const [app] = createInstances(1)
    const keys = []
    const { countHit } = app.store
    app.store.countHit = (key, windowSec) => {
      keys.push(key)
      return countHit(key, windowSec)
    }
    const browser = await signedIn(app)
    await browser.post('/sync')
    await createBrowser(app).post('/demo', undefined, from('203.0.113.7'))
    const { user } = await browser.me()
    assert.equal(keys.length, 5) // connect, state, write, sync, demo
    for (const key of keys) {
      assert.match(key, /^[\w-]{43}$/)
      for (const plain of ['203.0.113.7', user.id]) assert.equal(key.includes(plain), false)
    }
    // Another site with another secret gives other keys, so a stolen table cannot be compared with a list of addresses.
    const { app: other, seen } = { app: createTestApp({ env: { VERCEL: '1' } }), seen: [] }
    other.store.countHit = async (key) => seen.push(key)
    await createBrowser(other).post('/demo', undefined, from('203.0.113.7'))
    assert.equal(keys.includes(seen[0]), false)

    app.clock.now = '2026-12-31T01:30:00.000Z'
    await send(app.handler, 'GET', '/api/cron/sync', { headers: { authorization: 'Bearer cron' } })
    assert.equal(await app.store.deleteLimitsBefore('2030-01-01T00:00:00.000Z'), 1) // only the note that the night finished, for /api/status
  })

  it('refuses when the database cannot count, except for a sync', async () => {
    const [app] = createInstances(1)
    const browser = await signedIn(app)
    const { user } = await browser.me()
    // A yes to an older text, so that agreeing again is a change and has to be counted.
    await app.store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: '2026-01-01', at: app.clock.now })
    const visitor = createBrowser(app)
    const state = await visitor.start()
    const { countHit } = app.store
    app.store.countHit = down

    const calls = app.brands.coros.calls.length
    const start = await createBrowser(app).get('/connect/coros/start?adult=1&storage=1')
    assert.equal(start.location, '/connect?error=ours')
    assert.equal((await visitor.get(`/connect/coros/callback?code=c&state=${state}`)).location, '/connect?error=ours')
    assert.equal(app.brands.coros.calls.length, calls)
    assert.equal((await createBrowser(app).post('/demo')).status, 500)
    assert.equal((await createBrowser(app).get('/accuracy')).status, 500)
    assert.equal((await browser.put('/consents', { storage: true })).status, 500)
    assert.deepEqual((await browser.me()).needsConsent, ['storage'])
    // Agreed while the database counted for a moment, so that the syncs below are about the limit alone.
    app.store.countHit = countHit
    assert.equal((await browser.put('/consents', { storage: true })).status, 200)
    app.store.countHit = down

    // claimSync still guards the brand, so a runner is not held up. This instance keeps its own count.
    app.clock.now = '2026-12-30T12:00:00.000Z'
    assert.equal((await browser.post('/sync')).json.results[0].status, 'ok')
    for (let i = 1; i < 10; i += 1) assert.equal((await browser.post('/sync')).status, 200)
    assert.equal((await browser.post('/sync')).status, 429)
    assert.deepEqual([...new Set(app.logs.map((entry) => entry.where))].sort(), [
      'GET /accuracy', 'POST /demo', 'PUT /consents', 'limit connect', 'limit state', 'limit sync', 'limit write',
    ])
  })
})

describe('limits on what one visitor can save', () => {
  it('counts a whole IPv6 /64 as one address', async () => {
    const [app] = createInstances(1)
    const demo = async (address) => (await createBrowser(app).post('/demo', undefined, from(address))).status
    for (let i = 0; i < 10; i += 1) assert.equal(await demo(`2001:db8:0:1:${i.toString(16)}::${i + 1}`), 201)
    assert.equal(await demo('2001:0DB8:0000:0001:ffff:1:2:3'), 429)
    assert.equal(await demo('2001:db8:0:2::1'), 201)
  })

  it('knows the many ways to write an address', () => {
    for (const [address, group] of [
      ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '203.0.113.7'], ['unknown', 'unknown'], ['::1', '0:0:0:0::/64'],
      ['2001:db8::1', '2001:db8:0:0::/64'], ['2001:DB8:0:0:5::', '2001:db8:0:0::/64'], ['1:2:3:4:5:6:7:8', '1:2:3:4::/64'],
      ['fe80::1%en0', 'fe80:0:0:0::/64'], ['1:2:3:4:5:6:7::', '1:2:3:4::/64'], ['64:ff9b::192.0.2.1', '64:ff9b:0:0::/64'],
    ]) assert.equal(addressGroup(address), group, address)
  })

  it('stops a flood of saves, but never a log-out or a deletion', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const other = await signedIn(app, { account: 'other' })
    const statuses = []
    for (let i = 0; i < 70; i += 1) statuses.push((await browser.post('/checkins', { pain: 1, area: 'knee' })).status)
    assert.deepEqual([statuses.indexOf(429), statuses.lastIndexOf(201)], [60, 59])
    assert.equal((await browser.put('/profile', { planWanted: true })).status, 429)
    assert.equal((await browser.get('/today')).status, 200)
    assert.equal((await browser.get('/export')).status, 200)
    assert.equal((await other.post('/checkins', { pain: 0 })).status, 201)
    const { user } = await browser.me()
    assert.equal((await browser.delete('/me', { confirm: 'DELETE' })).status, 200)
    assert.equal(await app.store.getUser(user.id), null)
  })

  it('keeps at most 2,000 check-ins, and makes room when one is deleted', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    let last
    const start = Date.parse('2026-06-01T08:00:00.000Z')
    for (let i = 0; i < 1999; i += 1) {
      last = await app.store.addCheckIn({ userId: user.id, at: new Date(start + i * 3_600_000).toISOString(), pain: 0 })
    }
    assert.equal((await browser.post('/checkins', { pain: 0 })).status, 201)
    const full = await browser.post('/checkins', { pain: 0, effort: 5 })
    assert.deepEqual([full.status, full.json.error.code], [409, 'check_ins_full'])
    // The one that was just saved, sent again, is still answered with itself.
    assert.equal((await browser.post('/checkins', { pain: 0 })).status, 201)
    await browser.delete(`/checkins/${last.id}`)
    assert.equal((await browser.post('/checkins', { pain: 0, effort: 5 })).status, 201)
    assert.equal((await app.store.listCheckIns(user.id)).length, 2000)
  })

  it('records a yes to storage only when it changes something, and at most 20 times a day', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    const rows = async () => (await app.store.listConsents(user.id)).filter((item) => item.kind === 'storage')
    const before = (await rows()).length
    for (let i = 0; i < 30; i += 1) assert.equal((await browser.put('/consents', { storage: true })).json.consents.storage, true)
    assert.equal((await rows()).length, before) // the same yes again adds no record and is not counted
    let refused = 0
    for (let i = 0; i < 24; i += 1) {
      if (i % 12 === 0) app.clock.now = `2026-12-30T1${i / 12 + 1}:30:00.000Z`
      // A yes to an older text: agreeing again is then a change.
      await app.store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: '2026-01-01', at: app.clock.now })
      const answer = await browser.put('/consents', { storage: true })
      if (answer.status === 429) refused += 1
      else assert.deepEqual([answer.status, answer.json.needsConsent], [200, []])
    }
    assert.equal(refused, 4)
    assert.equal((await rows()).length, before + 24 + 20) // one record for each yes that was let through
    assert.deepEqual((await browser.me()).needsConsent, ['storage'])
    for (const bad of [{ storage: false }, { ai: true }, { storage: true, ai: false }, {}]) assert.equal((await browser.put('/consents', bad)).status, 400)
  })
})

describe('a database that does not answer', () => {
  it('is given up on after a few seconds, not retried for a minute', async (t) => {
    const calls = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push(init.signal)
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    })
    const store = createSupabaseStore({
      getClient: () => createServiceClient({ SUPABASE_URL: 'http://localhost:1', SUPABASE_SERVICE_ROLE_KEY: 'x' }),
    })
    await assert.rejects(store.getUser('00000000-0000-4000-8000-000000000000'), { code: 'database' })
    assert.equal(calls.length, 1)
    assert.ok(calls[0] instanceof AbortSignal)
  })
})

describe('imports that keep colliding', () => {
  const run = { provider: 'coros', providerRunId: 'r', startAt: '2026-12-29T06:00:00Z', distanceM: 5000, elapsedSec: 1500, timerSec: 1500 }

  /** Each of the first `times` reads of the run is followed by somebody else's write. */
  const setup = async (times) => {
    const client = createFakeSupabase()
    const store = createSupabaseStore({ getClient: () => client })
    const { id } = await store.createUser({})
    await store.upsertRuns(id, [run])
    const { from: table } = client
    let left = times
    client.from = (name) => {
      const query = table(name)
      const { then } = query
      query.then = (resolve, reject) =>
        then.call(query, (answer) => {
          if (name === 'sc_runs' && query.action === 'select' && left > 0) {
            left -= 1
            Object.assign(client.data.sc_runs[0], { max_hr: 180 + left, rev: crypto.randomUUID() })
          }
          return resolve(answer)
        }, reject)
      return query
    }
    return { client, save: () => store.upsertRuns(id, [{ ...run, avgHr: 140 }]) }
  }

  it('merges again until it has the newest copy', async () => {
    const { client, save } = await setup(3)
    assert.deepEqual(await save(), { added: 0, updated: 1 })
    assert.deepEqual([client.data.sc_runs[0].avg_hr, client.data.sc_runs[0].max_hr], [140, 180])
  })

  it('gives up loudly, so a run is never lost in silence', async () => {
    const { save } = await setup(Infinity)
    await assert.rejects(save(), { code: 'busy' })
  })
})
