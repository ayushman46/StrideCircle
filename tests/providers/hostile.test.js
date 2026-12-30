// Replies and links that try to hurt the server.
import assert from 'node:assert/strict'
import http from 'node:http'
import { performance } from 'node:perf_hooks'
import { test } from 'node:test'
import { readActivities, readInlineFile, readLinks, readSleep } from '../../server/providers/coros-parse.js'
import { createHttp } from '../../server/providers/http.js'
import { createProviders } from '../../server/providers/index.js'
import { createMcpClient } from '../../server/providers/mcp.js'
import { createPublicFetch, isPublicAddress } from '../../server/providers/public-fetch.js'
import { isPublicHttpsUrl } from '../../server/providers/util.js'
import { NOW, NOW_ISO, SINCE_ISO, fakeFetch, instantSleep, json, makeFit } from './helpers.js'

const text = (value) => ({ content: [{ type: 'text', text: value }] })

const HOSTILE = {
  'blank lines': '\n',
  'blank lines with a space': '\n ',
  'windows blank lines': '\r\n',
  'hash lines': '# \n',
  hashes: '#',
  digits: '1',
  'numbers and spaces': '1 ',
  fences: '```',
  'an open fence and spaces': '``` ',
  'labels without an id': 'label id ',
  'sleep labels without a colon': 'main sleep ',
  'sleep labels with a colon': 'main sleep: ',
  'daily sleep': 'daily sleep\n',
  stars: '* ',
  'table edges': '|',
  'link endings': ')',
  'link starts': 'https://',
  braces: '{',
  brackets: '[',
}
const BEFORE = ['', '1', '2026-12-20 ', '2026-12-20\nsleep: ', '2026-12-20\nmain sleep:', 'https://a.example/', '3 records\n1. Run ', 'sport ', '```json']

test('reading a long hostile reply takes time that grows with its length, not with its square', () => {
  const size = 60_000
  for (const [name, piece] of Object.entries(HOSTILE)) {
    for (const before of BEFORE) {
      const reply = text(`${before}${piece.repeat(Math.ceil(size / piece.length))}x`)
      const started = performance.now()
      for (const read of [readActivities, readSleep, readLinks, readInlineFile]) read(reply)
      const took = performance.now() - started
      // Linear work takes some tens of milliseconds here. The old patterns needed many seconds.
      assert.ok(took < 1500, `${name} after ${JSON.stringify(before)} took ${Math.round(took)} ms`)
    }
  }
})

test('the documented sleep layouts are still read', () => {
  const night = (body) => readSleep(text(`Sleep Overview\n\n2026-12-20\n${body}`))
  for (const body of ['Main sleep: 7h 5m', '- **Main sleep:** 7 h 5 min', 'Main sleep:\n7:05', 'Main sleep window: 22:00 - 05:30\nMain sleep: 7h5m',
    'Daily sleep duration: 7h 05m', 'Sleep: 425 min', 'Sleep duration: **7 hours 5 minutes**']) {
    assert.deepEqual(night(body), [{ date: '2026-12-20', minutes: 425 }], body)
  }
})

const mcpReply = (id, value) => json({ jsonrpc: '2.0', id, result: value })
const mcp = (answer) => fakeFetch((call) => {
  const message = call.json()
  if (message.method === 'initialize') return mcpReply(message.id, { protocolVersion: 'x' })
  if (message.method !== 'tools/call') return new Response(null, { status: 202 })
  return answer(message)
})

test('a very long list or sleep reply is refused, a file reply may be larger', async () => {
  const { fetchImpl } = mcp((message) => mcpReply(message.id, text('x'.repeat(1_200_000))))
  const client = createMcpClient({ http: createHttp({ fetchImpl, sleep: instantSleep }), url: 'https://mcp.coros.com/mcp', accessToken: 't' })
  await assert.rejects(client.callTool('querySportRecords', {}), { code: 'temporary' })
  await assert.rejects(client.callTool('querySleepOverview', {}), { code: 'temporary' })
  assert.equal((await client.callTool('downloadActivityFitFiles', {})).content[0].text.length, 1_200_000)
})

test('an event stream with one very long line is read in one pass', async () => {
  const value = 'y'.repeat(6_000_000)
  const { fetchImpl } = mcp((message) => {
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: text(value) })}\r\n\r\n`)
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 2048) controller.enqueue(bytes.subarray(i, i + 2048))
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  })
  const client = createMcpClient({ http: createHttp({ fetchImpl, sleep: instantSleep }), url: 'https://mcp.coros.com/mcp', accessToken: 't' })
  const started = performance.now()
  assert.equal((await client.callTool('downloadActivityFitFiles', {})).content[0].text.length, value.length)
  assert.ok(performance.now() - started < 4000)
})

test('only ordinary internet addresses count as public', () => {
  for (const bad of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '192.0.2.1',
    '198.18.0.1', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2001:db8::1', '2001::1', '', 'example.org', undefined,
  ]) assert.equal(isPublicAddress(bad), false, String(bad))
  for (const good of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '169.253.1.1', '2606:4700::1111', '2a00:1450:4001::200e']) {
    assert.equal(isPublicAddress(good), true, good)
  }
  assert.equal(isPublicHttpsUrl('https://metadata.google.internal../'), false)
  assert.equal(isPublicHttpsUrl(`https://files.example.org.invalid.com/${'a'.repeat(9000)}`), false)
})

/** A local server that counts what reaches it. */
async function listen(t, handler) {
  const server = http.createServer(handler)
  let connections = 0
  server.on('connection', () => { connections += 1 })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return { port: server.address().port, connections: () => connections }
}

test('a public looking name that leads to a private address is never connected to', async (t) => {
  const server = await listen(t, (request, response) => response.end('secret'))
  const url = `http://files.attacker.dev:${server.port}/a.fit`
  const answers = {
    loopback: [{ address: '127.0.0.1', family: 4 }],
    'loopback among public ones': [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }],
    'mapped loopback': [{ address: '::ffff:127.0.0.1', family: 6 }],
    nothing: [],
  }
  for (const [name, found] of Object.entries(answers)) {
    const get = createPublicFetch({ transport: http, lookup: (host, options, done) => process.nextTick(done, null, found) })
    await assert.rejects(get(url), { code: 'ERR_NOT_PUBLIC' }, name)
  }
  await assert.rejects(createPublicFetch({ transport: http })(`http://127.0.0.1:${server.port}/`), { code: 'ERR_NOT_PUBLIC' })
  await assert.rejects(createPublicFetch({ transport: http })(`http://[::1]:${server.port}/`), { code: 'ERR_NOT_PUBLIC' })
  assert.equal(server.connections(), 0)
})

test('the address that was checked is the address that is used, whatever the name says next', async (t) => {
  const server = await listen(t, (request, response) => {
    if (request.url === '/moved') return response.writeHead(302, { Location: 'https://elsewhere.example.org/' }).end()
    if (request.url === '/empty') return response.writeHead(204).end()
    return response.writeHead(200, { 'X-Host': request.headers.host }).end('file')
  })
  let lookups = 0
  const checked = []
  const get = createPublicFetch({
    transport: http,
    // The first answer is the harmless one. A second lookup would lead somewhere else.
    lookup: (host, options, done) => process.nextTick(done, null, [{ address: (lookups += 1) === 1 ? '127.0.0.1' : '127.0.0.2', family: 4 }]),
    isAllowed: (address) => (checked.push(address), address === '127.0.0.1'),
  })
  const reply = await get(`http://files.example.org:${server.port}/a.fit`)
  assert.equal(await reply.text(), 'file')
  assert.equal(reply.headers.get('x-host'), `files.example.org:${server.port}`)
  assert.equal(lookups, 1)
  assert.deepEqual(checked, ['127.0.0.1'])
  await assert.rejects(get(`http://files.example.org:${server.port}/a.fit`), { code: 'ERR_NOT_PUBLIC' }, 'every request is checked again')

  const plain = createPublicFetch({ transport: http, isAllowed: () => true, lookup: (host, options, done) => done(null, [{ address: '127.0.0.1', family: 4 }]) })
  const moved = await plain(`http://files.example.org:${server.port}/moved`)
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, 'https://elsewhere.example.org/'], 'redirects are left to the caller, who checks them')
  assert.equal((await plain(`http://files.example.org:${server.port}/empty`)).status, 204)
})

test('a COROS file link goes through the checked connection, and COROS itself does not', async () => {
  const start = '2026-12-28T06:00:00Z'
  const coros = mcp(({ id, params }) => mcpReply(id, text(params.name === 'querySportRecords' && params.arguments.startDate === '20261224'
    ? `1. Running(100) — 2026-12-28\n   labelId: 47200001 | sportType: 100 | startTimestamp: ${Date.parse(start) / 1000}`
    : params.name === 'querySportRecords' ? 'Sport Records (0 records)' : 'https://files.attacker.dev/a.fit')))
  const run = async (publicFetch) => createProviders({ fetchImpl: coros.fetchImpl, publicFetch, env: {}, now: () => NOW, sleep: instantSleep }).getProvider('coros')
    .fetchRuns({ tokens: { accessToken: 't' }, meta: {}, sinceIso: SINCE_ISO, nowIso: NOW_ISO })
  const files = fakeFetch(() => new Response(makeFit({ start })))
  assert.equal((await run(files.fetchImpl)).runs.length, 1)
  assert.deepEqual(files.calls.map((call) => [call.url, call.auth]), [['https://files.attacker.dev/a.fit', null]])

  const loopback = createPublicFetch({ lookup: (host, options, done) => process.nextTick(done, null, [{ address: '127.0.0.1', family: 4 }]) })
  assert.deepEqual((await run(loopback)).runs, [])
})
