/**
 * Runs the whole site on plain Node: the pages in dist/ and the API, on one port. For any host other than Vercel.
 * Start it with `node server/serve.js` after `npm run build`. docs/HOSTING.md lists the settings.
 *
 * It keeps no access log. Addresses can hold one-time sign-in codes, and docs/DATA.md promises that log
 * lines hold a fixed label and an error code only.
 */
import { createHash, randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import http from 'node:http'
import { isIP } from 'node:net'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { settingProblems } from '../scripts/check-deploy.js'
import { hostName, UNNAMED_HOST } from '../shared/host.js'
import { createApp } from './app.js'
import { isProduction, readSwitch } from './lib/config.js'
import { parseCookies, SESSION_COOKIE } from './lib/session.js'
import { listProviders } from './providers/index.js'
import { WEBHOOK_LIMIT_BYTES } from './routes/system.js'

const DIST = fileURLToPath(new URL('../dist', import.meta.url))

export const TIMES = {
  headersMs: 10_000, // to send the headers of a request
  requestMs: 30_000, // to send a whole request
  answerMs: 60_000, // to begin answering one
  nightMs: 290_000, // the same for the nightly job, when a host's own clock asks for it. It answers when it is done
  idleMs: 120_000, // a connection on which nothing moves
  keepAliveMs: 75_000, // longer than the 60 seconds most load balancers keep a connection
  shutdownMs: 290_000, // longer than any one call or nightly sync (nightMs + nightSaveMs in app.js). A test compares them
}

const NIGHTLY_PATH = '/api/cron/sync'

// The same as in vercel.json, so a page cannot work on one host and break on another. A test compares them.
const BASE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
}
const COMPRESSIBLE = new Set(['.css', '.html', '.js', '.json', '.svg', '.txt', '.webmanifest', '.xml'])
const COMPRESS_FROM_BYTES = 1024

const brotli = promisify(zlib.brotliCompress)
const gzip = promisify(zlib.gzip)
const compress = {
  br: (body, quality) => brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality } }),
  gzip: (body) => gzip(body),
}

/** 'br', 'gzip' or null, from an Accept-Encoding header. */
export const pickEncoding = (header = '') => {
  const accepted = header.toLowerCase().split(',').flatMap((item) => {
    const [name, ...params] = item.split(';').map((part) => part.trim())
    return params.some((param) => /^q=0(\.0*)?$/.test(param)) ? [] : [name]
  })
  return ['br', 'gzip'].find((name) => accepted.includes(name)) ?? null
}

/** Vite puts a hash of the content in these names, so a name never changes its content. */
const isHashed = (name) => /^assets\/.*-[\w-]{8}\.\w+$/.test(name)

/**
 * Reads the built site into memory once. A request can then only ever pick from this list, so no address,
 * however it is written, reaches the disk. Hidden files and links are left out.
 */
const loadPages = async (dir) => {
  const names = await readdir(dir, { recursive: true }).catch(() => [])
  const files = new Map()
  // One at a time, and not at the highest quality: packing them all together needs more memory than a small host has.
  for (const found of names) {
    const name = found.split(path.sep).join('/')
    const full = path.join(dir, found)
    if (name.split('/').some((part) => part.startsWith('.')) || !(await lstat(full)).isFile()) continue
    const extension = path.extname(name).toLowerCase()
    const body = await readFile(full)
    const packed = COMPRESSIBLE.has(extension) && body.length >= COMPRESS_FROM_BYTES
    files.set(encodeURI(`/${name}`), {
      type: TYPES[extension] ?? 'application/octet-stream',
      etag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
      cache: isHashed(name) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      packed,
      bodies: { identity: body, br: packed && (await compress.br(body, 5)), gzip: packed && (await compress.gzip(body)) },
    })
  }
  // The build leaves three pages and no index.html: vite.config.js, drawnFront, says why.
  const app = files.get('/app.html')
  const front = files.get('/front.html')
  const planCheck = files.get('/plan-check.html')
  if (!app || !front || !planCheck) throw new Error(`There is no built site in ${dir}. Run "npm run build" first.`)
  // A new version has new file names, so an old copy of a page would ask for files that are gone.
  app.cache = 'no-store'
  front.cache = 'no-store'
  planCheck.cache = 'no-store'
  // None has an address of its own.
  files.delete('/app.html')
  files.delete('/front.html')
  files.delete('/plan-check.html')
  // The same empty page with a head of its own, for a shared link. At these addresses, as in vercel.json. A test compares them.
  files.set('/plan-check', planCheck)
  files.set('/plan-check/', planCheck)
  return { files, app, front, drawn: !front.bodies.identity.equals(app.bodies.identity) }
}

const cleanIp = (value) => {
  const text = (value ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '')
  return isIP(text) ? text : null
}

/**
 * Reads TRUST_PROXY and returns a function that finds the visitor's address.
 * Empty: headers are ignored, because without a proxy the visitor wrote them. A number: that many proxies add to
 * X-Forwarded-For, counted from the end, because a visitor can only write at the start. A header name: the proxy sets that header itself.
 */
export const createAddressReader = (setting) => {
  const text = (setting ?? '').trim().toLowerCase()
  const hops = /^[1-9]$/.test(text) ? Number(text) : 0
  const header = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(text) ? text : null
  if (text && text !== '0' && text !== 'false' && !hops && !header) {
    throw new Error('TRUST_PROXY must be the number of proxies in front of this server, or the name of the header that holds the visitor\'s address.')
  }
  return (req) => {
    const forwarded = hops ? cleanIp((req.headers['x-forwarded-for'] ?? '').split(',').at(-hops)) : header && cleanIp(req.headers[header])
    return forwarded || cleanIp(req.socket.remoteAddress) || 'unknown'
  }
}

/** NIGHTLY_SYNC: empty or `false` is off, `true` is the hour in vercel.json, `HH:MM` is another time. Always UTC. */
export const readNightly = (setting) => {
  const text = (setting ?? '').trim().toLowerCase()
  const onOrOff = readSwitch(text) // TRUE, 1 and yes are on as well
  if (onOrOff === false) return null
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(onOrOff ? '01:30' : text)
  if (!match) throw new Error('NIGHTLY_SYNC must be true, false or a time in UTC such as 01:30.')
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

export const nextNight = ({ hour, minute }, afterMs) => {
  const next = new Date(afterMs)
  next.setUTCHours(hour, minute, 0, 0)
  if (next.getTime() <= afterMs) next.setUTCDate(next.getUTCDate() + 1)
  return next.getTime()
}

const errorCode = (error) => ({ name: error?.name ?? 'Error', code: error?.code ?? null })
const defaultLogger = { info: (text) => console.log(text), error: (entry) => console.error(JSON.stringify(entry)) }

/**
 * Prepares the site. Throws when a setting is missing or unsafe; messages name settings, never values.
 * `appOptions` goes to createApp, so tests can pass their own store and brands.
 */
export const createSite = async ({ env: given = process.env, distDir = DIST, appOptions = {}, times = {}, logger = defaultLogger } = {}) => {
  const limits = { ...TIMES, ...times }
  const readAddress = createAddressReader(given.TRUST_PROXY)
  const nightly = readNightly(given.NIGHTLY_SYNC)
  const env = {
    ...given,
    // clientIp() in server/lib/guards.js believes x-real-ip only when VERCEL is set. Every request below gets
    // that header from us, whatever the visitor sent, so the limits always count the address found here.
    VERCEL: '1',
    // That makes us look like Vercel, so the download needs the real name of the host, or none.
    HOSTED_BY: hostName(given) ?? UNNAMED_HOST,
    // The built-in sync needs no shared secret. A random one keeps the address closed to everybody else.
    CRON_SECRET: given.CRON_SECRET || (nightly ? randomBytes(32).toString('hex') : ''),
  }
  const production = isProduction(env)
  const problems = production ? settingProblems({ ...env, HOSTED_BY: given.HOSTED_BY, VERCEL: given.VERCEL }) : []
  if (problems.length) throw new Error(problems.join(' '))
  const app = createApp({ env, logger, ...appOptions })
  const { files, app: emptyPage, front, drawn } = await loadPages(distDir)
  // The front page in the HTML says that linking is not open. Built that way but run with another STORE, it would not
  // be true, so the empty page is served instead and the browser draws what /api/me says.
  const wrongFront = drawn && env.STORE !== 'sample'
  const frontPage = wrongFront ? emptyPage : front

  const jobs = new Set() // Work that must finish before the process ends, even if the visitor has left.
  const open = new Set() // Answers still on their way.
  let stopping = false
  let warned = false
  let nightTimer

  const track = (work) => {
    jobs.add(work)
    work.finally(() => jobs.delete(work))
  }

  const sendJson = (req, res, status, body, headers = {}) => {
    res.statusCode = status
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body))
  }
  const sendError = (req, res, status, code, message, headers) => sendJson(req, res, status, { error: { code, message } }, headers)

  const sendPage = (req, res, pathname) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendError(req, res, 405, 'method_not_allowed', 'That is not possible here.', { Allow: 'GET, HEAD' })
    }
    // Pages are drawn in the browser, so any address without a file ending gets the empty page. A missing file does
    // not: an old page that asks for a script that is gone must see an error, not a page.
    // Two exceptions, as in vercel.json: whoever has no session cookie gets front.html at "/", and Plan check is in `files`.
    const isPage = pathname.split('/').every((part) => /^[\w-]*$/.test(part))
    const isStranger = pathname === '/' && !Object.hasOwn(parseCookies(req.headers.cookie), SESSION_COOKIE)
    const file = files.get(pathname) ?? (isPage ? (isStranger ? frontPage : emptyPage) : null)
    if (!file) return sendError(req, res, 404, 'not_found', 'There is nothing at this address.')
    res.setHeader('Cache-Control', file.cache)
    if (file.packed) res.setHeader('Vary', 'Accept-Encoding')
    if (file.cache !== 'no-store') {
      res.setHeader('ETag', file.etag)
      if (req.headers['if-none-match']?.includes(file.etag)) {
        res.statusCode = 304
        return res.end()
      }
    }
    const encoding = file.packed ? pickEncoding(req.headers['accept-encoding']) : null
    if (encoding) res.setHeader('Content-Encoding', encoding)
    const body = file.bodies[encoding ?? 'identity']
    res.setHeader('Content-Type', file.type)
    res.setHeader('Content-Length', body.length)
    res.end(req.method === 'HEAD' ? undefined : body)
  }

  /**
   * The app calls `res.end(text)` once, or `res.write` for each part of the download. This compresses what comes in one
   * piece and keeps private answers out of every cache.
   */
  const wrapAnswer = (req, res) => {
    const end = res.end.bind(res)
    const write = res.write.bind(res)
    // A route that says something else means it, such as the public accuracy totals.
    const keepPrivate = () => {
      if ((res.getHeader('Cache-Control') ?? 'no-store') === 'no-store') res.setHeader('Cache-Control', 'private, no-store')
    }
    // An answer sent in parts, the download, goes out as it comes and is not compressed.
    res.write = (...args) => {
      if (!res.headersSent) keepPrivate()
      return write(...args)
    }
    res.end = (text) => {
      if (res.headersSent) return end(text)
      keepPrivate()
      // Stops a visitor who goes on sending a body that nobody reads.
      if (!req.complete) res.setHeader('Connection', 'close')
      if (typeof text !== 'string' || text.length < COMPRESS_FROM_BYTES) return end(text)
      res.setHeader('Vary', 'Accept-Encoding')
      const encoding = pickEncoding(req.headers['accept-encoding'])
      if (!encoding) return end(text)
      compress[encoding](text, 4).then(
        (packed) => {
          res.setHeader('Content-Encoding', encoding)
          res.setHeader('Content-Length', packed.length)
          end(packed)
        },
        () => end(text),
      )
      return res
    }
  }

  const sendApi = async (req, res, pathname) => {
    wrapAnswer(req, res)
    if (Number(req.headers['content-length']) > WEBHOOK_LIMIT_BYTES) {
      return sendError(req, res, 413, 'too_large', 'That request is too large.', { Connection: 'close' })
    }
    if (!warned && !(given.TRUST_PROXY ?? '').trim() && req.headers['x-forwarded-for']) {
      warned = true
      logger.info('A request came through a proxy, but TRUST_PROXY is not set. All visitors behind it count as one address.')
    }
    req.headers['x-real-ip'] = readAddress(req)
    // Google Cloud Run also takes the processor away once a request is answered, so an early answer would end the job.
    const isNight = pathname === NIGHTLY_PATH
    if (isNight) req.socket.setTimeout(limits.nightMs)
    const timer = setTimeout(() => {
      if (!res.headersSent) sendError(req, res, 503, 'too_slow', 'This took too long. Try again later.', { 'Retry-After': '60' })
    }, isNight ? limits.nightMs : limits.answerMs)
    try {
      await app(req, res)
    } finally {
      clearTimeout(timer)
    }
  }

  const answer = async (req, res) => {
    for (const [name, value] of Object.entries(BASE_HEADERS)) res.setHeader(name, value)
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    if (stopping) res.setHeader('Connection', 'close')
    if (!URL.canParse(req.url, 'http://local')) return sendError(req, res, 400, 'bad_request', 'We could not read that address.')
    const { pathname } = new URL(req.url, 'http://local')
    // Not /healthz: Google Cloud Run keeps some addresses that end in z for itself.
    if (pathname === '/health') return sendJson(req, res, stopping ? 503 : 200, { ok: !stopping })
    if (pathname === '/api' || pathname.startsWith('/api/')) return sendApi(req, res, pathname)
    return sendPage(req, res, pathname)
  }

  const server = http.createServer(
    {
      headersTimeout: limits.headersMs,
      requestTimeout: limits.requestMs,
      keepAliveTimeout: limits.keepAliveMs,
      connectionsCheckingInterval: Math.min(5000, limits.headersMs),
      maxHeaderSize: 16 * 1024,
    },
    (req, res) => {
      open.add(res)
      res.on('close', () => open.delete(res))
      track(
        answer(req, res).catch((error) => {
          // After a "too slow" answer the app still tries to send its own. That is expected.
          if (res.headersSent) return
          logger.error({ where: 'serve', ...errorCode(error) })
          sendError(req, res, 500, 'server_error', 'Something went wrong on our side. Wait a moment, then try again.')
        }),
      )
    },
  )
  server.timeout = limits.idleMs

  /** The same call the Vercel cron makes, without the network. Safe in two copies: each link is claimed in the database first. */
  const runNightly = async () => {
    try {
      const res = { statusCode: 0, setHeader() {}, end(text) { this.text = text } }
      await app({ method: 'GET', url: NIGHTLY_PATH, headers: { authorization: `Bearer ${env.CRON_SECRET}` } }, res)
      const body = JSON.parse(res.text)
      if (res.statusCode !== 200) throw Object.assign(new Error('Refused'), { code: body.error?.code })
      return body // the job itself writes the line with its counts (server/routes/system.js)
    } catch (error) {
      logger.error({ where: 'nightly sync', ...errorCode(error) })
      return null
    }
  }

  const planNight = (afterMs) => {
    const due = nextNight(nightly, afterMs)
    nightTimer = setTimeout(() => {
      track(runNightly())
      // Never before `due`: a timer that fires a moment early must not run the same night twice.
      planNight(Math.max(due, Date.now()))
    }, due - Date.now())
  }

  const listen = ({ port = 0, host } = {}) =>
    new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen({ port, host }, () => {
        server.off('error', reject)
        if (nightly) planNight(Date.now())
        resolve(server.address().port)
      })
    })

  const shutDown = async () => {
    stopping = true
    clearTimeout(nightTimer)
    const closed = new Promise((resolve) => server.close(resolve))
    for (const res of open) if (!res.headersSent) res.setHeader('Connection', 'close')
    const deadline = Date.now() + limits.shutdownMs
    while ((jobs.size || open.size) && Date.now() < deadline) await sleep(50)
    const clean = !jobs.size && !open.size
    server.closeAllConnections()
    await closed
    return clean
  }
  let stopped
  /** Takes no new visitors, waits for running work, then closes. Resolves to false when the wait ran out. */
  const stop = () => (stopped ??= shutDown())

  /** What the owner should see once at the start: which parts are on. Names of settings and brands, never values. */
  const describe = () => {
    const brands = (appOptions.listProviders ?? listProviders)(env).filter((brand) => brand.status === 'ready').map((brand) => brand.name)
    const night = nightly
      ? `on, at ${String(nightly.hour).padStart(2, '0')}:${String(nightly.minute).padStart(2, '0')} UTC`
      : given.CRON_SECRET ? 'off here: a scheduler has to call /api/cron/sync every night' : 'off'
    return [
      `Nightly sync: ${night}.`,
      env.STORE === 'sample' ? 'Sample runner only: no watch can be linked.' : `Brands that can be linked: ${brands.join(', ') || 'none'}.`,
      `Visitor addresses: ${(given.TRUST_PROXY ?? '').trim() ? 'read as TRUST_PROXY says' : 'TRUST_PROXY is empty, so everybody behind a proxy counts as one'}.`,
      ...(wrongFront ? ['The front page was built with STORE=sample, and this site runs with another STORE. The browser draws that page until the site is built again with the same STORE.'] : []),
    ]
  }

  return { listen, stop, runNightly, describe }
}

/** Where it happened, without the message: messages can quote addresses, tokens or health values. */
const placesOf = (error) => String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 8).map((line) => line.trim())

/** What the system says when it will not listen, in words that say what to change. */
export const startProblem = (error, port) => {
  if (error?.syscall === 'listen' || error?.syscall === 'getaddrinfo') {
    if (error.code === 'EADDRINUSE') return `Port ${port} is already in use. Another copy may still be running: stop it, or set PORT to a free port.`
    if (error.code === 'EACCES') return `This account may not open port ${port}. Set PORT to 1024 or higher.`
    return 'HOST is not an address of this computer. Leave it empty to accept visitors, or set 127.0.0.1 to keep the site on this computer.'
  }
  return error.message
}

const main = async () => {
  // An empty NODE_ENV would mean insecure cookies and a store that forgets, so production is the default here.
  const env = { ...process.env, NODE_ENV: process.env.NODE_ENV || 'production' }
  const port = Number(env.PORT || 8080)
  let site
  try {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be a number from 0 to 65535.')
    site = await createSite({ env })
    const actual = await site.listen({ port, host: env.HOST || undefined })
    console.log(`Stride Circle is listening on port ${actual} (store: ${env.STORE || 'memory'}).`)
    for (const line of site.describe()) console.log(line)
  } catch (error) {
    console.error(`Stride Circle cannot start: ${startProblem(error, port)}`)
    process.exit(1)
  }
  for (const signal of ['SIGTERM', 'SIGINT']) {
    // Once each: the same signal again ends the process at once.
    process.once(signal, async () => {
      console.log('Stopping. Waiting for running work to finish.')
      const clean = await site.stop()
      console.log(clean ? 'Stopped.' : 'Stopped before all work was finished.')
      process.exit(clean ? 0 : 1)
    })
  }
  process.on('uncaughtException', (error) => {
    console.error(JSON.stringify({ where: 'process', ...errorCode(error), at: placesOf(error) }))
    process.exit(1)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main()
