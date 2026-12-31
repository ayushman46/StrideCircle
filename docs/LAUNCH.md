# Going live

Do these in order. Part 1 puts the site online with invented data only. Parts 2 to 6 come before anyone links a real watch.

This is a working checklist, not legal advice.

## 1. Put the site online with the sample runner

No database is needed. Nobody can link a watch, and nothing about a real runner is stored.

Set these in Vercel, for Production and Preview:

| Name | Value |
| --- | --- |
| `STORE` | `sample` |
| `APP_BASE_URL` | the https address of the site, no slash at the end. Copy it from the browser: every brand sends runners back to it |
| `SESSION_SECRET` | run `openssl rand -base64 48` and paste the result. Use a different one for Preview |
| `VITE_CONTACT_EMAIL` | an address somebody reads. It shows on the privacy page |

Remove any settings left from the previous app. Then publish.

Before each production build, `scripts/check-deploy.js` looks for missing settings. With `STORE=supabase` it also asks the database for every
table, the columns that were added later and one function, and compares `APP_BASE_URL` with the address Vercel serves the site at.
If the site could not work, the build stops, says why, and the last good version stays online. With `STORE=sample` a different address
is only a warning in the build log.

- [ ] The front page opens, and **Try a sample runner** works.
- [ ] The privacy page shows the contact address. If it does not, publish again: this setting is read during the build.

## 2. Settle the rules for real data

- [ ] A lawyer has read `/privacy`, `/terms` and the consent text on the link page. All are drafts.
- [ ] The privacy page names the person who runs the site, and who handles complaints.
- [ ] You know which countries the first runners live in, and have done what each needs. The EU and the UK normally ask an operator
      based elsewhere to name a local representative and to write a risk assessment first.
- [ ] **The host allows health data.** Vercel's free plan is for personal or non-commercial use. Its data agreement covers paid plans only,
      and says health data must not be put in. Get a written answer from Vercel, or run the site on a host whose terms allow it: [HOSTING.md](HOSTING.md) compares them.
- [ ] You know how to tell runners about a leak. The site stores no email addresses, so it is done with a notice they see when they open it:
      [INCIDENTS.md](INCIDENTS.md) has the statement to run.
- [ ] Anyone who may see runner data is named, has their own login, and has two-step sign-in on Vercel, Supabase and GitHub.

## 3. Database

The previous Supabase project no longer exists. Make a new one.

1. Create a project. Choose the region with care, because it cannot be changed later. Write it on the privacy page.
2. Choose a plan. The free one pauses after a week without use and has no backups.
3. In the SQL editor, run `sql/001_stride_circle.sql`. It can be run again safely, and it also brings a database made from an older copy
   up to date without losing rows. **Run it again whenever a release changes it, before that release is published.** Once there are many
   runs, do that in a quiet hour: adding a column can lock the runs for some seconds.
4. In the API settings, copy the project address and the secret key. The secret key opens everything: only the server may have it.

In Vercel, set the function region to the one nearest the database. The default is Washington, D.C.

## 4. Settings for real runners

**First correct `APP_BASE_URL`.** It has to be exactly the address runners open. The sample site works with a wrong one, but every brand's
sign-in would then end at an address that does not exist. A second domain of your own is fine once the site answers there.

Change `STORE` to `supabase` for Production only, and add:

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | the project address |
| `SUPABASE_SERVICE_ROLE_KEY` | the secret key |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. If it is lost, every runner has to link again. Keep a copy somewhere other than the host |
| `CRON_SECRET` | `openssl rand -hex 32`. The nightly sync needs it |
| `DEMO_MODE` | `true` to keep offering the sample runner |
| `INVITE_CODES` | codes of 8 characters or more, with commas between them. Only people with one can start an account. Empty: everybody can |

Leave Preview on `sample`, so test versions never touch real runners.

**From this moment, anyone who finds the site can link a brand that is ready**, unless `INVITE_CODES` is set.

AI wording is optional. To offer it:

- [ ] In the Groq console, under Data Controls, turn on Zero Data Retention.
- [ ] Set `GROQ_API_KEY`. Look up whether Groq still runs `openai/gpt-oss-20b`, which is used when `GROQ_MODEL` is empty. If not, set
      `GROQ_MODEL` to one it does.
- [ ] Try it on several runs. If replies fail the number check, runners see the text written by code.

## 5. Watch brands

Each brand needs this return address: `https://<site>/api/connect/<brand>/callback`

Read each brand's terms before linking anyone. Keep a note of the date you read them. [BRANDS.md](BRANDS.md) compares our code with each
brand's documentation, and ends with what to check on a real account.

- [ ] **COROS**: no keys. It is ready as soon as the database is. Ask COROS in writing whether its terms allow this use: its general
      terms limit commercial use.
- [ ] **Polar**: create a client at admin.polaraccesslink.com. Set `POLAR_CLIENT_ID` and `POLAR_CLIENT_SECRET`. Only runs uploaded after
      linking arrive. Its agreement asks you to credit Polar as the source of the data.
- [ ] **Fitbit**: in Google Cloud, enable the Google Health API and set the consent screen to Testing. Add each tester by email, 100 at
      most. Set `GOOGLE_HEALTH_CLIENT_ID` and `GOOGLE_HEALTH_CLIENT_SECRET`. In Testing, Google ends each link after 7 days.
      Opening it to everyone needs Google's review and a yearly security check. The site must show Google's Limited Use sentence.
- [ ] **Garmin**: apply to the Connect Developer Program. Ask in writing whether a run summary may go to an AI provider. After approval set
      `GARMIN_CLIENT_ID`, `GARMIN_CLIENT_SECRET` and `GARMIN_WEBHOOK_SECRET`, then point its webhooks at
      `https://<site>/api/webhooks/garmin/<GARMIN_WEBHOOK_SECRET>`. Check the field names against its documents. Set `GARMIN_AI_ALLOWED=true`
      only after its written yes. Until then AI never sees a Garmin run.

## 6. Last checks before inviting anyone

- [ ] Your own watch is linked. Runs, stops and sleep look right.
- [ ] Download, unlink and delete everything have each been tried. After deleting, no rows are left for that runner.
- [ ] The privacy page matches [DATA.md](DATA.md) line by line.
- [ ] Weather is credited: "Weather data by Open-Meteo.com", with a link.
- [ ] The contact address works. Somebody reads it every day.
- [ ] Two people have read [INCIDENTS.md](INCIDENTS.md) and know where it is.
- [ ] Nobody under 18 is invited.
- [ ] `/api/status` answers `"ok": true` the morning after the first nightly sync, and something checks it for you: [HOSTING.md](HOSTING.md#watching-it).
- [ ] You have gone back one version once, on purpose: [HOSTING.md](HOSTING.md#going-back).

## 7. Dates and changes to plan for

**Before 13 May 2027**, when most of India's data protection duties start:

- [ ] Show the notice the rules describe, and show it again to runners who joined earlier. Offer it in English and in
      the 22 Indian languages the law names.
- [ ] Settle with a lawyer how "delete everything" fits the rule to keep data and logs for at least one year.
- [ ] Set a time limit for accounts nobody uses.
- [ ] Be able to send the first breach report at once and the full one within 72 hours.

**Services that are free for non-commercial use only**, should that ever change:

- [ ] Vercel's free plan, and Open-Meteo without a key in `OPEN_METEO_API_KEY`.
- [ ] COROS and the other brands: ask each in writing.

**Whenever the wording of the consent changes:** update `CONSENT_VERSION` in `server/lib/consents.js`. Runners who agreed
to an earlier one are then asked again, and the site fetches nothing for them until they have.

## 8. Measure

`sql/metrics.sql` counts how many of the first 100 runners opened the site in the week after their first month (days 30 to 36).
