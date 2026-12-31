-- Test only: lets the e2e site's own clock stand in for now(). The shipped script is run unchanged first.
create function public.test_now() returns timestamptz language sql stable as
$$ select coalesce(nullif(current_setting('test.now', true), '')::timestamptz, transaction_timestamp()) $$;
do $$
declare r record;
begin
  for r in select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name like 'sc\_%' and column_default = 'now()' loop
    execute format('alter table public.%I alter column %I set default public.test_now()', r.table_name, r.column_name);
  end loop;
  for r in select p.oid, pg_get_functiondef(p.oid) def from pg_proc p where pronamespace = 'public'::regnamespace and proname like 'sc\_%' and prosrc like '%now()%' loop
    execute replace(r.def, 'now()', 'public.test_now()');
  end loop;
end $$;
