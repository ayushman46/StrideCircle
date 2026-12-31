import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { createProviders } from '../../server/providers/index.js'
import { NOW, NOW_ISO, REDIRECT, fakeFetch, instantSleep, json } from './helpers.js'

// One wrong or missing field here means nobody can link that brand, and only the brand itself would tell us.
const ENV = {
  POLAR_CLIENT_ID: 'app-id', POLAR_CLIENT_SECRET: 'app-secret', GOOGLE_HEALTH_CLIENT_ID: 'app-id', GOOGLE_HEALTH_CLIENT_SECRET: 'app-secret', GARMIN_CLIENT_ID: 'app-id', GARMIN_CLIENT_SECRET: 'app-secret',
}
const COROS = 'https://mcpus.coros.com'
const SESSION = { verifier: 'proof', clientId: 'app-id', issuer: COROS, resource: `${COROS}/mcp`, mcpUrl: `${COROS}/mcp`, tokenEndpoint: `${COROS}/token`, revocationEndpoint: `${COROS}/revoke` }
const SCOPE = 'https://www.googleapis.com/auth/googlehealth.'
const FORM = 'application/x-www-form-urlencoded'
const GOOD = {
  access_token: 'token-1', refresh_token: 'refresh-1', scope: `${SCOPE}activity_and_fitness.readonly`, x_user_id: 5,
  id_token: `x.${Buffer.from(JSON.stringify({ iss: COROS, aud: 'app-id', sub: '5' })).toString('base64url')}.x`,
}
const make = (id, handler = (call) => json(call.path.includes('oken') ? GOOD : { userId: 5, healthUserId: 5 })) => {
  const fake = fakeFetch(handler)
  return { ...fake, brand: createProviders({ fetchImpl: fake.fetchImpl, env: ENV, now: () => NOW, sleep: instantSleep }).getProvider(id) }
}
const sent = (call) => ({ to: `${call.method} ${call.url}`, type: call.headers.get('content-type'), form: call.form() })

test('the page a runner is sent to gets everything it needs', async () => {
  const proof = { code_challenge_method: 'S256' }
  const common = { response_type: 'code', client_id: 'app-id', redirect_uri: REDIRECT, state: 'state-1' }
  const expected = {
    fitbit: ['https://accounts.google.com/o/oauth2/v2/auth', { ...common, ...proof, scope: ['activity_and_fitness', 'sleep', 'location'].map((name) => `${SCOPE}${name}.readonly`).join(' '), access_type: 'offline', prompt: 'consent' }],
    garmin: ['https://connect.garmin.com/oauth2Confirm', { ...common, ...proof }],
    polar: ['https://flow.polar.com/oauth2/authorization', { ...common, scope: 'accesslink.read_all' }],
  }
  for (const [id, [page, query]] of Object.entries(expected)) {
    const { url, secret } = await make(id).brand.startAuth({ redirectUri: REDIRECT, state: 'state-1' })
    const { origin, pathname, searchParams } = new URL(url)
    const { code_challenge: challenge, ...rest } = Object.fromEntries(searchParams)
    assert.deepEqual([origin + pathname, rest], [page, query])
    assert.equal(challenge, secret === null ? undefined : createHash('sha256').update(secret).digest('base64url'))
  }
})

test('the COROS page gets the challenge that belongs to the kept proof', async () => {
  const { brand } = make('coros', (call) => {
    if (call.path === '/mcp') return new Response('', { status: 401 })
    if (call.path.includes('protected')) return json({ authorization_servers: [COROS] })
    if (call.path === '/register') {
      assert.deepEqual([call.method, call.headers.get('content-type')], ['POST', 'application/json'])
      return json({ client_id: 'app-id' })
    }
    return json({ issuer: COROS, authorization_endpoint: `${COROS}/authorize`, token_endpoint: `${COROS}/token`, registration_endpoint: `${COROS}/register`, code_challenge_methods_supported: ['S256'] })
  })
  const { url, secret } = await brand.startAuth({ redirectUri: REDIRECT, state: 's', store: { getProviderClient: async () => null, saveProviderClient: async () => {} } })
  assert.equal(new URL(url).searchParams.get('code_challenge'), createHash('sha256').update(JSON.parse(secret).verifier).digest('base64url'))
  assert.equal(JSON.parse(secret).resource, 'https://mcp.coros.com/mcp', 'the address we asked is the default')
})

test('a code is exchanged with the fields each brand asks for', async () => {
  const code = { grant_type: 'authorization_code', code: 'code-1', redirect_uri: REDIRECT }
  const keys = { client_id: 'app-id', client_secret: 'app-secret' }
  const expected = {
    coros: ['POST https://mcpus.coros.com/token', { ...code, client_id: 'app-id', code_verifier: 'proof', resource: `${COROS}/mcp` }],
    fitbit: ['POST https://oauth2.googleapis.com/token', { ...code, ...keys, code_verifier: 'proof' }],
    garmin: ['POST https://diauth.garmin.com/di-oauth2-service/oauth/token', { ...code, ...keys, code_verifier: 'proof' }],
    polar: ['POST https://polarremote.com/v2/oauth2/token', code],
  }
  for (const [id, [to, form]] of Object.entries(expected)) {
    const { brand, calls } = make(id)
    const account = await brand.finishAuth({ code: 'code-1', redirectUri: REDIRECT, secret: id === 'coros' ? JSON.stringify(SESSION) : 'proof' })
    assert.deepEqual(sent(calls[0]), { to, type: FORM, form }, id)
    assert.match(account.providerUserId, /5$/)
    assert.deepEqual([account.displayName, account.tokens.accessToken, account.tokens.refreshToken], [null, 'token-1', 'refresh-1'])
    assert.equal(calls[1].auth, 'Bearer token-1', `${id} is asked who this is with the new token`)
    if (id === 'garmin') assert.deepEqual(account.meta, {})
    if (id === 'polar') assert.deepEqual([calls[1].method, calls[1].headers.get('content-type')], ['POST', 'application/json'])
  }
})

test('the account behind a token is asked for again when the brand was busy, the code never is', async () => {
  // Garmin is also asked which permissions the runner left ticked, once the account is known.
  for (const [id, asked] of [['fitbit', 3], ['garmin', 4]]) {
    const finish = async (busy) => {
      let failed = false
      const { brand, calls } = make(id, (call) => {
        const isToken = call.path.includes('oken')
        if (!failed && isToken === (busy === 'token')) {
          failed = true
          return new Response('', { status: 503 })
        }
        return json(isToken ? GOOD : { userId: 5, healthUserId: 5 })
      })
      const result = await brand.finishAuth({ code: 'c', redirectUri: REDIRECT, secret: 'v' }).catch((error) => error)
      if (id === 'garmin' && busy === 'account') {
        assert.equal(calls[2].path, calls[1].path, 'the same question twice')
        assert.deepEqual([calls[3].method, calls[3].path, calls[3].auth], ['GET', '/wellness-api/rest/user/permissions', 'Bearer token-1'])
      }
      return [result.code ?? 'linked', calls.length]
    }
    assert.deepEqual([await finish('token'), await finish('account')], [['temporary', 1], ['linked', asked]], id)
  }
})

test('a refresh and a goodbye carry the right token', async () => {
  const tokens = { accessToken: 'token-0', refreshToken: 'refresh-0', expiresAt: NOW_ISO, scope: null }
  const meta = { ...SESSION, polarUserId: 'a/5' }
  const keys = { client_id: 'app-id', client_secret: 'app-secret' }
  for (const [id, fields] of Object.entries({ coros: { client_id: 'app-id' }, fitbit: keys, garmin: keys })) {
    const { brand, calls } = make(id)
    await brand.refresh({ tokens, meta })
    assert.deepEqual([calls[0].method, calls[0].headers.get('content-type'), calls[0].form()], ['POST', FORM, { grant_type: 'refresh_token', refresh_token: 'refresh-0', ...fields }], id)
  }
  const goodbye = async (id) => {
    const { brand, calls } = make(id, () => new Response(''))
    await brand.revoke({ tokens, meta })
    return [`${calls[0].method} ${calls[0].path}`, calls[0].auth, calls[0].headers.get('content-type')]
  }
  assert.deepEqual(await goodbye('polar'), ['DELETE /v3/users/a%2F5', 'Bearer token-0', null])
  assert.deepEqual(await goodbye('garmin'), ['DELETE /wellness-api/rest/user/registration', 'Bearer token-0', null])
  assert.deepEqual(await goodbye('fitbit'), ['POST /revoke', null, FORM])
  assert.deepEqual(await goodbye('coros'), ['POST /revoke', null, FORM])
})

test('each brand says how often it may be asked and whether it only pushes', () => {
  const rules = Object.fromEntries(['coros', 'fitbit', 'garmin', 'polar'].map((id) => {
    const { name, minSyncIntervalSec, pushOnly } = make(id).brand
    return [name, [minSyncIntervalSec, pushOnly]]
  }))
  assert.deepEqual(rules, { COROS: [3600, false], Fitbit: [900, false], Garmin: [900, true], Polar: [900, false] })
})
