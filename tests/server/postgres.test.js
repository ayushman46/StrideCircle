// The direct line to Postgres, as the site uses it on Neon. The first part needs no database. The second runs with
// `npm run test:postgres`, which also runs the whole store contract over this line.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createPool, createPostgresClient, readDatabaseUrl } from '../../server/store/postgres.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { onPostgres } from '../support/postgres/client.js'

const recorder = (rows = []) => {
  const asked = []
  const ask = async (text, values) => {
    asked.push({ text, values })
    return [{ rows }]
  }
  return { asked, client: createPostgresClient({ ask }) }
}

describe('the address of the database', () => {
  it('is encrypted and checked everywhere but on this machine, whatever the address says', () => {
    const away = readDatabaseUrl('postgresql://me:p%40ss@ep-a-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=disable&channel_binding=require')
    assert.deepEqual(away, {
      host: 'ep-a-pooler.ap-southeast-1.aws.neon.tech', port: 5432, database: 'neondb', user: 'me', password: 'p@ss',
      ssl: { rejectUnauthorized: true }, enableChannelBinding: true,
    })
    for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(readDatabaseUrl(`postgres://me@${host}:5433/x`).ssl, false)
    assert.ok(readDatabaseUrl('postgres://me@localhost.example.com/x').ssl)
  })

  it('is refused when it is something else', () => {
    for (const value of [undefined, '', 'x', 'https://me@db.example/x', 'postgres://db.example/x', 'postgres://me@db.example', 'postgres://me:%zz@db.example/x']) {
      assert.equal(readDatabaseUrl(value), null, String(value))
    }
  })
})

describe('questions to Postgres', () => {
  it('never puts a value into the SQL', async () => {
    const evil = `x'; drop table sc_users; --`
    const { asked, client } = recorder([{ id: 1 }])
    await client.from('sc_users').select('*').eq('id', evil).in('kind', [evil]).or(`a.is.null,b.lte."${evil}"`).order('id').range(0, 9)
    await client.from('sc_users').insert({ display_name: evil }).select().single()
    await client.from('sc_users').update({ display_name: evil }).eq('id', evil)
    await client.from('sc_users').upsert([{ key: evil }], { onConflict: 'key' })
    await client.from('sc_users').delete().eq('id', evil).select('id')
    await client.rpc('sc_count_hit', { p_key: evil })
    await client.rpc('sc_ranges_before', { p_races: [{ a: evil }] })
    assert.equal(asked.length, 7)
    for (const { text, values } of asked) {
      assert.doesNotMatch(text, /drop/)
      assert.match(JSON.stringify(values), /drop table/)
    }
  })

  it('refuses a name that is not plain, and a change to every row', async () => {
    const { asked, client } = recorder()
    assert.throws(() => client.from('sc_users; drop table x'))
    assert.throws(() => client.from('sc_users').select('a"b'))
    assert.throws(() => client.from('sc_users').or('a.like.b'))
    for (const query of [client.from('sc_users').delete(), client.from('sc_users').update({ a: 1 })]) assert.ok((await query).error)
    assert.deepEqual(asked, [])
  })

  it('gives the code of a fault and never its words', async () => {
    const client = createPostgresClient({ ask: async () => { throw Object.assign(new Error('Key (note)=(secret)'), { code: '23505', detail: 'secret' }) } })
    for (const answer of [await client.from('sc_users').select('*'), await client.rpc('sc_count_hit', {}), await client.rpc('sc_accuracy', {})]) {
      assert.deepEqual(answer, { data: null, error: { code: '23505' } })
    }
  })

  it('a server that is not there is an ordinary database fault', async () => {
    const pool = createPool(readDatabaseUrl('postgres://me@127.0.0.1:1/x'))
    const store = createSupabaseStore({
      getClient: () => createPostgresClient({ ask: (text, values) => pool.use(async (client) => (await client.query(text, values)).rows) }),
    })
    await assert.rejects(store.getUser('00000000-0000-4000-8000-000000000000'), (error) => error.code === 'database' && !/127/.test(error.message))
    await pool.end()
  })
})

describe('connections', { skip: !onPostgres && 'needs npm run test:postgres' }, () => {
  const open = (options) => createPool(readDatabaseUrl(process.env.POSTGRES_TEST_URL), options)
  const pid = (pool) => pool.use(async (client) => (await client.query('select pg_backend_pid() as pid')).rows[0].pid)
  const end = async (id) => {
    const other = open()
    await other.use((client) => client.query('select pg_terminate_backend($1)', [id]))
    await other.end()
  }

  it('one that the database ended while nobody used it is replaced', async () => {
    const pool = open()
    const first = await pid(pool)
    await end(first)
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.notEqual(await pid(pool), first)
    await pool.end()
  })

  it('one that ended unnoticed, while the server itself slept, is found out before it is used', async (t) => {
    const pool = open()
    const first = await pid(pool)
    // As after a long sleep: the connection is dead, and the pool has not heard of it.
    await pool.use(async (client) => { client.query = async () => { throw new Error('Connection terminated unexpectedly') } })
    t.mock.method(Date, 'now', () => new Date().getTime() + 60_000)
    assert.notEqual(await pid(pool), first)
    await pool.end()
  })

  it('a mistake in a question leaves the connection in use, a lost one does not', async () => {
    const pool = open()
    const first = await pid(pool)
    await assert.rejects(pool.use((client) => client.query('select nothing')), { code: '42703' })
    assert.equal(await pid(pool), first)
    await assert.rejects(pool.use((client) => client.query('select pg_terminate_backend(pg_backend_pid())')))
    assert.notEqual(await pid(pool), first)
    await pool.end()
  })

  it('a question without an answer is given up, and its connection with it', async () => {
    const pool = open({ query_timeout: 150 })
    const first = await pid(pool)
    await assert.rejects(pool.use((client) => client.query('select pg_sleep(1)')))
    assert.notEqual(await pid(pool), first)
    await pool.end()
  })
})
