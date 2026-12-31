#!/usr/bin/env bash
# Runs sql/001_stride_circle.sql on a real Postgres: twice on an empty database, then as an update of the database
# the first release made, with rows in it. The checks in GitHub run this (.github/workflows/ci.yml).
# By hand: PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres bash tests/sql/check-schema.sh
# It makes and drops two databases, sc_check_new and sc_check_old, and needs `git` for the first release's script.
set -euo pipefail
cd "$(dirname "$0")/../.."

FIRST_RELEASE=3ed2044
SCRIPT=sql/001_stride_circle.sql
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
one() { run -At -d "$1" -c "$2"; }
same() { [ "$2" = "$3" ] || { echo "FAILED: $1: expected '$3', got '$2'" >&2; exit 1; }; echo "ok: $1"; }

# Supabase has these roles. The script takes rights away from the first two and gives them to the third.
for role in anon authenticated service_role; do
  one postgres "do \$\$ begin if not exists (select 1 from pg_roles where rolname = '$role') then create role $role; end if; end \$\$"
done
run -d postgres -c 'drop database if exists sc_check_new' -c 'drop database if exists sc_check_old'
run -d postgres -c 'create database sc_check_new' -c 'create database sc_check_old'

echo '== an empty database, twice'
run -d sc_check_new -f "$SCRIPT"
run -d sc_check_new -f "$SCRIPT"

echo "== the database of the first release ($FIRST_RELEASE), with rows, brought up to date, twice"
git show "$FIRST_RELEASE:$SCRIPT" | run -d sc_check_old
run -d sc_check_old <<'SQL'
insert into sc_users (id, display_name, profile) values ('00000000-0000-0000-0000-000000000001', 'Kept', '{"planWanted": true}');
insert into sc_connections (id, user_id, provider, provider_user_id, tokens) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'coros', 'account', 'v1.a.b.c');
insert into sc_runs (id, user_id, provider, provider_run_id, start_at, distance_m, elapsed_sec, timer_sec) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'coros', 'run', now() - interval '2 days', 5000, 1500, 1500);
insert into sc_predictions (user_id, distance_m, day, made_at, low_sec, mid_sec, high_sec) values
  ('00000000-0000-0000-0000-000000000001', 5000, current_date, now(), 1400, 1500, 1600);
insert into sc_check_ins (user_id, run_id, at, pain) values ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', now(), 1);
SQL
run -d sc_check_old -f "$SCRIPT"
run -d sc_check_old -f "$SCRIPT"

tables=$(grep -ciE '^create table if not exists (public\.)?sc_' "$SCRIPT")
for db in sc_check_new sc_check_old; do
  echo "== checks on $db"
  same 'every table is there' "$(one "$db" "select count(*) from pg_tables where schemaname = 'public' and tablename like 'sc\_%'")" "$tables"
  same 'every table is closed to the browser by row security' \
    "$(one "$db" "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'sc\_%' and not c.relrowsecurity")" 0
  same 'the browser roles can read no table' \
    "$(one "$db" "select count(*) from pg_tables t, unnest(array['anon', 'authenticated']) r where t.schemaname = 'public' and t.tablename like 'sc\_%' and has_table_privilege(r, 'public.' || t.tablename, 'select, insert, update, delete')")" 0
  same 'the browser roles can call no function' \
    "$(one "$db" "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon', 'authenticated']) r where n.nspname = 'public' and p.proname like 'sc\_%' and has_function_privilege(r, p.oid, 'execute')")" 0
  same 'the server role can read and write every table' \
    "$(one "$db" "select count(*) from pg_tables t where t.schemaname = 'public' and t.tablename like 'sc\_%' and has_table_privilege('service_role', 'public.' || t.tablename, 'select, insert, update, delete')")" "$tables"
  same 'limits count up' "$(one "$db" "select sc_count_hit('check', 60, 1) + sc_count_hit('check', 60, 1)")" 3
  same 'the fastest time for 5 km is a number' "$(one "$db" "select sc_fastest_sec(5000) > 0")" t
  same 'accuracy can be counted' "$(one "$db" "select count(*) from sc_accuracy()")" 1
done

echo '== what the update kept and changed'
same 'the runner, the link, the run, the range and the check-in are still there' \
  "$(one sc_check_old "select (select count(*) from sc_users) + (select count(*) from sc_connections) + (select count(*) from sc_runs) + (select count(*) from sc_predictions) + (select count(*) from sc_check_ins)")" 5
same 'the link got the columns that came later, with their defaults' \
  "$(one sc_check_old "select sync_failures || ' ' || (caught_up_at is null) from sc_connections")" '0 true'
same 'the column the first release had and later ones do not is gone' \
  "$(one sc_check_old "select count(*) from information_schema.columns where table_name = 'sc_predictions' and column_name = 'day'")" 0
same 'a profile keeps what it has, and takes a default only where it has nothing' \
  "$(one sc_check_old "select profile::text from sc_merge_profile('00000000-0000-0000-0000-000000000001', '{}', '{\"planWanted\": false, \"supportCode\": \"ABCD-EFGH\"}')")" \
  '{"planWanted": true, "supportCode": "ABCD-EFGH"}'
same 'the support code finds the runner, as docs/INCIDENTS.md does it' \
  "$(one sc_check_old "select display_name from sc_users where profile->>'supportCode' = upper('abcd-efgh')")" Kept
same 'both databases end with the same columns' \
  "$(one sc_check_old "select md5(string_agg(table_name || '.' || column_name || ':' || data_type, ',' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name like 'sc\_%'")" \
  "$(one sc_check_new "select md5(string_agg(table_name || '.' || column_name || ':' || data_type, ',' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name like 'sc\_%'")"
same 'deleting the runner leaves no row about them' \
  "$(one sc_check_old "delete from sc_users where id = '00000000-0000-0000-0000-000000000001'; select (select count(*) from sc_connections) + (select count(*) from sc_runs) + (select count(*) from sc_predictions) + (select count(*) from sc_check_ins)")" 0

run -d postgres -c 'drop database sc_check_new' -c 'drop database sc_check_old'
echo 'The setup script works on this Postgres.'
