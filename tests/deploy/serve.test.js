import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { createApp } from '../../server/app.js'
import { createAddressReader, createSite, nextNight, pickEncoding, readNightly } from '../../server/serve.js'
import { sealTokens } from '../../server/lib/crypto.js'
import { readEncryptionKey } from '../../server/lib/config.js'
import { CONSENT_VERSION } from '../../server/lib/consents.js'
import { sessionCookieName } from '../../server/lib/session.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSampleStore } from '../../server/store/sample.js'
import { createFakeProvider } from '../server/helpers/app.js'
import { makeRun } from '../server/helpers/data.js'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const PRIVATE = 'must-never-be-served'
const SCRIPT = `console.log(${JSON.stringify('x'.repeat(5000))})`
const ORIGIN = 'https://stride.example'

const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'serve-test-'))
const distDir = path.join(temp, 'dist')
const write = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(temp, name)), { recursive: true })
  fs.writeFileSync(path.join(temp, name), text)
}
write('secret.txt', PRIVATE)
// The four pages the build leaves (vite.config.js, drawnFront). Here the front page is drawn, as for STORE=sample.
const EMPTY = '<!doctype html><title>Stride Circle</title><div id="root"></div>'
const PLAN_CHECK = '<!doctype html><title>Plan check | Stride Circle</title><div id="root"></div>'
const MY_RUNS = '<!doctype html><title>Your own runs | Stride Circle</title><div id="root"></div>'
const DRAWN = '<!doctype html><title>Stride Circle</title><div id="root"><h1>Linking a watch is not open yet</h1></div>'
write('dist/app.html', EMPTY)
write('dist/front.html', DRAWN)
write('dist/plan-check.html', PLAN_CHECK)
write('dist/my-runs.html', MY_RUNS)
write('dist/sitemap.xml', '<urlset/>')
write('dist/assets/index-Ab3_x-9Z.js', SCRIPT)
write('dist/mark.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
write('dist/.env', PRIVATE)
write('dist/.vite/manifest.json', PRIVATE)
fs.symlinkSync(path.join(temp, 'secret.txt'), path.join(distDir, 'link.txt'))

const running = new Set()
after(async () => {
  await Promise.all([...running].map((site) => site.stop()))
  fs.rmSync(temp, { recursive: true, force: true })
})

const secrets = () => ({
  SESSION_SECRET: randomBytes(48).toString('base64'),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  APP_BASE_URL: ORIGIN,
})

/** Starts a site on a random port. The default is the memory store, outside production. */
const start = async ({ env = {}, store = createMemoryStore(), appOptions = {}, times, listen = true } = {}) => {
  const logs = []
  const site = await createSite({
    env: { ...secrets(), DEMO_MODE: 'true', ...env },
    distDir,
    appOptions: { store, logger: { info: (text) => logs.push(text), error: (entry) => logs.push(entry) }, ...appOptions },
    times: { shutdownMs: 3000, ...times },
    logger: { info: (text) => logs.push(text), error: (entry) => logs.push(entry) },
  })
  running.add(site)
  const port = listen ? await site.listen({ host: '127.0.0.1' }) : null
  return { site, port, store, logs, request: (url, options) => request(port, url, options) }
}

const startSample = (options) => start({ env: { NODE_ENV: 'production', STORE: 'sample' }, store: createSampleStore(), ...options })

/** Sends the address exactly as written. `fetch` would tidy it up first. */
const request = (port, url, { method = 'GET', headers = {}, body, agent = false } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers, agent }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => {
        const raw = Buffer.concat(chunks)
        resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString() })
      })
    })
    req.on('error', reject)
    req.end(body)
  })

const openSampleRunner = async (site, headers = {}) => {
  const answer = await site.request('/api/demo', { method: 'POST', headers: { origin: ORIGIN, ...headers } })
  return { ...answer, cookie: answer.headers['set-cookie']?.[0].split(';')[0] }
}

const until = async (check) => {
  const deadline = Date.now() + 3000
  while (!check()) {
    assert.ok(Date.now() < deadline, 'waited too long')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** A runner with one linked watch, under test control. */
const withLinkedRunner = async (options = {}) => {
  const env = { ...secrets(), ...options.env }
  const store = createMemoryStore()
  const brand = createFakeProvider('coros')
  brand.state.runs = [makeRun()]
  const user = await store.createUser({ displayName: 'Asha', isDemo: false })
  await store.upsertConnection({
    userId: user.id,
    provider: 'coros',
    providerUserId: 'account',
    tokens: sealTokens({ accessToken: 'a' }, readEncryptionKey(env), 'coros', 'account'),
    meta: {},
  })
  const appOptions = {
    getProvider: (id) => (id === 'coros' ? brand.provider : null),
    fetchImpl: async () => new Response('{}', { status: 503 }),
  }
  return { env, store, brand, user, appOptions }
}

/** Makes the brand wait until the test lets it answer. */
const holdRuns = (brand) => {
  const { fetchRuns } = brand.provider
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  let started = false
  brand.provider.fetchRuns = async (args) => {
    started = true
    await held
    return fetchRuns(args)
  }
  return { release, started: () => started }
}

describe('pages', () => {
  it('never lets a browser keep a page, and gives the empty one for every page address', async () => {
    const site = await startSample()
    for (const url of ['/today', '/runs/5f0c-1', '/check-in/', '/today?plannedKm=9', '/no-such-page', '/front', '/app', '/plan-check/x', '/plan-checks']) {
      const answer = await site.request(url)
      assert.equal(answer.status, 200, url)
      assert.equal(answer.headers['cache-control'], 'no-store', url)
      assert.equal(answer.headers['content-type'], 'text/html; charset=utf-8')
      assert.equal(answer.text, EMPTY, url)
    }
  })

  it('gives the drawn front page at "/" to a visitor without a session, and the empty page to one who has a session', async () => {
    const site = await startSample()
    for (const url of ['/', '/?deleted=1']) {
      const stranger = await site.request(url, { headers: { cookie: 'theme=dark; __Host-sc_sessionx=1; sc_session=planted' } })
      assert.equal(stranger.text, DRAWN, url)
      assert.equal(stranger.headers['cache-control'], 'no-store')
      assert.equal(stranger.headers['content-type'], 'text/html; charset=utf-8')
    }
    assert.equal((await site.request('/')).text, DRAWN)
    const { cookie } = await openSampleRunner(site)
    assert.match(cookie, /^__Host-sc_session=/)
    assert.equal((await site.request('/', { headers: { cookie } })).text, EMPTY)
    // Whatever the cookie holds: the server that answers /api/me decides who it is, the page only must not guess.
    assert.equal((await site.request('/', { headers: { cookie: 'a=b; __Host-sc_session=expired-or-forged' } })).text, EMPTY)
    assert.equal((await site.request('/', { method: 'HEAD' })).headers['content-length'], String(DRAWN.length))
  })

  for (const [name, at, html] of [['Plan check', '/plan-check', PLAN_CHECK], ['the page for a runner\'s own files', '/my-runs', MY_RUNS]]) it(`gives ${name} its own page, with or without a session, at the addresses vercel.json names`, async () => {
    const site = await startSample()
    const { rewrites } = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8'))
    const rules = rewrites.filter((rule) => rule.destination === `${at}.html`)
    assert.deepEqual(rules, [at, `${at}/`].map((source) => ({ source, destination: `${at}.html` })))
    assert.ok(rewrites.indexOf(rules.at(-1)) < rewrites.findIndex((rule) => rule.destination === '/app.html'))
    const { cookie } = await openSampleRunner(site)
    for (const url of [...rules.map((rule) => rule.source), `${at}?from=chat`]) {
      for (const headers of [{}, { cookie }]) {
        const answer = await site.request(url, { headers })
        assert.equal(answer.text, html, url)
        assert.equal(answer.headers['cache-control'], 'no-store', url)
        assert.equal(answer.headers['content-type'], 'text/html; charset=utf-8')
      }
    }
  })

  it('sends the sitemap as XML', async () => {
    const answer = await (await startSample()).request('/sitemap.xml')
    assert.deepEqual([answer.status, answer.headers['content-type']], [200, 'application/xml; charset=utf-8'])
  })

  it('gives no page an address of its own, and knows no index.html', async () => {
    const site = await startSample()
    for (const url of ['/front.html', '/app.html', '/plan-check.html', '/my-runs.html', '/index.html']) assert.equal((await site.request(url)).status, 404, url)
  })

  it('keeps a front page that was drawn for the sample-only site away from a site that is not one', async () => {
    const site = await start()
    assert.equal((await site.request('/')).text, EMPTY)
    assert.match(site.site.describe().at(-1), /^The front page was built with STORE=sample/)
  })

  it('reads the same cookie as vercel.json, which makes the same choice on Vercel', async () => {
    const { rewrites } = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8'))
    const front = rewrites.find((rule) => rule.destination === '/front.html')
    assert.deepEqual(front, { source: '/', missing: [{ type: 'cookie', key: sessionCookieName(true) }], destination: '/front.html' })
    // Vercel takes the first rewrite that fits, so the one for every address has to come after it.
    assert.ok(rewrites.indexOf(front) < rewrites.findIndex((rule) => rule.destination === '/app.html'))
  })

  it('lets a browser keep files with a hash in the name for a year, and checks the others', async () => {
    const site = await startSample()
    const hashed = await site.request('/assets/index-Ab3_x-9Z.js')
    assert.equal(hashed.headers['cache-control'], 'public, max-age=31536000, immutable')
    assert.equal(hashed.headers['content-type'], 'text/javascript; charset=utf-8')
    const mark = await site.request('/mark.svg')
    assert.equal(mark.headers['cache-control'], 'public, max-age=3600')
    const again = await site.request('/mark.svg', { headers: { 'if-none-match': mark.headers.etag } })
    assert.equal(again.status, 304)
    assert.equal(again.text, '')
  })

  it('answers a missing file with 404, not with a page', async () => {
    const site = await startSample()
    const answer = await site.request('/assets/index-00000000.js')
    assert.equal(answer.status, 404)
    assert.equal(answer.headers['cache-control'], 'no-store')
    assert.match(answer.headers['content-type'], /json/)
  })

  it('answers HEAD without a body and refuses writes', async () => {
    const site = await startSample()
    const head = await site.request('/assets/index-Ab3_x-9Z.js', { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(Number(head.headers['content-length']), SCRIPT.length)
    assert.equal(head.text, '')
    const post = await site.request('/today', { method: 'POST', body: 'x' })
    assert.equal(post.status, 405)
    assert.equal(post.headers.allow, 'GET, HEAD')
  })

  it('serves nothing outside the built site, however the address is written', async () => {
    const site = await startSample()
    const addresses = [
      '/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/..\\secret.txt',
      '/assets/%2e%2e%2f%2e%2e%2fsecret.txt', '//secret.txt', '/link.txt', '/.env', '/%2eenv', '/.vite/manifest.json', '/secret.txt%00.svg',
      `${temp}/secret.txt`, '/%', '//', 'http://other.example/../secret.txt',
    ]
    for (const url of addresses) {
      const answer = await site.request(url)
      assert.ok(!answer.text.includes(PRIVATE), url)
      assert.ok([200, 400, 404].includes(answer.status), `${url} ${answer.status}`)
    }
  })

  it('sends the same safety headers as Vercel, and https-only in production alone', async () => {
    const [{ headers }] = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8')).headers
    assert.ok(headers.length >= 6)
    const live = await startSample()
    const page = await live.request('/')
    for (const { key, value } of headers) assert.equal(page.headers[key.toLowerCase()], value, key)
    assert.equal(page.headers['x-powered-by'], undefined)
    const local = await start()
    assert.equal((await local.request('/')).headers['strict-transport-security'], undefined)
  })
})

describe('compression', () => {
  it('sends the same bytes packed, only to browsers that ask for it', async () => {
    const site = await startSample()
    const url = '/assets/index-Ab3_x-9Z.js'
    const get = (accept) => site.request(url, { headers: accept ? { 'accept-encoding': accept } : {} })
    const br = await get('gzip, deflate, br')
    assert.equal(br.headers['content-encoding'], 'br')
    assert.equal(br.headers.vary, 'Accept-Encoding')
    assert.equal(zlib.brotliDecompressSync(br.raw).toString(), SCRIPT)
    const gz = await get('gzip')
    assert.equal(gz.headers['content-encoding'], 'gzip')
    assert.equal(zlib.gunzipSync(gz.raw).toString(), SCRIPT)
    const plain = await get()
    assert.equal(plain.headers['content-encoding'], undefined)
    assert.equal(plain.text, SCRIPT)
  })

  it('reads the wishes of the browser', () => {
    assert.equal(pickEncoding('gzip;q=1.0, br;q=0'), 'gzip')
    assert.equal(pickEncoding('br;q=0.5'), 'br')
    assert.equal(pickEncoding('identity'), null)
    assert.equal(pickEncoding(undefined), null)
  })
})

describe('API', () => {
  it('serves a sample runner in production, never cached, packed or not', async () => {
    const site = await startSample()
    const { status, headers, cookie } = await openSampleRunner(site)
    assert.equal(status, 201)
    assert.match(headers['set-cookie'][0], /HttpOnly; SameSite=Lax; .*Secure/)
    const plain = await site.request('/api/runs', { headers: { cookie } })
    assert.equal(plain.headers['cache-control'], 'private, no-store')
    assert.equal(plain.headers['strict-transport-security'], 'max-age=31536000')
    assert.match(plain.headers['content-security-policy'], /default-src 'none'/)
    const { runs } = JSON.parse(plain.text)
    assert.ok(runs.length > 5)
    const packed = await site.request('/api/runs', { headers: { cookie, 'accept-encoding': 'br' } })
    assert.equal(packed.headers['content-encoding'], 'br')
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(packed.raw)), JSON.parse(plain.text))
  })

  it('keeps the cache rule of the public totals', async () => {
    const site = await start()
    assert.match((await site.request('/api/accuracy')).headers['cache-control'], /^public/)
  })

  it('refuses writes from other sites and unknown addresses', async () => {
    const site = await start()
    assert.equal((await openSampleRunner(site, { origin: 'https://other.example' })).status, 403)
    assert.equal((await site.request('/api/nothing')).status, 404)
    assert.equal((await site.request('/api')).status, 404)
  })

  it('refuses bodies that are too large, announced or not', async () => {
    const site = await start()
    const { cookie } = await openSampleRunner(site)
    const headers = { cookie, origin: ORIGIN, 'content-type': 'application/json' }
    const announced = await site.request('/api/logout', { method: 'POST', headers: { ...headers, 'content-length': 6 * 1024 * 1024 } })
    assert.equal(announced.status, 413)
    const chunked = await site.request('/api/checkins', {
      method: 'POST', headers: { ...headers, 'transfer-encoding': 'chunked' }, body: 'x'.repeat(200 * 1024),
    })
    assert.equal(chunked.status, 413)
    assert.equal(chunked.headers.connection, 'close')
    assert.equal((await site.request('/health')).status, 200)
  })

  it('goes on after a visitor who leaves half way through a body, here and in the function for Vercel', async () => {
    const ours = await start()
    // api/index.js hands Node's own request to the same app, with nothing in between.
    const app = createApp({ env: { ...secrets(), DEMO_MODE: 'true' }, store: createMemoryStore(), logger: { error() {} } })
    const plain = http.createServer(app)
    await once(plain.listen(0, '127.0.0.1'), 'listening')
    const loose = []
    const note = (error) => loose.push(error.code ?? error.message)
    process.on('uncaughtException', note)
    try {
      for (const port of [ours.port, plain.address().port]) {
        for (const origin of [ORIGIN, 'https://evil.example']) {
          const socket = net.connect(port, '127.0.0.1')
          socket.on('error', () => {})
          await once(socket, 'connect')
          socket.write(`POST /api/demo HTTP/1.1\r\nHost: x\r\nOrigin: ${origin}\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"utc`)
          await new Promise((resolve) => setTimeout(resolve, 20))
          socket.resetAndDestroy()
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
        assert.equal((await request(port, '/api/me')).status, 200)
      }
    } finally {
      process.off('uncaughtException', note)
      plain.closeAllConnections()
      plain.close()
    }
    assert.deepEqual(loose, [])
  })

  it('gives up on an answer that takes too long, and survives the late one', async () => {
    const { env, store, brand, user, appOptions } = await withLinkedRunner()
    const hold = holdRuns(brand)
    const site = await start({ env, store, appOptions, times: { answerMs: 60 } })
    const slow = await site.request('/api/cron/sync', { headers: { authorization: 'Bearer wrong' } })
    assert.equal(slow.status, 401)
    const { sessionCookie } = await import('../../server/lib/session.js')
    const cookie = sessionCookie(user.id, { secret: env.SESSION_SECRET, secure: false, nowMs: Date.now() }).split(';')[0]
    const answer = await site.request('/api/sync', { method: 'POST', headers: { cookie, origin: ORIGIN } })
    assert.equal(answer.status, 503)
    assert.equal(JSON.parse(answer.text).error.code, 'too_slow')
    hold.release()
    assert.equal(await site.site.stop(), true)
    assert.equal((await store.listRuns(user.id)).length, 1)
    assert.deepEqual(site.logs, [])
  })

  it('waits for the nightly job when a clock of the host asks for it, longer than for any other request', async () => {
    const { env, store, brand, user, appOptions } = await withLinkedRunner({ env: { CRON_SECRET: 'c'.repeat(32) } })
    await store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: CONSENT_VERSION, at: new Date().toISOString() })
    const hold = holdRuns(brand)
    const site = await start({ env, store, appOptions, times: { answerMs: 60, idleMs: 60 } })
    setTimeout(hold.release, 400)
    const night = await site.request('/api/cron/sync', { headers: { authorization: `Bearer ${env.CRON_SECRET}` } })
    assert.ok(hold.started())
    assert.deepEqual([night.status, JSON.parse(night.text).synced], [200, 1])
    assert.equal((await store.listRuns(user.id)).length, 1)
  })

  it('drops a visitor who sends the request too slowly', async () => {
    const site = await start({ times: { headersMs: 100, requestMs: 200 } })
    const socket = net.connect(site.port, '127.0.0.1')
    socket.on('error', () => {})
    socket.write('GET / HTTP/1.1\r\nHost: x\r\n')
    let text = ''
    socket.on('data', (chunk) => {
      text += chunk
    })
    await once(socket, 'close')
    assert.match(text, /^HTTP\/1\.1 408/)
  })
})

describe('health check', () => {
  it('says only whether the server is up', async () => {
    const site = await startSample()
    const answer = await site.request('/health')
    assert.equal(answer.status, 200)
    assert.equal(answer.text, '{"ok":true}')
    assert.equal(answer.headers['cache-control'], 'no-store')
  })
})

describe('address of the visitor', () => {
  const from = (setting, headers, remoteAddress = '::ffff:10.0.0.9') => createAddressReader(setting)({ headers, socket: { remoteAddress } })

  it('ignores headers unless a proxy is set', () => {
    const forged = { 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2', 'fly-client-ip': '3.3.3.3' }
    for (const setting of [undefined, '', '0', 'false']) assert.equal(from(setting, forged), '10.0.0.9')
  })

  it('counts proxies from the end, where a visitor cannot write', () => {
    assert.equal(from('1', { 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }), '203.0.113.7')
    assert.equal(from('2', { 'x-forwarded-for': '1.1.1.1,203.0.113.7,198.51.100.1' }), '203.0.113.7')
    assert.equal(from('1', { 'x-forwarded-for': '2001:db8::1' }), '2001:db8::1')
  })

  it('falls back to the connection when the header is missing, short or not an address', () => {
    assert.equal(from('1', {}), '10.0.0.9')
    assert.equal(from('2', { 'x-forwarded-for': '1.1.1.1' }), '10.0.0.9')
    assert.equal(from('1', { 'x-forwarded-for': 'nonsense' }), '10.0.0.9')
    assert.equal(from('fly-client-ip', { 'fly-client-ip': '1.1.1.1, 2.2.2.2' }), '10.0.0.9')
    assert.equal(from('fly-client-ip', { 'fly-client-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' }), '203.0.113.7')
  })

  it('refuses a setting it does not understand', () => {
    for (const setting of ['true', 'all', '10', '-1', '10.0.0.0/8']) assert.throws(() => createAddressReader(setting), /TRUST_PROXY/)
  })

  // Ten sample runners an hour for each address.
  const openMany = async (site, headersOf) => {
    const statuses = []
    for (let i = 0; i < 11; i += 1) statuses.push((await openSampleRunner(site, headersOf(i))).status)
    return statuses
  }

  it('cannot be forged past the limits without a proxy', async () => {
    const site = await start()
    const statuses = await openMany(site, (i) => ({ 'x-forwarded-for': `1.1.1.${i}`, 'x-real-ip': `2.2.2.${i}`, 'fly-client-ip': `3.3.3.${i}` }))
    assert.deepEqual(statuses, [...Array(10).fill(201), 429])
    assert.equal(site.logs.filter((line) => /TRUST_PROXY/.test(line)).length, 1)
  })

  it('cannot be forged behind a proxy, and keeps visitors apart', async () => {
    const site = await start({ env: { TRUST_PROXY: '1' } })
    const statuses = await openMany(site, (i) => ({ 'x-forwarded-for': `1.1.1.${i}, 203.0.113.7`, 'x-real-ip': `2.2.2.${i}` }))
    assert.deepEqual(statuses, [...Array(10).fill(201), 429])
    assert.equal((await openSampleRunner(site, { 'x-forwarded-for': '203.0.113.8' })).status, 201)
    assert.deepEqual(site.logs, [])
  })
})

describe('stopping', () => {
  const syncing = async (times) => {
    const { env, store, brand, user, appOptions } = await withLinkedRunner()
    const hold = holdRuns(brand)
    const site = await start({ env, store, appOptions, times })
    const { sessionCookie } = await import('../../server/lib/session.js')
    const cookie = sessionCookie(user.id, { secret: env.SESSION_SECRET, secure: false, nowMs: Date.now() }).split(';')[0]
    return { ...site, hold, user, headers: { cookie, origin: ORIGIN } }
  }

  it('lets a running sync finish and answers it, but takes nobody new', async () => {
    const { site, port, hold, headers, store, user } = await syncing()
    const agent = new http.Agent({ keepAlive: true })
    await request(port, '/health', { agent }) // Leaves an idle connection open, which must not hold up the end.
    const sync = request(port, '/api/sync', { method: 'POST', headers, agent: new http.Agent({ keepAlive: true }) })
    await until(hold.started)
    let ended = false
    const stopping = site.stop().then((clean) => {
      ended = true
      return clean
    })
    await assert.rejects(request(port, '/health'), { code: 'ECONNREFUSED' })
    assert.equal(ended, false)
    hold.release()
    const answer = await sync
    assert.equal(answer.status, 200)
    assert.equal(answer.headers.connection, 'close')
    assert.equal(JSON.parse(answer.text).results[0].added, 1)
    assert.equal(await stopping, true)
    assert.equal((await store.listRuns(user.id)).length, 1)
    agent.destroy()
  })

  it('finishes a sync whose visitor has left', async () => {
    const { site, port, hold, headers, store, user } = await syncing()
    const req = http.request({ host: '127.0.0.1', port, path: '/api/sync', method: 'POST', headers })
    req.on('error', () => {})
    req.end()
    await until(hold.started)
    req.destroy()
    const stopping = site.stop()
    hold.release()
    assert.equal(await stopping, true)
    assert.equal((await store.listRuns(user.id)).length, 1)
  })

  it('stops waiting in the end, and says so', async () => {
    const { site, port, hold, headers } = await syncing({ shutdownMs: 100 })
    const sync = request(port, '/api/sync', { method: 'POST', headers }).catch((error) => error.code)
    await until(hold.started)
    assert.equal(await site.stop(), false)
    assert.equal(await sync, 'ECONNRESET')
    hold.release()
  })
})

describe('nightly sync', () => {
  const NIGHT = Date.parse('2026-12-31T01:30:00.000Z')

  it('is off unless it is asked for', () => {
    for (const setting of [undefined, '', 'false', 'FALSE', '0', 'off']) assert.equal(readNightly(setting), null)
    for (const setting of ['true', 'TRUE', '1', 'on']) assert.deepEqual(readNightly(setting), { hour: 1, minute: 30 })
    assert.deepEqual(readNightly('22:05'), { hour: 22, minute: 5 })
    for (const setting of ['nightly', '24:00', '1:30', '0 1 * * *']) assert.throws(() => readNightly(setting), /NIGHTLY_SYNC/)
  })

  it('uses the same hour as the Vercel cron', () => {
    const [{ schedule }] = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8')).crons
    const { hour, minute } = readNightly('true')
    assert.equal(schedule, `${minute} ${hour} * * *`)
  })

  it('finds the next night, never the same one twice', () => {
    const at = { hour: 1, minute: 30 }
    assert.equal(nextNight(at, NIGHT - 1), NIGHT)
    assert.equal(nextNight(at, NIGHT), NIGHT + 86_400_000)
    assert.equal(nextNight(at, NIGHT + 60_000), NIGHT + 86_400_000)
  })

  const startNightly = async (setting = 'true') => {
    const runner = await withLinkedRunner({ env: { NIGHTLY_SYNC: setting } })
    return { ...runner, copy: (options) => start({ env: runner.env, store: runner.store, appOptions: runner.appOptions, ...options }) }
  }

  it('starts by itself each night, and only when switched on', async (t) => {
    const on = await startNightly()
    const off = await startNightly('')
    const site = await on.copy({ listen: false })
    const quiet = await off.copy({ listen: false })
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NIGHT - 60_000 })
    await site.site.listen({ host: '127.0.0.1' })
    await quiet.site.listen({ host: '127.0.0.1' })
    t.mock.timers.tick(59_000)
    assert.equal(on.brand.named('fetchRuns').length, 0)
    t.mock.timers.tick(1000)
    t.mock.timers.reset()
    await until(() => site.logs.length)
    assert.match(site.logs[0], /^Nightly sync: 1 synced, 0 failed, 0 skipped/)
    assert.equal(on.brand.named('fetchRuns').length, 1)
    assert.equal((await on.store.listRuns(on.user.id)).length, 1)
    assert.equal(off.brand.named('fetchRuns').length, 0)
  })

  it('does the work once when two copies start together', async () => {
    const { brand, copy, store, user } = await startNightly()
    const [first, second] = await Promise.all([copy({ listen: false }), copy({ listen: false })])
    const totals = await Promise.all([first.site.runNightly(), second.site.runNightly()])
    assert.equal(totals[0].synced + totals[1].synced, 1)
    // The second start does nothing at all, and says so.
    assert.deepEqual(totals.filter(({ alreadyRunning }) => alreadyRunning).map(({ synced, skipped }) => [synced, skipped]), [[0, 0]])
    assert.equal([...first.logs, ...second.logs].filter((line) => /another one is still running/.test(JSON.stringify(line))).length, 1)
    assert.equal(brand.named('fetchRuns').length, 1)
    assert.equal((await store.listRuns(user.id)).length, 1)
  })

  it('needs no shared secret, and leaves the address closed without one', async () => {
    const { copy } = await startNightly()
    const site = await copy()
    for (const authorization of ['', 'Bearer ', 'Bearer undefined']) {
      assert.equal((await site.request('/api/cron/sync', { headers: { authorization } })).status, 401)
    }
  })

  it('logs a code, never the message, when it fails', async () => {
    const { copy, store } = await startNightly()
    store.listActiveConnections = async () => {
      throw Object.assign(new Error(PRIVATE), { code: 'db_down' })
    }
    const site = await copy({ listen: false })
    assert.equal(await site.site.runNightly(), null)
    assert.ok(site.logs.length)
    assert.ok(!JSON.stringify(site.logs).includes(PRIVATE))
  })

  it('does nothing with STORE=sample', async () => {
    const site = await startSample({ listen: false })
    const totals = await site.site.runNightly()
    assert.equal(totals, null) // Off, so there is no secret and the call is refused.
    const on = await start({ env: { NODE_ENV: 'production', STORE: 'sample', NIGHTLY_SYNC: 'true' }, store: createSampleStore(), listen: false })
    assert.equal((await on.site.runNightly()).synced, 0)
  })
})

describe('the name of the host', () => {
  it('is in the download as it was given, and never Vercel by mistake', async () => {
    for (const [env, name] of [[{ HOSTED_BY: 'Google Cloud' }, 'Google Cloud'], [{}, 'Our hosting company']]) {
      const site = await start({ env })
      const { cookie } = await openSampleRunner(site)
      const { receivers } = JSON.parse((await site.request('/api/export', { headers: { cookie } })).text)
      assert.deepEqual(receivers.map((item) => item.company).slice(0, 1), [name])
      assert.ok(!receivers.some((item) => item.company === 'Vercel'))
    }
  })
})

describe('refusing to start', () => {
  const production = { NODE_ENV: 'production', STORE: 'sample', ...secrets() }
  const attempt = (env, dir = distDir) => createSite({ env, distDir: dir, appOptions: { store: createSampleStore() } })

  it('names what is wrong and never a value', async () => {
    await assert.rejects(attempt({ ...production, SESSION_SECRET: 'short-value' }), (error) => {
      assert.match(error.message, /SESSION_SECRET/)
      assert.ok(!error.message.includes('short-value'))
      return true
    })
    await assert.rejects(attempt({ ...production, STORE: 'memory' }), /STORE/)
    await assert.rejects(attempt({ ...production, APP_BASE_URL: 'http://stride.example' }), /APP_BASE_URL/)
    await assert.rejects(attempt({ ...production, STORE: 'supabase' }), /SUPABASE_URL.*CRON_SECRET/s)
    await assert.rejects(attempt({ ...production, TRUST_PROXY: 'true' }), /TRUST_PROXY/)
    // This server says VERCEL to its own code. That must not count as the name of the host.
    await assert.rejects(attempt({ ...production, STORE: 'neon' }), /HOSTED_BY is missing/)
    await assert.rejects(attempt({ ...production, STORE: 'neon', HOSTED_BY: 'Google Cloud' }), (error) => !error.message.includes('HOSTED_BY'))
    await assert.rejects(attempt(production, path.join(temp, 'nothing')), /npm run build/)
  })
})

describe('Dockerfile', () => {
  const dockerfile = fs.readFileSync(path.join(repo, 'Dockerfile'), 'utf8')
  const ignore = fs.readFileSync(path.join(repo, '.dockerignore'), 'utf8').split('\n').filter((line) => line && !line.startsWith('#'))
  /** What the build may see. Everything is left out first, then a few names are let back in. */
  const allowed = ignore.filter((line) => line.startsWith('!')).map((line) => line.slice(1))
  const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((match) => match[1].split(' '))

  it('leaves everything out of the build except what it needs', () => {
    assert.equal(ignore[0], '*')
    assert.deepEqual([...new Set(copied)].sort(), [...allowed].sort())
    for (const name of allowed) assert.ok(fs.existsSync(path.join(repo, name)), name)
    for (const name of ['.env', '.git', 'legacy', 'tests', 'node_modules', 'docs']) assert.ok(!allowed.includes(name), name)
    assert.ok(ignore.indexOf('**/.*') > ignore.lastIndexOf(`!${allowed.at(-1)}`), 'hidden files are left out last')
  })

  it('runs without extra rights and checks its own health', () => {
    const last = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    assert.match(last, /^USER node$/m)
    assert.match(last, /^HEALTHCHECK/m)
    assert.match(last, /\/health/)
    assert.match(dockerfile, /npm ci --omit=dev/)
  })

  it('starts from only the files in the image, and stops cleanly when asked', { timeout: 30_000 }, async () => {
    // The same folder the image gets, without Docker. The packages are the ones already installed here.
    const image = path.join(temp, 'image')
    fs.mkdirSync(image)
    const last = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    const names = [...last.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((match) => match[1].split(' '))
    for (const name of names) {
      fs.cpSync(path.join(repo, name), path.join(image, name), { recursive: true, filter: (from) => !from.endsWith('dev-server.js') })
    }
    fs.cpSync(distDir, path.join(image, 'dist'), { recursive: true })
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(image, 'node_modules'))
    const child = spawn(process.execPath, ['server/serve.js'], {
      cwd: image,
      env: { PATH: process.env.PATH, STORE: 'sample', PORT: '0', HOST: '127.0.0.1', NIGHTLY_SYNC: 'true', ...secrets() },
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk })
    const exited = once(child, 'exit')
    try {
      await until(() => /port \d+/.test(output) || child.exitCode !== null)
      const port = Number(/port (\d+)/.exec(output)?.[1])
      assert.ok(port, output)
      assert.equal((await request(port, '/health')).text, '{"ok":true}')
      const site = { request: (url, options) => request(port, url, options) }
      const { cookie } = await openSampleRunner(site)
      assert.equal((await site.request('/api/today', { headers: { cookie } })).status, 200)
    } finally {
      child.kill('SIGTERM')
    }
    assert.deepEqual(await exited, [0, null])
    assert.match(output, /Stopped\.\n$/)
  })
})

describe('packages', () => {
  it('uses at run time only packages that a production install has', () => {
    const { dependencies } = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'))
    const seen = new Set()
    const visit = (file) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/(?:^(?:import|export) (?:.* from )?|^\} from |\bimport\()'([^']+)'/gm)) {
        if (name.startsWith('.')) visit(path.resolve(path.dirname(file), name))
        else if (!name.startsWith('node:')) {
          const base = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/')
          assert.ok(dependencies[base], `${path.relative(repo, file)} needs ${base}`)
        }
      }
    }
    visit(path.join(repo, 'server/serve.js'))
    assert.ok(seen.size > 20)
  })
})
