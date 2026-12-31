// Outbound requests under attack, against real local servers. Nothing here leaves this machine.
import assert from 'node:assert/strict'
import http from 'node:http'
import { after, before, describe, it } from 'node:test'
import { createGzip } from 'node:zlib'
import { gunzipIfNeeded, MAX_FILE_BYTES } from '../../server/import/index.js'
import { createHttp, FILE_MEMORY_BYTES, fileMemoryHeld, withFileMemory } from '../../server/providers/http.js'
import { createPublicFetch, isPublicAddress } from '../../server/providers/public-fetch.js'
import { isPublicHttpsUrl } from '../../server/providers/util.js'

const MB = 1024 * 1024

/** A gzip file of `gigabytes` of zeros, built a piece at a time so the test itself stays small. */
const zipBomb = (gigabytes) => new Promise((resolve, reject) => {
  const gzip = createGzip({ level: 9 })
  const chunks = []
  gzip.on('data', (chunk) => chunks.push(chunk)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject)
  const zeros = Buffer.alloc(16 * MB)
  let left = gigabytes * 64
  const write = () => {
    while (left > 0) {
      left -= 1
      if (!gzip.write(zeros)) return void gzip.once('drain', write)
    }
    gzip.end()
  }
  write()
})

const listen = (server, host) => new Promise((resolve) => server.listen(0, host, () => resolve(server.address().port)))

describe('links a brand sends us', () => {
  // `inside` plays a service on the private network. It must never hear from us.
  const inside = { hits: 0, server: http.createServer((req, res) => { inside.hits += 1; res.end('secret') }) }
  // `outside` plays a public host under an attacker's control. It listens on ::1, which these tests alone count as public.
  const outside = { closed: 0, flooded: 0 }
  let bomb
  const names = {
    'files.public.test': [{ address: '::1', family: 6 }],
    'inside.public.test': [{ address: '10.0.0.5', family: 4 }],
    'metadata.public.test': [{ address: '169.254.169.254', family: 4 }],
    'mixed.public.test': [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }],
    'mapped.public.test': [{ address: '::ffff:127.0.0.1', family: 6 }],
  }
  const lookups = []
  const lookup = (host, options, done) => {
    lookups.push(host)
    const found = names[host]
    if (!found) return done(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }))
    return options.all ? done(null, found) : done(null, found[0].address, found[0].family)
  }
  const publicFetch = createPublicFetch({ lookup, transport: http, isAllowed: (address) => address === '::1' || isPublicAddress(address) })
  const client = (timeoutMs = 2000) => createHttp({ publicFetch, timeoutMs, sleep: async () => {} })
  const get = (url, options = {}) => client(options.timeoutMs).request(url, { publicOnly: true, maxBytes: MAX_FILE_BYTES, ...options })
  const refusedBeforeConnecting = async (url) => {
    await assert.rejects(get(url), { code: 'temporary' }, url)
    assert.equal(inside.hits, 0, `${url} reached the private service`)
  }

  before(async () => {
    bomb = await zipBomb(2)
    inside.port = await listen(inside.server, '127.0.0.1')
    outside.server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x')
      res.on('close', () => { outside.closed += 1 })
      if (url.pathname === '/redirect') return res.writeHead(302, { Location: url.searchParams.get('to') }).end()
      if (url.pathname === '/drip') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
        const timer = setInterval(() => res.write('x'), 20)
        return res.on('close', () => clearInterval(timer))
      }
      if (url.pathname === '/flood') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
        const chunk = Buffer.alloc(MB, 1)
        const more = () => {
          while (!res.destroyed) {
            outside.flooded += chunk.length
            if (!res.write(chunk)) return void res.once('drain', more)
          }
        }
        return more()
      }
      if (url.pathname === '/silent') return undefined // headers never come
      if (url.pathname === '/bomb') return res.writeHead(200, { 'Content-Length': bomb.length }).end(bomb)
      if (url.pathname === '/bomb-encoded') return res.writeHead(200, { 'Content-Encoding': 'gzip' }).end(bomb)
      return res.end('ok')
    })
    outside.port = await listen(outside.server, '::1')
  })
  after(() => {
    inside.server.closeAllConnections()
    outside.server.closeAllConnections()
    inside.server.close()
    outside.server.close()
  })

  it('reaches the public host, so the refusals below mean something', async () => {
    const result = await get(`http://files.public.test:${outside.port}/file`)
    assert.deepEqual([result.status, result.body.toString()], [200, 'ok'])
  })

  it('hands a redirect back and follows none, wherever it points', async () => {
    const targets = [
      `http://127.0.0.1:${inside.port}/`, 'http://169.254.169.254/latest/meta-data/', `http://[::1]:${inside.port}/`,
      `http://inside.public.test:${inside.port}/`, `http://localhost:${inside.port}/`, 'file:///etc/passwd',
    ]
    for (const to of targets) {
      const result = await get(`http://files.public.test:${outside.port}/redirect?to=${encodeURIComponent(to)}`)
      assert.deepEqual([result.status, result.headers.get('location')], [302, to])
      // The COROS file reader goes on only to an https address with a public name and no port.
      assert.equal(isPublicHttpsUrl(to), false, to)
    }
    assert.equal(inside.hits, 0)
  })

  it('refuses a private address before connecting: written out, or behind a public-looking name', async () => {
    for (const host of [
      '127.0.0.1', '0.0.0.0', '169.254.169.254', '10.0.0.5', '192.168.1.1', '100.64.0.1', '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]', '[fe80::1]', '[fd00::1]', '[64:ff9b::7f00:1]', '2130706433', '0x7f.1', '0177.0.0.1',
      'inside.public.test', 'metadata.public.test', 'mixed.public.test', 'mapped.public.test',
    ]) await refusedBeforeConnecting(`http://${host}:${inside.port}/`)
  })

  it('refuses IPv6 loopback when nothing is specially allowed', async () => {
    const strict = createHttp({ publicFetch: createPublicFetch({ lookup, transport: http }), timeoutMs: 2000 })
    await assert.rejects(strict.request(`http://[::1]:${outside.port}/file`, { publicOnly: true }), { code: 'temporary' })
    await assert.rejects(strict.request(`http://files.public.test:${outside.port}/file`, { publicOnly: true }), { code: 'temporary' })
  })

  it('gives up on data that trickles for ever, and on a host that never answers, and hangs up', async () => {
    for (const path of ['/drip', '/silent']) {
      const closedBefore = outside.closed
      const started = Date.now()
      await assert.rejects(get(`http://files.public.test:${outside.port}${path}`, { timeoutMs: 300 }), { code: 'temporary' })
      assert.ok(Date.now() - started < 1500, `${path} took ${Date.now() - started} ms`)
      await new Promise((resolve) => setTimeout(resolve, 200))
      assert.ok(outside.closed > closedBefore, `${path}: the connection was left open`)
    }
  })

  it('stops reading a file with no end at the size limit, and hangs up', async () => {
    const closedBefore = outside.closed
    const heapBefore = process.memoryUsage().rss
    await assert.rejects(get(`http://files.public.test:${outside.port}/flood`), { code: 'temporary', message: 'The reply was too large' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.ok(outside.closed > closedBefore, 'the connection was left open')
    assert.ok(outside.flooded < MAX_FILE_BYTES + 64 * MB, `${outside.flooded / MB} MB were sent`)
    assert.ok(process.memoryUsage().rss - heapBefore < 200 * MB)
  })

  it('does not unpack a small file that holds gigabytes', async () => {
    assert.ok(bomb.length < 4 * MB, `${bomb.length} bytes`)
    const rssBefore = process.memoryUsage().rss
    const file = await get(`http://files.public.test:${outside.port}/bomb`)
    assert.equal(file.body.length, bomb.length)
    assert.throws(() => gunzipIfNeeded(file.body), { message: 'File could not be unpacked' })
    // Marked as packed for the journey: we ask for it as it is, and it stays packed.
    const encoded = await get(`http://files.public.test:${outside.port}/bomb-encoded`)
    assert.equal(encoded.body.length, bomb.length)
    // A brand's own API is read with the built-in fetch, which does unpack. The size limit then counts what comes out.
    const builtIn = createHttp({ timeoutMs: 20_000 })
    await assert.rejects(
      builtIn.request(`http://[::1]:${outside.port}/bomb-encoded`, { maxBytes: MAX_FILE_BYTES }),
      { code: 'temporary', message: 'The reply was too large' },
    )
    assert.ok(process.memoryUsage().rss - rssBefore < 300 * MB, `${(process.memoryUsage().rss - rssBefore) / MB} MB more in memory`)
  })
})

describe('file data in memory across all syncs', () => {
  const body = Buffer.alloc(10 * MB, 7)
  const fetchImpl = async () => new Response(body)
  const { request } = createHttp({ fetchImpl })

  it('is held to one amount, and a file that would go over is asked for again later', async () => {
    let open
    const gate = new Promise((resolve) => { open = resolve })
    let most = 0
    // Ten syncs each read a 10 MB file and then work on it for a while.
    const jobs = Array.from({ length: 10 }, () => withFileMemory(async () => {
      const result = await request('https://brand.example/file', { maxBytes: MAX_FILE_BYTES })
      most = Math.max(most, fileMemoryHeld())
      await gate
      return result.body.length
    }).then((size) => ({ size }), (error) => ({ code: error.code })))
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.ok(fileMemoryHeld() <= FILE_MEMORY_BYTES && most <= FILE_MEMORY_BYTES, `${most / MB} MB held`)
    open()
    const done = await Promise.all(jobs)
    const read = done.filter((item) => item.size === body.length).length
    assert.equal(read, Math.floor(FILE_MEMORY_BYTES / body.length))
    assert.deepEqual([...new Set(done.filter((item) => !item.size).map((item) => item.code))], ['temporary'])
    assert.equal(fileMemoryHeld(), 0)
    // With the others finished there is room again.
    assert.equal(await withFileMemory(async () => (await request('https://brand.example/file', { maxBytes: MAX_FILE_BYTES })).body.length), body.length)
    assert.equal(fileMemoryHeld(), 0)
  })

  it('does not ask the brand a second time for a file there is no room for', async () => {
    let asked = 0
    const counting = createHttp({ fetchImpl: async () => { asked += 1; return new Response(body) }, sleep: async () => {} })
    const big = () => counting.request('https://brand.example/file', { maxBytes: MAX_FILE_BYTES, retry: true })
    await withFileMemory(async () => {
      for (let i = 0; i < Math.floor(FILE_MEMORY_BYTES / body.length); i += 1) await big()
      asked = 0
      await assert.rejects(big(), { code: 'temporary', noRoom: true })
      assert.equal(asked, 1)
    })
    assert.equal(fileMemoryHeld(), 0)
  })

  it('does not count requests outside a file job', async () => {
    await request('https://brand.example/list', { maxBytes: MAX_FILE_BYTES })
    assert.equal(fileMemoryHeld(), 0)
  })
})
