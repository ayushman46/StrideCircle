// The database driver on a fresh Postgres database, for a test that would otherwise get the memory store.
// POSTGRES_TEST_API is set by run.js (npm run test:postgres) and is the address of the stand-in it started.
import { createClient } from '@supabase/supabase-js'
import { createSupabaseStore } from '../../../server/store/supabase.js'

export const API = process.env.POSTGRES_TEST_API ?? ''
export const onPostgres = Boolean(API)
/** A key as Supabase issues it, unsigned: the stand-in reads the role and checks nothing else. */
export const keyFor = (role) => `e30.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.unsigned`

const ask = async (path) => {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(API)) throw new Error('POSTGRES_TEST_API must be the local stand-in that run.js starts.')
  const response = await fetch(`${API}/admin/${path}`, { method: 'POST' })
  if (!response.ok) throw new Error(`The database stand-in refused ${path}: ${await response.text()}`)
  return response.json()
}

/**
 * A Supabase client on a database of its own, made on first use from the shipped SQL script.
 * With `now`, the database's own clock follows it, as the memory store's does.
 */
export const postgresClient = ({ now, role = 'service_role' } = {}) => {
  let name = null
  const withDatabase = async (url, init = {}) => {
    name ??= ask(`create?template=${now ? 'clock' : 'plain'}`).then((made) => made.name)
    const headers = new Headers(init.headers)
    if (now) headers.set('x-test-now', new Date(now()).toISOString())
    return fetch(String(url).replace('/db/pending/', `/db/${await name}/`), { ...init, headers })
  }
  return createClient(`${API}/db/pending`, keyFor(role), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: withDatabase },
    realtime: { transport: class NoWebSocket {} },
  })
}

export const postgresStore = (options) => createSupabaseStore({ getClient: () => postgresClient(options) })
