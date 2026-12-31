import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { settingProblems } from '../../scripts/check-deploy.js'
import { readConfig, readSwitch } from '../../server/lib/config.js'
import { isSupportCode, newSupportCode } from '../../server/lib/support.js'
import { readNightly, startProblem } from '../../server/serve.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createBrowser, createTestApp, signedIn } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

describe('the support code', () => {
  it('is random, short and easy to read out', () => {
    const codes = new Set(Array.from({ length: 500 }, newSupportCode))
    assert.equal(codes.size, 500)
    for (const code of codes) assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/)
    assert.equal(isSupportCode('ABCD-EFGH'), true)
    for (const not of ['ABCD-EFG0', 'abcd-efgh', 'ABCDEFGH', '', null, 12345678]) assert.equal(isSupportCode(not), false)
  })

  it('is given to a runner once, shown in /me and in the download, and found again by the owner', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const [first, again] = await Promise.all([browser.me(), browser.me()])
    const code = first.user.supportCode
    assert.equal(isSupportCode(code), true)
    assert.equal(again.user.supportCode, code)
    assert.equal((await browser.me()).user.supportCode, code)
    assert.equal('supportCode' in first.user.profile, false)
    assert.equal(code.includes(first.user.id.slice(0, 4).toUpperCase()), false)
    // What the SQL in docs/INCIDENTS.md looks at.
    assert.equal((await app.store.getUser(first.user.id)).profile.supportCode, code)
    assert.match((await browser.get('/export')).text, new RegExp(code))
  })

  it('opens nothing, and a runner cannot choose or change it', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    assert.equal((await browser.put('/profile', { supportCode: 'AAAA-BBBB' })).status, 400)
    const saved = await browser.put('/profile', { planWanted: true })
    assert.deepEqual([saved.status, 'supportCode' in saved.json.profile], [200, false])
    assert.equal((await browser.me()).user.supportCode, user.supportCode)
    const stranger = createBrowser(app)
    for (const headers of [{ authorization: `Bearer ${user.supportCode}` }, { cookie: `sc_session=${user.supportCode}` }]) {
      assert.equal((await stranger.get('/me', { headers })).json.user, null)
    }
  })

  it('is not given to a sample runner, and a database fault does not break the page', async () => {
    const app = createTestApp()
    const visitor = createBrowser(app)
    await visitor.post('/demo')
    assert.equal((await visitor.me()).user.supportCode, null)

    const browser = await signedIn(app)
    const { mergeProfile } = app.store
    app.store.mergeProfile = async (id, patch, defaults) => {
      if (defaults?.supportCode) throw new Error('down')
      return mergeProfile(id, patch, defaults)
    }
    const me = await browser.me()
    assert.deepEqual([me.user.supportCode, me.connections.length], [null, 1])
    assert.deepEqual(app.logs, [{ where: 'support code', name: 'Error', code: null }])
    app.store.mergeProfile = mergeProfile
    assert.equal(isSupportCode((await browser.me()).user.supportCode), true)
  })

  it('is kept by the real database function when two requests arrive together', async () => {
    const client = createFakeSupabase()
    const store = createSupabaseStore({ getClient: () => client })
    const user = await store.createUser({ displayName: 'Asha' })
    await store.mergeProfile(user.id, { planWanted: true }, { supportCode: 'AAAA-BBBB' })
    await store.mergeProfile(user.id, {}, { supportCode: 'CCCC-DDDD' })
    assert.deepEqual((await store.getUser(user.id)).profile, { supportCode: 'AAAA-BBBB', planWanted: true })
  })

  it('is looked up in docs/INCIDENTS.md the way it is stored', () => {
    const page = readFileSync(new URL('../../docs/INCIDENTS.md', import.meta.url), 'utf8')
    assert.equal(page.includes("where profile->>'supportCode' = upper('"), true)
  })
})

describe('settings that are on or off', () => {
  it('are read however people write them, and refused by name when they are something else', () => {
    for (const on of ['true', 'TRUE', 'True', '1', 'yes', ' on ']) assert.equal(readSwitch(on), true, on)
    for (const off of ['false', 'FALSE', '0', 'no', 'Off', '', undefined]) assert.equal(readSwitch(off), false, String(off))
    for (const odd of ['treu', 'enabled', '2']) assert.equal(readSwitch(odd), null, odd)

    const env = { SESSION_SECRET: 's'.repeat(40), TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), APP_BASE_URL: 'https://run.example' }
    assert.equal(readConfig({ ...env, DEMO_MODE: 'TRUE' }).demoMode, true)
    assert.equal(readConfig({ ...env, DEMO_MODE: '1' }).demoMode, true)
    assert.equal(readConfig({ ...env, DEMO_MODE: 'False' }).demoMode, false)
    assert.throws(() => readConfig({ ...env, DEMO_MODE: 'treu' }), /DEMO_MODE must be true or false\.$/)
    assert.throws(() => readConfig({ ...env, DEMO_MODE: 'maybe' }), (error) => /DEMO_MODE must be true or false/.test(error.message) && !error.message.includes('maybe'))
    // Settings the old app had. Nothing reads them, so whatever they hold stops nothing.
    const leftOver = { GROQ_API_KEY: 'left-over-key', GROQ_MODEL: 'left-over-model', GARMIN_AI_ALLOWED: 'maybe', FITBIT_AI_ALLOWED: 'maybe' }
    assert.deepEqual(readConfig({ ...env, ...leftOver }), readConfig(env))
    assert.deepEqual(settingProblems({ ...env, STORE: 'sample', DEMO_MODE: 'treu' }), ['DEMO_MODE must be true or false.'])

    assert.deepEqual(readNightly('TRUE'), { hour: 1, minute: 30 })
    assert.deepEqual(readNightly('1'), { hour: 1, minute: 30 })
    assert.equal(readNightly('No'), null)
    assert.deepEqual(readNightly('22:05'), { hour: 22, minute: 5 })
    assert.throws(() => readNightly('nightly'), /NIGHTLY_SYNC must be/)
  })
})

describe('a server that cannot listen', () => {
  it('says what to change, in plain words', () => {
    const failed = (code, syscall = 'listen') => Object.assign(new Error(`${syscall} ${code}: raw words 10.9.8.7`), { code, syscall })
    assert.match(startProblem(failed('EADDRINUSE'), 8080), /^Port 8080 is already in use\. .* set PORT to a free port\.$/)
    assert.match(startProblem(failed('EACCES'), 80), /^This account may not open port 80\./)
    for (const error of [failed('ENOTFOUND', 'getaddrinfo'), failed('EADDRNOTAVAIL')]) {
      assert.match(startProblem(error, 8080), /^HOST is not an address of this computer\./)
      assert.doesNotMatch(startProblem(error, 8080), /10\.9\.8\.7/)
    }
    assert.equal(startProblem(new Error('SESSION_SECRET is missing.'), 8080), 'SESSION_SECRET is missing.')
  })
})
