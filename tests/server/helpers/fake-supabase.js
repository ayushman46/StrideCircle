import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

// A small stand-in for the Supabase client. It reads the real schema file, so a column, unique key
// or default that the driver relies on but the schema lacks fails the tests.

const PAGE_LIMIT = 1000

const parseSchema = (sql) => {
  const tables = {}
  const clean = sql.replace(/--.*$/gm, '')
  for (const [, name, body] of clean.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g)) {
    const table = { columns: {}, uniques: [], references: [] }
    const lines = body.split(/,\s*\n/).map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean)
    for (const line of lines) {
      const key = line.match(/^(?:unique|primary key) \(([^)]+)\)/)
      if (key) {
        table.uniques.push(key[1].split(',').map((item) => item.trim()))
        continue
      }
      const [column, type] = line.split(' ')
      const options = line.slice(column.length + type.length + 1)
      const allowed = options.match(/check \(\w+ in \(([^)]*)\)/)
      const range = options.match(/check \(\w+ between (\d+) and (\d+)\)/)
      table.columns[column] = {
        type,
        required: /not null|primary key/.test(options),
        value: options.match(/default (now\(\)|gen_random_uuid\(\)|'[^']*'(?:::jsonb)?|\w+)/)?.[1],
        identity: /generated always as identity/.test(options),
        allowed: allowed && allowed[1].split(',').map((item) => item.trim().slice(1, -1)),
        range: range && [Number(range[1]), Number(range[2])],
      }
      if (/primary key/.test(options)) table.uniques.push([column])
      const reference = options.match(/references (\w+) \((\w+)\) on delete (cascade|set null)/)
      if (reference) table.references.push({ column, table: reference[1], action: reference[3] })
    }
    tables[name] = table
  }
  return tables
}

/** { name: [parameter names] } of every function in the schema. */
const parseFunctions = (sql) =>
  Object.fromEntries(
    [...sql.replace(/--.*$/gm, '').matchAll(/create or replace function (\w+)\(([^)]*)\)/g)].map(([, name, args]) => [
      name, args.split(',').map((item) => item.trim().split(' ')[0]),
    ]),
  )

const failure = (code) => ({ data: null, error: { code, message: 'private detail that must never be logged' } })
const comparable = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : value)

export const createFakeSupabase = ({ now = () => new Date() } = {}) => {
  const sql = readFileSync(new URL('../../../sql/001_stride_circle.sql', import.meta.url), 'utf8')
  const schema = parseSchema(sql)
  const functions = parseFunctions(sql)
  const data = Object.fromEntries(Object.keys(schema).map((name) => [name, []]))
  let identity = 0

  const checkType = (column, value) => {
    if (value === null) return !column.required
    if (column.allowed && !column.allowed.includes(value)) return false
    if (column.range && (value < column.range[0] || value > column.range[1])) return false
    if (['integer', 'smallint', 'bigint'].includes(column.type)) return Number.isInteger(value)
    if (column.type === 'double') return typeof value === 'number' && Number.isFinite(value)
    if (column.type === 'boolean') return typeof value === 'boolean'
    if (column.type === 'uuid') return /^[0-9a-f-]{36}$/.test(value)
    if (column.type === 'timestamptz') return !Number.isNaN(Date.parse(value))
    if (column.type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value)
    if (column.type === 'text') return typeof value === 'string'
    return true
  }

  // Postgres answers with +00:00 and its own key order inside jsonb.
  const store = (column, value) => {
    if (value === null || value === undefined) return null
    if (column.type === 'timestamptz') return new Date(value).toISOString().replace('Z', '+00:00')
    if (column.type === 'jsonb') return JSON.parse(JSON.stringify(value), reorder)
    return value
  }
  const reorder = (key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)))
      : value

  const defaultOf = (column) => {
    if (column.identity) return (identity += 1)
    if (column.value === 'now()') return new Date(now()).toISOString()
    if (column.value === 'gen_random_uuid()') return randomUUID()
    if (column.value === 'true' || column.value === 'false') return column.value === 'true'
    if (column.value?.endsWith('::jsonb')) return JSON.parse(column.value.slice(1, -8))
    if (column.value?.startsWith("'")) return column.value.slice(1, -1)
    return column.value === undefined ? null : Number(column.value)
  }

  const removeRows = (name, gone) => {
    data[name] = data[name].filter((row) => !gone.includes(row))
    for (const [child, table] of Object.entries(schema)) {
      for (const reference of table.references.filter((item) => item.table === name)) {
        const linked = data[child].filter((row) => gone.some((parent) => parent.id === row[reference.column]))
        if (reference.action === 'cascade') {
          if (linked.length) removeRows(child, linked)
        } else for (const row of linked) row[reference.column] = null
      }
    }
  }

  class Query {
    constructor(name) {
      if (!schema[name]) throw new Error(`Unknown table ${name}`)
      this.name = name
      this.table = schema[name]
      this.filters = []
      this.orders = []
      this.action = 'select'
      this.returning = false
    }
    column(name) {
      if (name.includes('.')) return name
      if (!this.table.columns[name]) throw new Error(`Unknown column ${this.name}.${name}`)
      return name
    }
    select(columns = '*') {
      this.returning = true
      this.selected = columns
      return this
    }
    insert(rows) {
      Object.assign(this, { action: 'insert', rows: [rows].flat() })
      return this
    }
    upsert(rows, options) {
      Object.assign(this, { action: 'upsert', rows: [rows].flat(), options })
      const keys = this.rows.map((row) => Object.keys(row).sort().join())
      if (new Set(keys).size > 1) throw new Error('Bulk rows must all have the same columns')
      return this
    }
    update(patch) {
      Object.assign(this, { action: 'update', patch })
      return this
    }
    delete() {
      this.action = 'delete'
      return this
    }
    where(name, test) {
      const column = this.column(name)
      this.filters.push((row) => {
        const value = column.startsWith('sc_users.')
          ? data.sc_users.find((user) => user.id === row.user_id)?.[column.split('.')[1]]
          : row[column]
        return test(value)
      })
      return this
    }
    eq(name, value) { return this.where(name, (item) => comparable(item) === comparable(value)) }
    in(name, values) { return this.where(name, (item) => values.includes(item)) }
    gte(name, value) { return this.where(name, (item) => item !== null && comparable(item) >= comparable(value)) }
    lt(name, value) { return this.where(name, (item) => item !== null && comparable(item) < comparable(value)) }
    or(text) {
      const owner = text.match(/^(\w+)\.is\.null,\1\.eq\.([0-9a-f-]{36})$/)
      if (owner) return this.where(owner[1], (item) => item === null || item === owner[2])
      const match = text.match(/^(\w+)\.is\.null,(\w+)\.lte\."([^"]+)"$/)
      if (!match) throw new Error('The fake does not know this filter')
      return this.where(match[1], (item) => item === null || comparable(item) <= comparable(match[3]))
    }
    order(name, { ascending = true, nullsFirst = !ascending } = {}) {
      this.orders.push({ column: this.column(name), ascending, nullsFirst })
      return this
    }
    range(from, to) {
      this.window = [from, to]
      return this
    }
    single() {
      this.shape = 'single'
      return this
    }
    maybeSingle() {
      this.shape = 'maybe'
      return this
    }

    matching() {
      return data[this.name].filter((row) => this.filters.every((test) => test(row)))
    }
    write(row, values) {
      for (const [name, value] of Object.entries(values)) {
        const column = this.table.columns[this.column(name)]
        if (!checkType(column, value ?? null)) return `22000 ${this.name}.${name}`
        row[name] = store(column, value)
      }
      return null
    }
    add(values) {
      const row = {}
      const complete = Object.fromEntries(
        Object.entries(this.table.columns).map(([name, column]) => [name, name in values ? values[name] : defaultOf(column)]),
      )
      for (const name of Object.keys(values)) this.column(name)
      const problem = this.write(row, complete)
      if (problem) return { problem }
      for (const { column, table } of this.table.references) {
        if (row[column] !== null && !data[table].some((parent) => parent.id === row[column])) return { problem: '23503' }
      }
      if (this.table.uniques.some((key) => data[this.name].some((other) => key.every((name) => other[name] === row[name])))) {
        return { problem: '23505' }
      }
      data[this.name].push(row)
      return { row }
    }
    execute() {
      if (this.action === 'select') return this.matching()
      if (this.action === 'delete') {
        const gone = this.matching()
        removeRows(this.name, gone)
        return gone
      }
      if (this.action === 'update') {
        const rows = this.matching()
        for (const row of rows) {
          const problem = this.write(row, this.patch)
          if (problem) return problem
        }
        return rows
      }
      const written = []
      for (const values of this.rows) {
        if (this.action === 'upsert') {
          const key = this.options.onConflict.split(',')
          if (!this.table.uniques.some((unique) => unique.join() === key.join())) return '42P10'
          const existing = data[this.name].find((row) => key.every((name) => row[name] === values[name]))
          if (existing) {
            if (this.options.ignoreDuplicates) continue
            const problem = this.write(existing, values)
            if (problem) return problem
            written.push(existing)
            continue
          }
        }
        const { row, problem } = this.add(values)
        if (problem) return problem
        written.push(row)
      }
      return written
    }
    answer() {
      const outcome = this.execute()
      if (typeof outcome === 'string') return failure(outcome)
      let rows = outcome
      if (this.orders.length) {
        rows = [...rows].sort((a, b) => {
          for (const { column, ascending, nullsFirst } of this.orders) {
            const [x, y] = [comparable(a[column]), comparable(b[column])]
            if (x === y) continue
            if (x === null || y === null) return (x === null) === nullsFirst ? -1 : 1
            return (x < y ? -1 : 1) * (ascending ? 1 : -1)
          }
          return 0
        })
      }
      if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1)
      rows = structuredClone(rows.slice(0, PAGE_LIMIT))
      if (!this.returning) return { data: null, error: null }
      if (this.shape === 'single' && rows.length !== 1) return failure('PGRST116')
      if (this.shape === 'maybe' && rows.length > 1) return failure('PGRST116')
      return { data: this.shape ? (rows[0] ?? null) : rows, error: null }
    }
    then(resolve, reject) {
      return new Promise((done) => setImmediate(done)).then(() => this.answer()).then(resolve, reject)
    }
  }

  // The two functions of the schema, by hand. The real ones are checked against Postgres separately.
  const bodies = {
    sc_count_hit({ p_key: key, p_window_sec: windowSec }) {
      const at = new Date(now()).getTime()
      const row = data.sc_limits.find((item) => item.key === key)
      const fresh = { key, hits: 1, resets_at: new Date(at + windowSec * 1000).toISOString() }
      if (!row) return new Query('sc_limits').add(fresh).row.hits
      if (comparable(row.resets_at) <= at) Object.assign(row, fresh)
      else row.hits += 1
      return row.hits
    },
    sc_merge_profile({ p_user_id: id, p_patch: patch, p_defaults: defaults }) {
      const rows = data.sc_users.filter((user) => user.id === id)
      for (const row of rows) row.profile = store({ type: 'jsonb' }, { ...defaults, ...row.profile, ...patch })
      return rows
    },
  }
  const rpc = async (name, args) => {
    await new Promise((done) => setImmediate(done))
    if (functions[name]?.toSorted().join() !== Object.keys(args).sort().join()) return failure('PGRST202')
    return { data: structuredClone(bodies[name](args)), error: null }
  }

  return { from: (name) => new Query(name), rpc, data }
}
