-- Product gate: of the first 100 real runners, how many opened the site in the week that
-- starts 30 days after they joined? The proposed bar is 40.
--
-- "Opened the site" means one row in sc_visits, written by GET /api/me and GET /api/today.
--
-- Days are UTC. Demo runners are left out. A runner who deleted their account leaves this count and
-- the next runner to join takes their place, so the figure can look better than it was. "joined" does
-- not show this.

with first_100 as (
  select
    id,
    (created_at at time zone 'utc')::date as joined_day
  from sc_users
  where not is_demo
  order by created_at, id
  limit 100
),
gate as (
  select
    f.id,
    -- The week is days 30 to 36 after joining. It counts once the whole week has passed.
    (now() at time zone 'utc')::date > f.joined_day + 36 as week_finished,
    exists (
      select 1
      from sc_visits v
      where v.user_id = f.id
        and v.day between f.joined_day + 30 and f.joined_day + 36
    ) as opened
  from first_100 f
)
select
  count(*) as joined,
  count(*) filter (where week_finished) as week_finished,
  count(*) filter (where opened) as opened_in_week,
  count(*) filter (where opened and week_finished) as opened_and_finished,
  round(
    100.0 * count(*) filter (where opened and week_finished) / nullif(count(*) filter (where week_finished), 0),
    1
  ) as opened_pct_of_finished
from gate;
