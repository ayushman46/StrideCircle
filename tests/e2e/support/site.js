import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { createApp } from '../../../server/app.js'
import { createProviders, listProviders } from '../../../server/providers/index.js'
import { createMemoryStore } from '../../../server/store/memory.js'
import { createSite } from '../../../server/serve.js'
import { createSampleStore } from '../../../server/store/sample.js'
import { onPostgres, postgresDatabase } from '../../support/postgres/client.js'

/**
 * E2E_STORE=postgres runs the same tests on a real Postgres on this machine, one database for each site.
 * tests/support/postgres/run.js starts it and sets the addresses.
 */
const ON_DATABASE = process.env.E2E_STORE === 'postgres'
if (ON_DATABASE && !onPostgres) throw new Error('Start these with npm run test:postgres -- browser.')

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json', '.xml': 'application/xml',
}

/** The headers the live site sends with its pages, read from the file that sets them. */
const VERCEL = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'))
const PAGE_HEADERS = VERCEL.headers
  .map(({ source, headers }) => ({ pattern: new RegExp(`^${source}$`), headers: headers.map(({ key, value }) => [key, value]) }))
const headersFor = (path) => Object.fromEntries(PAGE_HEADERS.flatMap(({ pattern, headers }) => (pattern.test(path) ? headers : [])))

/**
 * The page Vercel gives for an address that is not a file: the first rewrite in vercel.json that fits. One of them is
 * only for a visitor without a session cookie (`missing`).
 */
const PAGE_REWRITES = VERCEL.rewrites.filter(({ source }) => !source.startsWith('/api/'))
  .map(({ source, missing = [], destination }) => ({ pattern: new RegExp(`^${source}$`), missing: missing.map(({ key }) => key), destination }))
const pageFor = (path, cookies = '') => {
  const held = cookies.split(';').map((part) => part.split('=')[0].trim())
  return PAGE_REWRITES.find(({ pattern, missing }) => pattern.test(path) && !missing.some((name) => held.includes(name)))?.destination
}

/** Vercel hands /api/runs?limit=5 to the function as /api/index?__path=runs&limit=5. */
const asVercel = (address) => {
  const url = new URL(address, 'http://local')
  url.searchParams.set('__path', url.pathname.replace(/^\/api\/?/, ''))
  return `/api/index${url.search}`
}

/**
 * The whole site on a free port: the built pages, and the real API with a memory store. Pages are served the way
 * Vercel does it, or by server/serve.js when `env.SERVED_BY` is 'node'. Its settings are written here and never
 * read from the environment. `brands.fetchImpl` is the only way out, and it leads to the fakes.
 */
export async function startSite({ brands, dist, startMs, env: { SERVED_BY, ...env } = {} }) {
  const startedAt = Date.now()
  let skipped = 0
  const nowMs = () => startMs + skipped + (Date.now() - startedAt)
  const now = () => new Date(nowMs())
  const logs = []
  let handler = null

  const server = createServer(async (req, res) => {
    // For WebKit door.js gives `__Host-` cookies another name inside the browser. Here they get it back, also in a request that a
    // test sends with the page's cookies past the proxy.
    if (req.headers.cookie) req.headers.cookie = req.headers.cookie.replace(/(^|; )door-/g, '$1__Host-')
    if (/^\/api\//.test(req.url)) {
      req.url = asVercel(req.url)
      return handler(req, res)
    }
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://local').pathname))
    for (const [name, value] of Object.entries(headersFor(path))) res.setHeader(name, value)
    // A file first. Any other address gets a page, as vercel.json says.
    for (const file of [path, pageFor(path, req.headers.cookie)]) {
      if (!file || !extname(file)) continue
      try {
        const body = await readFile(join(dist, file))
        return res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
      } catch {
        // Not a file.
      }
    }
    return res.writeHead(404).end()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}`

  // A site without a database is started with these three settings and nothing else.
  const settings = env.STORE === 'sample' ? {
    STORE: 'sample', NODE_ENV: 'production', APP_BASE_URL: url, SESSION_SECRET: randomBytes(48).toString('base64'),
  } : {
    STORE: 'memory',
    DEMO_MODE: 'true',
    APP_BASE_URL: url,
    SESSION_SECRET: randomBytes(48).toString('base64'),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    POLAR_CLIENT_ID: brands.state.polar.client.id,
    POLAR_CLIENT_SECRET: brands.state.polar.client.secret,
    ...env,
  }
  const { getProvider } = createProviders({
    fetchImpl: brands.fetchImpl, env: settings, sleep: () => new Promise((resolve) => setTimeout(resolve, 10)),
  })
  /** A server instance of its own, with nothing in memory. */
  const logger = { info: () => {}, error: (entry) => logs.push(entry) }
  const database = ON_DATABASE && settings.STORE === 'memory' ? await postgresDatabase({ now }) : null
  const newOptions = () => ({
    store: settings.STORE === 'sample' ? createSampleStore({ now }) : database ? database.newStore() : createMemoryStore({ now }),
    now, getProvider, listProviders, fetchImpl: brands.fetchImpl, logger,
  })
  const newInstance = () => {
    const options = newOptions()
    handler = createApp({ env: settings, ...options })
    return options.store
  }

  if (SERVED_BY === 'node') {
    await new Promise((resolve) => server.close(resolve)) // It only found a free port.
    const appOptions = newOptions()
    // Without https the production settings are refused, so this one runs with the others.
    const site = await createSite({ env: { ...settings, NODE_ENV: 'test' }, distDir: dist, appOptions, logger })
    await site.listen({ port, host: '127.0.0.1' })
    const stop = async () => {
      await site.stop()
      await database?.drop()
    }
    return { url, store: appOptions.store, logs, nowMs, skip: (ms) => { skipped += ms }, stop }
  }
  const store = newInstance()

  return {
    url,
    store,
    newInstance,
    logs,
    nowMs,
    skip: (ms) => { skipped += ms },
    stop: async () => {
      await new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
      await database?.drop()
    },
  }
}
