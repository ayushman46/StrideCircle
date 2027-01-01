// npm run test:postgres [contract] [api] [browser] [supabase]
//
// Runs the tests that normally use the memory store on a real Postgres, through the database driver:
// the store contract, the API suites and the browser suite, straight to Postgres as on Neon. `supabase` runs the
// contract and the API suites once more through a stand-in for the Supabase API. POSTGRES_URL says where Postgres is
// (default postgres://postgres@127.0.0.1:5432/postgres) and must be on this machine. It needs a role that may
// create databases and roles. Everything it makes is named stride_t_* or stride_template_* and is removed at the end.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { startStandIn } from './stand-in.js'
import { Conn } from './wire.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const LOCAL = ['127.0.0.1', 'localhost', '[::1]']
const ROLES = ['anon', 'authenticated', 'service_role']
const API_SUITES = ['routes', 'sync', 'connect', 'limits', 'window', 'http'].map((name) => `tests/server/${name}.test.js`)

/** Only a database on this machine: these tests create and drop databases, and must never reach a real project. */
export const readAddress = (address) => {
  let url
  try {
    url = new URL(address)
  } catch {
    throw new Error('POSTGRES_URL is not an address. Example: postgres://postgres:secret@127.0.0.1:5432/postgres')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('POSTGRES_URL must start with postgres://')
  if (!LOCAL.includes(url.hostname)) throw new Error(`POSTGRES_URL must be on this machine (127.0.0.1 or localhost), not ${url.hostname}.`)
  return {
    host: url.hostname === '[::1]' ? '::1' : url.hostname, port: Number(url.port || 5432),
    user: decodeURIComponent(url.username || 'postgres'), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)) || 'postgres',
  }
}

const run = (command, args, env) => new Promise((resolve) => {
  spawn(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } }).on('exit', (code) => resolve(code ?? 1))
})

async function main() {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ['contract', 'api', 'browser', 'supabase']
  const address = process.env.POSTGRES_URL ?? 'postgres://postgres@127.0.0.1:5432/postgres'
  const postgres = readAddress(address)
  const admin = await Conn.connect(postgres)
  const ask = async (sql) => (await admin.query(sql)).at(-1)?.rows ?? []
  console.log(`Postgres ${(await ask('show server_version'))[0].server_version} at ${postgres.host}:${postgres.port}`)

  // The three roles of a Supabase project, with the rights a project gives them on everything new.
  const madeRoles = []
  for (const role of ROLES) {
    if ((await ask(`select 1 from pg_roles where rolname = '${role}'`)).length) continue
    await ask(`create role ${role} nologin noinherit${role === 'service_role' ? ' bypassrls' : ''}`)
    madeRoles.push(role)
  }
  const templates = ['plain', 'clock'].map((kind) => `stride_template_${kind}`)
  const dropTemplates = async () => { for (const name of templates) await ask(`drop database if exists ${name} with (force)`) }
  await dropTemplates()
  let api = null
  let failed = []
  const cleanUp = async () => {
    await api?.stop().catch(() => {})
    // Databases a killed earlier run left behind go too.
    for (const { datname } of await ask("select datname from pg_database where datname like 'stride\\_t\\_%'")) {
      await ask(`drop database if exists "${datname}" with (force)`)
    }
    await dropTemplates()
    // Another database on this Postgres may use a role by now. It stays then.
    for (const role of madeRoles) await ask(`drop role if exists ${role}`).catch((error) => console.log(`The role ${role} was left: ${error.message}`))
    admin.end()
  }
  process.once('SIGINT', () => cleanUp().finally(() => process.exit(130)))

  try {
    for (const name of templates) {
      await ask(`create database ${name}`)
      const inside = await Conn.connect({ ...postgres, database: name })
      await inside.query(`create extension if not exists pgcrypto; grant usage on schema public to ${ROLES};
        alter default privileges in schema public grant all on tables to ${ROLES};
        alter default privileges in schema public grant all on sequences to ${ROLES};
        alter default privileges in schema public grant all on functions to ${ROLES}`)
      // The shipped script, as it is. Twice, because it must be safe to run again.
      await inside.query(read('../../../sql/001_stride_circle.sql'))
      await inside.query(read('../../../sql/001_stride_circle.sql'))
      // Only for tests that steer the clock: now() in the script's defaults and functions follows the test.
      if (name.endsWith('clock')) await inside.query(read('./clock.sql'))
      inside.end()
    }
    api = await startStandIn({ postgres })
    const env = { POSTGRES_TEST_API: api.url, POSTGRES_TEST_URL: address, POSTGRES_TEST_WAY: 'direct' }
    const contract = ['tests/server/store.test.js', 'tests/server/postgres.test.js']
    const steps = {
      contract: () => run(process.execPath, ['--test', ...contract], env),
      api: () => run(process.execPath, ['--test', '--test-concurrency=2', ...API_SUITES], env),
      browser: () => run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'tests/e2e/playwright.config.js'], {
        ...env, E2E_STORE: 'postgres',
      }),
      supabase: () => run(process.execPath, ['--test', '--test-concurrency=2', contract[0], ...API_SUITES], { ...env, POSTGRES_TEST_WAY: 'api' }),
    }
    for (const step of wanted) {
      if (!steps[step]) throw new Error(`Unknown part "${step}". Choose from: ${Object.keys(steps).join(', ')}.`)
      console.log(`\n== ${step}, on Postgres`)
      if ((await steps[step]()) !== 0) failed.push(step)
      await api.dropAll()
    }
    const { requests, refused, errors } = api.stats
    const faults = errors.filter((entry) => entry.status >= 500)
    console.log(`\n${requests} requests to the database API. Refused as unknown to the stand-in: ${refused.length}. Server faults: ${faults.length}.`)
    for (const entry of [...refused, ...faults].slice(0, 10)) console.log(`  ${entry.status} ${entry.code} ${entry.message} <- ${entry.request}`)
    // A request the stand-in does not know proves nothing either way, so it fails the run.
    if (refused.length) failed.push('stand-in')
  } finally {
    await cleanUp()
  }
  console.log(failed.length ? `\nFailed on Postgres: ${failed.join(', ')}` : '\nAll passed on Postgres.')
  process.exitCode = failed.length ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.code === 'ECONNREFUSED' || error.code === 'CONN' ? `No Postgres answers there: ${error.message}` : error.code ? error : error.message)
    process.exitCode = 1
  })
}
