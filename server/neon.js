/**
 * Runs the API as a Neon Function, next to the database. Neon does not host pages, so those stay on another host and
 * call this address. Both must sit under one domain (example.com and api.example.com): the session cookie is
 * SameSite=Lax, and browsers do not send it between unrelated addresses. docs/HOSTING.md lists the settings.
 *
 * Neon hands over a web Request and wants a Response. The app speaks Node's request and response, so this translates.
 */
import { PassThrough, Readable } from 'node:stream'
import { hostName, UNNAMED_HOST } from '../shared/host.js'
import { createApp } from './app.js'
import { createAddressReader } from './lib/address.js'
import { isProduction, settingProblems } from './lib/config.js'

const METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE'
const NIGHTLY = '/nightly'
const NO_BODY = new Set([204, 304])

const toNodeRequest = (request, url) => {
  const req = request.body ? Readable.fromWeb(request.body) : Readable.from([])
  // A visitor can leave half way through a body that nobody is reading yet. Node's own request keeps quiet then. This one
  // would end the process. Whoever does read it still gets the error.
  req.on('error', () => {})
  return Object.assign(req, {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers: { ...Object.fromEntries(request.headers), host: request.headers.get('host') ?? url.host },
    socket: {},
  })
}

/** `answered` resolves with the Response as soon as the first byte or the end is known, so a long download streams. */
const toNodeResponse = (finish) => {
  const res = new PassThrough()
  const headers = new Map()
  const write = res.write.bind(res)
  const end = res.end.bind(res)
  const answered = new Promise((resolve) => {
    res.sendHead = (isEmpty) => {
      if (res.headersSent) return
      res.headersSent = true
      const sent = new Headers()
      for (const [name, value] of headers) for (const one of [value].flat()) sent.append(name, String(one))
      finish(sent)
      const body = isEmpty || NO_BODY.has(res.statusCode) ? null : Readable.toWeb(res)
      resolve(new Response(body, { status: res.statusCode, headers: sent }))
    }
  })
  res.on('error', () => {})
  return Object.assign(res, {
    statusCode: 200,
    headersSent: false,
    answered,
    setHeader: (name, value) => headers.set(name.toLowerCase(), value),
    getHeader: (name) => headers.get(name.toLowerCase()),
    write: (...args) => {
      res.sendHead(false)
      return write(...args)
    },
    end: (text) => {
      res.sendHead(text === undefined)
      return text === undefined ? end() : end(text)
    },
  })
}

const problem = (status, code, message) =>
  Response.json({ error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } })

const isHttps = (address) => URL.canParse(address ?? '') && new URL(address).protocol === 'https:'

/** What must be set here and not on a server that gives out the pages itself. */
const neonProblems = (env) => [
  ...(isHttps(env.API_BASE_URL) ? [] : ['API_BASE_URL must be the https address of this API: watch brands send runners back to it.']),
  ...(['', '0', 'false'].includes((env.TRUST_PROXY ?? '').trim().toLowerCase())
    ? ['TRUST_PROXY is missing. Without it all visitors count as one and share every limit. On Neon it is 1.']
    : []),
]

/** Throws when a setting is missing or unsafe. Messages name settings, never values. */
export const createNeonHandler = ({ env: settings = process.env, appOptions = {} } = {}) => {
  // An empty NODE_ENV would mean insecure cookies and a store that forgets, so production is the default, as in serve.js.
  const given = { ...settings, NODE_ENV: settings.NODE_ENV || 'production' }
  const problems = isProduction(given) ? [...settingProblems(given), ...neonProblems(given)] : []
  if (problems.length) throw new Error(problems.join(' '))
  const readAddress = createAddressReader(given.TRUST_PROXY)
  // As in serve.js: clientIp() believes x-real-ip only when VERCEL is set, and every request gets that header from us.
  const env = { ...given, VERCEL: '1', HOSTED_BY: hostName(given) ?? UNNAMED_HOST }
  const app = createApp({ env, ...appOptions })
  const pages = given.APP_BASE_URL ? new URL(given.APP_BASE_URL).origin : null

  return async (request) => {
    const url = new URL(request.url)
    if (url.pathname === '/health') return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
    // Neon's own clock. It sends no secret, but Neon removes X-Neon-* headers that a visitor sends, so this one is proof.
    if (url.pathname === NIGHTLY && request.method === 'POST' && request.headers.has('x-neon-trigger-invocation-id')) {
      if (!given.CRON_SECRET) return problem(503, 'not_set_up', 'CRON_SECRET is not set.')
      const res = toNodeResponse(() => {})
      app({ method: 'GET', url: '/api/cron/sync', headers: { authorization: `Bearer ${given.CRON_SECRET}` }, socket: {} }, res)
      return res.answered
    }
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) return problem(404, 'not_found', 'There is nothing at this address.')

    // Only our own pages may read answers or send the cookie along.
    const isOurs = pages !== null && request.headers.get('origin') === pages
    const allowPages = (headers) => {
      headers.append('Vary', 'Origin')
      if (!isOurs) return
      headers.set('Access-Control-Allow-Origin', pages)
      headers.set('Access-Control-Allow-Credentials', 'true')
      headers.set('Access-Control-Expose-Headers', 'Retry-After')
      headers.set('Cross-Origin-Resource-Policy', 'same-site')
    }
    if (request.method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
      const headers = new Headers({ 'Access-Control-Allow-Methods': METHODS, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' })
      allowPages(headers)
      return new Response(null, { status: isOurs ? 204 : 403, headers: isOurs ? headers : { Vary: 'Origin' } })
    }

    const req = toNodeRequest(request, url)
    req.headers['x-real-ip'] = readAddress(req)
    const res = toNodeResponse((headers) => {
      allowPages(headers)
      // The app sends people to its pages by path, and those are on the other address.
      const to = headers.get('location')
      if (pages && to?.startsWith('/') && !to.startsWith('//') && !to.startsWith('/api/')) headers.set('location', `${pages}${to}`)
    })
    app(req, res).catch((error) => {
      console.error(JSON.stringify({ where: 'neon', name: error?.name ?? 'Error', code: error?.code ?? null }))
      if (res.headersSent) return res.destroy()
      res.statusCode = 500
      res.end()
    })
    return res.answered
  }
}

let handler
let broken = false
const entry = {
  async fetch(request) {
    if (!handler && !broken) {
      try {
        handler = createNeonHandler()
      } catch (error) {
        broken = true
        console.error(`Stride Circle cannot start: ${error.message}`)
      }
    }
    return broken ? problem(500, 'not_set_up', 'The site is not set up yet. Try again later.') : handler(request)
  },
}
export default entry
