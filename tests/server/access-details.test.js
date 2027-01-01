import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readConfig } from '../../server/lib/config.js'
import { currentConsents } from '../../server/lib/consents.js'
import { providerClientStore, safeEqual, seal, unseal } from '../../server/lib/crypto.js'
import { clientIp, createRateLimiter } from '../../server/lib/guards.js'
import { readJsonBody } from '../../server/lib/http.js'
import { endLink } from '../../server/lib/links.js'
import {
  clearOauthCookie, clearSessionCookie, oauthCookie, parseCookies, sessionCookie, shouldRenew, signSession, verifySession,
} from '../../server/lib/session.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { BASE, createBrowser, createTestApp, send, signedIn } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const SECRET = 'x'.repeat(48)
const KEY = Buffer.alloc(32, 7)
const DAY = 86_400_000

describe('settings', () => {
  const good = { SESSION_SECRET: 'x'.repeat(32), TOKEN_ENCRYPTION_KEY: KEY.toString('base64') }

  it('needs a session secret of at least 32 characters', () => {
    assert.equal(readConfig(good).sessionSecret, good.SESSION_SECRET)
    assert.throws(() => readConfig({ ...good, SESSION_SECRET: 'x'.repeat(31) }), /SESSION_SECRET is missing or shorter/)
    assert.throws(() => readConfig({ ...good, SESSION_SECRET: undefined }), /SESSION_SECRET is missing or shorter/)
  })

  it('reads a key pasted with a line break, and refuses one with stray characters in it', () => {
    const key = good.TOKEN_ENCRYPTION_KEY
    assert.deepEqual(readConfig({ ...good, TOKEN_ENCRYPTION_KEY: ` ${key}\n` }).encryptionKey, KEY)
    // Node skips characters that are not base64, so this would quietly decode to 32 bytes.
    assert.throws(() => readConfig({ ...good, TOKEN_ENCRYPTION_KEY: `${key.slice(0, 9)}!${key.slice(9)}` }), /must be 32 bytes/)
    assert.throws(() => readConfig({ ...good, TOKEN_ENCRYPTION_KEY: undefined }), /TOKEN_ENCRYPTION_KEY must be 32 bytes/)
  })

  it('needs the address of the site only in production', () => {
    assert.equal(readConfig(good).baseUrl, null)
    const own = { ownStore: true } // the choice of store has its own checks
    assert.equal(readConfig({ ...good, NODE_ENV: 'production', APP_BASE_URL: BASE }, own).baseUrl.origin, BASE)
    assert.throws(() => readConfig({ ...good, NODE_ENV: 'production' }, own), /^Error: APP_BASE_URL is missing/)
  })
})

describe('consent records', () => {
  it('count as no until there is a yes, and the last record wins', () => {
    assert.deepEqual(currentConsents([]), { storage: false, adult: false })
    const record = (kind, granted) => ({ kind, granted })
    assert.deepEqual(
      currentConsents([record('storage', false), record('storage', true), record('adult', 'yes'), record('ads', true), record('ai', true)]),
      { storage: true, adult: false },
    )
  })
})

describe('sealed values and secrets', () => {
  it('refuses a sealed value with something added to the end', () => {
    const sealed = seal({ a: 1 }, KEY, 'x')
    assert.equal(unseal(`${sealed}.extra`, KEY, 'x'), null)
  })

  it('compares secrets without throwing when one is missing', () => {
    assert.equal(safeEqual('a', 'a'), true)
    for (const [a, b] of [['a', undefined], [undefined, 'a'], [undefined, undefined], ['a', 'b'], ['a', ['a']]]) {
      assert.equal(safeEqual(a, b), false)
    }
  })

  it('waits until a brand registration is saved, and reports it when that fails', async () => {
    const store = { saveProviderClient: async () => { throw new Error('database down') } }
    await assert.rejects(providerClientStore(store, KEY).saveProviderClient('coros', { clientId: 'x' }), /database down/)
  })
})

describe('sessions and cookies', () => {
  it('refuses a real token with something added to it', () => {
    const token = signSession({ uid: 'u1', iat: 1000, exp: 2000 }, SECRET)
    assert.ok(verifySession(token, SECRET, 1500))
    assert.equal(verifySession(`${token}.extra`, SECRET, 1500), null)
  })

  it('gives each cookie the path its name needs, and clears it with the same settings', () => {
    const value = sessionCookie('u1', { secret: SECRET, secure: true, nowMs: 0 })
    assert.match(value, /^__Host-sc_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/)
    assert.equal(clearSessionCookie({ secure: true }), '__Host-sc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure')
    assert.equal(clearSessionCookie({ secure: false }), 'sc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
    assert.equal(
      oauthCookie('sealed', { secure: true, maxAgeSec: 600 }),
      '__Host-sc_oauth=sealed; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure',
    )
    assert.equal(clearOauthCookie({ secure: true }), '__Host-sc_oauth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure')
    assert.doesNotMatch(clearOauthCookie({ secure: false }), /Secure/)
  })

  it('reads the first of two cookies with one name, the one for the narrower path', () => {
    assert.deepEqual(parseCookies('a=1; a=2;=x; nothing; b = two ; c=%E0%A4%A; d=x%3Dy'), { a: '1', b: 'two', c: '%E0%A4%A', d: 'x=y' })
  })

  it('does not read another name as one of ours: a browser lets a sibling site plant such a name', () => {
    for (const odd of ['\u00a0', '\u2000', '\ufeff', '\v', '\f']) {
      const cookies = parseCookies(`${odd}__Host-sc_session=planted; __Host-sc_session=ours`)
      assert.equal(cookies['__Host-sc_session'], 'ours', JSON.stringify(odd))
    }
  })

  it('renews a session once it is more than a day old', () => {
    assert.equal(shouldRenew({ iat: 0 }, DAY), false)
    assert.equal(shouldRenew({ iat: 0 }, DAY + 1), true)
  })

  it('ends a session that is due for renewal when the runner logs out or deletes the account', async () => {
    for (const leave of [(browser) => browser.post('/logout'), (browser) => browser.delete('/me', { confirm: 'DELETE' })]) {
      const app = createTestApp()
      const browser = await signedIn(app)
      app.clock.now = '2027-01-03T10:00:00.000Z'
      assert.equal((await leave(browser)).status, 200)
      assert.equal(browser.jar.size, 0)
      assert.equal((await browser.me()).user, null)
    }
  })
})

describe('limits per visitor', () => {
  it('starts again when the window is over', () => {
    let now = 0
    const limiter = createRateLimiter(() => now)
    const calls = () => [1, 2, 3].map(() => limiter.allow('a', 2, 1000))
    assert.deepEqual(calls(), [true, true, false])
    now = 999
    assert.equal(limiter.allow('a', 2, 1000), false)
    now = 1000
    assert.deepEqual(calls(), [true, true, false])
  })

  it('keeps counting somebody while it clears out old entries', () => {
    let now = 0
    const limiter = createRateLimiter(() => now)
    for (let i = 0; i < 5001; i += 1) limiter.allow(`old-${i}`, 1, 10)
    limiter.allow('busy', 1, 1000)
    now = 500
    assert.equal(limiter.allow('busy', 1, 1000), false)
    assert.equal(limiter.allow('old-1', 1, 10), true)
  })

  it('believes the address header only on Vercel, where a visitor cannot set it', async () => {
    const req = { headers: { 'x-real-ip': '1.2.3.4' }, socket: { remoteAddress: '9.9.9.9' } }
    assert.equal(clientIp(req, {}), '9.9.9.9')
    assert.equal(clientIp(req, { VERCEL: '1' }), '1.2.3.4')
    assert.equal(clientIp({ ...req, headers: {} }, { VERCEL: '1' }), '9.9.9.9')
    assert.equal(clientIp({ headers: {} }, {}), 'unknown')

    const app = createTestApp()
    const ask = (i) => send(app.handler, 'POST', '/api/demo', { headers: { origin: BASE, 'x-real-ip': `10.0.0.${i}` } })
    const codes = []
    for (let i = 0; i < 11; i += 1) codes.push((await ask(i)).status)
    assert.deepEqual([codes[9], codes[10]], [201, 429])
  })
})

describe('requests and answers', () => {
  it('takes a body of exactly the limit and refuses one byte more, however it arrives', async () => {
    const text = JSON.stringify({ note: 'xxxxx' })
    const size = Buffer.byteLength(text)
    const forms = [
      { headers: {}, body: text },
      { headers: {}, body: Buffer.from(text) },
      { headers: {}, body: JSON.parse(text) },
      { headers: {}, async *[Symbol.asyncIterator]() { yield text.slice(0, 4); yield Buffer.from(text.slice(4)) } },
    ]
    for (const req of forms) {
      assert.deepEqual(await readJsonBody(req, size), { note: 'xxxxx' })
      await assert.rejects(readJsonBody(req, size - 1), { status: 413, code: 'too_large' })
    }
    await assert.rejects(readJsonBody({ headers: { 'content-length': String(size) }, body: text }, size - 1), { status: 413 })
  })

  it('refuses a body that is not an object, and reads an empty one as {}', async () => {
    const read = (body) => readJsonBody({ headers: {}, body }, 100)
    for (const body of ['5', '"text"', 'true', 'null', '[]', '{nope', [1]]) await assert.rejects(read(body), { status: 400, code: 'bad_json' })
    for (const body of ['', '  \n', undefined, null]) assert.deepEqual(await read(body), {})
  })

  it('works behind Express, which shortens the address it passes on', async () => {
    const app = createTestApp()
    const res = { headers: {}, setHeader(name, value) { this.headers[name] = value }, end(text) { this.text = text } }
    await app.handler({ method: 'GET', url: '/me', originalUrl: '/api/me', headers: {} }, res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8')
    assert.equal(res.headers['Content-Security-Policy'], "default-src 'none'; frame-ancestors 'none'")
  })

  it('names only the methods an address has', async () => {
    const app = createTestApp()
    const allowed = async (method, path) => (await send(app.handler, method, `/api/${path}`, { headers: { origin: BASE } })).headers.allow
    assert.equal(await allowed('GET', 'logout'), 'POST')
    assert.equal(await allowed('POST', 'cron/sync'), 'GET')
    assert.equal(await allowed('POST', 'me'), 'GET, HEAD, DELETE')
  })

  it('explains an unexpected failure to the visitor, and logs its kind and code only', async () => {
    const store = createMemoryStore()
    store.accuracySummary = async () => {
      throw Object.assign(new TypeError('private'), { code: 'E_TEST' })
    }
    const app = createTestApp({ store })
    const response = await send(app.handler, 'GET', '/api/accuracy')
    assert.match(response.json.error.message, /went wrong on our side/)
    assert.deepEqual(app.logs, [{ where: 'GET /accuracy', name: 'TypeError', code: 'E_TEST' }])
  })
})

for (const [name, create] of Object.entries({
  memory: () => createMemoryStore(),
  supabase: () => createSupabaseStore({ getClient: () => createFakeSupabase() }),
})) {
  describe(`ending a link: ${name}`, () => {
    const setup = async (brands) => {
      const store = create()
      const user = await store.createUser({ displayName: 'Ann' })
      const links = []
      for (const provider of brands) {
        links.push(await store.upsertConnection({ userId: user.id, provider, providerUserId: `${provider}-1`, tokens: 'sealed', meta: { region: 'eu' } }))
      }
      return { store, user, links, left: () => store.listConnections(user.id, { includeUnlinked: true }) }
    }

    it('forgets the account id when another way back is left', async () => {
      const { store, links, left } = await setup(['coros', 'polar'])
      await endLink(store, links[0], { keepIdentity: false })
      assert.deepEqual((await left()).map((item) => item.provider), ['polar'])
      assert.equal(await store.findConnection('coros', 'coros-1'), null)
    })

    it('keeps the only way back, without its tokens', async () => {
      const { store, links, left } = await setup(['coros'])
      await endLink(store, links[0], { keepIdentity: false })
      const [kept] = await left()
      assert.deepEqual([kept.id, kept.status, kept.tokens, kept.meta], [links[0].id, 'unlinked', null, {}])
    })

    it('puts a way back in place when the other one disappears at the same moment', async () => {
      const { store, links, left } = await setup(['coros', 'polar'])
      const remove = store.deleteConnection
      store.deleteConnection = async (userId, id) => {
        await remove.call(store, userId, links[1].id)
        return remove.call(store, userId, id)
      }
      await endLink(store, links[0], { keepIdentity: false })
      const rows = await left()
      assert.deepEqual(rows.map((item) => [item.provider, item.providerUserId, item.status, item.tokens]), [['coros', 'coros-1', 'unlinked', null]])
    })

    it('does not bring back anything when the whole account is deleted at the same moment', async () => {
      const { store, user, links, left } = await setup(['coros', 'polar'])
      const remove = store.deleteConnection
      store.deleteConnection = async (...args) => {
        await store.deleteUser(user.id)
        return remove.apply(store, args)
      }
      await endLink(store, links[0], { keepIdentity: false })
      assert.deepEqual(await left(), [])
      assert.equal(await store.findConnection('coros', 'coros-1'), null)
    })
  })
}

it('says that a visitor without a session has agreed to nothing', async () => {
  const me = await createBrowser(createTestApp()).me()
  assert.deepEqual(me, {
    user: null, connections: [], consents: { storage: false, adult: false }, needsConsent: [], notices: [], onboarded: false,
    stop: null, demoAvailable: true, sampleOnly: false, inviteOnly: false, invited: false,
  })
})
