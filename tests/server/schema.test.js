import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// The setup script is run by hand, on a new database or on one made from an earlier copy of it. These tests read it
// as text and hold the rules that keep the second case working. That it does work was checked on Postgres 15, by
// running it on databases made from both earlier copies and comparing every column, key, index, function and
// right with a new database. docs/ARCHITECTURE.md, "Store", has the rule and what went wrong before it.

const sql = readFileSync(new URL('../../sql/001_stride_circle.sql', import.meta.url), 'utf8')
const code = sql.replace(/--.*$/gm, '')

/** { table: [column names in its list] } */
const listed = Object.fromEntries(
  [...code.matchAll(/create table if not exists (\w+) \(([\s\S]*?)\n\);/g)].map(([, name, body]) => [
    name,
    body.split(/,\s*\n/).map((line) => line.trim().split(' ')[0]).filter((word) => word && !['unique', 'primary'].includes(word)),
  ]),
)
/** { table: [column names added below it] } */
const added = {}
for (const [, name, body] of code.matchAll(/alter table (\w+)\s+(add column if not exists [^;]*);/g)) {
  for (const [, column] of body.matchAll(/add column if not exists (\w+)/g)) (added[name] ??= []).push(column)
}

// The list of each table as it stands in a database somebody may already have. It never grows: a table that is
// there is left as it is, so a column put into a list reaches new databases only, and every older one then fails on
// the first index or function that names it. A new column goes below its table, as `add column if not exists`.
// A new table is added here with its first list, and that list is then as fixed as the others.
const LISTS = {
  sc_users: ['id', 'display_name', 'is_demo', 'profile', 'sessions_valid_from', 'created_at'],
  sc_connections: [
    'id', 'user_id', 'provider', 'provider_user_id', 'tokens', 'meta', 'status', 'link_id', 'coarse_ids', 'sync_claimed_at',
    'last_sync_at', 'synced_to', 'created_at',
  ],
  sc_runs: [
    'id', 'user_id', 'provider', 'provider_run_id', 'start_at', 'utc_offset_min', 'name', 'sport', 'distance_m', 'elapsed_sec',
    'timer_sec', 'paused_sec', 'pause_count', 'elevation_gain_m', 'avg_hr', 'max_hr', 'start_lat', 'start_lon', 'efforts', 'splits',
    'detail', 'weather', 'sleep_min', 'is_race', 'race_distance_m', 'official_time_sec', 'rev', 'created_at',
  ],
  sc_check_ins: ['id', 'user_id', 'run_id', 'at', 'pain', 'area', 'side', 'effort', 'note', 'created_at'],
  sc_predictions: ['id', 'user_id', 'distance_m', 'made_at', 'low_sec', 'mid_sec', 'high_sec', 'confidence', 'basis', 'basis_run_id'],
  sc_consents: ['id', 'user_id', 'kind', 'granted', 'version', 'at'],
  sc_sleep: ['id', 'user_id', 'provider', 'date', 'minutes'],
  sc_visits: ['user_id', 'day'],
  sc_provider_clients: ['key', 'value'],
  sc_notices: ['id', 'user_id', 'title', 'body', 'at'],
  sc_notice_reads: ['notice_id', 'user_id', 'at'],
  sc_limits: ['key', 'hits', 'resets_at'],
}
const ADDED = {
  sc_connections: ['sync_free_at', 'sync_failures', 'sync_retry_at', 'caught_up_at'],
  sc_runs: ['fast_splits'],
  sc_check_ins: ['cleared_at'],
}

describe('the setup script', () => {
  it('never puts a new column into the list of a table that may exist already', () => {
    assert.deepEqual(Object.keys(listed).sort(), Object.keys(LISTS).sort())
    for (const [table, columns] of Object.entries(LISTS)) {
      assert.deepEqual(listed[table], columns, `${table}: a new column goes below the table, as "add column if not exists"`)
    }
  })

  it('adds every later column in a way an older database gets too', () => {
    assert.deepEqual(added, ADDED)
    // No other way of adding one is in the file.
    assert.equal(code.match(/add column/g).length, code.match(/add column if not exists/g).length)
    assert.equal(code.match(/add column if not exists/g).length, Object.values(ADDED).flat().length)
    // What uses a column comes after the line that adds it.
    for (const [table, columns] of Object.entries(ADDED)) {
      for (const column of columns) {
        const at = code.indexOf(`add column if not exists ${column} `)
        const others = [...code.matchAll(new RegExp(`\\b${column}\\b`, 'g'))].map((match) => match.index)
        assert.ok(at > code.indexOf(`create table if not exists ${table} (`), `${table}.${column}`)
        assert.ok(others.every((index) => index >= at), `${table}.${column} is used before it is added`)
      }
    }
  })

  it('takes away what an earlier copy made and this one no longer has', () => {
    // One range a day for each distance: with that key left in place, the second range of a day cannot be saved.
    assert.match(code, /alter table sc_predictions drop column if exists day;/)
    assert.match(code, /drop index if exists sc_connections_due_idx;/)
    // Left in place, the old form stays callable beside the new one.
    assert.match(code, /drop function if exists sc_count_hit\(text, integer\);/)
    assert.ok(code.indexOf('drop function if exists sc_count_hit(text, integer);') < code.indexOf('create or replace function sc_count_hit('))
  })

  it('changes everything or nothing', () => {
    const statements = code.split('\n').map((line) => line.trim()).filter(Boolean)
    assert.equal(statements[0], 'begin;')
    assert.equal(statements.at(-1), 'commit;')
    assert.equal(code.match(/^\s*(begin|commit|rollback);/gm).length, 2)
    assert.match(code, /notify pgrst, 'reload schema';\s+commit;\s*$/)
  })

  it('only ever makes things that may be there already', () => {
    assert.equal(code.match(/create table/g).length, code.match(/create table if not exists/g).length)
    assert.equal(code.match(/create (unique )?index/g).length, code.match(/create (unique )?index if not exists/g).length)
    assert.equal(code.match(/create (or replace )?function/g).length, code.match(/create or replace function/g).length)
    assert.equal(code.match(/drop (table|index|function|column)/g).length, code.match(/drop (table|index|function|column) if exists/g).length)
  })

  it('lets nobody but the server call a function, and no function look anything up by a bare name', () => {
    const functions = [...code.matchAll(/create or replace function (\w+)\(([^)]*)\)[^$]*?\$\$/g)]
    assert.equal(functions.length, 8)
    // The list near the end of the file that takes the right to call away from everybody and gives it to the server.
    const closed = code.slice(code.indexOf("foreach t in array array[\n    'sc_count_hit("))
    for (const [head, name, args] of functions) {
      assert.match(head, /security invoker set search_path = ''/, name)
      const types = args.split(',').map((item) => item.trim().split(' ').slice(1).join(' ')).filter(Boolean).join(', ')
      assert.ok(closed.includes(`'${name}(${types})'`), `${name}(${types}) is not closed to the public`)
    }
    assert.match(closed, /revoke all on function %s from public/)
    assert.match(closed, /grant execute on function %s to service_role/)
    assert.doesNotMatch(code, /security definer/)
    // With an empty search path every table has to be named in full.
    for (const body of code.match(/as \$\$[\s\S]*?\$\$;/g).slice(0, functions.length)) {
      assert.doesNotMatch(body, /\b(from|join|into|update)\s+sc_/)
    }
  })

  it('saves race ranges for one runner one at a time', () => {
    // Without the lock, the Race page and a sync that save the same range at the same moment both add it: each
    // looks before the other has written. Four at once gave four rows on Postgres 15, and give one with it.
    const body = code.slice(code.indexOf('create or replace function sc_save_prediction('), code.indexOf('create or replace function sc_ranges_before('))
    assert.ok(body.includes("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sc_prediction:' || p_user_id::text, 0))"))
    assert.ok(body.indexOf('pg_advisory_xact_lock') < body.indexOf('with last as'))
  })
})
