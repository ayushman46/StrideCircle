import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNeonHandler } from '../../server/neon.js'
import { createFakeProvider } from './helpers/app.js'
import { createMemoryStore } from '../../server/store/memory.js'

const PAGES = 'https://app.example.com'
const API = 'https://api.example.com'
const env = {
  NODE_ENV: 'production', STORE: 'neon', APP_BASE_URL: PAGES, API_BASE_URL: API, HOSTED_BY: 'Neon', DEMO_MODE: 'true',
  DATABASE_URL: 'postgresql://user:invented@db.example/app', VITE_CONTACT_EMAIL: 'help@example.com',
  SESSION_SECRET: 's'.repeat(48), TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), CRON_SECRET: 'c'.repeat(32), TRUST_PROXY: '1',
}
const build = (more = {}) => createNeonHandler({ env: { ...env, ...more }, appOptions: { store: createMemoryStore(), logger: { error() {}, info() {} } } })
const call = (handler, path, { headers, ...init } = {}) =>
  handler(new Request(`${API}${path}`, { redirect: 'manual', ...init, headers: { 'x-forwarded-for': '203.0.113.5', ...headers } }))

test('opens the sample runner for our pages, and the cookie brings it back', async () => {
  const handler = build()
  const made = await call(handler, '/api/demo', { method: 'POST', headers: { origin: PAGES } })
  assert.equal(made.status, 201)
  assert.equal(made.headers.get('access-control-allow-origin'), PAGES)
  assert.equal(made.headers.get('access-control-allow-credentials'), 'true')
  const [cookie] = made.headers.getSetCookie()
  assert.match(cookie, /^__Host-sc_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; .*Secure$/)
  const me = await (await call(handler, '/api/me', { headers: { cookie: cookie.split(';')[0] } })).json()
  assert.ok(me.user)
  const file = await call(handler, '/api/export', { headers: { cookie: cookie.split(';')[0] } })
  assert.equal(file.status, 200)
  assert.ok(JSON.parse(await file.text()))
})

test('another site gets no permission to read or write', async () => {
  const handler = build()
  for (const origin of ['https://evil.example', 'https://other.example.com', 'null']) {
    const refused = await call(handler, '/api/demo', { method: 'POST', headers: { origin } })
    assert.equal(refused.status, 403)
    assert.equal(refused.headers.get('access-control-allow-origin'), null)
    const asked = await call(handler, '/api/me', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } })
    assert.equal(asked.status, 403)
    assert.equal(asked.headers.get('access-control-allow-origin'), null)
  }
  const ours = await call(handler, '/api/me', { method: 'OPTIONS', headers: { origin: PAGES, 'access-control-request-method': 'PATCH' } })
  assert.equal(ours.status, 204)
  assert.match(ours.headers.get('access-control-allow-methods'), /PATCH/)
})

test('linking starts only from our pages, and sends people back to them', async () => {
  const handler = build()
  const start = (headers) => call(handler, '/api/connect/coros/start', { headers })
  const back = async (headers) => (await start(headers)).headers.get('location')
  assert.equal(await back({ 'sec-fetch-site': 'same-site', referer: `${PAGES}/` }), `${PAGES}/connect?error=consent`)
  assert.equal(await back({ 'sec-fetch-site': 'same-site', referer: 'https://other.example.com/' }), `${PAGES}/connect?error=state`)
  assert.equal(await back({ 'sec-fetch-site': 'same-site' }), `${PAGES}/connect?error=state`)
  assert.equal(await back({ 'sec-fetch-site': 'cross-site', referer: `${PAGES}/` }), `${PAGES}/connect?error=state`)
})

test('the watch brand is told the address of the API', async () => {
  let told
  const provider = { startAuth: async ({ redirectUri }) => ((told = redirectUri), { url: 'https://brand.example/sign-in' }) }
  const handler = createNeonHandler({
    env,
    appOptions: {
      store: createMemoryStore(), logger: { error() {}, info() {} }, getProvider: () => provider,
      listProviders: () => [{ id: 'coros', name: 'COROS', status: 'ready' }],
    },
  })
  const sent = await call(handler, '/api/connect/coros/start?adult=1&storage=1', { headers: { 'sec-fetch-site': 'same-site', referer: `${PAGES}/` } })
  assert.equal(sent.headers.get('location'), 'https://brand.example/sign-in')
  assert.equal(told, `${API}/api/connect/coros/callback`)
})

test('the nightly sync runs for the clock of Neon and for nobody else', async () => {
  const handler = build()
  assert.equal((await call(handler, '/nightly', { method: 'POST' })).status, 404)
  assert.equal((await call(handler, '/nightly', { headers: { 'x-neon-trigger-invocation-id': '1' } })).status, 404)
  assert.equal((await call(handler, '/nightly', { method: 'POST', headers: { 'x-neon-trigger-invocation-id': '1' }, body: '{}' })).status, 200)
  assert.equal((await call(handler, '/api/cron/sync')).status, 401)
})

test('limits count the address the proxy saw, not one the visitor wrote', async () => {
  const handler = build()
  const statuses = []
  for (let i = 0; i < 12; i += 1) {
    const answer = await call(handler, '/api/demo', { method: 'POST', headers: { origin: PAGES, 'x-real-ip': `198.51.100.${i}`, 'x-forwarded-for': `198.51.100.${i}, 203.0.113.9` } })
    statuses.push(answer.status)
  }
  assert.deepEqual(statuses.slice(-2), [429, 429])
})

test('a body that is too large or broken is refused', async () => {
  const handler = build()
  const made = await call(handler, '/api/demo', { method: 'POST', headers: { origin: PAGES } })
  const cookie = made.headers.getSetCookie()[0].split(';')[0]
  const send = (body) => call(handler, '/api/checkins', { method: 'POST', body, headers: { origin: PAGES, cookie, 'content-type': 'application/json' } })
  assert.equal((await send('{')).status, 400)
  assert.equal((await send(JSON.stringify({ note: 'x'.repeat(200_000) }))).status, 413)
})

test('there are no pages here', async () => {
  assert.equal((await call(build(), '/')).status, 404)
  assert.equal((await call(build(), '/health')).status, 200)
})

test('a body that is cut off ends that request and nothing else', async () => {
  const handler = build()
  const loose = []
  const note = (error) => loose.push(error.code ?? error.message)
  process.on('uncaughtException', note)
  try {
    for (const origin of [PAGES, 'https://evil.example']) {
      for (const sent of [0, 1]) {
        let pulls = 0
        const body = new ReadableStream({
          pull(stream) {
            if (pulls++ < sent) return stream.enqueue(new TextEncoder().encode('{"utc'))
            return stream.error(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }))
          },
        })
        const answer = await call(handler, '/api/demo', { method: 'POST', body, duplex: 'half', headers: { origin } })
        assert.ok(answer.status >= 400 || answer.status === 201, String(answer.status))
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  } finally {
    process.off('uncaughtException', note)
  }
  assert.deepEqual(loose, [])
  assert.equal((await call(handler, '/api/me')).status, 200)
})

test('without NODE_ENV it runs as in production', async () => {
  const made = await call(build({ NODE_ENV: undefined }), '/api/demo', { method: 'POST', headers: { origin: PAGES } })
  assert.match(made.headers.getSetCookie()[0], /; Secure$/)
  assert.ok(made.headers.get('strict-transport-security'))
  assert.throws(() => createNeonHandler({ env: { ...env, NODE_ENV: '', STORE: undefined } }), /STORE/)
})

test('unsafe or missing settings are refused, by name and without the value', () => {
  for (const [name, values] of Object.entries({
    APP_BASE_URL: [undefined, 'http://app.example.com', 'not-an-address'],
    API_BASE_URL: [undefined, 'http://api.example.com', 'not-an-address'],
    TRUST_PROXY: [undefined, '', '0', 'false', 'nonsense'],
    CRON_SECRET: [undefined, 'q'],
    SESSION_SECRET: [undefined, 'too-short'],
    HOSTED_BY: [undefined],
    DATABASE_URL: [undefined, 'mysql://wrong'],
    STORE: ['memory'],
  })) {
    for (const value of values) {
      assert.throws(() => build({ [name]: value }), (error) => {
        assert.match(error.message, new RegExp(name), `${name}=${value}`)
        if (value?.length > 6) assert.ok(!error.message.includes(value), `${name} shows its value`)
        return true
      }, `${name}=${value}`)
    }
  }
  // All at once, so nobody has to fix them one release at a time.
  assert.throws(() => build({ API_BASE_URL: '', TRUST_PROXY: '', CRON_SECRET: '' }), /CRON_SECRET.*API_BASE_URL.*TRUST_PROXY/)
})

test('a cookie planted by another subdomain is not believed', async () => {
  const handler = build()
  const open = async () => (await call(handler, '/api/demo', { method: 'POST', headers: { origin: PAGES } })).headers.getSetCookie()[0].split(';')[0]
  const who = async (cookie) => (await (await call(handler, '/api/me', { headers: { cookie } })).json()).user?.id
  const [mine, theirs] = [await open(), await open()]
  const planted = `sc_session=${theirs.split('=')[1]}`
  const me = await who(mine)
  assert.ok(me)
  assert.equal(await who(`${planted}; ${mine}`), me)
  assert.equal(await who(planted), undefined)
})

test('a sign-in planted by another subdomain cannot sign a signed-out visitor in as somebody else', async () => {
  const { provider } = createFakeProvider('coros')
  const handler = createNeonHandler({
    env,
    appOptions: {
      store: createMemoryStore(), logger: { error() {}, info() {} }, getProvider: () => provider,
      listProviders: () => [{ id: 'coros', name: 'COROS', status: 'ready' }],
    },
  })
  const begin = async () => {
    const sent = await call(handler, '/api/connect/coros/start?adult=1&storage=1', { headers: { 'sec-fetch-site': 'same-site', referer: `${PAGES}/` } })
    return { cookie: sent.headers.getSetCookie()[0].split(';')[0], state: new URL(sent.headers.get('location')).searchParams.get('state') }
  }
  const comeBack = async (state, cookie) => {
    const answer = await call(handler, `/api/connect/coros/callback?code=the-code&state=${state}`, { headers: { 'sec-fetch-site': 'cross-site', cookie } })
    return { to: answer.headers.get('location'), signedIn: answer.headers.getSetCookie().some((line) => /sc_session=[^;]/.test(line)) }
  }
  const [attacker, visitor] = [await begin(), await begin()]
  const value = attacker.cookie.slice(attacker.cookie.indexOf('=') + 1)
  const refused = { to: `${PAGES}/connect?error=state`, signedIn: false }
  for (const planted of [`sc_oauth=${value}`, `\u00a0__Host-sc_oauth=${value}`]) {
    assert.deepEqual(await comeBack(attacker.state, planted), refused)
    assert.deepEqual(await comeBack(attacker.state, `${planted}; ${visitor.cookie}`), refused)
  }
  // The visitor's own sign-in goes on working beside a planted one, and the attacker's own was good all along.
  assert.deepEqual(await comeBack(visitor.state, `sc_oauth=${value}; ${visitor.cookie}`), { to: `${PAGES}/welcome`, signedIn: true })
  assert.equal((await comeBack(attacker.state, attacker.cookie)).signedIn, true)
})
