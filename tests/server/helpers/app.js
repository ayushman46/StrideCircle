import { randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { createApp } from '../../../server/app.js'
import { createMemoryStore } from '../../../server/store/memory.js'
import { onPostgres, postgresStore } from '../../support/postgres/client.js'
import { makeRun } from './data.js'

export const NOW = '2026-12-30T10:00:00.000Z'
export const BASE = 'http://localhost:5173'

export const providerError = (code, more = {}) => Object.assign(new Error('secret-token in a message'), { name: 'ProviderError', code, ...more })

/** A brand under test control. Change `state` to script what it answers. Every call is recorded. */
export const createFakeProvider = (id, fields = {}) => {
  const calls = []
  const state = { account: `${id}-account`, runs: [], partial: false, sleep: [], renewed: null, meta: { region: 'eu', revocationEndpoint: 'https://brand.example/revoke' } }
  const act = async (name, args, answer) => {
    calls.push({ name, ...args })
    if (state.fail?.[name]) throw state.fail[name]
    if (state.hang === name) return new Promise(() => {})
    return answer()
  }
  const provider = {
    id,
    name: id.toUpperCase(),
    sendsHistory: true,
    minSyncIntervalSec: 3600,
    pushOnly: false,
    startAuth: (args) =>
      act('startAuth', args, async () => {
        await args.store.saveProviderClient(id, { clientId: 'cid', clientSecret: 'client-secret-value' })
        return { url: `https://brand.example/authorize?state=${args.state}`, secret: { verifier: 'verifier-value' } }
      }),
    finishAuth: (args) =>
      act('finishAuth', args, () => ({
        providerUserId: state.account,
        displayName: 'Asha',
        tokens: { accessToken: 'access-token-value', refreshToken: 'refresh-token-value' },
        meta: state.meta,
      })),
    refresh: (args) => act('refresh', args, () => state.renewed),
    fetchRuns: (args) => act('fetchRuns', args, () => ({ runs: state.runs, partial: state.partial })),
    fetchSleep: (args) => act('fetchSleep', args, () => state.sleep),
    revoke: (args) => act('revoke', args, () => undefined),
    parseWebhook: (body) => ({ runs: [], sleep: [], disconnected: [], ...body }),
    ...fields,
  }
  return { provider, state, calls, named: (name) => calls.filter((call) => call.name === name) }
}

export const createTestApp = ({ env = {}, store, fetchImpl, limits, ...options } = {}) => {
  const clock = { now: NOW }
  const now = () => new Date(clock.now)
  const brands = {
    coros: createFakeProvider('coros'),
    polar: createFakeProvider('polar'),
    garmin: createFakeProvider('garmin', { pushOnly: true, sendsHistory: false }),
  }
  const logs = []
  const requests = []
  // npm run test:postgres runs the same tests on the database driver and a real Postgres.
  const theStore = store ?? (onPostgres ? postgresStore({ now }) : createMemoryStore({ now }))
  const fullEnv = {
    SESSION_SECRET: randomBytes(48).toString('base64'),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    APP_BASE_URL: BASE,
    DEMO_MODE: 'true',
    ...env,
  }
  const handler = createApp({
    store: theStore,
    env: fullEnv,
    now,
    getProvider: (id) => brands[id]?.provider ?? null,
    listProviders: () =>
      Object.values(brands).map(({ provider: { id, name, sendsHistory } }) => ({ id, name, status: 'ready', note: '', sendsHistory })),
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init })
      return fetchImpl ? fetchImpl(String(url), init) : new Response('{}', { status: 503 })
    },
    logger: { error: (entry) => logs.push(entry) },
    limits,
    ...options,
  })
  return { handler, store: theStore, brands, clock, logs, requests, env: fullEnv }
}

const readCookies = (jar, setCookie) => {
  for (const line of [setCookie ?? []].flat()) {
    const [pair, ...attributes] = line.split('; ')
    const at = pair.indexOf('=')
    if (attributes.includes('Max-Age=0')) jar.delete(pair.slice(0, at))
    else jar.set(pair.slice(0, at), pair.slice(at + 1))
  }
}

/** Sends a request straight into a handler, the way Vercel or Express would. */
export const send = async (handler, method, url, { headers = {}, body, raw, parsed } = {}) => {
  const text = raw ?? (body === undefined ? '' : JSON.stringify(body))
  const req = Readable.from(text ? [Buffer.from(text)] : [])
  Object.assign(req, { method, url, headers: { host: 'localhost:8787', ...headers }, socket: { remoteAddress: '127.0.0.1' } })
  if (parsed !== undefined) req.body = parsed
  const res = {
    statusCode: 200,
    headers: {},
    text: undefined,
    parts: [],
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    // An answer sent bit by bit, as the download is. `parts` keeps the bits apart for the tests that ask about size.
    write(value) {
      this.parts.push(value)
      return true
    },
    end(value) {
      this.text = this.parts.length ? this.parts.join('') + (value ?? '') : value
    },
    // What a server does to an answer it cannot finish: the connection is cut, and the browser sees a failed download.
    destroy() {
      this.destroyed = true
    },
  }
  await handler(req, res)
  return {
    status: res.statusCode,
    headers: res.headers,
    parts: res.parts,
    cutOff: res.destroyed === true,
    text: res.text,
    json: res.text ? JSON.parse(res.text) : undefined,
    location: res.headers.location,
  }
}

/** A browser with its own cookies, on one of our pages. Writes carry the site's Origin unless a test says otherwise. */
export const createBrowser = (app) => {
  const jar = new Map()
  const call = async (method, path, { headers = {}, ...options } = {}) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await send(app.handler, method, `/api${path}`, {
      ...options,
      headers: { 'sec-fetch-site': 'same-origin', ...(cookie && { cookie }), ...(method !== 'GET' && { origin: BASE }), ...headers },
    })
    readCookies(jar, response.headers['set-cookie'])
    return response
  }
  const browser = {
    jar,
    get: (path, options) => call('GET', path, options),
    post: (path, body, options) => call('POST', path, { body, ...options }),
    put: (path, body, options) => call('PUT', path, { body, ...options }),
    delete: (path, body, options) => call('DELETE', path, { body, ...options }),
    call,
    async start(brand = 'coros') {
      const response = await call('GET', `/connect/${brand}/start?adult=1&storage=1`)
      return new URL(response.location, BASE).searchParams.get('state')
    },
    async link(brand = 'coros') {
      const state = await browser.start(brand)
      return call('GET', `/connect/${brand}/callback?code=the-code&state=${state}`)
    },
    me: async () => (await call('GET', '/me')).json,
  }
  return browser
}

/** A signed-in runner with a few stored runs. */
export const signedIn = async (app, { brand = 'coros', account, runs = [makeRun()] } = {}) => {
  const { state } = app.brands[brand]
  state.account = account ?? state.account
  state.runs = runs
  const browser = createBrowser(app)
  await browser.link(brand)
  return browser
}
