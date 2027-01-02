import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { countAccuracy } from '../../../server/store/accuracy.js'

// A small stand-in for the Supabase client. It reads the real schema file, so a column, unique key
// or default that the driver relies on but the schema lacks fails the tests.

const PAGE_LIMIT = 1000

/** One column as the schema writes it: a name, a type, and what follows them. */
const parseColumn = (table, line) => {
  const [column, type] = line.split(' ')
  const options = line.slice(column.length + type.length + 1)
  const allowed = options.match(/check \(\w+ in \(([^)]*)\)/)
  const range = options.match(/check \(\w+ between (\d+) and (\d+)\)/)
  table.columns[column] = {
    type,
    required: /not null|primary key/.test(options),
    value: options.match(/default (now\(\)|gen_random_uuid\(\)|'[^']*'(?:::jsonb)?|\w+)/)?.[1],
    identity: /generated always as identity/.test(options),
    // A column the database fills in itself from another one: only the one shape the schema uses is known here.
    computed: options.match(/generated always as \(jsonb_path_query_array\((\w+), '\$\[\*\] \? \(@\.(\w+) < (\d+)\)'\)\) stored/)?.slice(1),
    allowed: allowed && allowed[1].split(',').map((item) => item.trim().slice(1, -1)),
    range: range && [Number(range[1]), Number(range[2])],
  }
  if (/primary key/.test(options)) table.uniques.push([column])
  const reference = options.match(/references (\w+) \((\w+)\) on delete (cascade|set null)/)
  if (reference) table.references.push({ column, table: reference[1], action: reference[3] })
}

const parseSchema = (sql) => {
  const tables = {}
  const clean = sql.replace(/--.*$/gm, '')
  const linesOf = (body) => body.split(/,\s*\n/).map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean)
  for (const [, name, body] of clean.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g)) {
    const table = { columns: {}, uniques: [], references: [] }
    for (const line of linesOf(body)) {
      const key = line.match(/^(?:unique|primary key) \(([^)]+)\)/)
      if (key) table.uniques.push(key[1].split(',').map((item) => item.trim()))
      else parseColumn(table, line)
    }
    tables[name] = table
  }
  // A column that came after the first release is added below its table, so that an older database gets it too.
  const added = 'add column if not exists '
  for (const [, name, body] of clean.matchAll(/alter table (\w+)\s+(add column if not exists [^;]*);/g)) {
    for (const line of linesOf(body)) {
      if (!line.startsWith(added)) throw new Error(`The stand-in cannot read this change to ${name}: ${line}`)
      parseColumn(tables[name], line.slice(added.length))
    }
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

  const compute = (table, row) => {
    for (const [name, { computed }] of Object.entries(table.columns)) {
      if (!computed) continue
      const [source, field, below] = computed
      row[name] = row[source] && row[source].filter((item) => typeof item?.[field] === 'number' && item[field] < Number(below))
    }
  }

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
      // 'a,b' gives those columns and no others, and 'name:a' gives column a under another name, as PostgREST does.
      this.selected = columns.includes('*')
        ? null
        : columns.split(',').map((item) => item.trim().split(':')).map(([name, from = name]) => [name, this.column(from)])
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
        if (column.computed) return `428C9 ${this.name}.${name}`
        if (!checkType(column, value ?? null)) return `22000 ${this.name}.${name}`
        row[name] = store(column, value)
      }
      compute(this.table, row)
      return null
    }
    add(values) {
      const row = {}
      const complete = Object.fromEntries(
        Object.entries(this.table.columns)
          .filter(([name, column]) => !column.computed || name in values)
          .map(([name, column]) => [name, name in values ? values[name] : defaultOf(column)]),
      )
      for (const name of Object.keys(values)) this.column(name)
      const problem = this.write(row, complete)
      if (problem) return { problem }
      // In this order, as Postgres: a key that is taken is noticed when the row goes in, a missing parent at the end.
      if (this.table.uniques.some((key) => data[this.name].some((other) => key.every((name) => other[name] === row[name])))) {
        return { problem: '23505' }
      }
      for (const { column, table } of this.table.references) {
        if (row[column] !== null && !data[table].some((parent) => parent.id === row[column])) return { problem: '23503' }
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
      // One request is one transaction: when a row of it is refused, none of it stays.
      const before = this.action === 'select' || this.action === 'delete' ? null : structuredClone(data[this.name])
      const outcome = this.execute()
      if (typeof outcome === 'string') {
        if (before) data[this.name] = before
        return failure(outcome)
      }
      let rows = outcome
      if (this.orders.length) rows = sortRows(rows, this.orders)
      if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1)
      rows = structuredClone(rows.slice(0, PAGE_LIMIT))
      if (!this.returning) return { data: null, error: null }
      if (this.selected) rows = rows.map((row) => Object.fromEntries(this.selected.map(([name, from]) => [name, row[from]])))
      if (this.shape === 'single' && rows.length !== 1) return failure('PGRST116')
      if (this.shape === 'maybe' && rows.length > 1) return failure('PGRST116')
      return { data: this.shape ? (rows[0] ?? null) : rows, error: null }
    }
    then(resolve, reject) {
      return new Promise((done) => setImmediate(done)).then(() => this.answer()).then(resolve, reject)
    }
  }

  const sortRows = (rows, orders) =>
    [...rows].sort((a, b) => {
      for (const { column, ascending, nullsFirst } of orders) {
        const [x, y] = [comparable(a[column]), comparable(b[column])]
        if (x === y) continue
        if (x === null || y === null) return (x === null) === nullsFirst ? -1 : 1
        return (x < y ? -1 : 1) * (ascending ? 1 : -1)
      }
      return 0
    })
  const insert = (table, values) => {
    const { row, problem } = new Query(table).add(values)
    if (problem) throw problem
    return row
  }
  const same = (a, b) => JSON.stringify(store({ type: 'jsonb' }, a ?? null)) === JSON.stringify(store({ type: 'jsonb' }, b ?? null))
  const newestFirst = (a, b) => comparable(b.made_at) - comparable(a.made_at) || (a.id < b.id ? -1 : 1)
  const iso = (value) => (value === null ? null : new Date(value).toISOString())

  // The functions of the schema, by hand. The real ones are checked against Postgres separately.
  const bodies = {
    sc_count_hit({ p_key: key, p_window_sec: windowSec, p_by: by }) {
      const at = new Date(now()).getTime()
      const row = data.sc_limits.find((item) => item.key === key)
      const fresh = { key, hits: by, resets_at: new Date(at + windowSec * 1000).toISOString() }
      if (!row) return insert('sc_limits', fresh).hits
      if (comparable(row.resets_at) <= at) Object.assign(row, fresh)
      else row.hits += by
      return row.hits
    },
    sc_merge_profile({ p_user_id: id, p_patch: patch, p_defaults: defaults }) {
      const rows = data.sc_users.filter((user) => user.id === id)
      for (const row of rows) row.profile = store({ type: 'jsonb' }, { ...defaults, ...row.profile, ...patch })
      return rows
    },
    sc_add_check_in({ p_user_id, p_run_id, p_at, p_pain, p_area, p_side, p_effort, p_note, p_max }) {
      const at = new Date(now()).getTime()
      const mine = data.sc_check_ins.filter((row) => row.user_id === p_user_id)
      const fresh = { run_id: p_run_id, pain: p_pain, area: p_area, side: p_side, effort: p_effort, note: p_note }
      const last = mine.reduce((a, b) => (a && comparable(a.created_at) > comparable(b.created_at) ? a : b), null)
      const isRepeat = last && last.cleared_at === null &&
        at - comparable(last.created_at) < 60_000 && Math.abs(comparable(last.at) - Date.parse(p_at)) <= 60_000 &&
        Object.keys(fresh).every((name) => last[name] === (fresh[name] ?? null))
      if (isRepeat) return [last]
      if (mine.length >= p_max) return []
      return [insert('sc_check_ins', { user_id: p_user_id, at: p_at, ...fresh })]
    },
    sc_save_prediction({ p_user_id, p_distance_m, p_made_at, p_low_sec, p_mid_sec, p_high_sec, p_confidence, p_basis, p_slack }) {
      const fresh = { low_sec: p_low_sec, mid_sec: p_mid_sec, high_sec: p_high_sec, confidence: p_confidence, basis: p_basis }
      const last = data.sc_predictions
        .filter((row) => row.user_id === p_user_id && row.distance_m === p_distance_m)
        .sort(newestFirst)[0]
      const near = (name) => Math.abs(last[name] - fresh[name]) <= p_slack * last.mid_sec
      if (last && same(last.confidence, p_confidence) && same(last.basis, p_basis) && ['low_sec', 'mid_sec', 'high_sec'].every(near)) return false
      insert('sc_predictions', {
        user_id: p_user_id, distance_m: p_distance_m, made_at: p_made_at, ...fresh, basis_run_id: p_basis?.runId ?? null,
      })
      return true
    },
    sc_ranges_before({ p_user_id, p_races }) {
      const mine = data.sc_predictions.filter((row) => row.user_id === p_user_id)
      const found = p_races
        .filter((race) => race.distanceM > 0)
        .map(
          (race) =>
            mine
              .filter((row) => Math.abs(row.distance_m / race.distanceM - 1) <= 0.01 && comparable(row.made_at) < Date.parse(race.startAt))
              .filter((row) => row.low_sec > 0 && row.high_sec > 0)
              .sort(newestFirst)[0],
        )
      return [...new Set(found.filter(Boolean))]
    },
    sc_race_runs({ p_user_id }) {
      const mine = data.sc_runs.filter((row) => row.user_id === p_user_id)
      const races = mine.filter((row) => row.is_race).map((row) => comparable(row.start_at))
      return mine.filter((row) => races.some((at) => Math.abs(comparable(row.start_at) - at) <= 6 * 60_000))
    },
    // With the sum the memory store uses. The SQL itself is checked against the same sum on a real Postgres.
    sc_accuracy() {
      const runners = data.sc_users
        .filter((user) => !user.is_demo)
        .map((user) => ({
          races: data.sc_runs
            .filter((row) => row.user_id === user.id && row.is_race)
            .map((row) => ({
              id: row.id, startAt: iso(row.start_at), distanceM: row.distance_m, timerSec: row.timer_sec, elapsedSec: row.elapsed_sec,
              pausedSec: row.paused_sec, splits: row.fast_splits, efforts: row.efforts, isRace: true,
              raceDistanceM: row.race_distance_m, officialTimeSec: row.official_time_sec,
            })),
          predictions: data.sc_predictions
            .filter((row) => row.user_id === user.id)
            .sort(newestFirst)
            .map((row) => ({ madeAt: iso(row.made_at), distanceM: row.distance_m, lowSec: row.low_sec, highSec: row.high_sec })),
        }))
      return [countAccuracy(runners)]
    },
  }
  /** Like the client's own: the answer of a function that returns rows can be put in order and read in pages. */
  const rpc = (name, args) => {
    const orders = []
    let window = null
    const answer = async () => {
      await new Promise((done) => setImmediate(done))
      if (functions[name]?.filter(Boolean).toSorted().join() !== Object.keys(args).sort().join()) return failure('PGRST202')
      let result
      try {
        result = bodies[name](args)
      } catch (problem) {
        if (typeof problem !== 'string') throw problem
        return failure(problem)
      }
      if (Array.isArray(result)) {
        result = sortRows(result, orders)
        if (window) result = result.slice(window[0], window[1] + 1)
        result = result.slice(0, PAGE_LIMIT)
      }
      return { data: structuredClone(result), error: null }
    }
    return {
      order(column, { ascending = true, nullsFirst = !ascending } = {}) {
        orders.push({ column, ascending, nullsFirst })
        return this
      },
      range(from, to) {
        window = [from, to]
        return this
      },
      then: (resolve, reject) => answer().then(resolve, reject),
    }
  }

  return { from: (name) => new Query(name), rpc, data }
}
