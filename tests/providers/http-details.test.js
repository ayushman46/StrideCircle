import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { describe, mock, test } from 'node:test'
import { createHttp, failFor, formBody, isOk, parseJson, readLimited } from '../../server/providers/http.js'
import {
  createPkce, expiresWithin, isPublicHttpsUrl, readTokens, refreshFailure, resolveUrl, timeBudget, toNumber,
} from '../../server/providers/util.js'
import { NOW, fakeFetch } from './helpers.js'

const reply = (status, body = '', headers = {}) => new Response(body, { status, headers })
/** Sends one request and gives back what happened. `answers` are used in order. */
async function send(answers, options) {
  const waits = []
  const fake = fakeFetch(() => {
    const next = answers.shift()
    if (next instanceof Error) throw next
    return next
  })
  const http = createHttp({ fetchImpl: fake.fetchImpl, sleep: async (ms) => waits.push(ms) })
  const result = await http.request('https://example.org/a', options).catch((error) => error)
  return { result, status: result.status, calls: fake.calls, waits }
}

describe('requests', () => {
  test('what is asked for is what is sent, and redirects are left alone', async () => {
    const { result, calls } = await send([reply(302, 'moved', { Location: 'https://other.example/' })], { method: 'POST', headers: { 'X-One': '1' }, body: 'a=1' })
    assert.deepEqual([calls[0].method, calls[0].headers.get('x-one'), calls[0].body, calls[0].redirect], ['POST', '1', 'a=1', 'manual'])
    assert.deepEqual([result.status, result.body.toString(), result.url, result.headers.get('location')], [302, 'moved', 'https://example.org/a', 'https://other.example/'])
    assert.equal(calls.length, 1)
  })

  test('only a request marked as safe to repeat is sent twice, and only when the brand was busy', async () => {
    const count = async (first, options) => (await send([first, reply(200)], options)).calls.length
    for (const status of [429, 500, 503]) {
      assert.equal(await count(reply(status)), 1, `${status} without retry`)
      assert.equal(await count(reply(status), { retry: true }), 2, `${status} with retry`)
    }
    for (const status of [200, 302, 400, 401, 403, 404, 428, 430, 499]) assert.equal(await count(reply(status), { retry: true }), 1, `${status}`)
    assert.deepEqual([await count(new Error('down'), { retry: true }), await count(new Error('down'))], [2, 1])
  })

  test('the second answer is final', async () => {
    assert.equal((await send([reply(500), reply(503)], { retry: true })).status, 503)
    assert.equal((await send([new Error('x'), reply(200)], { retry: true })).status, 200)
    const down = await send([reply(500), new Error('secret detail')], { retry: true })
    assert.deepEqual([down.result.code, down.calls.length], ['temporary', 2])
    assert.doesNotMatch(down.result.message, /secret/)
  })

  test('it waits as long as the brand asks, up to 5 seconds, and never less than half a second', async () => {
    const wait = async (value) => (await send([reply(429, '', value === null ? {} : { 'Retry-After': value }), reply(200)], { retry: true })).waits
    assert.deepEqual([await wait('2'), await wait('5')], [[2000], [5000]])
    for (const value of [null, '0', '-3', 'soon', '0.1']) {
      const [ms, ...more] = await wait(value)
      assert.ok(ms >= 500 && ms <= 1000 && !more.length, `${value}: ${ms}`)
    }
    const long = await send([reply(429, '', { 'Retry-After': '6' }), reply(200)], { retry: true })
    assert.deepEqual([long.status, long.waits, long.calls.length], [429, [], 1])
  })

  test('a reply may be as large as agreed and no larger, whatever it says about itself', async () => {
    const sized = (length, maxBytes, headers) => send([reply(200, 'x'.repeat(length), headers)], { maxBytes })
    assert.equal((await sized(10, 10)).result.body.length, 10)
    assert.equal((await sized(11, 10)).result.code, 'temporary')
    assert.equal((await sized(2, 10, { 'Content-Length': '11' })).result.code, 'temporary')
    assert.equal((await sized(2, 10, { 'Content-Length': '10' })).result.body.length, 2)
    assert.equal((await readLimited(new Response(null), 5)).length, 0)
    const chunks = new ReadableStream({ start: (c) => ['abc', 'def'].forEach((part) => c.enqueue(new TextEncoder().encode(part))) || c.close() })
    assert.equal((await readLimited(new Response(chunks), 6)).toString(), 'abcdef')
  })

  test('a reply that is too large is hung up on', async () => {
    let hungUp = 0
    const endless = (headers) => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(10)), cancel: () => { hungUp += 1 } }), { headers })
    await assert.rejects(readLimited(endless(), 25), { code: 'temporary' })
    await assert.rejects(readLimited(endless({ 'Content-Length': '99' }), 25), { code: 'temporary' })
    assert.equal(hungUp, 2)
  })

  test('a slow brand is given up on after the time limit, and the request is cancelled', async () => {
    let signal
    const http = createHttp({ timeoutMs: 20, fetchImpl: (url, init) => new Promise(() => { signal = init.signal }) })
    await assert.rejects(http.request('https://example.org/'), { name: 'ProviderError', code: 'temporary' })
    assert.equal(signal.aborted, true)
  })
})

describe('reading answers', () => {
  test('each failure has its own meaning', () => {
    const fail = (status, headers = {}) => {
      const { code, retryAfterSec } = failFor({ status, headers: new Headers(headers) }, 'Polar')
      return retryAfterSec === undefined ? [code] : [code, retryAfterSec]
    }
    assert.deepEqual([401, 403, 404, 500].map((status) => fail(status)[0]), ['reconnect', 'denied', 'temporary', 'temporary'])
    assert.deepEqual([fail(429, { 'Retry-After': '30' }), fail(429, { 'Retry-After': 'x' })[0]], [['rate_limited', 30], 'rate_limited'])
    assert.deepEqual([199, 200, 299, 300].map((status) => isOk({ status })), [false, true, true, false])
    assert.throws(() => parseJson({ body: Buffer.from('<html>') }, 'Polar'), { code: 'temporary' })
  })

  test('empty fields are left out of forms, but zero and empty text are sent', () => {
    assert.equal(formBody({ a: null, b: undefined, c: 0, d: '', e: 'x y' }), 'c=0&d=&e=x+y')
  })

  test('numbers are numbers or unknown', () => {
    assert.deepEqual(['5', 0, '', null, undefined, 'x', '1e3', Infinity].map(toNumber), [5, 0, null, null, null, null, 1000, null])
  })
})

describe('tokens', () => {
  test('a sign-in needs an access token, and keeps what the brand did not send again', () => {
    const old = { refreshToken: 'old-refresh', scope: 'old-scope' }
    assert.deepEqual(readTokens({ access_token: 'a', refresh_token: 'r', expires_in: '60', scope: '' }, NOW, 'X', old),
      { accessToken: 'a', refreshToken: 'r', expiresAt: new Date(NOW + 60_000).toISOString(), scope: '' })
    assert.deepEqual(readTokens({ access_token: 'a' }, NOW, 'X', old), { accessToken: 'a', refreshToken: 'old-refresh', expiresAt: null, scope: 'old-scope' })
    assert.deepEqual(readTokens({ access_token: 'a' }, NOW, 'X'), { accessToken: 'a', refreshToken: null, expiresAt: null, scope: null })
    for (const bad of [null, {}, { access_token: '' }, { access_token: 5 }]) assert.throws(() => readTokens(bad, NOW, 'X'), { code: 'temporary' })
  })

  test('a token is renewed from the margin on, and one without an end never', () => {
    const at = (ms) => expiresWithin({ expiresAt: ms === null ? null : new Date(NOW + ms).toISOString() }, NOW, 1000)
    assert.deepEqual([at(1001), at(1000), at(-5), at(null)], [false, true, true, false])
  })

  test('a dead refresh token means connect again, our own wrong keys do not', () => {
    const code = (status, error, options) => refreshFailure({ status, headers: new Headers(), body: Buffer.from(error ? JSON.stringify({ error }) : '?') }, 'X', failFor, options).code
    assert.deepEqual([400, 401, 403, 429, 500].map((status) => code(status)), ['reconnect', 'reconnect', 'denied', 'rate_limited', 'temporary'])
    const own = { ownSecret: true }
    assert.deepEqual([code(401, 'invalid_client', own), code(400, 'unauthorized_client', own), code(400, 'invalid_grant', own), code(401, null, own), code(401, 'invalid_client')],
      ['temporary', 'temporary', 'reconnect', 'reconnect', 'reconnect'])
  })

  test('the proof key is long, new each time and matches its challenge', () => {
    const [one, two] = [createPkce(), createPkce()]
    assert.match(one.verifier, /^[\w-]{64}$/)
    assert.notEqual(one.verifier, two.verifier)
    assert.equal(one.challenge, createHash('sha256').update(one.verifier).digest('base64url'))
  })
})

describe('addresses given by others', () => {
  test('only ordinary public https hosts are opened', () => {
    for (const good of ['https://cdn.example.org/a', 'https://a.b.com:443/x', 'https://localhost.com/', 'https://1.example.org/', 'https://CDN.Example.ORG./x']) assert.equal(isPublicHttpsUrl(good), true, good)
    for (const bad of [
      'nonsense', 'http://a.com', 'ftp://a.com', 'https://user@a.com', 'https://:p@a.com', 'https://a.com:444', 'https://host', 'https://10.1.2.3', 'https://0x7f.1', 'https://[fe80::1]',
      'https://a.localhost', 'https://printer.local', 'https://a.localdomain', 'https://a.internal', 'https://a.intranet', 'https://nas.lan', 'https://a.home', 'https://a.corp', 'https://1.0.0.127.in-addr.arpa',
      'https://a.test', 'https://a.example', 'https://a.invalid', 'https://a.local.', 'https://localhost.',
    ]) assert.equal(isPublicHttpsUrl(bad), false, bad)
  })
  test('a redirect target is read against the page it came from', () => {
    assert.deepEqual([resolveUrl('/b', 'https://a.com/x'), resolveUrl('https://c.com/', 'https://a.com'), resolveUrl('https://', 'https://a.com')], ['https://a.com/b', 'https://c.com/', null])
  })
})

describe('the time a sync has', () => {
  test('new work stops 12 seconds, or two fifths, before the end', () => {
    const lastStart = (total) => {
      let clock = NOW
      const budget = timeBudget(() => clock, total === null ? undefined : NOW + total)
      const spent = (ms) => {
        clock = NOW + ms
        return budget.spent()
      }
      return [18_000, 6_000, 33_000, 0].find((ms) => spent(ms) && (ms === 0 || !spent(ms - 1)))
    }
    assert.deepEqual([lastStart(30_000), lastStart(10_000), lastStart(null), lastStart(-5)], [18_000, 6_000, 33_000, 0])
  })

  test('waiting stops 5 seconds, or a fifth, before the end', async (t) => {
    mock.timers.enable({ apis: ['setTimeout'] })
    t.after(() => mock.timers.reset())
    for (const [total, end] of [[30_000, 25_000], [10_000, 8_000]]) {
      let error = null
      const waiting = timeBudget(() => NOW, NOW + total).guard(new Promise(() => {})).catch((e) => { error = e })
      mock.timers.tick(end - 1)
      await new Promise(setImmediate)
      assert.equal(error, null)
      mock.timers.tick(1)
      await waiting
      assert.deepEqual([error.name, error.code, error.outOfTime], ['ProviderError', 'temporary', true])
    }
  })

  test('finished work is handed on, failures too', async () => {
    const budget = timeBudget(() => NOW)
    assert.equal(await budget.guard(Promise.resolve(7)), 7)
    await assert.rejects(budget.guard(Promise.reject(new Error('own'))), { message: 'own' })
  })
})
