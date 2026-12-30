# Going live

Do these in order. Nothing here happens on its own.

## 1. Database

In the Supabase SQL editor, run `sql/001_stride_circle.sql`. It only creates tables that start with `sc_`; tables from the previous
app are not touched. A separate Supabase project is cleaner, because the two apps then share no keys.

## 2. Hosting settings

Set these in Vercel for Production (and Preview, with different values):

| Name | Value |
| --- | --- |
| `STORE` | `supabase` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from the project |
| `APP_BASE_URL` | the site address, no slash at the end |
| `SESSION_SECRET` | `openssl rand -base64 48` |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. Losing it means every runner has to link again |
| `CRON_SECRET` | `openssl rand -hex 32` |
| `DEMO_MODE` | `true` to offer the sample runner |
| `GROQ_API_KEY` | optional, for AI wording |
| `VITE_CONTACT_EMAIL` | shown on the privacy page |

## 3. Watch brands

Every brand needs this redirect address: `https://<site>/api/connect/<brand>/callback`

- [ ] **COROS**: no keys. Link a real account. Check that runs, pauses and sleep arrive.
- [ ] **Polar**: create a client at admin.polaraccesslink.com. Set `POLAR_CLIENT_ID` and `POLAR_CLIENT_SECRET`. Only runs uploaded after linking arrive.
- [ ] **Fitbit**: in Google Cloud, enable the Google Health API, set up the consent screen in Testing, add each tester by email (100 at most).
      Set `GOOGLE_HEALTH_CLIENT_ID` and `GOOGLE_HEALTH_CLIENT_SECRET`. In Testing mode Google signs people out after 7 days, so they must link again.
- [ ] **Garmin**: apply for the Connect Developer Program. Ask in writing whether sending a run summary to an AI provider needs approval.
      After approval set `GARMIN_CLIENT_ID`, `GARMIN_CLIENT_SECRET` and `GARMIN_WEBHOOK_SECRET`, then point its webhooks at
      `https://<site>/api/webhooks/garmin/<GARMIN_WEBHOOK_SECRET>`. Check the sample field names against the approved documentation.

## 4. Before inviting anyone

- [ ] A lawyer has read `/privacy` and `/terms`. They are drafts.
- [ ] The contact address works and somebody reads it.
- [ ] Link, export, unlink and delete have each been tried with a real account.
- [ ] Two people know where [INCIDENTS.md](INCIDENTS.md) is.
- [ ] Open-Meteo's free plan is for non-commercial use. Get a paid key before charging money.

## 5. Measure

`sql/metrics.sql` counts how many of the first 100 runners opened the site in the week after their first month (days 30 to 36).
