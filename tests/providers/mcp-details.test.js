import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createHttp } from '../../server/providers/http.js'
import { createMcpClient, isCorosUrl, parseWithBigIds } from '../../server/providers/mcp.js'
import { fakeFetch, instantSleep, json } from './helpers.js'

const URL_US = 'https://mcpus.coros.com/mcp'
const text = (words, extra = {}) => ({ content: [{ type: 'text', text: words }], ...extra })
/** A client whose tool calls are answered by `tool(message, call)`. `on(message, call)` can answer anything first. */
function connect({ tool = () => text('ok'), on, token = 'access-secret', url = URL_US, session = 'session-1' } = {}) {
  const fake = fakeFetch((call) => {
    const message = call.json()
    const special = on?.(message, call)
    if (special) return special
    if (message.method === 'initialize') return json({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }, 200, session ? { 'Mcp-Session-Id': session } : {})
    if (message.id === undefined) return new Response(null, { status: 202 })
    const result = tool(message, call)
    return result instanceof Response ? result : json({ jsonrpc: '2.0', id: message.id, result })
  })
  const client = createMcpClient({ http: createHttp({ fetchImpl: fake.fetchImpl, sleep: instantSleep }), url, accessToken: token })
  const methods = () => fake.calls.map((call) => call.json().method)
  return { client, calls: fake.calls, methods }
}
const ask = (setup) => connect(setup).client.callTool('querySportRecords', { limit: 1 })

describe('conversation with COROS', () => {
  test('it introduces itself once, and then uses the version and session it was given', async () => {
    const { client, calls, methods } = connect()
    await client.callTool('querySportRecords', { limit: 1 })
    await client.callTool('querySleepOverview')
    assert.deepEqual(methods(), ['initialize', 'notifications/initialized', 'tools/call', 'tools/call'])
    const [hello, ready, first, second] = calls
    assert.deepEqual([hello.headers.get('mcp-protocol-version'), hello.headers.get('mcp-session-id')], [null, null])
    assert.deepEqual(hello.json().params, { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stride-circle', version: '2.0.0' } })
    assert.equal(hello.json().jsonrpc, '2.0')
    assert.equal(hello.headers.get('content-type'), 'application/json')
    assert.equal(hello.headers.get('accept'), 'application/json, text/event-stream')
    for (const call of [ready, first, second]) assert.deepEqual([call.headers.get('mcp-protocol-version'), call.headers.get('mcp-session-id'), call.auth, call.method], ['2025-06-18', 'session-1', 'Bearer access-secret', 'POST'])
    assert.equal('id' in ready.json(), false)
    assert.deepEqual([first.json().params, second.json().params], [{ name: 'querySportRecords', arguments: { limit: 1 } }, { name: 'querySleepOverview', arguments: {} }])
    assert.equal(new Set([hello, first, second].map((call) => call.json().id)).size, 3)
  })

  test('without a token none is sent', async () => {
    const { client, calls } = connect({ token: null })
    await client.open()
    assert.equal(calls[0].auth, null)
  })

  test('the courtesy message may get lost, but not go astray', async () => {
    const lose = (answer) => connect({ on: (message) => (message.method === 'notifications/initialized' ? answer() : null) })
    const lost = lose(() => new Response('', { status: 500 }))
    assert.deepEqual(await lost.client.callTool('querySportRecords'), text('ok'))
    assert.equal(lost.calls.length, 3, 'it is not repeated')
    const broken = lose(() => { throw new Error('down') })
    assert.deepEqual(await broken.client.callTool('querySportRecords'), text('ok'))
    const astray = lose(() => new Response(null, { status: 307, headers: { Location: 'https://evil.example/mcp' } }))
    await assert.rejects(astray.client.callTool('querySportRecords'), { code: 'denied' })
  })

  test('a refused introduction ends it with the right reason', async () => {
    for (const [status, code] of [[401, 'reconnect'], [403, 'denied'], [500, 'temporary']]) {
      const { client, methods } = connect({ on: (message) => (message.method === 'initialize' ? new Response('', { status }) : null) })
      await assert.rejects(client.callTool('querySportRecords'), { code })
      assert.ok(!methods().includes('tools/call'))
    }
  })

  test('a forgotten session is renewed once, a missing address is not', async () => {
    const gone = connect({ tool: () => new Response('', { status: 404 }) })
    await assert.rejects(gone.client.callTool('querySportRecords'), { code: 'temporary' })
    assert.deepEqual(gone.methods().filter((name) => name !== 'notifications/initialized'), ['initialize', 'tools/call', 'initialize', 'tools/call'])
    assert.deepEqual(gone.calls.map((call) => call.headers.get('mcp-session-id')), [null, 'session-1', 'session-1', null, 'session-1', 'session-1'])
    const none = connect({ session: null, tool: () => new Response('', { status: 404 }) })
    await assert.rejects(none.client.callTool('querySportRecords'), { code: 'temporary' })
    assert.equal(none.methods().filter((name) => name === 'initialize').length, 1)
  })
})

describe('redirects', () => {
  const hops = (count, status = 307) => {
    let left = count
    return connect({ on: () => (left > 0 ? new Response(null, { status, headers: { Location: `https://r${left--}.coros.com/mcp` } }) : null) })
  }
  test('up to three are followed with the same message, and remembered', async () => {
    const { client, calls } = hops(3)
    await client.callTool('querySportRecords')
    assert.equal(client.url, 'https://r1.coros.com/mcp')
    assert.deepEqual(calls.slice(0, 4).map((call) => [call.host, call.json().method]), ['mcpus', 'r3', 'r2', 'r1'].map((host) => [`${host}.coros.com`, 'initialize']))
    assert.ok(calls.slice(4).every((call) => call.host === 'r1.coros.com'))
    await assert.rejects(hops(4).client.callTool('querySportRecords'), { code: 'temporary', message: /too many times/ })
  })
  test('a session belongs to the server that gave it', async () => {
    let moved = false
    const { client, calls } = connect({ on: (message) => {
      if (message.method !== 'tools/call' || moved) return null
      moved = true
      return new Response(null, { status: 308, headers: { Location: 'https://mcpeu.coros.com/mcp' } })
    } })
    await client.callTool('querySportRecords')
    const last = calls.at(-1)
    assert.deepEqual([last.host, last.headers.get('mcp-session-id'), last.auth], ['mcpeu.coros.com', null, 'Bearer access-secret'])
  })
  test('other kinds of redirect, and ones without an address, are not followed', async () => {
    for (const status of [301, 302, 303]) await assert.rejects(hops(1, status).client.callTool('querySportRecords'), { code: 'temporary' })
    await assert.rejects(ask({ on: () => new Response(null, { status: 307 }) }), { code: 'denied' })
  })
  test('only coros.com over plain https is COROS', () => {
    for (const good of ['https://coros.com/x', 'https://mcp.coros.com/mcp', 'https://a.b.coros.com']) assert.equal(isCorosUrl(good), true, good)
    for (const bad of ['http://mcp.coros.com', 'https://mcp.coros.com:444', 'https://u@mcp.coros.com', 'https://:p@mcp.coros.com', 'https://xcoros.com', 'https://coros.com.evil.org', 'x', undefined]) assert.equal(isCorosUrl(bad), false, String(bad))
    assert.throws(() => connect({ url: 'https://evil.example/mcp' }), { code: 'denied' })
  })
})

describe('answers', () => {
  const stream = (...parts) => new Response(new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(typeof part === 'number' ? Uint8Array.of(part) : new TextEncoder().encode(part))
      controller.close()
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  const answer = (id, words) => ({ jsonrpc: '2.0', id, result: text(words) })

  test('only the answer to our own question counts', async () => {
    const given = (body) => ask({ tool: ({ id }) => json(body(id)) })
    assert.deepEqual(await given((id) => [answer(id + 1, 'other'), { id }, null, answer(id, 'mine')]), text('mine'))
    assert.deepEqual(await given((id) => answer(String(id), 'mine')), text('mine'))
    for (const body of [(id) => answer(id + 1, 'other'), (id) => ({ id }), () => 'text']) await assert.rejects(given(body), { code: 'temporary', refusedByTool: false })
    await assert.rejects(ask({ tool: () => new Response('<html>') }), { code: 'temporary', refusedByTool: false })
    assert.deepEqual(await given((id) => ({ id, result: null })), {})
  })

  test('an event stream may cut a message anywhere', async () => {
    const event = (id) => `event: message\r\ndata: ${JSON.stringify(answer(id, 'über'))}`
    for (const end of ['\r\n\r\n', '\n\n', '']) {
      assert.deepEqual(await ask({ tool: ({ id }) => stream(...Buffer.from(`${event(id)}${end}`)) }), text('über'), JSON.stringify(end))
    }
    assert.deepEqual(await ask({ tool: ({ id }) => stream(`: hi\n\ndata: ${JSON.stringify(answer(99, 'other'))}\n\ndata: {"id":${id},\ndata:"result":{}}\n\n`) }), {})
    await assert.rejects(ask({ tool: () => stream(': nothing\n\n') }), { code: 'temporary' })
  })

  test('it hangs up after the answer, or when the stream grows too large', async () => {
    const KB = 1024
    let hungUp = 0
    let sent = 0
    const filler = new TextEncoder().encode(`: ${'waiting '.repeat(127)}\n\n`)
    const endless = (first) => new Response(new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode(first)),
      pull: (controller) => {
        sent += filler.length
        controller.enqueue(filler)
      },
      cancel: () => { hungUp += 1 },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
    // Stands in for the request helper, and notes the size limit each message was sent with.
    const limits = []
    const client = (first) => createMcpClient({
      url: URL_US,
      http: { request: async (url, { readBody, maxBytes, body }) => {
        const message = JSON.parse(body)
        limits.push([message.params?.name ?? message.method, maxBytes / KB])
        return { status: 200, headers: new Headers(), body: await readBody(endless(first(message.id))) }
      } },
    })
    const answered = client((id) => `data: ${JSON.stringify(answer(id, 'x'))}\n\n`)
    assert.deepEqual((await answered.open()).body.result, text('x'))
    assert.equal(hungUp, 2, 'the answer and the reply to the courtesy message')
    for (const name of ['querySportRecords', 'querySleepOverview', 'queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles']) await answered.callTool(name)
    assert.equal(hungUp, 6)
    // A list or a night of sleep is a few kilobytes of text. Only a file may come back large.
    assert.deepEqual(limits, [
      ['initialize', 512], ['notifications/initialized', 512], ['querySportRecords', 512], ['querySleepOverview', 512],
      ['queryActivityFitFileDownloadUrls', 40 * KB], ['downloadActivityFitFiles', 40 * KB],
    ])
    sent = 0
    await assert.rejects(client(() => ': hi\n\n').open(), { code: 'temporary', message: /too large/ })
    assert.equal(hungUp, 7)
    assert.ok(sent > 512 * KB - filler.length && sent <= 512 * KB + 3 * filler.length, `gave up after ${sent} bytes`)
  })

  test('questions are asked again when COROS was busy', async () => {
    for (const method of ['initialize', 'tools/call']) {
      let busy = true
      const { client, methods } = connect({ on: (message) => {
        if (message.method !== method || !busy) return null
        busy = false
        return new Response('', { status: 503 })
      } })
      assert.deepEqual(await client.callTool('querySportRecords'), text('ok'))
      assert.equal(methods().filter((name) => name === method).length, 2)
    }
  })

  test('a refusal is told apart from a limit', async () => {
    const refuse = (words) => ask({ tool: () => text(words, { isError: true }) })
    const fail = (message) => ask({ tool: ({ id }) => json({ id, error: { code: -1, message } }) })
    for (const words of ['Quota used', 'No allowance left', 'Too many requests', 'rate-limit', 'ratelimited', 'The limit of 50 was reached', 'Limit exceeded', 'daily limit', 'Download limit', 'file limit', 'You exceeded your limit']) {
      await assert.rejects(refuse(words), { code: 'rate_limited' }, words)
      await assert.rejects(fail(words), { code: 'rate_limited' }, words)
    }
    for (const words of ['No file for this activity', 'limit must be a number', '']) {
      await assert.rejects(refuse(words), { code: 'temporary', refusedByTool: true }, words)
      await assert.rejects(fail(words), { code: 'temporary', refusedByTool: true }, words)
    }
  })

  test('long ids survive', () => {
    assert.deepEqual(parseWithBigIds('{"labelId": 472000000000000123, "activity_id":123456789012345, "label_id": 12345678901234, "other": 5}'),
      { labelId: '472000000000000123', activity_id: '123456789012345', label_id: 12345678901234, other: 5 })
  })
})
