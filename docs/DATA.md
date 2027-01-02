# What is stored about a runner

Checked against `sql/001_stride_circle.sql` and the server code on 31 December 2026. If you change a table, a brand connection or
anything that leaves the server, change this page and the privacy page too.

Heart rate, sleep, pain and past injuries are health data. Treat the whole database that way.

## In the database

Everything is in one Neon (Postgres) project, in Singapore. The region cannot be changed later: a project elsewhere means changing the
privacy page, the consent text and the download too. Only the server can read it.

| What | Table | Why |
| --- | --- | --- |
| Random id, first name if the brand sends one (today only Polar), joining date, time of the last log-out | `sc_users` | To have an account. The log-out time ends the sessions on every other device |
| Longest recent run, one race time, past injury areas, race goal, plan choice, time zone offset | `sc_users.profile` | Typed in by the runner, to fill gaps in the answers. The offset comes from their device |
| Brand, account id at the brand, link status, ids of runs that came without full detail. Sync times: last start, last success, how far back is fetched, when the nightly job was last done here. How many syncs failed in a row, and when the next try is due | `sc_connections` | To fetch runs, to take turns fairly at night, and to recognise the runner when they come back |
| Access keys from the brand | `sc_connections.tokens` | To fetch runs. Encrypted with AES-256-GCM |
| Technical details of the link. COROS: server addresses and our client id. Polar: the account id again. Fitbit: which permissions were given | `sc_connections.meta` | To reach the right server |
| Each run: brand and its run id, start time, name as the brand sends it (it can mention a place or a person), sport, distance, times, stops, climb, average and highest heart rate | `sc_runs` | All three answers |
| Fastest standard distances, and each kilometre's time, stops and average heart rate | `sc_runs.efforts`, `splits` | Records, race range, comparisons |
| Where the run started, rounded to 0.1 degree (about 11 km) | `sc_runs.start_lat`, `start_lon` | To look up the weather |
| Temperature, feels-like temperature, dew point, humidity | `sc_runs.weather` | Heat can explain a slower run |
| Minutes slept, copied onto the run | `sc_runs.sleep_min` | A short night can explain a slower run |
| Whether a run was a race, its distance and official time | `sc_runs` | Set by the runner, to check race ranges |
| Minutes slept each night the brand sends, with or without a run, and which brand sent it | `sc_sleep` | As above. The brand is kept so that unlinking it can remove its nights |
| Pain level, area, side, effort, a note of up to 500 characters, the time it is about and the time it was saved | `sc_check_ins` | Rest advice and repeated pain. The saving time lets the same answers sent twice within a minute count once |
| A yes to "Chest pain, trouble breathing or feeling faint?", and the time the runner said a doctor has cleared them | `sc_check_ins` (`area` 'chest', `cleared_at`) | The yes stops all running advice. The time brings it back, and keeps hard efforts away for 21 days more. Both are shown in the list of check-ins and are in the download. Nothing about it is kept that the runner cannot see and remove |
| Race ranges with the time each was worked out, and the run or race behind it. One is saved whenever it changes: after a sync, after the runner changes an answer or a race time, and when they open the Race page and it shows a range that differs from the last one saved. Only for 5 km, 10 km, half marathon, marathon and the runner's goal distance | `sc_predictions` | To check them against real results. A race is compared with the last range from before it started |
| Each yes: over 18 and storage, with the time and wording version | `sc_consents` | Proof of what was agreed |
| One line for each day the runner opened the site. A date, no time | `sc_visits` | To count how many come back |
| A support code of eight random letters and digits, made the first time the runner opens the site after linking. It is worked out from nothing, and it cannot be used to sign in | `sc_users.profile` | So a runner who writes to us can say which account is theirs, since we hold no email address. It is shown in Settings and is in the download |
| Our own registration at COROS, encrypted. Nothing about a runner | `sc_provider_clients` | To connect to COROS |
| Messages we have to give runners, such as about a data leak: title, text, time, and for whom | `sc_notices` | To tell them inside the site, since we hold no email address |
| Which runner has read which message, and when | `sc_notice_reads` | To stop showing it |
| Counters, each stored under a keyed hash and never under the address or id itself: requests from one visitor's address, requests by one runner, files fetched from COROS for one watch account in each hour, whether COROS was asked for that account's runs in the last hour, when that account's files of the day are free again, link attempts already used, and pauses a brand asked for. Also whether the nightly job is at work, which is about nobody | `sc_limits` | To slow down misuse and to keep to the brands' limits. The nightly job removes each row when its period is over |

## Read once, never stored

- The GPS route.
- Second-by-second heart rate, speed and height.

These are in memory while a run is imported. `cleanRun` in `server/lib/run-shape.js` keeps only known fields, so nothing else can reach
the database.

Not collected at all: email address, password, phone number, date of birth, payment details, advertising ids.

## In the browser

| Cookie | Holds | Lasts |
| --- | --- | --- |
| `__Host-sc_session` | The runner's random id, when the runner signed in, when the cookie was issued and when it ends. Signed | 30 days, renewed by visits, and never more than 180 days after signing in. One day with `STORE=sample`, where it also holds the visitor's time zone offset if the browser sent one, and the newest check-ins that the visitor saved or removed on the sample runner: time, run, pain level, body area and side, effort, a yes to chest pain, trouble breathing or feeling faint, and when that was cleared. Never a note. Signed, not encrypted |
| `__Host-sc_oauth` | One attempt to link a watch, including the consent time. Encrypted | 10 minutes |
| `sc_invite` | A mark that this browser gave a valid invite code. Not the code itself. Encrypted. Only set while `INVITE_CODES` is in use | 1 hour |

Page scripts cannot read any of them. There are no tracking cookies. Without https, on a developer's computer, the first two are called `sc_session` and `sc_oauth`.

One note is kept in browser storage while a runner, or the sample runner, is signed in: `stride-signed-in` in `localStorage`
(`src/lib/known.js`), a single number, the time at which it stops counting: 30 days after the last answer from `/api/me`, or one day for the
sample runner, which is as long as the session itself can last. It says that this browser has had a runner, not who, and nothing about
health. Plan check, the front page and `/my-runs` work without an account; with this note they show no distance until the account has answered,
because that runner may have been told to stop. It is never sent. Logging out, leaving the sample, deleting everything and any answer
that nobody is signed in remove it, so on a shared device it does not outlive the session it stands for. The next person is held up only
when they come while it is there and our server cannot be reached.

Open tabs of the site tell each other "ask again" over a `BroadcastChannel` after a check-in or when somebody signs in to the sample or leaves. The
message holds nothing else and is not stored.

Two more things can be kept in browser storage, each only when the runner asks for it. Neither is ever sent.

The first needs "Keep this plan in this browser" on Plan check: `stride-plan` in `localStorage`, with the pasted plan, its first and last week (`span`), the answers about how to read it, the longest run typed in with its unit and how long before the plan it was (up to 7, 14 or 21 days, or longer), the distances over 60 km or 40 miles that the runner said were one run (`oneRun`), the day the plan
starts or started as the runner or the plan gave it, which may be a day to come (`started`; the date as the plan writes it is in `held`), the day on which the runner last said which week comes next (`since`),
the day on which the runner said that a week is not over yet (`still`), and how the past weeks went: each answer with its unit and
the first day of its week, so that it is not used for another week later. When run files filled in a week or the 30 days before the plan, these are kept beside the answer: a mark that it came from files, the
day (0 to 6, from the start of the week) of the first run of the week, and a short list of runs, each one a day number and a distance in metres.
In that list are only the runs that no later run of the same week, or of the days before the plan, equals, so at most one for a day and
often one or two. The guide and the 14-day break need them. The day numbers count from the start of the week, or back from the start of
the plan, so together with those days they give dates. There is no time of day. The files themselves, their names, and the times and places in them are never kept: they are read in the page
and are gone when it closes. Once a calendar reminder or a calendar file of the runs was downloaded, a random name for each (32 letters and digits) is kept too, so that the next
file can replace it. Nothing of this is sent. The file of the runs is made by the browser and holds, for each run ahead, its day, its distance, its week,
whether it is a race, what the plan said where that was changed, and that name; no line of the plan, and nothing about health. The reminder itself is a file the browser makes: days and a time, "Weekly plan check", a link to
the front page and that name. It has no distance and nothing about health. What a calendar does with it is between the runner and that
calendar, and deleting the plan does not take it out of there. How the runner feels is not in it. It stays until the runner deletes it there or clears the site's
data; "Delete everything" does not reach it, because the server does not know of it.

The second needs the tick at "Keep on this device" on `/my-runs`, which is off at first: `stride-runs` in `localStorage`, one entry for each run
read from the runner's files. It holds the start (date and time), how far the clock was from UTC and whether that was worked out by us, the
kind of run (run, trail, treadmill), the distance and whether it came from the points of a GPX file, the whole, moving and paused time, the
fastest stretch of each record distance (without stopping, by the watch, and how long the watch was paused in it), the times of any kilometre
too quick for anybody on foot, and whether the runner said it was a race, and once for the whole list whether some of the files were not read (`part`). It does not hold the files or their names, a route or any place,
heart rate, climb, cadence, or how the runner feels. While it is ticked, runs added later are kept too. "Remove" on that page, taking the
tick away, or clearing the site's data deletes it; "Delete everything" does not reach it. "Remove" writes the word
`removed` there for a moment, so that other open tabs of the site take the runs away too.

"Still ill, or something hurts" is remembered for the rest of that day, as the day and nothing else, in the memory of the open page: Plan check then
gives no distance until the runner says something else. It is not stored.

Without the tick, the runs are in the memory of the open page alone. The link to Plan check hands over the start, distance, moving time and
file name of each run, and the longest of the last 30 days with its day, in that memory. Nothing read from a file is in any request, address or cookie.

A plan can also be in an address, and only when the runner makes a link on Plan check ("Share this plan"): `/plan-check#plan=` and then the unit,
weeks, days or dates, distances and races that were read, the day it starts when the plan or the sender says so, whether the last run is training, and how many lines could not be checked. Not the pasted text, a name, a note, the longest run, an answer or a mark of
who made it. Browsers do not send what stands behind "#", so our server, its request logs and link previews do not get it. The app
the link is sent with does, and so does everybody who has the link. We cannot take a link back. The page takes the plan out of its address when it opens,
but the browser's own history may still hold the link. The same characters, and whether the page still asks before it opens them, are then in the history state
of that page (`sharedPlan` and `ask`), in that tab, so that a reload or Back brings the plan again. Nothing typed beside it is in there. They go when another plan
takes its place, when the runner keeps the plan or says no to the shared one, and with the tab, unless the browser restores it. A kept plan that came in a link also
keeps the number of lines left out (`left`).

## Who receives it

| Who | Gets | When |
| --- | --- | --- |
| Neon | The whole database, in Singapore | Always |
| The company that runs the site: Vercel today, or the one in `HOSTED_BY` | Every request and answer as it passes through. Its request logs hold the address, including anything after `?`, such as a one-time sign-in code | Always |
| Open-Meteo | The rounded start position, and the first and last date of runs at that place, up to 92 days apart. Nothing about who it is. The request comes from our server, not the runner's device | After a sync |
| The watch brand | Proof of our access, and requests for runs and sleep. We also give Polar an id made from its own account id | While linked, and once more to end the link |
| Everyone | Two totals across all runners: races, and how many finished inside our range | Only from 20 races by at least 10 runners. Nobody counts with more than their 3 latest races |

No AI is used, and no runner data is sent to an AI service. The site has no adverts and no analytics service.

## How long it is kept

| What | Until |
| --- | --- |
| Everything about a runner | They choose **Delete everything**. **There is no time limit for accounts nobody uses, and the nightly sync carries on** |
| Access keys | The watch is unlinked, or the account is deleted |
| Account id at the brand | The account is deleted. Unlinking and deleting the runs removes it too, unless it is the only way back in |
| Runs from one brand | The runner unlinks it and chooses to delete its runs. That also deletes the sleep this brand sent and the race ranges worked out from its runs |
| Sleep and race ranges | The account is deleted, or the brand they came from is unlinked with "delete its runs". **Unlinking and keeping the runs removes neither** |
| Check-ins | The account is deleted. **Unlinking a brand never removes them**, also not with "delete its runs". They can be removed one at a time. A yes to chest pain, trouble breathing or feeling faint can be removed once the runner has said a doctor has cleared them; until then it stays, because removing it would bring the running advice back |
| Time of the last log-out | The account is deleted |
| Counters for limits | The nightly job removes them when their period is over: 10 minutes to a day for requests, 26 hours for files fetched from COROS, at most a day for a brand's pause |
| Sample runners | The nightly job removes them once they are a day old. With `STORE=sample` they live in memory only |
| Our log lines | A fixed label and an error code only. They stay in the host's logs. Vercel: 1 hour on the free plan, 1 day on Pro. Google Cloud: 30 days unless set otherwise |
| Neon's history | The database can be put back to an earlier moment: 6 hours on the free plan, up to 7 days on Launch, 30 on Scale. Deleted data stays in that history until then, and in any snapshot until the snapshot is deleted |
| Open-Meteo's logs | 90 days. They can include positions |

Periods at other companies come from their own pages, read on 31 December 2026 and 1 January 2027. Check them again before launch:
[Vercel logs](https://vercel.com/docs/logs/runtime), [Neon plans](https://neon.com/docs/introduction/plans),
[Open-Meteo terms](https://open-meteo.com/en/terms).

## What a runner can do

| Wish | Where | What happens |
| --- | --- | --- |
| See and take a copy | Settings, Download my data | One JSON file with everything above except access keys and our COROS registration. For each watch it says when it was last synced, how far back runs are fetched, how many syncs failed in a row, and the ids of runs that came without full detail. The counters for limits are not in it: they are kept under keyed hashes and for a day at most. A long history is sent in pieces, so the file can be any size |
| Correct | Settings, Run, Check in | Typed answers and race details can be changed. A check-in can be removed and added again. A yes to chest pain, trouble breathing or feeling faint is first marked as cleared by a doctor, and can then be removed. Imported numbers cannot be edited |
| Stop syncing | Settings, Unlink | We ask the brand to end our access, then delete the keys |
| Delete all | Settings, Delete everything | As above for every watch, then every row about the runner is deleted |

If a brand does not confirm that it ended our access, we still delete our keys. The runner is told which brand did not confirm, so they
can remove us in the brand's own app.
