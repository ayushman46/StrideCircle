import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { checkDeploy, tablesIn } from '../../scripts/check-deploy.js'

const sql = fs.readFileSync(new URL('../../sql/001_stride_circle.sql', import.meta.url), 'utf8')
const SECRET = 'invented-service-key'
const sample = { VERCEL_ENV: 'production', STORE: 'sample', SESSION_SECRET: 's'.repeat(40), APP_BASE_URL: 'https://example.com' }
const full = {
  ...sample,
  STORE: 'supabase',
  SUPABASE_URL: 'https://db.example.com',
  SUPABASE_SERVICE_ROLE_KEY: SECRET,
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  CRON_SECRET: 'c'.repeat(32),
  VITE_CONTACT_EMAIL: 'hello@example.com',
}
const answering = (status) => async () => new Response('[]', { status })

test('finds every table in the setup script', () => {
  const tables = tablesIn(sql)
  assert.ok(tables.length >= 9)
  assert.equal(tables.length, sql.match(/create table/gi).length)
})

test('only production builds are checked', async () => {
  assert.deepEqual(await checkDeploy({ VERCEL_ENV: 'preview' }, { sql }), [])
  assert.deepEqual(await checkDeploy({}, { sql }), [])
})

test('stops a build with settings missing, and names each one', async () => {
  const problems = (await checkDeploy({ VERCEL_ENV: 'production' }, { sql })).join(' ')
  for (const name of ['STORE', 'SESSION_SECRET', 'APP_BASE_URL']) assert.match(problems, new RegExp(name))
  const noDatabase = (await checkDeploy({ ...sample, STORE: 'supabase' }, { sql })).join(' ')
  for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'TOKEN_ENCRYPTION_KEY', 'CRON_SECRET', 'VITE_CONTACT_EMAIL']) assert.match(noDatabase, new RegExp(name))
})

test('memory is never allowed in production', async () => {
  assert.equal((await checkDeploy({ ...sample, STORE: 'memory' }, { sql })).length, 1)
})

test('sample mode passes without a database and never calls one', async () => {
  const fetcher = async () => assert.fail('no request expected')
  assert.deepEqual(await checkDeploy(sample, { sql, fetcher }), [])
})

test('asks for every table, and passes only when all answer', async () => {
  const asked = []
  const fetcher = async (url) => (asked.push(url.pathname), new Response('[]'))
  assert.deepEqual(await checkDeploy(full, { sql, fetcher }), [])
  assert.equal(asked.length, tablesIn(sql).length)
})

test('explains a missing table, a refused key and a lost project without showing the key', async () => {
  const lost = async () => {
    throw new TypeError(`fetch failed ${SECRET}`)
  }
  for (const [fetcher, pattern] of [[answering(404), /sc_users/], [answering(401), /refused/], [lost, /cannot be reached/]]) {
    const problems = (await checkDeploy(full, { sql, fetcher })).join('\n')
    assert.match(problems, pattern)
    assert.doesNotMatch(problems, new RegExp(SECRET))
  }
})

test('sends older keys in both headers and newer keys only as apikey', async () => {
  for (const [key, both] of [['eyJinvented', true], ['sb_secret_invented', false]]) {
    const seen = []
    const fetcher = async (url, { headers }) => (seen.push(headers), new Response('[]'))
    await checkDeploy({ ...full, SUPABASE_SERVICE_ROLE_KEY: key }, { sql, fetcher })
    assert.ok(seen.every((headers) => headers.apikey === key && Boolean(headers.authorization) === both))
  }
})
