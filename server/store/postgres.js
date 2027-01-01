// A direct line to Postgres, which is how the site uses Neon. It offers the few calls that store/supabase.js makes on
// the Supabase client, so both databases share that one store. Postgres itself writes the answers as JSON: times and
// numbers arrive in the same form from both.
import pg from 'pg'

const ANSWER_MS = 8000
const PING_MS = 2000
const QUIET_MS = 5000 // after this long a connection is tried before it is used
const CONNECTIONS = 5
const LOCAL = ['localhost', '127.0.0.1', '[::1]']
/** Functions that give one value. All others give rows. */
const ONE_VALUE = new Set(['sc_count_hit', 'sc_save_prediction'])
const COMPARE = { eq: '=', lt: '<', lte: '<=', gt: '>', gte: '>=' }

/**
 * What the driver needs from DATABASE_URL, or null when it is no Postgres address. The settings after `?` are not
 * passed on: outside this machine the connection is always encrypted and the server's certificate always checked.
 */
export const readDatabaseUrl = (value) => {
  try {
    const url = new URL(value)
    const database = decodeURIComponent(url.pathname.slice(1))
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !database) return null
    const isLocal = LOCAL.includes(url.hostname)
    return {
      host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 5432), database,
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
      ssl: isLocal ? false : { rejectUnauthorized: true },
      enableChannelBinding: !isLocal && url.searchParams.get('channel_binding') === 'require',
    }
  } catch {
    return null
  }
}

/** A mistake Postgres itself reports leaves the connection fine. Anything else (cut off, no answer) does not. */
const isFromPostgres = (error) => typeof error?.severity === 'string' && !/^(08|57P)/.test(error.code ?? '')

/** A few connections, kept for the next question. `use(work)` lends one out. */
export const createPool = (config, options = {}) => {
  const pool = new pg.Pool({
    max: CONNECTIONS, idleTimeoutMillis: 10_000, connectionTimeoutMillis: ANSWER_MS, query_timeout: ANSWER_MS,
    keepAlive: true, allowExitOnIdle: true, ...options, ...config,
  })
  // A connection that ends while nobody uses it is normal: Neon sleeps after five quiet minutes. Unheard, it would
  // stop the whole server.
  pool.on('error', () => {})
  const usedAt = new WeakMap()

  /** One that still answers. A server that was asleep itself does not notice that its connections have ended. */
  const take = async () => {
    for (;;) {
      const client = await pool.connect()
      if (!usedAt.has(client) || Date.now() - usedAt.get(client) < QUIET_MS) return client
      try {
        await client.query({ text: 'select 1', query_timeout: PING_MS })
        return client
      } catch {
        client.release(true)
      }
    }
  }
  return {
    async use(work) {
      const client = await take()
      let isBroken = false
      const noteEnd = () => { isBroken = true }
      client.on('error', noteEnd)
      try {
        return await work(client)
      } catch (error) {
        isBroken ||= !isFromPostgres(error)
        throw error
      } finally {
        client.off('error', noteEnd)
        usedAt.set(client, Date.now())
        client.release(isBroken)
      }
    },
    end: () => pool.end(),
  }
}

const name = (text) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(text)) throw new Error('Not the name of a table or column')
  return `"${text}"`
}
const names = (list) => list.split(',').map((item) => name(item.trim()))
/** `*`, or `a,b`, or `new_name:a`, as columns of the table, which is always called t here. */
const columns = (list) =>
  list.split(',').map((item) => {
    if (item.trim() === '*') return 't.*'
    const [first, second] = item.trim().split(':')
    return second ? `t.${name(second)} as ${name(first)}` : `t.${name(first)}`
  }).join(', ')

/** One question, built up call by call and asked when it is awaited. Values are only ever sent beside the SQL. */
class Question {
  #ask
  #source
  #kind = 'select'
  #columns = null
  #body = null
  #conflict = ''
  #where = []
  #order = []
  #range = ''
  #values = []
  #rowsWanted = 'many'

  constructor(ask, source, values = []) {
    this.#ask = ask
    this.#source = source
    this.#values = values
  }

  #value(value) {
    this.#values.push(value ?? null)
    return `$${this.#values.length}`
  }
  #filter(column, operator, value) {
    this.#where.push(`t.${name(column)} ${operator} ${this.#value(value)}`)
    return this
  }

  select(list = '*') { this.#columns = columns(list); return this }
  insert(body) { this.#kind = 'insert'; this.#body = body; return this }
  update(body) { this.#kind = 'update'; this.#body = body; return this }
  delete() { this.#kind = 'delete'; return this }
  upsert(body, { onConflict, ignoreDuplicates = false }) {
    this.#conflict = { target: names(onConflict).join(', '), ignoreDuplicates }
    return this.insert(body)
  }
  eq(column, value) { return this.#filter(column, '=', value) }
  lt(column, value) { return this.#filter(column, '<', value) }
  gte(column, value) { return this.#filter(column, '>=', value) }
  in(column, list) { this.#where.push(`t.${name(column)} = any (${this.#value([...list])})`); return this }
  /** `a.is.null,b.lte."value"`: either of them. */
  or(text) {
    const parts = text.match(/(?:"[^"]*"|[^,"])+/g).map((part) => {
      const [, column, operator, value] = part.match(/^(\w+)\.(\w+)\.(.*)$/s) ?? []
      if (operator === 'is' && value === 'null') return `t.${name(column)} is null`
      if (!COMPARE[operator]) throw new Error('Not a condition this client knows')
      return `t.${name(column)} ${COMPARE[operator]} ${this.#value(value.replace(/^"|"$/g, ''))}`
    })
    this.#where.push(`(${parts.join(' or ')})`)
    return this
  }
  order(column, { ascending = true, nullsFirst } = {}) {
    this.#order.push(`t.${name(column)} ${ascending ? 'asc' : 'desc'}${nullsFirst === undefined ? '' : nullsFirst ? ' nulls first' : ' nulls last'}`)
    return this
  }
  range(from, to) { this.#range = ` limit ${this.#value(to - from + 1)} offset ${this.#value(from)}`; return this }
  single() { this.#rowsWanted = 'one'; return this }
  maybeSingle() { this.#rowsWanted = 'one or none'; return this }

  #sql() {
    const where = this.#where.length ? ` where ${this.#where.join(' and ')}` : ''
    const returning = this.#columns ? ` returning ${this.#columns}` : ''
    if (this.#kind === 'select') {
      return `select ${this.#columns ?? 't.*'} from ${this.#source} as t${where}${this.#order.length ? ` order by ${this.#order.join(', ')}` : ''}${this.#range}`
    }
    if (this.#kind === 'insert') {
      const rows = [this.#body].flat()
      // A field that is undefined is left to the column's default, as it is when it goes through JSON.
      const keys = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => row[key] !== undefined)))].map(name)
      const { target, ignoreDuplicates } = this.#conflict
      const conflict = !target ? '' : ` on conflict (${target}) do ${ignoreDuplicates ? 'nothing' : `update set ${keys.map((key) => `${key} = excluded.${key}`).join(', ')}`}`
      return `insert into ${this.#source} as t (${keys.join(', ')}) select ${keys.map((key) => `b.${key}`).join(', ')} ` +
        `from json_populate_recordset(null::${this.#source}, ${this.#value(JSON.stringify(rows))}::json) as b${conflict}${returning}`
    }
    // No call in the store means every row of a table. One that does is a mistake.
    if (!where) throw new Error('A change needs a condition')
    if (this.#kind === 'delete') return `delete from ${this.#source} as t${where}${returning}`
    const keys = Object.keys(this.#body).filter((key) => this.#body[key] !== undefined).map(name)
    return `update ${this.#source} as t set ${keys.map((key) => `${key} = b.${key}`).join(', ')} ` +
      `from json_populate_record(null::${this.#source}, ${this.#value(JSON.stringify(this.#body))}::json) as b${where}${returning}`
  }

  async #run() {
    const sql = this.#sql()
    const hasRows = this.#kind === 'select' || this.#columns
    const text = hasRows ? `with sc_row as (${sql}) select coalesce(json_agg(sc_row), '[]'::json) as rows from sc_row` : sql
    const answer = await this.#ask(text, this.#values)
    if (!hasRows) return null
    const { rows } = answer[0]
    if (this.#rowsWanted === 'many') return rows
    if (rows.length > 1 || (!rows.length && this.#rowsWanted === 'one')) throw Object.assign(new Error('Not one row'), { code: 'ONE_ROW' })
    return rows[0] ?? null
  }

  /** The Supabase client never throws for a fault in the database either: it gives { data, error }. */
  then(done, failed) {
    return this.#run().then((data) => ({ data, error: null }), (error) => ({ data: null, error: { code: error.code ?? 'no_answer' } })).then(done, failed)
  }
}

/** `ask(text, values)` gives rows. */
export const createPostgresClient = ({ ask }) => ({
  from: (table) => new Question(ask, `public.${name(table)}`),
  rpc: (fn, args) => {
    // A list or an object is JSON in every function we have. Left alone, the driver would turn a list into an array.
    const values = Object.values(args).map((value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : (value ?? null)))
    const call = `public.${name(fn)}(${Object.keys(args).map((key, i) => `${name(key)} => $${i + 1}`).join(', ')})`
    if (!ONE_VALUE.has(fn)) return new Question(ask, call, values)
    return ask(`select to_json(${call}) as value`, values)
      .then((rows) => ({ data: rows[0].value, error: null }), (error) => ({ data: null, error: { code: error.code ?? 'no_answer' } }))
  },
})

const connect = (env, options) => {
  const config = readDatabaseUrl(env.DATABASE_URL)
  if (!config) throw new Error('STORE=neon needs DATABASE_URL, the connection string from Neon.')
  return createPool(config, options)
}

export const createNeonClient = (env) => {
  const pool = connect(env)
  return createPostgresClient({ ask: (text, values) => pool.use(async (client) => (await client.query(text, values)).rows) })
}

/** For the scripts: runs `work(ask)` on a connection of its own and closes it. */
export const withDatabase = async (env, work) => {
  // Bringing a full database up to date can take longer than any page may.
  const pool = connect(env, { query_timeout: 120_000 })
  try {
    return await pool.use((client) => work(async (text, values) => (await client.query(text, values)).rows))
  } finally {
    await pool.end()
  }
}
