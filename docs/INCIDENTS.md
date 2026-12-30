# If runners' data may have leaked

Start the clock the moment anyone suspects it. The shortest deadline is 6 hours. This page is a working plan, not legal advice.

## First hour: stop it

1. **Save the logs first.** Vercel keeps them for [1 hour on the free plan and 1 day on Pro](https://vercel.com/docs/logs/runtime). From the project folder:
   `vercel logs --environment production --since 1h > incident.txt`. It returns a limited number of lines, so check that it reaches back
   far enough, and narrow it with `--query` if not. Then save the database logs from Supabase. Keep these files private: they hold addresses
   and, if Garmin is linked, its webhook secret.
2. Write down the time and what was seen. Keep a running log from here on.
3. If tokens may be exposed: change `SUPABASE_SERVICE_ROLE_KEY`, then `TOKEN_ENCRYPTION_KEY` (every runner must link again), then the brand client secrets.
4. If sessions may be exposed: change `SESSION_SECRET`. This signs everybody out. It also starts every limit counter again, the count of
   COROS files included, so do not start a sync by hand for a day after it.
5. If the site itself is the problem: turn it off in Vercel.
6. Do not delete anything.

## Changing Garmin's webhook secret

It is part of an address, so it can be read in Vercel's request log. Change it when somebody leaves the team, when a log was shared, and once a year.

1. Make a new one: `openssl rand -hex 32`.
2. Set `GARMIN_WEBHOOK_SECRET` to `<old>,<new>` and deploy. Both work now.
3. In Garmin's developer site, point every webhook at the address with the new one. Wait until a push arrives.
4. Set `GARMIN_WEBHOOK_SECRET` to `<new>` alone and deploy. The old address answers 404 from then on.

If the old one was misused, skip step 2 and set the new one alone. Pushes sent before Garmin has the new address may be lost.

## First day: understand it

- Which tables, which people, which dates?
- Were tokens readable? They are encrypted, so this depends on whether the key was exposed too.
- Is it still happening?

## Who to tell, and by when

Each of these: **check with a lawyer whether it applies.** Where a full report is not ready, a first short one in time is better than a complete one late.

| By | Who | What |
| --- | --- | --- |
| 6 hours after noticing | CERT-In, India: `incident@cert-in.org.in` | Cyber incidents, data breaches included. It also asks for logs to be kept for 180 days. [Directions of 28 April 2022](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf) |
| 72 hours after becoming aware | The data protection authority, if runners are in the EU | Unless a risk to people is unlikely. [EDPB guide](https://www.edpb.europa.eu/sme-data-protection-guide/data-breaches_en) |
| 72 hours after becoming aware | The ICO, if runners are in the UK | The same rule. [ICO guide](https://ico.org.uk/for-organisations/report-a-breach/personal-data-breach/personal-data-breaches-a-guide/) |
| 60 days after finding out | The people affected, and the FTC if 500 or more, for runners in the US | Health apps that take data from a tracker are probably covered. Under 500 people, the FTC is told within 60 days after the year ends. 500 or more in one state: local media too. [FTC guide](https://www.ftc.gov/business-guidance/resources/complying-ftcs-health-breach-notification-rule-0) |
| From 13 May 2027: at once, and in detail within 72 hours | The Data Protection Board of India, and every person affected at once | Rule 7 of the DPDP Rules, 2025. The date is 18 months after they were published on 13 November 2025. [Government summary](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf) |

Also any brand whose agreement asks for it. Check Garmin's and Google's terms.

## Telling runners on the site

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

## After

Fix the cause, add a test that would have caught it, and write down what changed.
