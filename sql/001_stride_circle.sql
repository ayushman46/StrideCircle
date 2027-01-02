-- Stride Circle v2 schema. Safe to run more than once, and on a database made from an earlier copy of this file.
-- Every table starts with sc_, so nothing from the previous app is touched.
--
-- Access: only the server reaches these tables, with the service role. Row level security is on
-- with no policies, and the browser roles have no grants, so the public key can read nothing.
--
-- A table that is already there is left as it is, so its list of columns is only ever read by a new database.
-- A column that came after the first release is therefore not in that list: it is added below the table with
-- `add column if not exists`, once, and that one line serves a new database and an old one alike. Never add a
-- column to a list. A test holds this (tests/server/schema.test.js).
--
-- All or nothing: if any statement fails, the database stays as it was. That also means nobody can call a new
-- function in the moment between its creation and the lines at the end that take the right to do so away.
begin;

create table if not exists sc_users (
  id uuid primary key default gen_random_uuid(),
  display_name text,
  is_demo boolean not null default false,
  profile jsonb,                                   -- null, or only a UTC offset, until the sign-up questions are saved once
  sessions_valid_from timestamptz,                 -- the last log-out: sessions that began before it are refused
  created_at timestamptz not null default now()
);
create index if not exists sc_users_demo_idx on sc_users (created_at) where is_demo;
create index if not exists sc_users_joined_idx on sc_users (created_at) where not is_demo;

create table if not exists sc_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  provider text not null check (provider in ('coros', 'polar', 'fitbit', 'garmin')),
  provider_user_id text not null,
  -- Sealed with AES-256-GCM by the server, never plain. An unlinked row keeps the account id and nothing else,
  -- so signing in through that brand still finds the runner.
  tokens text check ((tokens is null) = (status = 'unlinked')),
  meta jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active', 'reconnect', 'unlinked')),
  link_id uuid not null default gen_random_uuid(), -- new each time the runner links, so an old sync cannot write over a new link
  coarse_ids jsonb not null default '[]'::jsonb,   -- runs this link already fetched that came without full detail
  sync_claimed_at timestamptz,                     -- when a sync last started
  last_sync_at timestamptz,                        -- when a sync last worked
  synced_to timestamptz,                           -- everything before this has been fetched
  created_at timestamptz not null default now(),
  unique (provider, provider_user_id)
);
alter table sc_connections
  add column if not exists sync_free_at timestamptz,                  -- no sync starts before this: the brand's own pause, or a shorter one after a failure
  add column if not exists sync_failures integer not null default 0,  -- syncs that failed one after the other. One that works sets it back to 0
  add column if not exists sync_retry_at timestamptz,                 -- the nightly job leaves a link that failed alone until then
  add column if not exists caught_up_at timestamptz;                  -- when the nightly job last had nothing left to do here. Longest ago goes first
create index if not exists sc_connections_user_idx on sc_connections (user_id);
drop index if exists sc_connections_due_idx;       -- the nightly line was ordered by sync_claimed_at before
create index if not exists sc_connections_line_idx on sc_connections (caught_up_at nulls first, id) where status = 'active';

create table if not exists sc_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  provider text not null check (provider in ('coros', 'polar', 'fitbit', 'garmin', 'demo')),
  provider_run_id text not null,
  start_at timestamptz not null,
  utc_offset_min integer not null default 0,
  name text not null default 'Run',
  sport text not null default 'run' check (sport in ('run', 'trail', 'treadmill')),
  distance_m double precision not null,
  elapsed_sec integer,
  timer_sec integer,
  paused_sec integer,
  pause_count integer,
  elevation_gain_m double precision,
  avg_hr integer,
  max_hr integer,
  start_lat double precision,                      -- rounded to 0.1 degree before it gets here
  start_lon double precision,
  efforts jsonb not null default '[]'::jsonb,
  splits jsonb not null default '[]'::jsonb,
  detail text not null default 'summary' check (detail in ('samples', 'splits', 'summary')),
  weather jsonb,
  sleep_min integer,
  is_race boolean not null default false,          -- the last three are set by the runner, never by an import
  race_distance_m double precision,
  official_time_sec integer,
  rev uuid not null default gen_random_uuid(),     -- changes at every write, so nobody saves over a copy they have not read
  created_at timestamptz not null default now(),
  unique (user_id, provider, provider_run_id)
);
-- The kilometres no human could have run, which is all that the check for a bike ride needs of `splits`.
-- shared/engine/util.js has the same 125 seconds, and a test compares the two.
alter table sc_runs
  add column if not exists fast_splits jsonb generated always as (jsonb_path_query_array(splits, '$[*] ? (@.sec < 125)')) stored;
create index if not exists sc_runs_user_start_idx on sc_runs (user_id, start_at desc);
create index if not exists sc_runs_races_idx on sc_runs (user_id) where is_race;

create table if not exists sc_check_ins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  run_id uuid references sc_runs (id) on delete set null,  -- pain history outlives a deleted run
  at timestamptz not null,
  pain smallint not null check (pain between 0 and 3),
  area text,
  side text check (side in ('left', 'right', 'both')),
  effort smallint check (effort between 1 and 10),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
-- When the runner said that a doctor cleared them to run again. Only on a check-in that says yes to chest pain,
-- trouble breathing or feeling faint (area 'chest'), which stops all running advice until this is set.
alter table sc_check_ins add column if not exists cleared_at timestamptz;
create index if not exists sc_check_ins_user_at_idx on sc_check_ins (user_id, at desc);
create index if not exists sc_check_ins_run_idx on sc_check_ins (run_id);

-- Race ranges as they were worked out. A row is added only when the range differs from the one before, see
-- sc_save_prediction, so a race is checked against the last range from before it started.
create table if not exists sc_predictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  distance_m double precision not null,
  made_at timestamptz not null,
  low_sec integer not null,
  mid_sec integer not null,
  high_sec integer not null,
  confidence text,
  basis jsonb,
  -- The run this range was worked out from. The range goes with it: it repeats that run's time and date.
  basis_run_id uuid references sc_runs (id) on delete cascade
);
-- There used to be one range a day for each distance, held by a `day` column. Its rule of one a day goes with it.
alter table sc_predictions drop column if exists day;
create index if not exists sc_predictions_basis_idx on sc_predictions (basis_run_id);
create index if not exists sc_predictions_latest_idx on sc_predictions (user_id, distance_m, made_at desc);

create table if not exists sc_consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references sc_users (id) on delete cascade,
  kind text not null check (kind in ('adult', 'storage')),
  granted boolean not null,
  version text not null,
  at timestamptz not null
);
create index if not exists sc_consents_user_idx on sc_consents (user_id, id);

create table if not exists sc_sleep (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  provider text not null check (provider in ('coros', 'polar', 'fitbit', 'garmin', 'demo')),
  date date not null,                              -- the morning the night ended
  minutes integer not null check (minutes between 0 and 1440),
  primary key (user_id, provider, date)            -- two watches may both have a figure for one night
);

create table if not exists sc_visits (
  user_id uuid not null references sc_users (id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);

create table if not exists sc_provider_clients (
  key text primary key,
  value jsonb not null                             -- sealed by the server, can hold a client secret
);

-- What we have to tell runners, such as a data leak. One row with no user_id is for everybody who has an account when
-- it is written. docs/INCIDENTS.md says how to add one.
create table if not exists sc_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references sc_users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 4000),
  at timestamptz not null default now()
);
create index if not exists sc_notices_user_idx on sc_notices (user_id);

create table if not exists sc_notice_reads (
  notice_id uuid not null references sc_notices (id) on delete cascade,
  user_id uuid not null references sc_users (id) on delete cascade,
  at timestamptz not null,
  primary key (notice_id, user_id)
);
create index if not exists sc_notice_reads_user_idx on sc_notice_reads (user_id);

-- How often something was asked for, across all server instances. `key` is a keyed hash made by the server,
-- never an address or an account id. Old rows are removed by the nightly job. A row with no hits means that a watch
-- brand asked us not to call it before resets_at.
create table if not exists sc_limits (
  key text primary key,
  hits integer not null,
  resets_at timestamptz not null
);
create index if not exists sc_limits_resets_idx on sc_limits (resets_at);

-- Counts a request, or `p_by` of something, and returns the number so far in this window. One statement, so two
-- requests at the same moment never get the same number.
drop function if exists sc_count_hit(text, integer); -- the earlier form, which could only count one
create or replace function sc_count_hit(p_key text, p_window_sec integer, p_by integer) returns integer
language sql volatile security invoker set search_path = ''
as $$
  insert into public.sc_limits as l (key, hits, resets_at)
  values (p_key, p_by, now() + make_interval(secs => p_window_sec))
  on conflict (key) do update set
    hits = case when l.resets_at <= now() then p_by else least(l.hits, 1000000) + p_by end,
    resets_at = case when l.resets_at <= now() then excluded.resets_at else l.resets_at end
  returning l.hits
$$;

-- Adds fields to a profile. The new values win, then what is stored, then the defaults. The row is locked
-- while this runs, so two saves at the same moment both count.
create or replace function sc_merge_profile(p_user_id uuid, p_patch jsonb, p_defaults jsonb) returns setof public.sc_users
language sql volatile security invoker set search_path = ''
as $$
  update public.sc_users
  set profile = p_defaults || coalesce(profile, '{}'::jsonb) || p_patch
  where id = p_user_id
  returning *
$$;

-- Saves a check-in. The same answers again within a minute, a double tap or a request sent twice, give the row that
-- is already there, but only when it is the newest one and is not cleared. After "no pain", or after a doctor cleared
-- the first yes to chest pain, the same words are a new report. Nothing comes back when the runner already holds `p_max` check-ins. One at a time for each
-- runner, so two requests at the same moment cannot both pass the look that comes before the insert.
create or replace function sc_add_check_in(
  p_user_id uuid, p_run_id uuid, p_at timestamptz, p_pain integer, p_area text, p_side text, p_effort integer, p_note text,
  p_max integer
) returns setof public.sc_check_ins
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  held public.sc_check_ins;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sc_check_in:' || p_user_id::text, 0));
  select c.* into held
  from public.sc_check_ins c
  where c.user_id = p_user_id
  order by c.created_at desc
  limit 1;
  if found
    and held.cleared_at is null
    and held.created_at > now() - interval '1 minute'
    and held.at between p_at - interval '1 minute' and p_at + interval '1 minute'
    and held.pain = p_pain
    and held.run_id is not distinct from p_run_id
    and held.area is not distinct from p_area
    and held.side is not distinct from p_side
    and held.effort is not distinct from p_effort
    and held.note is not distinct from p_note
  then
    return next held;
    return;
  end if;
  if (select count(*) from public.sc_check_ins c where c.user_id = p_user_id) >= p_max then
    return;
  end if;
  return query
    -- now() is when the request began, which can be before the row it waited for. The newest must have the latest time.
    insert into public.sc_check_ins (user_id, run_id, at, pain, area, side, effort, note, created_at)
    values (
      p_user_id, p_run_id, p_at, p_pain, p_area, p_side, p_effort, p_note,
      greatest(now(), held.created_at + interval '1 microsecond')
    )
    returning *;
end
$$;

-- Saves a race range, unless it is the one saved last for this distance. True when a row was added.
-- `p_slack` is 0 for a range the runner is looking at: any change is saved. A range nobody saw is passed with a
-- little slack, a share of the middle time, so that a range which only widens by a second a night as its run gets
-- older does not add a row every night. One at a time for each runner: the Race page and a sync often save the
-- same range at the same moment, and without the lock each would miss the other's row and add its own.
create or replace function sc_save_prediction(
  p_user_id uuid, p_distance_m double precision, p_made_at timestamptz, p_low_sec integer, p_mid_sec integer,
  p_high_sec integer, p_confidence text, p_basis jsonb, p_slack double precision
) returns boolean
language sql volatile security invoker set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sc_prediction:' || p_user_id::text, 0));
  with last as (
    select p.low_sec, p.mid_sec, p.high_sec, p.confidence, p.basis
    from public.sc_predictions p
    where p.user_id = p_user_id and p.distance_m = p_distance_m
    order by p.made_at desc, p.id
    limit 1
  ), added as (
    insert into public.sc_predictions (user_id, distance_m, made_at, low_sec, mid_sec, high_sec, confidence, basis, basis_run_id)
    select p_user_id, p_distance_m, p_made_at, p_low_sec, p_mid_sec, p_high_sec, p_confidence, p_basis, (p_basis ->> 'runId')::uuid
    where not exists (
      select 1 from last
      where last.confidence is not distinct from p_confidence
        and last.basis is not distinct from p_basis
        and abs(last.low_sec - p_low_sec) <= p_slack * last.mid_sec
        and abs(last.mid_sec - p_mid_sec) <= p_slack * last.mid_sec
        and abs(last.high_sec - p_high_sec) <= p_slack * last.mid_sec
    )
    returning 1
  )
  select exists (select 1 from added)
$$;

-- For each race in `p_races`, a list of { "startAt", "distanceM" }, the last range saved before it started for that
-- distance, give or take 1%. This is all the race page shows of this table. A range without a fast or a slow end
-- says nothing and is passed over, here as in sc_accuracy, so the page and the public figure go by the same range.
create or replace function sc_ranges_before(p_user_id uuid, p_races jsonb) returns setof public.sc_predictions
language sql stable security invoker set search_path = ''
as $$
  select p.*
  from public.sc_predictions p
  where p.id in (
    select found.id
    from jsonb_to_recordset(p_races) as race("startAt" timestamptz, "distanceM" double precision)
    cross join lateral (
      select q.id
      from public.sc_predictions q
      where q.user_id = p_user_id
        and q.distance_m between race."distanceM" * 0.98 and race."distanceM" * 1.02
        and abs(q.distance_m / race."distanceM" - 1) <= 0.01
        and q.made_at < race."startAt"
        and q.low_sec > 0 and q.high_sec > 0
      order by q.made_at desc, q.id
      limit 1
    ) found
    where race."distanceM" > 0
  )
$$;

-- A runner's races, each with any other run that began within 6 minutes of it: a second watch brand's copy of the
-- same run, which the server needs to tell which copy counts.
create or replace function sc_race_runs(p_user_id uuid) returns setof public.sc_runs
language sql stable security invoker set search_path = ''
as $$
  select r.*
  from public.sc_runs r
  where r.id in (
    select near.id
    from public.sc_runs race
    join public.sc_runs near
      on near.user_id = race.user_id
      and near.start_at between race.start_at - interval '6 minutes' and race.start_at + interval '6 minutes'
    where race.user_id = p_user_id and race.is_race
  )
$$;

-- Less time than any world record needs for this distance. The same sum as in shared/engine/util.js.
create or replace function sc_fastest_sec(p_m double precision) returns double precision
language sql immutable security invoker set search_path = ''
as $$
  select case
    when p_m < 1000 then p_m / 10.5
    when p_m <= 42195 then 200 * power(p_m / 1500, 1.06::double precision)
    else 200 * power(42195 / 1500::double precision, 1.06::double precision) * power(p_m / 42195, 1.25::double precision)
  end
$$;

-- The public figure: races, and how many finished inside the last range saved before they started. It follows
-- scorePredictions in shared/engine/race.js and countAccuracy in server/store/accuracy.js rule by rule, and a test
-- runs both on the same runners. No sample runners, and each runner counts with their latest 3 races.
create or replace function sc_accuracy() returns table (races bigint, inside bigint, runners bigint)
language sql stable security invoker set search_path = ''
as $$
  with raced as (
    select r.id, r.user_id, r.start_at, r.efforts, r.official_time_sec,
      case when r.race_distance_m > 0 then r.race_distance_m else r.distance_m end as race_m
    from public.sc_runs r
    join public.sc_users u on u.id = r.user_id and not u.is_demo
    cross join lateral (
      select case
        when r.timer_sec > 0 then r.timer_sec
        when r.elapsed_sec > 0 and r.elapsed_sec - coalesce(r.paused_sec, 0) > 0 then r.elapsed_sec - coalesce(r.paused_sec, 0)
      end as sec, jsonb_array_length(r.fast_splits) as fast_km
    ) timer
    where r.is_race
      -- A recording that cannot be a run on foot is no race either.
      and r.distance_m >= 200
      and (timer.sec is null or timer.sec >= public.sc_fastest_sec(r.distance_m))
      and (timer.fast_km = 0 or timer.fast_km * 10000 < r.distance_m)
  ), timed as (
    select raced.id, raced.user_id, raced.start_at, raced.race_m,
      coalesce(
        -- The official time, unless nobody could have run it.
        case when raced.official_time_sec > 0 and raced.official_time_sec >= public.sc_fastest_sec(raced.race_m)
          then raced.official_time_sec::double precision end,
        -- Otherwise the first unbroken stretch the watch measured over the race distance, give or take 2%.
        (
          select case when jsonb_typeof(effort.item -> 'nonstopSec') = 'number' and (effort.item ->> 'nonstopSec')::double precision > 0
            then (effort.item ->> 'nonstopSec')::double precision end
          from jsonb_array_elements(case when jsonb_typeof(raced.efforts) = 'array' then raced.efforts else '[]'::jsonb end)
            with ordinality as effort(item, place)
          where jsonb_typeof(effort.item) = 'object'
            and abs(coalesce(
              case when jsonb_typeof(effort.item -> 'distanceM') = 'number' then (effort.item ->> 'distanceM')::double precision end, 0
            ) / raced.race_m - 1) <= 0.02
          order by effort.place
          limit 1
        )
      ) as actual_sec
    from raced
  ), scored as (
    select timed.user_id, timed.start_at, timed.id, timed.actual_sec between said.low_sec and said.high_sec as inside
    from timed
    cross join lateral (
      select p.low_sec, p.high_sec
      from public.sc_predictions p
      where p.user_id = timed.user_id
        and p.distance_m between timed.race_m * 0.98 and timed.race_m * 1.02
        and abs(p.distance_m / timed.race_m - 1) <= 0.01
        and p.made_at < timed.start_at
        and p.low_sec > 0 and p.high_sec > 0
      order by p.made_at desc, p.id
      limit 1
    ) said
    where timed.actual_sec is not null
  ), latest as (
    select scored.user_id, scored.inside,
      row_number() over (partition by scored.user_id order by scored.start_at desc, scored.id) as place
    from scored
  )
  select count(*), count(*) filter (where latest.inside), count(distinct latest.user_id)
  from latest
  where latest.place <= 3
$$;

alter table sc_users enable row level security;
alter table sc_connections enable row level security;
alter table sc_runs enable row level security;
alter table sc_check_ins enable row level security;
alter table sc_predictions enable row level security;
alter table sc_consents enable row level security;
alter table sc_sleep enable row level security;
alter table sc_visits enable row level security;
alter table sc_provider_clients enable row level security;
alter table sc_limits enable row level security;
alter table sc_notices enable row level security;
alter table sc_notice_reads enable row level security;

-- Table by table, so grants on the previous app's tables stay as they are.
do $$
declare
  t text;
  r text;
begin
  foreach t in array array[
    'sc_users', 'sc_connections', 'sc_runs', 'sc_check_ins', 'sc_predictions',
    'sc_consents', 'sc_sleep', 'sc_visits', 'sc_provider_clients', 'sc_limits', 'sc_notices', 'sc_notice_reads'
  ] loop
    execute format('revoke all on table %I from public', t);
    foreach r in array array['anon', 'anonymous', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on table %I from %I', t, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on table %I to service_role', t);
    end if;
  end loop;

  foreach r in array array['anon', 'anonymous', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on sequence sc_consents_id_seq from %I', r);
    end if;
  end loop;

  -- Postgres lets everybody call a new function unless told otherwise.
  foreach t in array array[
    'sc_count_hit(text, integer, integer)', 'sc_merge_profile(uuid, jsonb, jsonb)',
    'sc_add_check_in(uuid, uuid, timestamptz, integer, text, text, integer, text, integer)',
    'sc_save_prediction(uuid, double precision, timestamptz, integer, integer, integer, text, jsonb, double precision)',
    'sc_ranges_before(uuid, jsonb)', 'sc_race_runs(uuid)', 'sc_fastest_sec(double precision)', 'sc_accuracy()'
  ] loop
    execute format('revoke all on function %s from public', t);
    foreach r in array array['anon', 'anonymous', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on function %s from %I', t, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', t);
    end if;
  end loop;
end
$$;

-- The API in front of the database keeps a list of what exists. Supabase renews it by itself after a change like
-- this one; asking does no harm, and helps where it does not.
notify pgrst, 'reload schema';

commit;
