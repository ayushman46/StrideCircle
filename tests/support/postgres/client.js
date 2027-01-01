// The database driver on a fresh Postgres database, for a test that would otherwise get the memory store.
// POSTGRES_TEST_API and POSTGRES_TEST_URL are set by run.js (npm run test:postgres): the stand-in it started, which
// also makes and drops the databases, and Postgres itself. POSTGRES_TEST_WAY says which of the two carries the
// questions: `direct`, as the site talks to Neon, or `api`, as it talks to Supabase.
import { createClient } from '@supabase/supabase-js'
import { createPool, createPostgresClient, readDatabaseUrl } from '../../../server/store/postgres.js'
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

const LOCAL = /^postgres(ql)?:\/\/[^/]*@?(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//
/** The client the site uses on Neon, on a database of its own. Same options and answers as the one below. */
const directClient = ({ now, database } = {}) => {
  let pool = null
  const open = async () => {
    const address = process.env.POSTGRES_TEST_URL ?? ''
    if (!LOCAL.test(address)) throw new Error('POSTGRES_TEST_URL must be on this machine.')
    const name = database ?? (await ask(`create?template=${now ? 'clock' : 'plain'}`)).name
    // Few and short-lived: a run opens hundreds of these, and Postgres takes 100 connections.
    return createPool({ ...readDatabaseUrl(address), database: name }, { max: 3, idleTimeoutMillis: 100 })
  }
  return createPostgresClient({
    ask: async (text, values) => {
      pool ??= open()
      return (await pool).use(async (client) => {
        if (now) await client.query("select set_config('test.now', $1, false)", [new Date(now()).toISOString()])
        return (await client.query(text, values)).rows
      })
    },
  })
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

const isDirect = process.env.POSTGRES_TEST_WAY === 'direct'
export const postgresStore = (options) => createSupabaseStore({ getClient: () => (isDirect ? directClient(options) : postgresClient(options)) })

/** One database that several stores share, as a site does that is started again. */
export const postgresDatabase = async ({ now }) => {
  const { name } = await ask('create?template=clock')
  return {
    newStore: () => createSupabaseStore({ getClient: () => directClient({ now, database: name }) }),
    drop: () => ask(`drop?name=${name}`),
  }
}
