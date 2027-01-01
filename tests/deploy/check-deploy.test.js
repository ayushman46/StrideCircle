import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setUpDatabase } from '../../scripts/setup-database.js'
import { addedColumnsIn, checkDeploy, deployWarnings, tablesIn } from '../../scripts/check-deploy.js'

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
  VERCEL: '1',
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

test('asks for a long CRON_SECRET, and only where there is a nightly job', async () => {
  assert.match((await checkDeploy({ ...full, CRON_SECRET: 'c'.repeat(31) }, { sql, fetcher: answering(200) })).join(' '), /CRON_SECRET is missing or shorter than 32/)
  assert.doesNotMatch((await checkDeploy({ ...full }, { sql, fetcher: answering(200) })).join(' '), /CRON_SECRET/)
  assert.doesNotMatch((await checkDeploy({ ...sample, CRON_SECRET: 'short' }, { sql, fetcher: answering(200) })).join(' '), /CRON_SECRET/)
})

test('settings left over from the old app are ignored: no problem, no warning, and never read', async () => {
  const leftOver = { GROQ_API_KEY: 'left-over-key', GROQ_MODEL: 'left-over-model', GARMIN_AI_ALLOWED: 'maybe', FITBIT_AI_ALLOWED: 'maybe' }
  const read = []
  const watched = (env) => new Proxy(env, { get: (target, name) => (read.push(name), target[name]) })
  assert.deepEqual(await checkDeploy(watched({ ...sample, ...leftOver }), { sql }), [])
  assert.deepEqual(await checkDeploy(watched({ ...full, ...leftOver }), { sql, fetcher: answering(200) }), [])
  assert.deepEqual(deployWarnings(watched({ ...sample, ...leftOver })), [])
  assert.ok(read.includes('STORE'))
  assert.deepEqual(read.filter((name) => Object.hasOwn(leftOver, name)), [])
})

test('a site with real runners has to know who runs it, for the privacy page', async () => {
  const problems = async (env) => (await checkDeploy(env, { sql, fetcher: answering(200) })).join(' ')
  const { VERCEL, ...elsewhere } = full
  assert.match(await problems(elsewhere), /^HOSTED_BY is missing\./)
  assert.match(await problems({ ...elsewhere, HOSTED_BY: '  ' }), /^HOSTED_BY is missing\./)
  assert.equal(await problems({ ...elsewhere, HOSTED_BY: 'Google Cloud' }), '')
  assert.equal(await problems({ ...elsewhere, VERCEL }), '')
  assert.equal(await problems(sample), '')
})

test('memory is never allowed in production', async () => {
  assert.equal((await checkDeploy({ ...sample, STORE: 'memory' }, { sql })).length, 1)
})

test('sample mode passes without a database and never calls one', async () => {
  const fetcher = async () => assert.fail('no request expected')
  assert.deepEqual(await checkDeploy(sample, { sql, fetcher }), [])
})

test('asks for every table, every added column and one function, and passes only when all answer', async () => {
  const asked = []
  const fetcher = async (url, init) => {
    assert.ok(['GET', undefined].includes(init.method))
    asked.push(`${url.pathname}${url.search}`.replace('/rest/v1/', ''))
    return new Response('[]')
  }
  assert.deepEqual(await checkDeploy(full, { sql, fetcher }), [])
  assert.deepEqual(asked, [
    ...tablesIn(sql).map((table) => `${table}?select=*&limit=0`),
    ...addedColumnsIn(sql).map(([table, column]) => `${table}?select=${column}&limit=0`),
    'rpc/sc_fastest_sec?p_m=5000',
  ])
  // Each of them alone is enough to stop the build, and is named.
  for (const part of asked) {
    const without = async (url) => new Response('', { status: `${url.pathname}${url.search}`.endsWith(`/${part}`) ? 400 : 200 })
    const [problem, ...others] = await checkDeploy(full, { sql, fetcher: without })
    assert.deepEqual(others, [])
    const [, name, column] = part.match(/^(?:rpc\/)?(\w+)\?(?:select=(\w+))?/)
    assert.ok(problem.includes(column ? `${name}.${column} ` : `${name} `), problem)
    assert.match(problem, /sql\/001_stride_circle\.sql/)
  }
})

test('finds the columns that came later, one by one', () => {
  const columns = addedColumnsIn(sql).map((parts) => parts.join('.'))
  for (const name of ['sc_connections.sync_free_at', 'sc_connections.caught_up_at', 'sc_runs.fast_splits']) assert.ok(columns.includes(name), name)
  assert.equal(columns.length, sql.replace(/--.*$/gm, '').match(/add column/gi).length)
})

test('the function it asks for is in the setup script, takes that parameter and only calculates', () => {
  assert.match(sql, /create or replace function sc_fastest_sec\(p_m double precision\) returns double precision\s+language sql immutable/)
})

// Vercel says where the site really is, as a bare host name.
const moved = { VERCEL_PROJECT_PRODUCTION_URL: 'my-site.example.com' }
const hostOnly = (answer) => async (url) => {
  if (url.host === 'db.example.com') return new Response('[]')
  assert.equal(url.href, 'https://example.com/api/me')
  return answer()
}

test('with real runners, stops when APP_BASE_URL is not where the site is, and names both hosts and the setting', async () => {
  const lost = () => {
    throw new TypeError(`fetch failed ${SECRET}`)
  }
  const elsewhere = () => new Response(null, { status: 308, headers: { location: 'https://my-site.example.com/api/me' } })
  for (const answer of [lost, elsewhere, () => new Response('', { status: 404 })]) {
    const problems = await checkDeploy({ ...full, ...moved }, { sql, fetcher: hostOnly(answer) })
    assert.equal(problems.length, 1)
    assert.match(problems[0], /names example\.com, .* at my-site\.example\.com/)
    assert.match(problems[0], /Change APP_BASE_URL to https:\/\/my-site\.example\.com\./)
    assert.doesNotMatch(problems[0], new RegExp(SECRET))
  }
})

test('accepts a second domain where the site answers, the same host, and a Vercel that says nothing', async () => {
  assert.deepEqual(await checkDeploy({ ...full, ...moved }, { sql, fetcher: hostOnly(() => new Response('{}')) }), [])
  const never = hostOnly(() => assert.fail('no request expected'))
  for (const said of ['example.com', 'EXAMPLE.com', 'https://example.com/', '', ' ', 'not a host', undefined]) {
    assert.deepEqual(await checkDeploy({ ...full, VERCEL_PROJECT_PRODUCTION_URL: said }, { sql, fetcher: never }), [], String(said))
  }
})

test('in sample mode the same mismatch is a warning: nobody is asked and the build goes on', async () => {
  const fetcher = async () => assert.fail('no request expected')
  assert.deepEqual(await checkDeploy({ ...sample, ...moved }, { sql, fetcher }), [])
  assert.match(deployWarnings({ ...sample, ...moved }).join(), /example\.com, .*my-site\.example\.com.*APP_BASE_URL/)
  for (const env of [sample, { ...full, ...moved }, { ...sample, ...moved, VERCEL_ENV: 'preview' }, {}]) assert.deepEqual(deployWarnings(env), [])

  // As Vercel runs it. A mistake here would stop every deployment.
  const script = fileURLToPath(new URL('../../scripts/check-deploy.js', import.meta.url))
  const run = (env) => spawnSync(process.execPath, [script], { env, encoding: 'utf8' })
  const withWarning = run({ ...sample, ...moved })
  assert.deepEqual([withWarning.status, withWarning.stdout], [0, 'Deploy check passed.\n'])
  assert.match(withWarning.stderr, /^Warning: APP_BASE_URL/)
  const plain = run(sample)
  assert.deepEqual([plain.status, plain.stdout, plain.stderr], [0, 'Deploy check passed.\n', ''])
  const broken = run({ ...sample, SESSION_SECRET: 'short' })
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /SESSION_SECRET/)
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

const neon = { ...full, STORE: 'neon', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', DATABASE_URL: `postgresql://me:${SECRET}@db.example.com/stride` }
/** Lends a database that holds these places, as check-deploy.js asks for them. */
const holding = (places) => async (env, work) => work(async () => places.map((place) => ({ place })))
const everything = [...tablesIn(sql).map((table) => `${table}.`), ...addedColumnsIn(sql).map((place) => place.join('.')), 'sc_fastest_sec()']

test('neon: needs its address, and passes only with every table, added column and function', async () => {
  assert.match((await checkDeploy({ ...neon, DATABASE_URL: 'https://db.example.com' }, { sql })).join(), /DATABASE_URL/)
  assert.deepEqual(await checkDeploy(neon, { sql, lend: holding(everything) }), [])
  for (const part of everything) {
    const [problem, ...others] = await checkDeploy(neon, { sql, lend: holding(everything.filter((place) => place !== part)) })
    assert.deepEqual(others, [])
    assert.ok(problem.includes(part.replace(/\.$|\(\)$/, '')), problem)
    assert.match(problem, /npm run db:setup/)
  }
})

test('neon: a refused password and a lost project are told apart, and nothing of the address is shown', async () => {
  for (const [code, pattern] of [['28P01', /refused/], [undefined, /cannot be reached/]]) {
    const lend = async () => { throw Object.assign(new Error(`db.example.com ${SECRET}`), { code }) }
    for (const problems of [await checkDeploy(neon, { sql, lend }), (await setUpDatabase(neon, { sql, lend })).problems]) {
      assert.equal(problems.length, 1)
      assert.match(problems[0], pattern)
      assert.doesNotMatch(problems[0], /example|invented/)
    }
  }
})

test('the setup command runs the script, checks the result, and says when it stopped', async () => {
  const ran = []
  let places = []
  const lend = async (env, work) => work(async (text) => {
    if (text !== sql) return places.map((place) => ({ place }))
    ran.push(text)
    places = everything
    return undefined
  })
  assert.deepEqual(await setUpDatabase(neon, { sql, lend }), { tables: tablesIn(sql).length, problems: [] })
  assert.equal(ran.length, 1)
  assert.match((await setUpDatabase({}, { sql, lend })).problems[0], /DATABASE_URL is missing/)
  const stops = async (env, work) => work(async (text) => {
    if (text === sql) throw Object.assign(new Error(SECRET), { code: '42501' })
    return []
  })
  assert.deepEqual((await setUpDatabase(neon, { sql, lend: stops })).problems, ['The setup script stopped (42501). Nothing was changed.'])
})
