import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { settingProblems } from '../../scripts/check-deploy.js'
import { readConfig, readEncryptionKey } from '../../server/lib/config.js'
import { seal, sealTokens, unseal, unsealTokens } from '../../server/lib/crypto.js'
import { createSampleStore } from '../../server/store/sample.js'
import { createTestApp, providerError, send, signedIn } from './helpers/app.js'

const CRON = 'c'.repeat(32)
const asOwner = { headers: { authorization: `Bearer ${CRON}` } }
const status = (app, options = asOwner) => send(app.handler, 'GET', '/api/status', options)
const night = (app) => send(app.handler, 'GET', '/api/cron/sync', asOwner)
const newKey = () => randomBytes(32).toString('base64')

describe('the status address', () => {
  it('opens only with the secret of the nightly job', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON } })
    assert.equal((await status(app, {})).status, 401)
    assert.equal((await status(app, { headers: { authorization: 'Bearer wrong' } })).status, 401)
    assert.equal((await send(app.handler, 'HEAD', '/api/status', asOwner)).status, 405)
    assert.equal((await status(createTestApp(), { headers: { authorization: 'Bearer ' } })).status, 401) // no secret set: closed to all
    const open = await status(app)
    assert.deepEqual([open.status, open.json.ok, open.json.problems], [200, true, []])
    assert.equal(open.headers['cache-control'], 'no-store')
  })

  it('says when the nightly sync has stopped, and is quiet again after the next one', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON } })
    await signedIn(app)
    const before = await status(app)
    assert.equal(before.status, 503)
    assert.match(before.json.problems[0], /nightly sync has not finished/)
    assert.equal(before.json.nightly.lastFinished, null)

    app.clock.now = '2026-12-31T01:30:00.000Z'
    await night(app)
    const after = await status(app)
    assert.deepEqual([after.status, after.json.nightly.lastFinished], [200, '2026-12-31T01:30:00.000Z'])
    assert.deepEqual(after.json.links, { coros: { links: 1, failing: 0 } })

    // A day and a half without one, although the server itself is up.
    app.clock.now = '2027-01-01T14:00:00.000Z'
    const late = await status(app)
    assert.equal(late.status, 503)
    assert.match(late.json.problems[0], /nightly sync has not finished/)
    assert.equal(late.json.nightly.lastFinished, '2026-12-31T01:30:00.000Z')
  })

  it('says when the database does not answer, instead of failing itself', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON } })
    app.store.listActiveConnections = async () => {
      throw Object.assign(new Error('postgres://user:password@host'), { code: 'ECONNREFUSED' })
    }
    const answer = await status(app)
    assert.deepEqual([answer.status, answer.json.database], [503, 'down'])
    assert.match(answer.json.problems[0], /database does not answer/)
    assert.doesNotMatch(answer.text, /password/)
  })

  it('says when a brand is failing, and counts what went wrong under fixed labels', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON } })
    for (const account of ['a', 'b', 'c']) await signedIn(app, { account })
    app.clock.now = '2026-12-31T01:30:00.000Z'
    app.brands.coros.state.fail = { fetchRuns: providerError('temporary') }
    await night(app)
    const answer = await status(app)
    assert.equal(answer.status, 503)
    assert.deepEqual(answer.json.links, { coros: { links: 3, failing: 3 } })
    assert.match(answer.json.problems.join(' '), /Most coros links fail to sync/)
    assert.equal(answer.json.errors['sync coros'], 3)
  })

  it('says when the AI fails, which a runner never sees', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON, GROQ_API_KEY: 'groq-key-value' }, fetchImpl: async () => new Response('model gone', { status: 404 }) })
    const browser = await signedIn(app)
    await browser.put('/consents', { ai: true })
    const { runs: [run] } = (await browser.get('/runs')).json
    const wording = (await browser.post(`/runs/${run.id}/wording`)).json
    assert.deepEqual([wording.source, wording.reason], ['code', 'failed'])
    assert.deepEqual(app.logs.filter((entry) => entry.where === 'ai'), [{ where: 'ai', name: 'AiError', code: 'http_404' }])
    assert.equal((await status(app)).json.errors.ai, 1)
  })

  it('holds no runner, token or health value', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON, GROQ_API_KEY: 'groq-key-value' } })
    const browser = await signedIn(app)
    const { user } = await browser.me()
    await night(app)
    const { text, json } = await status(app)
    for (const secret of [user.id, 'Asha', 'access-token-value', 'coros-account', CRON, 'groq-key-value', app.env.SESSION_SECRET]) {
      assert.equal(text.includes(secret), false, secret)
    }
    assert.deepEqual(Object.keys(json).sort(), [
      'ai', 'brandsReady', 'database', 'errors', 'links', 'mode', 'nightly', 'now', 'ok', 'problems', 'replacingKey', 'since',
    ])
    assert.equal(json.ai, 'on')
  })

  it('has nothing to watch on the sample-only site', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON, STORE: 'sample' }, store: createSampleStore() })
    const answer = await status(app)
    assert.deepEqual([answer.status, answer.json.mode, answer.json.database, answer.json.nightly], [200, 'sample', 'none', null])
  })
})

describe('the nightly job', () => {
  it('writes one line with counts, and nothing about anybody', async () => {
    const lines = []
    const app = createTestApp({ env: { CRON_SECRET: CRON }, logger: { info: (text) => lines.push(text), error: () => {} } })
    const browser = await signedIn(app)
    const { user } = await browser.me()
    app.clock.now = '2026-12-31T01:30:00.000Z'
    await night(app)
    assert.deepEqual(lines, ['Nightly sync: 1 synced, 0 failed, 0 skipped, 0 sample runners removed.'])
    assert.equal(lines[0].includes(user.id), false)
  })
})

describe('replacing TOKEN_ENCRYPTION_KEY', () => {
  it('reads one key, or a new and an old one, and nothing else', () => {
    const [fresh, old] = [newKey(), newKey()]
    assert.equal(readEncryptionKey({ TOKEN_ENCRYPTION_KEY: fresh }).length, 32)
    const both = readEncryptionKey({ TOKEN_ENCRYPTION_KEY: `${fresh}, ${old}` })
    assert.deepEqual(both.map((key) => key.toString('base64')), [fresh, old])
    for (const bad of [`${fresh},`, `${fresh},short`, `${fresh},${old},${newKey()}`, '']) {
      assert.throws(() => readEncryptionKey({ TOKEN_ENCRYPTION_KEY: bad }), (error) => !error.message.includes(fresh))
    }
    const env = { STORE: 'supabase', SESSION_SECRET: 's'.repeat(40), APP_BASE_URL: 'https://run.example', SUPABASE_URL: 'https://db.example',
      SUPABASE_SERVICE_ROLE_KEY: 'k', CRON_SECRET: CRON, VITE_CONTACT_EMAIL: 'help@run.example' }
    assert.deepEqual(settingProblems({ ...env, TOKEN_ENCRYPTION_KEY: `${fresh},${old}` }), [])
    assert.equal(settingProblems({ ...env, TOKEN_ENCRYPTION_KEY: `${fresh},nonsense` }).length, 1)
    assert.equal(readConfig({ ...env, TOKEN_ENCRYPTION_KEY: `${fresh},${old}` }).replacingKey, true)
    assert.equal(readConfig({ ...env, TOKEN_ENCRYPTION_KEY: fresh }).replacingKey, false)
  })

  it('seals with the first key and opens with either', () => {
    const [fresh, old] = [randomBytes(32), randomBytes(32)]
    assert.equal(unseal(seal({ a: 1 }, old, 'p'), [fresh, old], 'p').a, 1)
    assert.equal(unseal(seal({ a: 1 }, [fresh, old], 'p'), fresh, 'p').a, 1)
    assert.equal(unseal(seal({ a: 1 }, [fresh, old], 'p'), old, 'p'), null)
    assert.equal(unseal(seal({ a: 1 }, randomBytes(32), 'p'), [fresh, old], 'p'), null)
    assert.equal(unseal(seal({ a: 1 }, old, 'p'), [fresh, old], 'other'), null)
  })

  it('keeps every link, and moves it to the new key at its next sync', async () => {
    const old = newKey()
    const before = createTestApp({ env: { TOKEN_ENCRYPTION_KEY: old, CRON_SECRET: CRON } })
    const browser = await signedIn(before)
    const { user } = await browser.me()

    // The owner sets "<new>,<old>" and starts the site again, on the same database.
    const fresh = newKey()
    const during = createTestApp({ env: { ...before.env, TOKEN_ENCRYPTION_KEY: `${fresh},${old}` }, store: before.store })
    during.brands.coros.state.runs = before.brands.coros.state.runs
    assert.equal((await status(during)).json.replacingKey, true)
    during.clock.now = '2026-12-31T01:30:00.000Z'
    assert.equal((await night(during)).json.synced, 1)
    assert.equal(during.brands.coros.named('fetchRuns').at(-1).tokens.accessToken, 'access-token-value')
    const [link] = await during.store.listConnections(user.id)
    const moved = await during.store.getConnection(user.id, link.id)
    assert.equal(unsealTokens(moved, Buffer.from(fresh, 'base64')).accessToken, 'access-token-value')
    assert.equal(unsealTokens(moved, Buffer.from(old, 'base64')), null)

    // Then the old key is taken out. The link still works, and the brand's own registration with it.
    const after = createTestApp({ env: { ...before.env, TOKEN_ENCRYPTION_KEY: fresh }, store: before.store })
    after.brands.coros.state.runs = before.brands.coros.state.runs
    after.clock.now = '2027-01-01T01:30:00.000Z'
    const { synced, failed } = (await night(after)).json
    assert.deepEqual([synced, failed], [1, 0])
    assert.equal((await status(after)).json.replacingKey, false)
  })

  it('without the old key every link has to be made again, as before', async () => {
    const before = createTestApp({ env: { CRON_SECRET: CRON } })
    const browser = await signedIn(before)
    const { user } = await browser.me()
    const lost = createTestApp({ env: { ...before.env, TOKEN_ENCRYPTION_KEY: newKey() }, store: before.store })
    lost.clock.now = '2026-12-31T01:30:00.000Z'
    assert.equal((await night(lost)).json.failed, 1)
    assert.equal((await lost.store.listConnections(user.id))[0].status, 'reconnect')
  })

  it('moves a brand registration to the new key when it is read', async () => {
    const [fresh, old] = [randomBytes(32), randomBytes(32)]
    const rows = new Map([['coros', seal({ clientId: 'cid' }, old, 'client:coros')]])
    const store = { getProviderClient: async (id) => rows.get(id), saveProviderClient: async (id, value) => void rows.set(id, value) }
    const { providerClientStore } = await import('../../server/lib/crypto.js')
    assert.equal((await providerClientStore(store, [fresh, old]).getProviderClient('coros')).clientId, 'cid')
    assert.equal(unseal(rows.get('coros'), fresh, 'client:coros').clientId, 'cid')
    assert.equal(sealTokens({ a: 1 }, [fresh, old], 'coros', 'x').startsWith('v1.'), true)
  })
})

describe('a nightly job that was started twice', () => {
  it('does not count the start that did nothing as a finished night', async () => {
    const app = createTestApp({ env: { CRON_SECRET: CRON } })
    await signedIn(app)
    const { deleteDemoUsersBefore } = app.store
    let finish
    app.store.deleteDemoUsersBefore = async (...args) => {
      if (!finish) await new Promise((resolve) => (finish = resolve))
      return deleteDemoUsersBefore.apply(app.store, args)
    }
    app.clock.now = '2026-12-31T01:30:00.000Z'
    const first = night(app)
    while (!finish) await new Promise((resolve) => setImmediate(resolve))
    assert.equal((await night(app)).json.alreadyRunning, true)
    // The first one is still at work, or was ended from outside: no night has finished yet.
    const during = await status(app)
    assert.deepEqual([during.status, during.json.nightly.lastFinished], [503, null])
    assert.match(during.json.problems[0], /nightly sync has not finished/)

    finish()
    assert.equal('alreadyRunning' in (await first).json, false)
    const after = await status(app)
    assert.deepEqual([after.status, after.json.nightly.lastFinished], [200, '2026-12-31T01:30:00.000Z'])
    // The claim is given back, the note stays: the next night starts, and its clean-up leaves the note alone.
    app.clock.now = '2027-01-01T01:30:00.000Z'
    assert.equal('alreadyRunning' in (await night(app)).json, false)
    assert.equal((await status(app)).json.nightly.lastFinished, '2027-01-01T01:30:00.000Z')
  })
})

describe('going back to the version before', () => {
  // A release that takes something out of the database cannot be undone by going back: the version before still
  // asks for it. docs/HOSTING.md, "Going back". Whoever adds a line here has read that, and removes in a later release.
  const KNOWN = [
    'drop index if exists sc_connections_due_idx',
    'alter table sc_predictions drop column if exists day',
    'drop function if exists sc_count_hit(text, integer)',
  ]
  it('the setup script takes nothing out of the database that an earlier release did not already', () => {
    const sql = readFileSync(new URL('../../sql/001_stride_circle.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '')
    const found = sql.split(';').map((part) => part.trim().replace(/\s+/g, ' ')).filter((part) => /\bdrop (table|column|function|index|type)\b/i.test(part) && !/^create /i.test(part))
    assert.deepEqual(found.filter((part) => !/^do \$\$/i.test(part)), KNOWN)
  })
})
