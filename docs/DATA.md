# What is stored about a runner

Checked against `sql/001_stride_circle.sql` and the server code on 31 December 2026. If you change a table, a brand connection or
anything that leaves the server, change this page and the privacy page too.

Heart rate, sleep, pain and past injuries are health data. Treat the whole database that way.

## In the database

Everything is in one Supabase (Postgres) project, in the region chosen when it was created. Only the server can read it.

| What | Table | Why |
| --- | --- | --- |
| Random id, first name if the brand sends one (today only Polar), joining date | `sc_users` | To have an account |
| Longest recent run, one race time, past injury areas, race goal, plan choice, time zone offset | `sc_users.profile` | Typed in by the runner, to fill gaps in the answers. The offset comes from their device |
| Brand, account id at the brand, link status, sync times, ids of runs that came without full detail | `sc_connections` | To fetch runs, and to recognise the runner when they come back |
| Access keys from the brand | `sc_connections.tokens` | To fetch runs. Encrypted with AES-256-GCM |
| Technical details of the link. COROS: server addresses and our client id. Polar: the account id again. Fitbit: which permissions were given | `sc_connections.meta` | To reach the right server |
| Each run: brand and its run id, start time, name as the brand sends it (it can mention a place or a person), sport, distance, times, stops, climb, average and highest heart rate | `sc_runs` | All three answers |
| Fastest standard distances, and each kilometre's time, stops and average heart rate | `sc_runs.efforts`, `splits` | Records, race range, comparisons |
| Where the run started, rounded to 0.1 degree (about 11 km) | `sc_runs.start_lat`, `start_lon` | To look up the weather |
| Temperature, feels-like temperature, dew point, humidity | `sc_runs.weather` | Heat can explain a slower run |
| Minutes slept, copied onto the run | `sc_runs.sleep_min` | A short night can explain a slower run |
| Whether a run was a race, its distance and official time | `sc_runs` | Set by the runner, to check race ranges |
| Minutes slept each night the brand sends, with or without a run | `sc_sleep` | As above |
| Pain level, area, side, effort, and a note of up to 500 characters | `sc_check_ins` | Rest advice and repeated pain |
| Race ranges given, one per distance and day, and the run or race behind each | `sc_predictions` | To check them against real results |
| Each yes or no: over 18, storage, AI, with the time and wording version | `sc_consents` | Proof of what was agreed |
| One line for each day the runner opened the site. A date, no time | `sc_visits` | To count how many come back |
| Our own registration at COROS, encrypted. Nothing about a runner | `sc_provider_clients` | To connect to COROS |

## Read once, never stored

- The GPS route.
- Second-by-second heart rate, speed and height.

These are in memory while a run is imported. `cleanRun` in `server/lib/run-shape.js` keeps only known fields, so nothing else can reach
the database.

Not collected at all: email address, password, phone number, date of birth, payment details, advertising ids.

## In the browser

| Cookie | Holds | Lasts |
| --- | --- | --- |
| `sc_session` | The runner's random id, when it was issued and when it ends. Signed | 30 days, renewed by visits. One day with `STORE=sample` |
| `sc_oauth` | One attempt to link a watch, including the consent time. Encrypted | 10 minutes |

Page scripts cannot read either one. There are no tracking cookies, and nothing is kept in browser storage.

## Who receives it

| Who | Gets | When |
| --- | --- | --- |
| Supabase | The whole database | Always |
| Vercel | Every request and answer as it passes through. Its request logs hold the address, including anything after `?`, such as a one-time sign-in code | Always |
| Open-Meteo | The rounded start position, and the first and last date of runs at that place, up to 92 days apart. Nothing about who it is. The request comes from our server, not the runner's device | After a sync |
| Groq | The finished explanation of one run and its numbers. These can include average heart rate, sleep and effort. No name, id, place, note or date | Only if AI wording is on and the runner asks for it |
| The watch brand | Proof of our access, and requests for runs and sleep. We also give Polar an id made from its own account id | While linked, and once more to end the link |
| Everyone | Two totals across all runners: races, and how many finished inside our range | Only from 20 races |

Nothing that may rest on Garmin data goes to Groq unless `GARMIN_AI_ALLOWED=true`. The site has no adverts and no analytics service.

## How long it is kept

| What | Until |
| --- | --- |
| Everything about a runner | They choose **Delete everything**. **There is no time limit for accounts nobody uses, and the nightly sync carries on** |
| Access keys | The watch is unlinked, or the account is deleted |
| Account id at the brand | The account is deleted. Unlinking and deleting the runs removes it too, unless it is the only way back in |
| Runs from one brand | The runner unlinks it and chooses to delete its runs |
| Sleep, check-ins and race ranges | The account is deleted. **Unlinking a brand does not remove them.** Check-ins can be removed one at a time |
| Sample runners | The nightly job removes them once they are a day old. With `STORE=sample` they live in memory only |
| Our log lines | A fixed label and an error code only. They stay in Vercel's logs: 1 hour on the free plan, 1 day on Pro |
| Supabase logs and backups | Free plan: logs 1 day, no backups. Pro: logs 7 days, daily backups kept 7 days. Deleted data can stay in a backup until then |
| Open-Meteo's logs | 90 days. They can include positions |
| Groq | Not kept by default. Up to 30 days if Groq is looking into a fault or misuse, unless Zero Data Retention is on |

Periods at other companies come from their own pages, read on 31 December 2026. Check them again before launch:
[Vercel logs](https://vercel.com/docs/logs/runtime), [Supabase plans](https://supabase.com/pricing),
[Open-Meteo terms](https://open-meteo.com/en/terms), [Groq data](https://console.groq.com/docs/your-data).

## What a runner can do

| Wish | Where | What happens |
| --- | --- | --- |
| See and take a copy | Settings, Download my data | One JSON file with everything above except access keys, link details such as sync ids, and our COROS registration |
| Correct | Settings, Run, Check in | Typed answers and race details can be changed. A check-in can be removed and added again. Imported numbers cannot be edited |
| Stop AI wording | Settings | Nothing more goes to Groq |
| Stop syncing | Settings, Unlink | We ask the brand to end our access, then delete the keys |
| Delete all | Settings, Delete everything | As above for every watch, then every row about the runner is deleted |

If a brand does not answer when we ask it to end access, we still delete our keys. The runner is not told, so the brand's own app may go
on listing us.
