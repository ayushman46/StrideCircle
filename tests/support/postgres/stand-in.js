// A strict stand-in for the Supabase API (PostgREST) in front of a real Postgres, for tests only.
// One HTTP request is one transaction under the role named in the key, and the answer is JSON made by Postgres
// itself, so times and numbers arrive as they do from Supabase. Anything it does not know is refused loudly
// (code STANDIN) and never guessed at. README.md here says which behaviour is taken from PostgREST's documentation.
//   /db/<database>/rest/v1/<table>      /db/<database>/rest/v1/rpc/<function>      /admin/...
import { createServer } from 'node:http'
import { createPool } from './wire.js'

const MAX_ROWS = 1000 // Supabase's default "Max rows" (PostgREST db-max-rows)
export const TEST_DATABASE = /^stride_t_\d+_\d+$/
let postgres = null // { host, port, user, password }

const pools = new Map()
const poolFor = (database) => {
  if (!pools.has(database)) pools.set(database, createPool({ ...postgres, database }))
  return pools.get(database)
}
const admin = () => poolFor(postgres.database)
const catalog = new Map() // database -> { tables, functions }
const stats = { requests: 0, maxUrl: 0, maxUrlText: '', errors: [], refused: [], byStatus: {} }
let serial = 0

class Refuse extends Error {
  constructor(status, code, message, details = null, hint = null) { super(message); Object.assign(this, { status, code, details, hint }) }
}
const unsupported = (what) => new Refuse(400, 'STANDIN', `The stand-in does not know ${what}`)
const lit = (text) => `'${String(text).replaceAll("'", "''")}'`
const ident = (name) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw unsupported(`the name ${JSON.stringify(name)}`)
  return `"${name}"`
}

/** Splits at top-level commas. Double quotes group, a backslash escapes inside them, brackets nest. */
const splitTop = (text) => {
  const out = []; let cur = ''; let quoted = false; let depth = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (quoted && c === '\\') { cur += c + (text[i += 1] ?? ''); continue }
    if (c === '"') quoted = !quoted
    if (!quoted && c === '(') depth += 1
    if (!quoted && c === ')') depth -= 1
    if (c === ',' && !quoted && depth === 0) { out.push(cur); cur = '' } else cur += c
  }
  if (quoted || depth !== 0) throw new Refuse(400, 'PGRST100', 'Could not parse the filter: unbalanced quotes or brackets')
  out.push(cur)
  return out
}
const unquote = (text) => (text.length > 1 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1).replace(/\\(.)/g, '$1') : text)

const COMPARE = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' }
/** `expr` is what follows the column: eq.5, not.is.null, in.(a,b). `inTree` means it came from or=() / and=(). */
const condition = (rel, col, expr, inTree) => {
  let negate = false
  if (expr.startsWith('not.')) { negate = true; expr = expr.slice(4) }
  const dot = expr.indexOf('.')
  if (dot < 0) throw new Refuse(400, 'PGRST100', `Could not parse the filter on ${col}`)
  const op = expr.slice(0, dot); const raw = expr.slice(dot + 1)
  const target = `${rel}.${ident(col)}`
  let sql
  if (op === 'is') {
    if (!['null', 'true', 'false', 'unknown'].includes(raw)) throw new Refuse(400, 'PGRST100', `is. takes null, true, false or unknown`)
    sql = `${target} is ${raw}`
  } else if (op === 'in') {
    if (!raw.startsWith('(') || !raw.endsWith(')')) throw new Refuse(400, 'PGRST100', 'in. needs a list in brackets')
    const items = raw === '()' ? [] : splitTop(raw.slice(1, -1)).map(unquote)
    // As PostgREST: one array literal of unknown type, which Postgres reads as an array of the column's type.
    sql = `${target} = any (${lit(`{${items.map((item) => `"${item.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`)})`
  } else if (COMPARE[op]) {
    const value = inTree ? unquote(raw) : raw
    sql = `${target} ${COMPARE[op]} ${lit(op === 'like' || op === 'ilike' ? value.replaceAll('*', '%') : value)}`
  } else throw unsupported(`the operator ${op}`)
  return negate ? `not (${sql})` : sql
}
const tree = (rel, joiner, text) => {
  if (!text.startsWith('(') || !text.endsWith(')')) throw new Refuse(400, 'PGRST100', 'A logic filter needs brackets')
  const parts = splitTop(text.slice(1, -1)).map((part) => {
    const nested = part.match(/^(not\.)?(and|or)(\(.*\))$/s)
    if (nested) return `${nested[1] ? 'not ' : ''}${tree(rel, nested[2], nested[3])}`
    const dot = part.indexOf('.')
    if (dot < 0) throw new Refuse(400, 'PGRST100', 'Could not parse the logic filter')
    return condition(rel, part.slice(0, dot), part.slice(dot + 1), true)
  })
  return `(${parts.join(` ${joiner} `)})`
}

const selection = (rel, select) => {
  if (select === '') return `${rel}.*`
  return splitTop(select).map((item) => {
    if (item === '*') return `${rel}.*`
    if (/[()!>]/.test(item)) throw unsupported(`embedding or JSON paths in select (${item})`)
    const [, alias, col, cast] = item.match(/^(?:([A-Za-z_]\w*):)?([A-Za-z_]\w*)(?:::([a-z ]+))?$/) ?? []
    if (!col) throw new Refuse(400, 'PGRST100', `Could not parse select item ${item}`)
    return `${rel}.${ident(col)}${cast ? `::${cast}` : ''}${alias ? ` as ${ident(alias)}` : ''}`
  }).join(', ')
}

const ordering = (rel, order) => order.split(',').map((part) => {
  const [col, ...marks] = part.split('.')
  for (const mark of marks) if (!['asc', 'desc', 'nullsfirst', 'nullslast'].includes(mark)) throw new Refuse(400, 'PGRST100', `Could not parse order ${part}`)
  return `${rel}.${ident(col)} ${marks.includes('desc') ? 'desc' : 'asc'}${marks.includes('nullsfirst') ? ' nulls first' : marks.includes('nullslast') ? ' nulls last' : ''}`
}).join(', ')

const loadCatalog = async (database) => {
  if (catalog.has(database)) return catalog.get(database)
  const [tables, functions] = await poolFor(database).query(`
    select c.relname, coalesce((select string_agg(a.attname, ',' order by k.ord) from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum where i.indrelid = c.oid and i.indisprimary), '') as pk
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p');
    select p.proname, p.proretset::int as retset, t.typname as rettype, t.typtype, coalesce(array_to_string(p.proargnames[1:p.pronargs], ','), '') as names,
      coalesce((select string_agg(format_type(x, null), '|' order by o) from unnest(p.proargtypes::oid[]) with ordinality a(x, o)), '') as types,
      p.proargmodes is not null as has_out
    from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`)
  const entry = {
    tables: new Map(tables.rows.map((row) => [row.relname, { pk: row.pk ? row.pk.split(',') : [] }])),
    functions: functions.rows.map((row) => ({
      name: row.proname, set: row.retset === '1', rettype: row.rettype, typtype: row.typtype, hasOut: row.has_out === 't',
      names: row.names ? row.names.split(',') : [], types: row.types ? row.types.split('|') : [],
    })),
  }
  catalog.set(database, entry)
  return entry
}

const roleOf = (headers) => {
  const key = headers.apikey
  if (!key) throw new Refuse(401, 'NO_KEY', 'No API key found in request', null, 'No `apikey` request header or url param was found.')
  const token = (headers.authorization ?? '').replace(/^Bearer /, '') || key
  try {
    const { role } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    if (!['anon', 'authenticated', 'service_role'].includes(role)) throw new Error('role')
    return role
  } catch { throw new Refuse(401, 'PGRST301', 'JWSError JWSInvalidSignature') }
}

const statusFor = (code, role) => {
  if (code === 'CONN' || /^08/.test(code)) return 503
  if (code === '23503' || code === '23505') return 409
  if (code === '25006') return 405
  if (code === '42501') return role === 'anon' ? 401 : 403
  if (code === '42883' || code === '42P01') return 404
  if (code === 'P0001') return 400
  if (/^53/.test(code) || code === '57P01') return 503 // 57P01: the database was shut down under the request
  if (/^(09|25|2D|38|39|3B|40|54|55|57|58|F0|HV|P0|XX)/.test(code)) return 500
  if (/^(0L|0P|28)/.test(code)) return 403
  return 400
}

/** Returns { status, body, headers }. */
const handle = async ({ method, url, headers, bodyText, database }) => {
  const role = roleOf(headers)
  const path = url.pathname.replace(`/db/${database}/rest/v1/`, '')
  const isRpc = path.startsWith('rpc/')
  const name = isRpc ? path.slice(4) : path
  const info = await loadCatalog(database)
  const prefer = Object.fromEntries((headers.prefer ?? '').split(',').map((part) => part.trim().split('=')).filter(([key]) => key))
  const wantsObject = (headers.accept ?? '').includes('application/vnd.pgrst.object+json')
  const params = [...url.searchParams]
  const rel = ident(isRpc ? 'pgrst_call' : name)

  const where = []; let select = '*'; let order = null; let limit = null; let offset = 0; let onConflict = null; let columns = null
  for (const [key, value] of params) {
    if (key === 'select') select = value
    else if (key === 'order') order = value
    else if (key === 'limit') { if (!/^\d+$/.test(value)) throw new Refuse(400, 'PGRST100', 'limit must be a whole number'); limit = Number(value) }
    else if (key === 'offset') { if (!/^\d+$/.test(value)) throw new Refuse(400, 'PGRST100', 'offset must be a whole number'); offset = Number(value) }
    else if (key === 'on_conflict') onConflict = value.split(',').map(ident)
    else if (key === 'columns') columns = splitTop(value).map(unquote).map(ident)
    else if (key === 'or' || key === 'and') where.push(tree(rel, key, value))
    else if (key === 'not.or' || key === 'not.and') where.push(`not ${tree(rel, key.slice(4), value)}`)
    else if (key.includes('.')) throw unsupported(`filters on embedded tables (${key})`)
    else where.push(condition(rel, key, value, false))
  }
  const whereSql = where.length ? ` where ${where.join(' and ')}` : ''
  const cols = selection(rel, select)
  let inner; let scalar = false; let readOnly = false; let returnsRows = true; let created = false

  if (isRpc) {
    if (method !== 'POST') throw unsupported(`${method} on a function`)
    let args
    try { args = JSON.parse(bodyText || '{}') } catch { throw new Refuse(400, 'PGRST102', 'Empty or invalid json') }
    const given = Object.keys(args).sort().join(',')
    const fn = info.functions.find((item) => item.name === name && [...item.names].sort().join(',') === given)
    if (!fn) {
      throw new Refuse(404, 'PGRST202', `Could not find the function public.${name}(${Object.keys(args).sort().join(', ')}) in the schema cache`, 'Searched for the function with those parameters or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.')
    }
    const record = fn.names.length ? `(select * from json_to_record(${lit(bodyText)}::json) as x(${fn.names.map((arg, i) => `${ident(arg)} ${fn.types[i]}`).join(', ')}))` : null
    const callSql = `public.${ident(name)}(${fn.names.map((arg) => `${ident(arg)} => (select ${ident(arg)} from pgrst_args)`).join(', ')})`
    const withArgs = record ? `pgrst_args as ${record}, ` : ''
    if (fn.rettype === 'void') { inner = `with ${withArgs}pgrst_void as (select ${callSql}) select 1 from pgrst_void where false`; returnsRows = false }
    else if (fn.set || fn.typtype === 'c' || fn.hasOut) {
      const cap = Math.min(limit ?? MAX_ROWS, MAX_ROWS)
      inner = `with ${withArgs}pgrst_call as (select * from ${callSql}) select ${cols} from pgrst_call${whereSql}${order ? ` order by ${ordering(rel, order)}` : ''} limit ${cap} offset ${offset}`
    } else {
      if (where.length || order || limit !== null) throw unsupported('filters on a function that gives one value')
      inner = `with ${withArgs}pgrst_call as (select ${callSql} as pgrst_scalar) select pgrst_scalar from pgrst_call`
      scalar = true
    }
  } else {
    if (!info.tables.has(name)) {
      throw new Refuse(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`)
    }
    if (method === 'GET') {
      readOnly = true
      const cap = Math.min(limit ?? MAX_ROWS, MAX_ROWS)
      inner = `select ${cols} from public.${rel}${whereSql}${order ? ` order by ${ordering(rel, order)}` : ''} limit ${cap} offset ${offset}`
    } else if (method === 'DELETE') {
      // Supabase loads pg-safeupdate for the API roles: a delete or update with no filter is refused.
      if (!where.length) throw new Refuse(400, '21000', 'DELETE requires a WHERE clause')
      if (order || limit !== null) throw unsupported('limited deletes')
      inner = `delete from public.${rel}${whereSql} returning ${cols}`
    } else if (method === 'PATCH' || method === 'POST') {
      let body
      try { body = JSON.parse(bodyText) } catch { throw new Refuse(400, 'PGRST102', 'Empty or invalid json') }
      const rows = Array.isArray(body) ? body : [body]
      if (rows.some((row) => row === null || typeof row !== 'object' || Array.isArray(row))) throw new Refuse(400, 'PGRST102', 'Empty or invalid json')
      const keysOf = (row) => Object.keys(row).sort().join(',')
      if (!columns && rows.some((row) => keysOf(row) !== keysOf(rows[0]))) throw new Refuse(400, 'PGRST102', 'All object keys must match')
      const names = columns ?? Object.keys(rows[0] ?? {}).map(ident)
      const source = `json_populate_recordset(null::public.${rel}, ${lit(JSON.stringify(rows))}::json)`
      if (method === 'PATCH') {
        if (Array.isArray(body)) throw unsupported('an update with a list as its body')
        if (!where.length) throw new Refuse(400, '21000', 'UPDATE requires a WHERE clause')
        if (order || limit !== null) throw unsupported('limited updates')
        inner = names.length
          ? `update public.${rel} set ${names.map((col) => `${col} = pgrst_body.${col}`).join(', ')} from (select * from ${source}) pgrst_body${whereSql} returning ${cols}`
          : `select ${cols} from public.${rel} where false`
      } else {
        if (where.length) throw unsupported('filters on an insert')
        created = true
        const resolution = prefer.resolution
        if (resolution && !['merge-duplicates', 'ignore-duplicates'].includes(resolution)) throw unsupported(`resolution=${resolution}`)
        const target = onConflict ?? info.tables.get(name).pk.map(ident)
        const conflict = !resolution ? '' : resolution === 'ignore-duplicates' ? ` on conflict (${target.join(', ')}) do nothing`
          : names.length ? ` on conflict (${target.join(', ')}) do update set ${names.map((col) => `${col} = excluded.${col}`).join(', ')}` : ` on conflict (${target.join(', ')}) do nothing`
        inner = !rows.length ? `select ${cols} from public.${rel} where false`
          : names.length ? `insert into public.${rel} (${names.join(', ')}) select ${names.map((col) => `pgrst_body.${col}`).join(', ')} from ${source} pgrst_body${conflict} returning ${cols}`
            : `insert into public.${rel} default values returning ${cols}`
      }
    } else throw unsupported(`the method ${method}`)
  }

  const wrapped = scalar
    ? `with pgrst_source as (${inner}) select coalesce((select to_json(pgrst_scalar) from pgrst_source), 'null'::json)::text as body, 1 as n`
    : `with pgrst_source as (${inner}) select coalesce(json_agg(pgrst_source), '[]')::text as body, count(*) as n from pgrst_source`
  const testNow = headers['x-test-now']
  if (testNow && Number.isNaN(Date.parse(testNow))) throw unsupported('that x-test-now')
  return poolFor(database).use(async (conn) => {
    try {
      await conn.query(`begin${readOnly ? ' read only' : ''}; set local role ${role}; select set_config('request.jwt.claims', ${lit(JSON.stringify({ role }))}, true)${testNow ? `; select set_config('test.now', ${lit(testNow)}, true)` : ''}`)
      const [result] = await conn.query(wrapped)
      const { body, n } = result.rows[0]
      const count = Number(n)
      if (wantsObject && !scalar && count !== 1) {
        await conn.query('rollback')
        throw new Refuse(406, 'PGRST116', 'Cannot coerce the result to a single JSON object', `The result contains ${count} rows`)
      }
      await conn.query('commit')
      const minimal = !isRpc && method !== 'GET' && prefer.return !== 'representation'
      if (minimal || !returnsRows) return { status: created ? 201 : 204, body: null }
      const text = wantsObject && !scalar ? JSON.stringify(JSON.parse(body)[0]) : body
      return { status: created ? 201 : 200, body: text, headers: scalar ? {} : { 'Content-Range': count ? `${offset}-${offset + count - 1}/*` : '*/*' } }
    } catch (error) {
      if (!conn.dead) await conn.query('rollback').catch(() => {})
      if (error instanceof Refuse) throw error
      if (error.code === 'CONN' || !error.code) {
        throw new Refuse(503, 'PGRST001', 'Database client error. Retrying the connection.', error.message)
      }
      throw new Refuse(statusFor(error.code, role), error.code, error.message, error.detail, error.hint)
    }
  })
}

const made = new Set()
const drop = async (name) => {
  pools.get(name)?.close(); pools.delete(name); catalog.delete(name); made.delete(name)
  await admin().query(`drop database if exists ${ident(name)} with (force)`)
}

const adminCall = async (url) => {
  const action = url.pathname.slice('/admin/'.length)
  if (action === 'create') {
    const template = url.searchParams.get('template') ?? 'plain'
    if (!['plain', 'clock'].includes(template)) throw new Error('unknown template')
    const name = `stride_t_${process.pid}_${serial += 1}`
    await admin().query(`create database ${ident(name)} template ${ident(`stride_template_${template}`)}`)
    made.add(name)
    return { name }
  }
  if (action === 'drop') {
    const name = url.searchParams.get('name')
    if (!made.has(name)) throw new Error('not a database of this run')
    await drop(name)
    return { dropped: name }
  }
  if (action === 'drop-all') { for (const name of [...made]) await drop(name); return {} }
  if (action === 'stats') { const copy = JSON.parse(JSON.stringify(stats)); if (url.searchParams.get('reset')) { stats.errors = []; stats.refused = []; stats.maxUrl = 0; stats.requests = 0; stats.byStatus = {} } return copy }
  throw new Error('unknown admin call')
}

const server = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const bodyText = Buffer.concat(chunks).toString('utf8')
  const url = new URL(req.url, 'http://standin')
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { ...(body === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers })
    res.end(body === null ? undefined : body)
  }
  if (url.pathname.startsWith('/admin/')) {
    try { return send(200, JSON.stringify(await adminCall(url))) } catch (error) { return send(500, JSON.stringify({ code: error.code, message: error.message })) }
  }
  const database = url.pathname.match(/^\/db\/(\w+)\/rest\/v1\/./)?.[1]
  if (!database || !made.has(database)) return send(404, JSON.stringify({ message: 'no such path' }))
  stats.requests += 1
  if (req.url.length > stats.maxUrl) { stats.maxUrl = req.url.length; stats.maxUrlText = `${req.method} ${req.url.slice(0, 160)}` }
  try {
    const answer = await handle({ method: req.method, url, headers: req.headers, bodyText, database })
    stats.byStatus[answer.status] = (stats.byStatus[answer.status] ?? 0) + 1
    send(answer.status, answer.body, answer.headers)
  } catch (error) {
    const refuse = error instanceof Refuse ? error : new Refuse(500, 'STANDIN', `stand-in fault: ${error.stack}`)
    stats.byStatus[refuse.status] = (stats.byStatus[refuse.status] ?? 0) + 1
    const entry = { database, status: refuse.status, code: refuse.code, message: refuse.message, request: `${req.method} ${req.url.slice(0, 300)}` }
    // A test that has ended takes its database with it. A request of its last page can still be on the way then, and
    // fails on the closed connection. That says nothing about the site.
    if (made.has(database)) (refuse.code === 'STANDIN' ? stats.refused : stats.errors).push(entry)
    if (stats.errors.length > 500) stats.errors.shift()
    send(refuse.status, JSON.stringify({ code: refuse.code, details: refuse.details, hint: refuse.hint, message: refuse.message }))
  }
})

/** Starts it on this machine only. `postgres` is { host, port, user, password, database }. Gives { url, stats, stop }. */
export const startStandIn = async ({ postgres: target, port = 0 }) => {
  postgres = target
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stats,
    query: (sql) => admin().query(sql),
    dropAll: async () => { for (const name of [...made]) await drop(name) },
    stop: async () => {
      for (const name of [...made]) await drop(name).catch(() => {})
      for (const pool of pools.values()) pool.close()
      pools.clear()
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections() })
    },
  }
}
