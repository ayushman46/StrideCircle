import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createApp, LIMITS } from '../../server/app.js'
import { NIGHT, REFRESH_MS } from '../../server/lib/sync.js'
import { TIMES } from '../../server/serve.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { signSession, verifySession, sessionCookieName } from '../../server/lib/session.js'
import { seal, unseal } from '../../server/lib/crypto.js'
import { BASE, createBrowser, createTestApp, send, signedIn } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

const SECRET = 'x'.repeat(48)
const KEY = Buffer.alloc(32, 7)

describe('routing', () => {
  it('reads the path from a Vercel rewrite and from a plain address', async () => {
    const app = createTestApp()
    for (const url of ['/api/me', '/api/me/', '/api/index?__path=me', '/api?__path=me', '/api/me?__path=runs']) {
      const response = await send(app.handler, 'GET', url)
      assert.equal(response.status, 200, url)
      assert.equal(response.json.user, null)
    }
  })

  it('keeps the query and path parameters after a rewrite', async () => {
    const app = createTestApp()
    const response = await send(app.handler, 'GET', '/api/index?__path=connect/coros/start&adult=1&storage=1', {
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(response.status, 302)
    assert.match(response.location, /^https:\/\/brand\.example\//)
  })

  it('answers unknown addresses, wrong methods and HEAD', async () => {
    const app = createTestApp()
    assert.equal((await send(app.handler, 'GET', '/api/nothing')).status, 404)
    assert.equal((await send(app.handler, 'GET', '/api/%E0%A4%A')).status, 404)
    assert.equal((await send(app.handler, 'GET', '//')).status, 404)
    const wrong = await send(app.handler, 'POST', '/api/today', { headers: { origin: BASE } })
    assert.equal(wrong.status, 405)
    assert.equal(wrong.headers.allow, 'GET, HEAD')
    assert.equal((await send(app.handler, 'OPTIONS', '/api/runs')).status, 405)
    const head = await send(app.handler, 'HEAD', '/api/me')
    assert.deepEqual([head.status, head.text], [200, undefined])
    // These GETs do something, so a link scanner's HEAD must not set them off.
    for (const path of ['connect/coros/start?adult=1&storage=1', 'connect/coros/callback', 'cron/sync']) {
      assert.equal((await send(app.handler, 'HEAD', `/api/${path}`)).status, 405)
    }
  })

  it('sends security headers and never lets private data be cached', async () => {
    const app = createTestApp()
    const { headers } = await send(app.handler, 'GET', '/api/me')
    assert.equal(headers['cache-control'], 'no-store')
    assert.equal(headers['x-content-type-options'], 'nosniff')
    assert.equal(headers['x-frame-options'], 'DENY')
    assert.equal(headers['referrer-policy'], 'no-referrer')
    assert.match((await send(app.handler, 'GET', '/api/accuracy')).headers['cache-control'], /public/)
  })

  it('needs a session for private routes', async () => {
    const browser = createBrowser(createTestApp())
    for (const path of ['/today', '/runs', '/records', '/race', '/plan', '/checkins', '/export']) {
      const response = await browser.get(path)
      assert.equal(response.status, 401, path)
      assert.equal(response.json.error.code, 'signed_out')
    }
    assert.equal((await browser.delete('/me', { confirm: 'DELETE' })).status, 401)
  })

  it('hides unexpected errors and logs no message text', async () => {
    const store = createMemoryStore()
    store.accuracySummary = async () => {
      throw new Error('contains token abc123')
    }
    const app = createTestApp({ store })
    const response = await send(app.handler, 'GET', '/api/accuracy')
    assert.equal(response.status, 500)
    assert.equal(response.json.error.code, 'server_error')
    assert.doesNotMatch(response.text + JSON.stringify(app.logs), /abc123/)
    assert.deepEqual(app.logs, [{ where: 'GET /accuracy', name: 'Error', code: null }])
  })
})

describe('bodies', () => {
  it('accepts streamed and already parsed bodies', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    for (const options of [
      { body: { planWanted: true } },
      { raw: '', parsed: { planWanted: true } },
      { raw: '', parsed: '{"planWanted":true}' },
      { raw: '', parsed: Buffer.from('{"planWanted":true}') },
    ]) {
      const response = await browser.call('PUT', '/profile', options)
      assert.equal(response.status, 200)
      assert.equal(response.json.profile.planWanted, true)
    }
  })

  it('refuses broken, oversized and non-object bodies', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const codeFor = async (options) => (await browser.call('PUT', '/profile', options)).status
    assert.equal(await codeFor({ raw: '{nope' }), 400)
    assert.equal(await codeFor({ raw: '[1]' }), 400)
    assert.equal(await codeFor({ raw: 'null' }), 400)
    const big = JSON.stringify({ note: 'x'.repeat(101 * 1024) })
    assert.equal(await codeFor({ raw: big }), 413)
    assert.equal(await codeFor({ raw: '', parsed: JSON.parse(big) }), 413)
    assert.equal(await codeFor({ raw: '', headers: { 'content-length': '999999' } }), 413)
  })

  it('handles a body getter that throws, as Vercel does on bad JSON', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const cookie = [...browser.jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const req = { method: 'PUT', url: '/api/profile', headers: { cookie, origin: BASE }, get body() { throw new Error('Invalid JSON') } }
    const res = { setHeader() {}, end(text) { this.text = text } }
    await app.handler(req, res)
    assert.equal(res.statusCode, 400)
  })

  it('works over a real connection, and still answers when a body is too large', async () => {
    const app = createTestApp()
    const server = createServer(app.handler)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      const demo = await fetch(`${base}/api/demo`, { method: 'POST', headers: { origin: BASE } })
      assert.equal(demo.status, 201)
      const cookie = demo.headers.get('set-cookie').split(';')[0]
      const write = (body) => fetch(`${base}/api/checkins`, { method: 'POST', headers: { origin: BASE, cookie }, body, duplex: 'half' })
      assert.equal((await write(JSON.stringify({ pain: 0 }))).status, 201)
      const chunk = Buffer.alloc(64 * 1024, 32)
      const stream = new ReadableStream({
        start(controller) {
          for (let i = 0; i < 4; i += 1) controller.enqueue(chunk)
          controller.close()
        },
      })
      assert.equal((await write(stream)).status, 413)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

describe('same-origin check', () => {
  it('refuses writes from other sites and allows our own', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const status = async (headers) => (await browser.call('PUT', '/profile', { body: {}, headers })).status
    assert.equal(await status({ origin: 'https://evil.example' }), 403)
    assert.equal(await status({ origin: 'null' }), 403)
    assert.equal(await status({ origin: 'http://localhost:5173.evil.example' }), 403)
    assert.equal(await status({ origin: undefined, 'sec-fetch-site': undefined }), 403)
    assert.equal(await status({ origin: undefined, 'sec-fetch-site': 'same-site' }), 403)
    assert.equal(await status({ origin: undefined, 'sec-fetch-site': 'same-origin' }), 200)
    assert.equal(await status({ origin: BASE }), 200)
    assert.equal(await status({ origin: 'http://localhost:8787' }), 200)
  })

  it('refuses a plain http page when the site is on https', async () => {
    const app = createTestApp({ env: { APP_BASE_URL: 'https://stride.example' } })
    const status = async (origin) =>
      (await send(app.handler, 'POST', '/api/logout', { headers: { origin, host: 'stride.example' } })).status
    assert.equal(await status('http://stride.example'), 403)
    assert.equal(await status('https://stride.example'), 200)
  })

  it('covers every write except the brand webhook', async () => {
    const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: 'hook' } })
    const evil = { headers: { origin: 'https://evil.example' } }
    for (const [method, path] of [
      ['POST', 'demo'], ['POST', 'logout'], ['POST', 'sync'], ['PUT', 'consents'], ['DELETE', 'me'], ['POST', 'checkins'],
      ['DELETE', 'checkins/x'], ['DELETE', 'connections/x'], ['PUT', 'runs/x'],
    ]) {
      assert.equal((await send(app.handler, method, `/api/${path}`, evil)).status, 403, path)
    }
    assert.equal((await send(app.handler, 'POST', '/api/webhooks/garmin/hook', { ...evil, body: {} })).status, 200)
  })
})

describe('sessions', () => {
  const payload = { uid: 'u1', iat: 1000, exp: 2000 }

  it('verifies its own tokens and nothing else, without throwing', () => {
    const token = signSession(payload, SECRET)
    assert.deepEqual(verifySession(token, SECRET, 1500), payload)
    assert.equal(verifySession(token, SECRET, 2000), null)
    assert.equal(verifySession(token, 'y'.repeat(48), 1500), null)
    const [body, signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...payload, uid: 'u2' })).toString('base64url')
    for (const bad of [
      `${forged}.${signature}`, `${body}.short`, `${body}.${signature}x`, `${body}.é`, body, `${body}.`, '', '.', 'a.b.c', undefined, null, 5,
    ]) {
      assert.equal(verifySession(bad, SECRET, 1500), null)
    }
    assert.equal(verifySession(signSession({ uid: 5, exp: 3000 }, SECRET), SECRET, 1500), null)
    assert.equal(verifySession(signSession({ uid: 'u1' }, SECRET), SECRET, 1500), null)
  })

  it('ends after 30 days without a visit, and is renewed by a visit', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    assert.equal((await browser.get('/me')).headers['set-cookie'], undefined)
    app.clock.now = '2027-01-20T10:00:00.000Z'
    assert.ok((await browser.get('/me')).headers['set-cookie'])
    app.clock.now = '2027-02-18T10:00:00.000Z'
    assert.ok((await browser.me()).user)
    app.clock.now = '2027-03-21T10:00:00.000Z'
    assert.equal((await browser.me()).user, null)
  })

  it('marks the cookie HttpOnly, SameSite and, in production, Secure', async () => {
    const plain = await createBrowser(createTestApp()).post('/demo')
    assert.match(plain.headers['set-cookie'], /^sc_session=.*; HttpOnly; SameSite=Lax; Max-Age=2592000$/)
    const app = createTestApp({ env: { NODE_ENV: 'production' } })
    const secure = await createBrowser(app).post('/demo')
    assert.match(secure.headers['set-cookie'], /^__Host-sc_session=[^;]+; Path=\/; .*; Secure$/)
    assert.ok(secure.headers['strict-transport-security'])
  })

  it('logs out every device and every copied cookie, and lets the runner back in', async () => {
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]) {
      const app = createTestApp({ store })
      const phone = await signedIn(app)
      const { user } = await phone.me()
      app.clock.now = '2026-12-30T10:05:00.000Z'
      const laptop = await signedIn(app)
      const thief = createBrowser(app)
      for (const [name, value] of phone.jar) thief.jar.set(name, value)
      assert.equal((await laptop.me()).user.id, user.id)
      app.clock.now = '2027-01-02T10:00:00.000Z'
      await thief.get('/me') // renewed by a visit, and still no better than the session it began with
      app.clock.now = '2027-01-02T11:00:00.000Z'
      assert.deepEqual((await laptop.post('/logout')).json, { ok: true, everywhere: true })
      for (const browser of [phone, laptop, thief]) assert.equal((await browser.get('/runs')).status, 401)
      assert.equal((await thief.me()).user, null)
      app.clock.now = '2027-01-02T11:01:00.000Z'
      await phone.link()
      assert.equal((await phone.me()).user.id, user.id)
      assert.equal((await thief.get('/runs')).status, 401)
    }
  })

  it('still clears this browser when the log-out cannot be stored, and says so', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.store.endSessions = async () => {
      throw new Error('database away')
    }
    assert.deepEqual((await browser.post('/logout')).json, { ok: true, everywhere: false })
    assert.equal(browser.jar.size, 0)
    assert.deepEqual(app.logs.map((entry) => entry.where), ['logout'])
  })

  it('ends 180 days after signing in, however often it is used', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const start = Date.parse(app.clock.now)
    for (let day = 20; day < 180; day += 20) {
      app.clock.now = new Date(start + day * 86_400_000).toISOString()
      const response = await browser.get('/me')
      assert.ok(response.json.user, `day ${day}`)
      const left = Number(response.headers['set-cookie'].match(/Max-Age=(\d+)/)[1]) / 86_400
      assert.equal(left, Math.min(30, 180 - day))
    }
    app.clock.now = new Date(start + 179.9 * 86_400_000).toISOString()
    assert.ok((await browser.me()).user)
    app.clock.now = new Date(start + 180 * 86_400_000).toISOString()
    assert.equal((await browser.me()).user, null)
  })

  it('logs out, and survives a nonsense cookie', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    assert.equal((await browser.post('/logout')).status, 200)
    assert.equal(browser.jar.size, 0)
    browser.jar.set(sessionCookieName(false), '%E0%A4%A')
    assert.equal((await browser.me()).user, null)
  })
})

describe('sealed values', () => {
  it('opens only what was sealed with the same key for the same use', () => {
    const sealed = seal({ a: 1 }, KEY, 'tokens:coros:1')
    assert.match(sealed, /^v1\./)
    assert.deepEqual(unseal(sealed, KEY, 'tokens:coros:1'), { a: 1 })
    assert.equal(unseal(sealed, KEY, 'tokens:coros:2'), null)
    assert.equal(unseal(sealed, Buffer.alloc(32, 8), 'tokens:coros:1'), null)
    assert.equal(unseal(sealed.replace('v1', 'v2'), KEY, 'tokens:coros:1'), null)
    const parts = sealed.split('.')
    parts[2] = parts[2].slice(0, 6) // a shortened tag must not be accepted
    assert.equal(unseal(parts.join('.'), KEY, 'tokens:coros:1'), null)
    for (const bad of [null, undefined, '', 'v1', 'v1.a.b.c', {}]) assert.equal(unseal(bad, KEY, 'x'), null)
    assert.notEqual(seal({ a: 1 }, KEY, 'x'), seal({ a: 1 }, KEY, 'x'))
  })
})

describe('Vercel settings', () => {
  const settings = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))

  it('gives a call long enough for a sync, a link and a push, and the nightly job its own time with room to spare', () => {
    const { maxDuration } = settings.functions['api/index.js']
    assert.equal(maxDuration, 300) // the most Vercel gives on its free plan
    // Five minutes is only allowed with Fluid compute. Without it a deploy with this file is refused above 60.
    assert.equal(settings.fluid, true)
    const room = 10_000 // for the database, before and after
    // Whatever a runner waits for still fits in a minute, as it did when a minute was all a call had.
    for (const needed of [LIMITS.syncMs, LIMITS.authMs + LIMITS.firstSyncMs, LIMITS.pushMs]) {
      assert.ok(needed + room <= 60_000)
    }
    // A refresh is waited for even when it outlasts the first sync's budget.
    assert.ok(LIMITS.firstSyncMs >= REFRESH_MS)
    // The nightly job ends its syncs by nightMs and answers after nightSaveMs more, whatever its last saves do. The
    // time counts from the start of the call, so what is left is for Vercel's own start-up and the answer.
    assert.ok(LIMITS.nightSaveMs >= 30_000)
    assert.ok(LIMITS.nightMs + LIMITS.nightSaveMs + 20_000 <= maxDuration * 1000)
    // No sync is begun that cannot get its whole time, and a token refresh that has begun always fits in that.
    assert.ok(NIGHT.syncMs >= REFRESH_MS && NIGHT.syncMs * 3 <= LIMITS.nightMs)
    // On our own host the job is waited for when the server is told to stop.
    assert.ok(TIMES.shutdownMs > LIMITS.nightMs + LIMITS.nightSaveMs && TIMES.answerMs <= 60_000)
    // So is a request for it, from a host's own clock.
    assert.ok(TIMES.nightMs > LIMITS.nightMs + LIMITS.nightSaveMs && TIMES.nightMs < maxDuration * 1000)
  })

  it('sends API calls to the function and everything else to the page', () => {
    const [api, front, plan, planSlash, mine, mineSlash, page] = settings.rewrites.map(({ source, destination }) => [new RegExp(`^${source}$`), destination])
    assert.equal('/api/runs/1'.replace(...api), '/api/index?__path=runs/1')
    // Three pages have a file of their own, the front page only for a visitor without a session (tests/deploy/serve.test.js).
    assert.ok(front[0].test('/') && !front[0].test('/today') && !front[0].test('/api/me'))
    assert.ok(plan[0].test('/plan-check') && planSlash[0].test('/plan-check/') && !plan[0].test('/plan') && !plan[0].test('/'))
    assert.ok(mine[0].test('/my-runs') && mineSlash[0].test('/my-runs/') && !mine[0].test('/runs'))
    assert.ok(page[0].test('/today') && page[0].test('/') && !page[0].test('/api/runs/1'))
    assert.deepEqual([front[1], plan[1], planSlash[1], mine[1], mineSlash[1], page[1]], ['/front.html', '/plan-check.html', '/plan-check.html', '/my-runs.html', '/my-runs.html', '/app.html'])
    assert.deepEqual(settings.crons.map((item) => item.path), ['/api/cron/sync'])
  })
})

describe('starting up', () => {
  const good = { SESSION_SECRET: SECRET, TOKEN_ENCRYPTION_KEY: KEY.toString('base64'), APP_BASE_URL: BASE }
  const start = (env, options = { store: createMemoryStore() }) => createApp({ env: { ...good, ...env }, ...options })

  it('refuses missing or weak settings', () => {
    assert.ok(start({}))
    assert.throws(() => start({ SESSION_SECRET: '' }), /SESSION_SECRET/)
    assert.throws(() => start({ SESSION_SECRET: 'short' }), /SESSION_SECRET/)
    for (const key of ['', 'abc', Buffer.alloc(16).toString('base64'), Buffer.alloc(33).toString('base64'), 'not base64 !!']) {
      assert.throws(() => start({ TOKEN_ENCRYPTION_KEY: key }), /TOKEN_ENCRYPTION_KEY must be 32 bytes/)
    }
    assert.throws(() => start({ NODE_ENV: 'production', APP_BASE_URL: '' }), /APP_BASE_URL/)
    assert.throws(() => start({ APP_BASE_URL: 'nonsense' }), /APP_BASE_URL/)
  })

  it('names everything that is wrong at once, and never repeats a value', () => {
    const env = {
      NODE_ENV: 'production', STORE: 'supabase', SUPABASE_URL: 'private-address', SUPABASE_SERVICE_ROLE_KEY: 'private-role',
      SESSION_SECRET: 'private-short', TOKEN_ENCRYPTION_KEY: 'private-key', APP_BASE_URL: 'private-site',
    }
    assert.throws(() => createApp({ env }), ({ message }) => {
      for (const name of ['SUPABASE_URL', 'SESSION_SECRET', 'TOKEN_ENCRYPTION_KEY', 'APP_BASE_URL']) assert.match(message, new RegExp(name))
      assert.doesNotMatch(message, /private|\n/)
      return true
    })
    assert.throws(() => createApp({ env: { STORE: 'private-name' } }), ({ message }) => /STORE must be/.test(message) && !/private/.test(message))
  })

  it('says so once when the nightly job has no secret in production', () => {
    const lines = []
    const logger = { error: (entry) => lines.push(entry) }
    const production = { ...good, NODE_ENV: 'production' }
    start(production, { store: createMemoryStore(), logger })
    assert.deepEqual(lines.map((entry) => entry.where), ['settings'])
    assert.match(lines[0].name, /CRON_SECRET/)
    start({ ...production, CRON_SECRET: 'private' }, { store: createMemoryStore(), logger })
    start({ ...production, STORE: 'sample' }, { logger })
    start({}, { store: createMemoryStore(), logger })
    assert.equal(lines.length, 1)
  })

  it('refuses the memory store in production', () => {
    assert.throws(() => start({ VERCEL_ENV: 'production' }, {}), /STORE=neon/)
  })

  const runFile = (code, env) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
      timeout: 20_000,
    })

  it('answers a clear 500 from the Vercel function when it is not set up', () => {
    const code = `
      const { default: handler } = await import('./api/index.js')
      const res = { setHeader() {}, end(text) { console.log(this.statusCode, text) } }
      for (let i = 0; i < 3; i += 1) await handler({ method: 'GET', url: '/api/me', headers: {} }, res)
    `
    const bad = runFile(code, { NODE_ENV: 'production', TOKEN_ENCRYPTION_KEY: 'private' })
    assert.match(bad.stdout, /^(500 .*not_set_up.*\n){3}$/)
    assert.match(bad.stderr, /^Stride Circle cannot start: .*STORE=neon.*SESSION_SECRET.*TOKEN_ENCRYPTION_KEY.*APP_BASE_URL.*\n$/)
    assert.doesNotMatch(bad.stderr + bad.stdout, /private/)
    const ok = runFile(code, good)
    assert.match(ok.stdout, /^200 \{"user":null/)
  })

  it('starts on Node 20, which has no WebSocket, and in good time', () => {
    const code = `
      delete globalThis.WebSocket
      Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '20.18.0' } })
      const began = performance.now()
      await import('./api/index.js')
      const { createServiceClient } = await import('./server/store/supabase.js')
      const client = createServiceClient({ SUPABASE_URL: 'http://localhost:1', SUPABASE_SERVICE_ROLE_KEY: 'x' })
      console.log(client.realtime.socketAdapter.transport?.name, Math.round(performance.now() - began))
    `
    const { stdout, stderr } = runFile(code, good)
    assert.equal(stderr, '')
    const [transport, ms] = stdout.trim().split(' ')
    assert.equal(transport, 'NoWebSocket')
    assert.ok(Number(ms) < 3000, `${ms} ms`)
  })

  it('uses nothing that Node 20 lacks', () => {
    const newer = [
      /\b(Object|Map)\.groupBy\(/, /\bPromise\.(withResolvers|try)\(/, /\bArray\.fromAsync\(/, /\bRegExp\.escape\(/, /\bIterator\b/,
      /\.(union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/, /\.(toBase64|toHex)\(/,
      /\.(values|keys|entries)\(\)\.(map|filter|flatMap|reduce|toArray|some|every|find|take|drop)\(/, /\bawait using\b|\busing \w+ =/,
      /\bimport\.meta\.(dirname|filename|main)\b/, /\bURL\.parse\(/, /\bnode:sqlite\b/, /\bmatchesGlob\b/, /\bError\.isError\(/,
    ]
    const root = fileURLToPath(new URL('../..', import.meta.url))
    const files = ['api', 'server', 'shared'].flatMap((folder) =>
      readdirSync(`${root}/${folder}`, { recursive: true }).filter((name) => name.endsWith('.js')).map((name) => `${root}/${folder}/${name}`),
    )
    assert.ok(files.length > 40)
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const pattern of newer) assert.doesNotMatch(text, pattern, file)
    }
  })
})
