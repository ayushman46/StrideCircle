/**
 * Runs before every Vercel production build. If the site could not work, the build fails and Vercel keeps
 * serving the last good version. Prints names of settings only, never their values, except for the two public host
 * names when they differ.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { DATABASES, storeProblem, switchProblems } from '../server/lib/config.js'
import { hostName } from '../shared/host.js'
import { withDatabase } from '../server/store/postgres.js'

const TIMEOUT_MS = 15_000

const isBase64Of32Bytes = (value) =>
  /^[A-Za-z0-9+/_-]+=*$/.test(value) && Buffer.from(value, 'base64').length === 32

/** Every sc_ table the setup script creates, so a new table can never be forgotten here. */
export const tablesIn = (sql) =>
  [...sql.matchAll(/^create table if not exists (?:public\.)?(sc_[a-z_]+)/gim)].map((match) => match[1])

export const settingProblems = (env) => {
  const problems = []
  if (env.STORE !== 'sample' && !DATABASES[env.STORE]) problems.push('STORE must be "neon" or "supabase", or "sample" to show only the sample runner.')
  if ((env.SESSION_SECRET ?? '').length < 32) problems.push('SESSION_SECRET is missing or shorter than 32 characters.')
  const address = URL.canParse(env.APP_BASE_URL ?? '') ? new URL(env.APP_BASE_URL) : null
  if (address?.protocol !== 'https:') problems.push('APP_BASE_URL must be the https address of the site.')
  problems.push(...switchProblems(env))
  if (DATABASES[env.STORE]) {
    const problem = storeProblem(env)
    if (problem) problems.push(problem)
    const keys = (env.TOKEN_ENCRYPTION_KEY ?? '').split(',') // "<new>,<old>" while one replaces the other
    if (keys.length > 2 || !keys.every((key) => isBase64Of32Bytes(key.trim()))) problems.push('TOKEN_ENCRYPTION_KEY must be 32 bytes in base64.')
    // It opens the nightly job and /api/status, and wrong guesses are not counted, so it has to be long.
    if ((env.CRON_SECRET ?? '').length < 32) problems.push('CRON_SECRET is missing or shorter than 32 characters. Create one with: openssl rand -hex 32')
    if (!/^[^\s@]+@[^\s@]+$/.test(env.VITE_CONTACT_EMAIL ?? '')) problems.push('VITE_CONTACT_EMAIL is missing. Real runners need someone to write to.')
    if (!hostName(env)) problems.push('HOSTED_BY is missing. Set it to the company that runs the site, for example Google Cloud: the privacy page has to name it.')
  }
  return problems
}

/** Every column that came after the first release, as [table, column]. A database made before it does not have it. */
export const addedColumnsIn = (sql) =>
  [...sql.replace(/--.*$/gm, '').matchAll(/^alter table (?:public\.)?(sc_[a-z_]+)\s+(add column if not exists [^;]+);/gim)].flatMap(
    ([, table, changes]) => [...changes.matchAll(/add column if not exists ([a-z_]+)/gi)].map(([, column]) => [table, column]),
  )

// A function as new as those columns. It only calculates: it reads no table, so asking changes and shows nothing.
export const PROBE = { name: 'sc_fastest_sec', query: 'p_m=5000' }

/** The same questions for Neon, asked of Postgres itself. `lend` gives a connection. */
export const neonProblems = async (env, sql, lend) => {
  const run = 'Run npm run db:setup.'
  try {
    return await lend(env, async (ask) => {
      const held = new Set((await ask(
        "select table_name || '.' || column_name as place from information_schema.columns where table_schema = 'public' " +
        "union all select distinct table_name || '.' from information_schema.columns where table_schema = 'public' " +
        "union all select proname || '()' from pg_proc where pronamespace = 'public'::regnamespace",
      )).map((row) => row.place))
      const missing = tablesIn(sql).filter((table) => !held.has(`${table}.`)).map((table) => `Table ${table} is missing. ${run}`)
      if (missing.length) return missing
      const older = (what) => `${what} is missing. The database is from an older version. ${run}`
      return [
        ...addedColumnsIn(sql).filter(([table, column]) => !held.has(`${table}.${column}`)).map((place) => older(`Column ${place.join('.')}`)),
        ...(held.has(`${PROBE.name}()`) ? [] : [older(`Function ${PROBE.name}`)]),
      ]
    })
  } catch (error) {
    // 28xxx: the name or the password. The message of the driver can hold the address, so it is not shown.
    return [/^28/.test(error.code ?? '') ? 'Neon refused the name or password in DATABASE_URL.' : 'Neon cannot be reached at DATABASE_URL. Check that the project exists.']
  }
}

export const databaseProblems = async (env, sql, fetcher = fetch) => {
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  // Older keys are JWTs and go in both headers. Newer sb_secret_ keys are only accepted as apikey.
  const headers = key.startsWith('eyJ') ? { apikey: key, authorization: `Bearer ${key}` } : { apikey: key }
  const ask = async (path, problem) => {
    try {
      const response = await fetcher(new URL(`/rest/v1/${path}`, env.SUPABASE_URL), { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
      if (response.ok) return null
      if (response.status === 401) return 'Supabase refused SUPABASE_SERVICE_ROLE_KEY.'
      return problem(response.status)
    } catch {
      return 'Supabase cannot be reached at SUPABASE_URL. Check that the project exists and is not paused.'
    }
  }
  const all = async (questions) => [...new Set((await Promise.all(questions)).filter(Boolean))]
  const missing = await all(tablesIn(sql).map((table) =>
    ask(`${table}?select=*&limit=0`, (status) => `Table ${table} is not ready (status ${status}). Run sql/001_stride_circle.sql.`)))
  // Without its tables there is no point in asking for the parts.
  if (missing.length) return missing
  const older = (what) => (status) =>
    `${what} is not ready (status ${status}). The database is from an older version: run sql/001_stride_circle.sql again, then wait a minute.`
  return all([
    ...addedColumnsIn(sql).map(([table, column]) => ask(`${table}?select=${column}&limit=0`, older(`Column ${table}.${column}`))),
    ask(`rpc/${PROBE.name}?${PROBE.query}`, older(`Function ${PROBE.name}`)),
  ])
}

/**
 * The two hosts, when Vercel serves the site at another one than APP_BASE_URL names. Every brand sends the runner
 * back to APP_BASE_URL after sign-in. Null when they agree, or when Vercel does not say.
 */
export const addressMismatch = ({ APP_BASE_URL, VERCEL_PROJECT_PRODUCTION_URL: vercel }) => {
  const vercelUrl = `https://${(vercel ?? '').trim().replace(/^https?:\/\//i, '')}`
  if (!vercel?.trim() || !URL.canParse(vercelUrl) || !URL.canParse(APP_BASE_URL ?? '')) return null
  const [ours, theirs] = [new URL(APP_BASE_URL).host, new URL(vercelUrl).host]
  return ours === theirs ? null : { ours, theirs }
}

/** A second domain of one's own is fine, if the site already answers there itself. */
const addressProblems = async (env, fetcher = fetch) => {
  const hosts = addressMismatch(env)
  if (!hosts) return []
  try {
    const response = await fetcher(new URL('/api/me', env.APP_BASE_URL), { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (response.status === 200) return []
  } catch {
    // Nothing answers there, which is what the message says.
  }
  return [
    `APP_BASE_URL names ${hosts.ours}, but Vercel serves this site at ${hosts.theirs}, and ${hosts.ours} does not answer as this site. ` +
      `Watch brands would send runners back to an address that does not work. Change APP_BASE_URL to https://${hosts.theirs}.`,
  ]
}

/** What is worth saying although the build goes on. Asks nobody. */
export const deployWarnings = (env) => {
  const hosts = env.VERCEL_ENV === 'production' && env.STORE === 'sample' ? addressMismatch(env) : null
  return hosts
    ? [`APP_BASE_URL names ${hosts.ours}, but Vercel serves this site at ${hosts.theirs}. The sample runner works all the same. Correct APP_BASE_URL before real runners can link a watch.`]
    : []
}

export const checkDeploy = async (env, { sql, fetcher, lend = withDatabase } = {}) => {
  if (env.VERCEL_ENV !== 'production') return []
  const problems = settingProblems(env)
  if (problems.length || !DATABASES[env.STORE]) return problems
  return (await Promise.all([addressProblems(env, fetcher), env.STORE === 'neon' ? neonProblems(env, sql, lend) : databaseProblems(env, sql, fetcher)])).flat()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sql = fs.readFileSync(new URL('../sql/001_stride_circle.sql', import.meta.url), 'utf8')
  for (const text of deployWarnings(process.env)) console.warn(`Warning: ${text}`)
  const problems = await checkDeploy(process.env, { sql })
  if (problems.length) {
    console.error(['This version was not published, because it could not work yet:', ...problems.map((text) => `- ${text}`), 'See docs/LAUNCH.md.'].join('\n'))
    process.exitCode = 1
  } else {
    console.log('Deploy check passed.')
  }
}
