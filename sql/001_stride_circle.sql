-- Stride Circle v2 schema. Safe to run more than once.
-- Every table starts with sc_, so nothing from the previous app is touched.
--
-- Access: only the server reaches these tables, with the service role. Row level security is on
-- with no policies, and the browser roles have no grants, so the public key can read nothing.

create table if not exists sc_users (
  id uuid primary key default gen_random_uuid(),
  display_name text,
  is_demo boolean not null default false,
  profile jsonb,                                   -- null, or only a UTC offset, until the sign-up questions are saved once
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
create index if not exists sc_connections_user_idx on sc_connections (user_id);
create index if not exists sc_connections_due_idx on sc_connections (sync_claimed_at nulls first) where status = 'active';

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
  created_at timestamptz not null default now(),
  unique (user_id, provider, provider_run_id)
);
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
create index if not exists sc_check_ins_user_at_idx on sc_check_ins (user_id, at desc);
create index if not exists sc_check_ins_run_idx on sc_check_ins (run_id);

create table if not exists sc_predictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references sc_users (id) on delete cascade,
  distance_m double precision not null,
  day date not null,
  made_at timestamptz not null,
  low_sec integer not null,
  mid_sec integer not null,
  high_sec integer not null,
  confidence text,
  basis jsonb,
  unique (user_id, distance_m, day)
);

create table if not exists sc_consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references sc_users (id) on delete cascade,
  kind text not null check (kind in ('adult', 'storage', 'ai')),
  granted boolean not null,
  version text not null,
  at timestamptz not null
);
create index if not exists sc_consents_user_idx on sc_consents (user_id, id);

create table if not exists sc_sleep (
  user_id uuid not null references sc_users (id) on delete cascade,
  date date not null,                              -- the morning the night ended
  minutes integer not null check (minutes between 0 and 1440),
  primary key (user_id, date)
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

alter table sc_users enable row level security;
alter table sc_connections enable row level security;
alter table sc_runs enable row level security;
alter table sc_check_ins enable row level security;
alter table sc_predictions enable row level security;
alter table sc_consents enable row level security;
alter table sc_sleep enable row level security;
alter table sc_visits enable row level security;
alter table sc_provider_clients enable row level security;

-- Table by table, so grants on the previous app's tables stay as they are.
do $$
declare
  t text;
  r text;
begin
  foreach t in array array[
    'sc_users', 'sc_connections', 'sc_runs', 'sc_check_ins', 'sc_predictions',
    'sc_consents', 'sc_sleep', 'sc_visits', 'sc_provider_clients'
  ] loop
    execute format('revoke all on table %I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on table %I from %I', t, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on table %I to service_role', t);
    end if;
  end loop;

  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on sequence sc_consents_id_seq from %I', r);
    end if;
  end loop;
end
$$;
