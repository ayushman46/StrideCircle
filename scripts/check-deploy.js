/**
 * Runs before every Vercel production build. If the site could not work, the build fails and Vercel keeps
 * serving the last good version. Prints names of settings only, never their values.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { switchProblems } from '../server/lib/config.js'

const TIMEOUT_MS = 15_000

const isBase64Of32Bytes = (value) =>
  /^[A-Za-z0-9+/_-]+=*$/.test(value) && Buffer.from(value, 'base64').length === 32

/** Every sc_ table the setup script creates, so a new table can never be forgotten here. */
export const tablesIn = (sql) =>
  [...sql.matchAll(/^create table if not exists (?:public\.)?(sc_[a-z_]+)/gim)].map((match) => match[1])

export const settingProblems = (env) => {
  const problems = []
  if (!['supabase', 'sample'].includes(env.STORE)) problems.push('STORE must be "supabase", or "sample" to show only the sample runner.')
  if ((env.SESSION_SECRET ?? '').length < 32) problems.push('SESSION_SECRET is missing or shorter than 32 characters.')
  const address = URL.canParse(env.APP_BASE_URL ?? '') ? new URL(env.APP_BASE_URL) : null
  if (address?.protocol !== 'https:') problems.push('APP_BASE_URL must be the https address of the site.')
  problems.push(...switchProblems(env))
  if (env.STORE === 'supabase') {
    for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!env[name]) problems.push(`${name} is missing.`)
    const keys = (env.TOKEN_ENCRYPTION_KEY ?? '').split(',') // "<new>,<old>" while one replaces the other
    if (keys.length > 2 || !keys.every((key) => isBase64Of32Bytes(key.trim()))) problems.push('TOKEN_ENCRYPTION_KEY must be 32 bytes in base64.')
    if ((env.CRON_SECRET ?? '').length < 16) problems.push('CRON_SECRET is missing or shorter than 16 characters.')
    if (!/^[^\s@]+@[^\s@]+$/.test(env.VITE_CONTACT_EMAIL ?? '')) problems.push('VITE_CONTACT_EMAIL is missing. Real runners need someone to write to.')
  }
  return problems
}

export const tableProblems = async (env, tables, fetcher = fetch) => {
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  // Older keys are JWTs and go in both headers. Newer sb_secret_ keys are only accepted as apikey.
  const headers = key.startsWith('eyJ') ? { apikey: key, authorization: `Bearer ${key}` } : { apikey: key }
  const answers = await Promise.all(
    tables.map(async (table) => {
      try {
        const url = new URL(`/rest/v1/${table}?select=*&limit=0`, env.SUPABASE_URL)
        const response = await fetcher(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (response.ok) return null
        if (response.status === 401) return 'Supabase refused SUPABASE_SERVICE_ROLE_KEY.'
        return `Table ${table} is not ready (status ${response.status}). Run sql/001_stride_circle.sql.`
      } catch {
        return 'Supabase cannot be reached at SUPABASE_URL. Check that the project exists and is not paused.'
      }
    }),
  )
  return [...new Set(answers.filter(Boolean))]
}

export const checkDeploy = async (env, { sql, fetcher } = {}) => {
  if (env.VERCEL_ENV !== 'production') return []
  const problems = settingProblems(env)
  if (problems.length || env.STORE !== 'supabase') return problems
  return tableProblems(env, tablesIn(sql), fetcher)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sql = fs.readFileSync(new URL('../sql/001_stride_circle.sql', import.meta.url), 'utf8')
  const problems = await checkDeploy(process.env, { sql })
  if (problems.length) {
    console.error(['This version was not published, because it could not work yet:', ...problems.map((text) => `- ${text}`), 'See docs/LAUNCH.md.'].join('\n'))
    process.exitCode = 1
  } else {
    console.log('Deploy check passed.')
  }
}
