# When something goes wrong

This page covers a leak first, because it has deadlines. Further down: [is something wrong at all](#is-something-wrong),
[changing the token key](#changing-the-token-key), [a brand withdraws access](#a-brand-withdraws-access),
[a wrong calculation was live](#a-wrong-calculation-was-live), [a runner asks to be deleted](#a-runner-asks-to-be-deleted)
and [going back to the version before](HOSTING.md#going-back).

## If runners' data may have leaked

Start the clock the moment anyone suspects it. The shortest deadline is 6 hours. This page is a working plan, not legal advice.

### First hour: stop it

1. **Save the logs first.** Vercel keeps them for [1 hour on the free plan and 1 day on Pro](https://vercel.com/docs/logs/runtime). From the project folder:
   `vercel logs --environment production --since 1h > incident.txt`. It returns a limited number of lines, so check that it reaches back
   far enough, and narrow it with `--query` if not. Then save the database logs from Supabase. Keep these files private: they hold addresses
   and, if Garmin is linked, its webhook secret. On another host, save its log the same way before it expires: on Google Cloud Run,
   Logs Explorer, choose the service and the hours, then Download.
2. Write down the time and what was seen. Keep a running log from here on.
3. If the database or its key may be exposed: change `SUPABASE_SERVICE_ROLE_KEY` in Supabase (API settings), set the new one on the host
   and start the site again. Then the brand client secrets, each at its brand.
4. If `TOKEN_ENCRYPTION_KEY` may be exposed: see [Changing the token key](#changing-the-token-key). If the key **and** a copy of the
   database are out, the tokens in that copy can be read. Only the brand can end them: set a new key alone, so every link stops, and
   ask each brand how to cancel the tokens it gave out.
5. If sessions may be exposed: change `SESSION_SECRET` and start the site again. This signs everybody out; they come back in by
   connecting the same watch, and find their data as it was. It also starts every limit counter again, the count of
   COROS files included, so do not start a sync by hand for a day after it.
6. If the site itself is the problem: turn it off at the host (Vercel: the project's Deployments; Cloud Run: remove public access).
7. If `CRON_SECRET` may be exposed: make a new one with `openssl rand -hex 32`, set it on the host and in the job that calls the
   nightly sync. Whoever has it can start a sync and read `/api/status`, which holds counts only.
8. Do not delete anything.

### Changing Garmin's webhook secret

It is part of an address, so it can be read in Vercel's request log. Change it when somebody leaves the team, when a log was shared, and once a year.

1. Make a new one: `openssl rand -hex 32`.
2. Set `GARMIN_WEBHOOK_SECRET` to `<old>,<new>` and deploy. Both work now.
3. In Garmin's developer site, point every webhook at the address with the new one. Wait until a push arrives.
4. Set `GARMIN_WEBHOOK_SECRET` to `<new>` alone and deploy. The old address answers 404 from then on.

If the old one was misused, skip step 2 and set the new one alone. Pushes sent before Garmin has the new address may be lost.

### First day: understand it

- Which tables, which people, which dates?
- Were tokens readable? They are encrypted, so this depends on whether the key was exposed too.
- Is it still happening?

### Who to tell, and by when

Each of these: **check with a lawyer whether it applies.** Where a full report is not ready, a first short one in time is better than a complete one late.

| By | Who | What |
| --- | --- | --- |
| 6 hours after noticing | CERT-In, India: `incident@cert-in.org.in` | Cyber incidents, data breaches included. It also asks for logs to be kept for 180 days. [Directions of 28 April 2022](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf) |
| 72 hours after becoming aware | The data protection authority, if runners are in the EU | Unless a risk to people is unlikely. [EDPB guide](https://www.edpb.europa.eu/sme-data-protection-guide/data-breaches_en) |
| 72 hours after becoming aware | The ICO, if runners are in the UK | The same rule. [ICO guide](https://ico.org.uk/for-organisations/report-a-breach/personal-data-breach/personal-data-breaches-a-guide/) |
| 60 days after finding out | The people affected, and the FTC if 500 or more, for runners in the US | Health apps that take data from a tracker are probably covered. Under 500 people, the FTC is told within 60 days after the year ends. 500 or more in one state: local media too. [FTC guide](https://www.ftc.gov/business-guidance/resources/complying-ftcs-health-breach-notification-rule-0) |
| From 13 May 2027: at once, and in detail within 72 hours | The Data Protection Board of India, and every person affected at once | Rule 7 of the DPDP Rules, 2025. The date is 18 months after they were published on 13 November 2025. [Government summary](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf) |

Also any brand whose agreement asks for it. Check Garmin's and Google's terms.

### Telling runners on the site

Every runner sees a notice when they open the site, until they press "I have read this". Say in plain words what leaked, what it could mean, what to do and
who to contact. Plain text, title up to 200 characters, body up to 4,000. In the Supabase SQL editor:

```sql
-- everybody who has an account now
insert into sc_notices (title, body) values ('Title', 'Text');

-- only the people affected
insert into sc_notices (user_id, title, body)
select id, 'Title', 'Text' from sc_users where id in ('...', '...');

-- who has read it
select n.title, count(r.user_id) from sc_notices n left join sc_notice_reads r on r.notice_id = n.id group by n.id;
```

It shows at once, without a deployment. People who join later do not see a notice for everybody. To take one back: `delete from sc_notices where id = '...'`.
Runners who do not open the site will not see it, and we hold no email addresses, so on its own this may not be enough. Post it publicly too.

### After

Fix the cause, add a test that would have caught it, and write down what changed.

## Is something wrong?

Nobody is paged. These are the three places to look, and the first one can be watched by any uptime check:

1. `curl -H "Authorization: Bearer <CRON_SECRET>" https://<site>/api/status`. It answers 200 with `"ok": true`, or 503 with a list of
   `problems` in plain words: the database does not answer, the nightly sync has not finished for 36 hours, most links of one brand fail.
   `errors` counts what failed since this copy of the server started, under fixed labels such as `sync coros` or `ai`.
   It holds counts and brand names only. On the sample-only site there is nothing to watch, and it says so.
2. The host's log. Every nightly sync writes one line: `Nightly sync: 12 synced, 1 failed, 3 skipped, 4 sample runners removed.`
   No line for a day means the job did not run. Other lines look like `{"where":"sync coros","name":"ProviderError","code":"temporary"}`:
   where it happened and a code, never a runner, a token or a measurement.
3. Supabase: the project's status and its own logs.

| What you see | What it usually is | What to do |
| --- | --- | --- |
| `database: "down"` | The project is paused (free plan), the key was changed, or Supabase has an outage | Open the project in Supabase. Runners see "try again" meanwhile; nothing is lost |
| "nightly sync has not finished" | The scheduler job is off or its secret is old; on a host with `NIGHTLY_SYNC`, the server was asleep | Run it by hand: `curl -H "Authorization: Bearer <CRON_SECRET>" https://<site>/api/cron/sync`. A missed night is caught up |
| "Most … links fail to sync" | The brand's service is down, or it ended our access | Read the brand's status page. If it lasts, see [A brand withdraws access](#a-brand-withdraws-access) |
| `errors` shows `ai` growing | Groq is down, the key is wrong, or the model was switched off | Runners already see the text written by code. Fix the key or `GROQ_MODEL`, or remove `GROQ_API_KEY` |

## Changing the token key

`TOKEN_ENCRYPTION_KEY` locks every runner's link to their watch. It can be changed without anybody linking again:

1. Make a new one: `openssl rand -base64 32`.
2. Set `TOKEN_ENCRYPTION_KEY` to `<new>,<old>`, with the comma, and start the site again. New links use the new key, and the old one
   still opens what it locked. `/api/status` reminds you that both are set.
3. Wait a week. Each link moves to the new key the next time it syncs, which the nightly sync does for every link that works.
4. Set `TOKEN_ENCRYPTION_KEY` to `<new>` alone and start the site again. A link that did not sync in that week asks its runner to connect again.

Setting a new key alone, without the old one, still works and is the fastest way to make every stored token useless to us: every
runner then has to connect again, and keeps their data. If the key is lost there is no other way.

## A brand withdraws access

When a brand ends its agreement, or you end it:

1. Remove that brand's settings (for example `POLAR_CLIENT_ID` and `POLAR_CLIENT_SECRET`) and start the site again. The brand can no
   longer be linked, its links are skipped by the sync, and runs already stored stay visible. COROS has no settings: it stays on as long
   as the code offers it.
2. Tell the runners with a notice, as under [Telling runners on the site](#telling-runners-on-the-site).
3. If the brand's terms ask for its data to be deleted, in the Supabase SQL editor, with the brand's id (`coros`, `polar`, `fitbit`, `garmin`):

```sql
-- how much there is
select (select count(*) from sc_connections where provider = 'garmin') as links,
       (select count(*) from sc_runs where provider = 'garmin') as runs,
       (select count(*) from sc_sleep where provider = 'garmin') as nights;

begin;
delete from sc_runs where provider = 'garmin';         -- race ranges worked out from these runs go with them
delete from sc_sleep where provider = 'garmin';
delete from sc_connections where provider = 'garmin';  -- the tokens
commit;

-- runners who now have no watch. They cannot sign in again, and their check-ins are still stored
select count(*) from sc_users u where not u.is_demo and not exists (select 1 from sc_connections c where c.user_id = u.id);
```

Check-ins are the runner's own words and stay. Copies stay in Supabase's backups for as long as [DATA.md](DATA.md) says.

## A wrong calculation was live

1. Go back to the version before: [HOSTING.md](HOSTING.md#going-back). That takes minutes and stops new wrong answers.
2. Most answers are worked out again each time a page opens, so they are right as soon as the code is. What is **stored** is the race
   ranges, which the accuracy page later counts. Remove the ones saved while the fault was live, with the hours in UTC:

```sql
select count(*) from sc_predictions where made_at >= '2027-01-10 06:00+00' and made_at < '2027-01-11 09:00+00';
delete from sc_predictions where made_at >= '2027-01-10 06:00+00' and made_at < '2027-01-11 09:00+00';
```

   The next sync or visit saves a correct range again. A range first shown in those hours is then counted from the new one.
3. If runners may have acted on it (a race pace, a rest day), tell them with a notice: what was wrong, between which hours, what is right now.
4. Add a test that would have caught it, and write down what changed.

## A runner asks to be deleted

The site holds no email address, so a message cannot be matched to an account by itself.

1. Ask them to open Settings and choose **Delete everything**. That is the only way that also asks each brand to end our access. If they
   are signed out, connecting the same watch brings them back to the same account.
2. If they cannot, ask for the **support code** shown in Settings under "Your data", such as `K7QM-3XTD`. It is random, it is shown
   only to the signed-in runner, and it opens nothing. Somebody who has it knows nothing else, but it does prove no more than that
   they once saw that page: if the request is surprising, ask for the brand and the month they joined as well, and compare.

```sql
select u.id, u.display_name, u.created_at::date as joined, string_agg(c.provider, ', ') as brands
from sc_users u left join sc_connections c on c.user_id = u.id
where profile->>'supportCode' = upper('K7QM-3XTD') group by u.id;

delete from sc_users where id = '...';  -- every row about that runner goes with it, the code too
```

   Exactly one row must come back. A runner who has not opened the site since the code was added has none yet: it is made the next
   time they open it. Without a code, go by the name on their page, the brand and the day they joined, and do not guess between two
   that look alike: `select u.id, u.display_name, u.created_at::date, string_agg(c.provider, ', ') from sc_users u left join
   sc_connections c on c.user_id = u.id where not u.is_demo group by u.id order by u.created_at;`

3. Tell them it is done, that the brand still lists the site until they remove it there, and that backups keep a copy for as long as
   [DATA.md](DATA.md) says. Write down the date of the request and of the deletion, not the data.
