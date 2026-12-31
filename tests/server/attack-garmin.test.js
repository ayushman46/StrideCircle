// Found by attacking a local copy. Each test failed before its fix.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { createTestApp, providerError, send, signedIn } from './helpers/app.js'

const SECRET = 'hook-secret-123456'
const setup = async () => {
  const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: SECRET } })
  const garmin = app.brands.garmin
  garmin.state.gone = false
  // What Garmin itself answers when asked with the runner's own access.
  garmin.provider.confirmGone = async (args) => {
    garmin.calls.push({ name: 'confirmGone', ...args })
    if (garmin.state.gone instanceof Error) throw garmin.state.gone
    return garmin.state.gone
  }
  const runner = await signedIn(app, { brand: 'garmin', account: 'g-1', runs: [] })
  const push = (body) => send(app.handler, 'POST', `/api/webhooks/garmin/${SECRET}`, { body })
  const links = async () => (await runner.me()).connections.map((item) => item.status)
  return { app, garmin, runner, push, links }
}

describe('a Garmin push that says a runner has left', () => {
  it('ends the link when Garmin, asked with the runner\'s own access, says the same', async () => {
    const { garmin, push, links } = await setup()
    garmin.state.gone = true
    assert.equal((await push({ disconnected: ['g-1'] })).status, 200)
    assert.deepEqual(await links(), [])
    assert.equal(garmin.named('confirmGone')[0].tokens.accessToken, 'access-token-value')
  })

  it('is ignored when it is an old push sent again after the runner linked again, or one somebody made up', async () => {
    const { garmin, runner, push, links } = await setup()
    garmin.state.gone = true
    await push({ disconnected: ['g-1'] })
    await runner.link('garmin')
    garmin.state.gone = false // the new link works
    assert.equal((await push({ disconnected: ['g-1'] })).status, 200)
    assert.deepEqual(await links(), ['active'])
  })

  it('keeps the link and asks Garmin to send the push again while Garmin cannot be asked', async () => {
    const { app, garmin, push, links } = await setup()
    garmin.state.gone = providerError('temporary')
    assert.equal((await push({ disconnected: ['g-1'] })).status, 500)
    assert.deepEqual(await links(), ['active'])
    assert.ok(!JSON.stringify(app.logs).includes('secret-token'))
    garmin.state.gone = true
    assert.equal((await push({ disconnected: ['g-1'] })).status, 200)
    assert.deepEqual(await links(), [])
  })

  it('ends a link whose access no longer works without asking', async () => {
    const { app, garmin, runner, push, links } = await setup()
    const { user } = await runner.me()
    const [connection] = await app.store.listConnections(user.id)
    await app.store.updateConnection(connection.id, { status: 'reconnect' })
    garmin.state.gone = false
    assert.equal((await push({ disconnected: ['g-1'] })).status, 200)
    assert.deepEqual(await links(), [])
    assert.equal(garmin.named('confirmGone').length, 0)
  })
})

describe('asking Garmin whether a runner has left', () => {
  const tokens = { accessToken: 'garmin-access', refreshToken: 'r', expiresAt: null, scope: null }
  const ask = async (answers) => {
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push({ url: String(url), auth: new Headers(init.headers).get('authorization') })
      const [status, body] = answers[new URL(url).pathname.split('/').pop()]
      return new Response(body, { status })
    }
    const garmin = createProviders({ fetchImpl, env: {}, sleep: async () => {} }).getProvider('garmin')
    const gone = await garmin.confirmGone({ tokens }).catch((error) => error.code)
    return { gone, calls }
  }

  it('says no while the access works and activities are allowed', async () => {
    const { gone, calls } = await ask({ id: [200, '{"userId":"g-1"}'], permissions: [200, '{["ACTIVITY_EXPORT","HEALTH_EXPORT"]}'] })
    assert.equal(gone, false)
    assert.deepEqual(calls.map((call) => call.auth), ['Bearer garmin-access', 'Bearer garmin-access'])
  })

  it('says yes when Garmin refuses the access, or activities are no longer allowed', async () => {
    for (const status of [400, 401, 403, 404]) assert.equal((await ask({ id: [status, ''] })).gone, true, String(status))
    assert.equal((await ask({ id: [200, '{"userId":"g-1"}'], permissions: [200, '["HEALTH_EXPORT"]'] })).gone, true)
    assert.equal((await ask({ id: [200, '{"userId":"g-1"}'], permissions: [401, ''] })).gone, true)
  })

  it('does not guess when Garmin is busy, down, or answers something we cannot read', async () => {
    assert.equal((await ask({ id: [503, ''] })).gone, 'temporary')
    assert.equal((await ask({ id: [429, ''] })).gone, 'rate_limited')
    assert.equal((await ask({ id: [200, '{"userId":"g-1"}'], permissions: [500, ''] })).gone, 'temporary')
    assert.equal((await ask({ id: [200, '{"userId":"g-1"}'], permissions: [200, 'nonsense'] })).gone, false)
  })
})
