# Watch brands: our code against their documentation

Checked line by line on 31 December 2026, against public pages only. No real account has been used yet, so finish the
list at the end before trusting a brand. Paths are inside `server/`. **Match**: the documentation says the same.
**Fixed**: it did not match, and now does, with a test. **Unknown**: not documented, so the code accepts more than one form.

Sources: COROS MCP guide, tool list and changelog (github.com/coroslab/COROS-MCP); Polar AccessLink v3 and its API
agreement of 22 August 2025; Google Health API v4 guides, reference and policies; Garmin's "OAuth 2.0 PKCE" guide of
23 July 2025, its developer agreement of March 2026 and brand guidelines; the FIT protocol and Activity file pages;
the TCX v2 schema.

## COROS

| Our code | The documentation | Result |
|---|---|---|
| Sign-in is found from the 401 reply, then the resource and server metadata (`providers/coros.js:86`) | The same steps, with the same fallback address | Match |
| Registers as a public client, PKCE S256, scopes `openid mcp.tools offline_access` (`:15`, `:110`, `:250`) | The same | Match |
| Registers again after 30 days (`:25`) | Registering again returns the original id | Hardened: a forgotten registration repairs itself |
| Refresh a day before the end, form without a secret, never repeated (`:304`) | 30 day access token, 180 day refresh token, both replaced at each refresh | Match |
| Unlinking sends the refresh token to `revocation_endpoint` (`:429`) | In the server metadata | Match |
| Runs by week: `startDate`, `endDate` as `yyyyMMdd`, `limit` 20 (`:212`) | Dates in the account's time zone, default limit 20, no paging | Match. The largest `limit` is unknown, so full weeks are split |
| `labelId` and `sportType` for a file, at most 40 files a sync (`:19`, `:198`) | Both required, 50 files and links in 24 hours, once the activity has ended and synced | Match |
| Sport comes from the file, or from the list's name when the file has none (`:212` on) | Sport codes are not documented | Unknown |
| File as link, resource, base64 in JSON or in text (`providers/coros-parse.js`) | "FIT files", without the wrapping | Unknown, all four are read |
| File hosts: any public address, checked while connecting (`providers/public-fetch.js`) | Hosts are not named | Unknown, hardened |
| Sleep: `days`, then date ranges, wake-up dates, naps left out (`:405`) | The same | Match |
| One poll an hour of one account (`minSyncIntervalSec`, `strictInterval`), also after a failure, after linking again and after deleting the account. Sooner only when no request got as far as a tool: no connection, or an HTTP error | Poll at most once an hour | **Fixed**: a retry after 5 minutes or linking again could poll twice |
| Files are booked before the first one is asked for, and each repeated request counts as one more | 50 files and links in 24 hours | **Fixed**: files of a sync that we cut off were not counted, nor was a repeated request |
| Limit words in an error end the sync (`providers/mcp.js`) | The wording is not documented | Unknown |

Rules: export files only when the person asks or agrees, and ask before storing. The consent screen covers both.

## Polar

| Our code | The documentation | Result |
|---|---|---|
| Authorize, token exchange with Basic auth, `x_user_id` (`providers/polar.js:137`, `:146`) | The same. The code lasts 10 minutes and works once | Match |
| Tokens never expire, no refresh (`:160`) | "will not expire" unless revoked | Match |
| Register with `member-id`; 409 is fine, 403 means missing consents (`:161`) | The same | Match |
| Slow-down reads `RateLimit-Reset`, `-Usage` and `-Limit` (`providers/http.js:36`) | Two values each, 15 minutes and 24 hours. Refused requests still count | **Fixed**: we only knew `Retry-After` and tried again at once |
| TCX asked for as `application/vnd.garmin.tcx+xml` (`:113`) | That type, and `*/*` for FIT | **Fixed**: we sent `*/*` for both |
| Running sports, now with `OBSTACLE_COURSE_RACING` (`:12`) | Polar's FIT table calls it running | **Fixed**: those races were dropped |
| Local `start_time`, offset in minutes, metres, ISO duration (`:44`) | The same | Match. Days in a duration are accepted too |
| Samples 0 heart rate, 1 speed in km/h, 3 altitude, 10 distance (`:28`) | The same | Match |
| Runs from the list, by upload date too (`:185`) | Last 30 days, only after registration | Match |
| Sleep stages in seconds, date from `sleep_end_time` (`:230`) | The same, last 28 days | Match |
| Pauses from FIT timer events, else from gaps in TCX | Nothing is said about pauses | Unknown |
| Unlinking deletes the user (`:246`) | Also cancels the token | Match |

Rules: credit Polar as the source wherever its data or results from it are shown (3.1.5), tell people the data is
stored (3.1.6), delete tokens on request (3.3) and all data when the agreement ends (8.4). AI is not mentioned.
Webhooks exist, signed with HMAC-SHA256. We do not use them.

## Fitbit, through the Google Health API

| Our code | The documentation | Result |
|---|---|---|
| Offline access, consent prompt, PKCE, three read scopes (`providers/fitbit.js:239`) | The same | Match |
| Refresh 5 minutes early, old refresh token kept (`:274`) | One hour access tokens. In testing mode the refresh token dies after 7 days | Match |
| Identity check at once, `ACCOUNT_NOT_LINKED` explained (`:129`, `:261`) | Required before calling an account connected | Match |
| Runs and sleep from `dataPoints:reconcile`, id in `dataPointName` (`:146`) | `list` returns one record per source, `reconcile` the winning one. Both guides say to use it | **Fixed**: we used `list`, so a run could arrive twice and the wrong night could win |
| `pageSize` 25 and `pageToken` until it is empty (`:149`) | Those names, 25 at most | **Fixed**: we sent `page_size`, which only an overview example shows |
| Filters on `civil_start_time` and `civil_end_time` | The only fields allowed for each | Match |
| TCX with `alt=media&partialData=true`, only with the location scope (`:162`) | The same | Match |
| Pauses from `exerciseEvents`, checked against `activeDuration` (`:42`) | `PAUSE`, `RESUME`, `AUTO_PAUSE`, `AUTO_RESUME` | Match |
| Millimetres, whole numbers sent as text, durations like `3.5s` (`:77`, `:182`) | The same | Match |
| `minutesAsleep`, naps left out, `mainSleep` first (`:324`) | The same | Match |
| One later retry on 429 and 5xx, 300 requests a minute allowed | Back off with a random delay | Match |

Rules: Limited Use. Data only for features people can see, passed on only with consent, never for adverts, and a
statement saying so on the site. The restricted scopes need Google's review before more than 100 people can link.
The terms also ask clients to keep data "at the same level of granularity as it is collected". We keep results only,
so ask Google during the review.

## Garmin

The Activity and Health API documents are only for approved developers. The sign-in part is public.

| Our code | The documentation | Result |
|---|---|---|
| `connect.garmin.com/oauth2Confirm`, PKCE (`providers/garmin.js:226`) | The same | Match |
| Tokens from `diauth.garmin.com` (`:9`) | The July 2025 guide. The June 2025 one says `connectapi.garmin.com` | Match with the newer |
| Refresh 10 minutes early (`:255`) | 24 hour access token, about 90 day refresh token replaced each time | Match, but see "Outside this folder" |
| Permissions read after sign-in, refused without `ACTIVITY_EXPORT` (`:208`) | People can untick permissions, this address shows which are left | **Fixed**: such a link looked fine and never got a run |
| Unlinking deletes the registration (`:203`) | Required | Match |
| `activities`, `manuallyUpdatedActivities`, `activityDetails` (`:170`) | Public descriptions only | **Fixed**: runs corrected at Garmin Connect were ignored |
| One night per date: the last version, or the longest sleep (`:121`) | Public descriptions only | Hardened |
| `userPermissionsChange` as a list or a map, last change wins (`:136`) | The guide names the webhook, not its fields | Unknown |
| A push that says a runner left is checked with their own access: `/user/id`, then `/user/permissions` (`confirmGone`) | Both addresses are in the public guide. What they answer once access is gone is not: any 4xx but 408 and 429 counts as gone | Hardened: an old or made-up push no longer ends a working link |
| Field names, units and sport names of runs and sleep (`:18` on) | Public descriptions only | Unknown |

Rules: show "Garmin [device model]", or "Garmin", beside every view of its data and in exports. AI needs its own
statement and a consent that can be taken back (15.10), and no company Garmin has not approved in writing may receive
the data (5(o)). AI wording stays off for Garmin runs until then.

Fitbit is held back in the same way. We have no written yes from Google that Fitbit runs, heart rate or sleep may go
to an AI provider, and whether its Limited Use rules allow it is a question for a lawyer. Until there is a yes, nothing
that may rest on Fitbit data is sent. `FITBIT_AI_ALLOWED=true` lifts this, as `GARMIN_AI_ALLOWED=true` does for Garmin.

## Files

| Case | What we do |
|---|---|
| Smart recording, auto-pause, records written while paused | Timer events decide. Without them, gaps in the recording do |
| Several legs in one file | The longest run, with its own distance and clock |
| No lap, session or activity message | The sport message, then the laps, then the brand's name decide the sport |
| Fields added by watch apps | Skipped. **Fixed**: one called `distance` replaced the watch's own distance |
| Invalid values such as `0xFFFF` | Left out one by one |
| One wrong time | Costs one record. **Fixed**: one time in the future cut the run there and made it days long |
| Clock set during the run | Put right from the stopwatch total. **Fixed**: two hours were added to the run |
| TCX multisport sessions, times without a zone, laps out of order | **Fixed**: read, and taken as UTC |
| File cut short | Refused. The next file type or the next sync may still bring the run |
| Change to summer time during a run | FIT gives the local time at the finish only, so COROS shows the start an hour off |

## Check with a real account

COROS
- [ ] The issuer, `sub` and `id_token` after sign-in, and that signing in again gives the same account.
- [ ] One reply of each tool: layout of the list, sport codes for run, trail, track and treadmill, sleep.
- [ ] How the FIT file arrives, the host of its link, and whether it redirects.
- [ ] A run with a manual pause and one with auto-pause: do the timer events show both?
- [ ] More than 20 runs in one week, and the words used when the 50 files are used up.
- [ ] That unlinking ends the token.

Polar
- [ ] A paused run in FIT and in TCX, and whether TCX has a gap or a new track.
- [ ] The reply to an empty list (200 or 204), and to a token removed in Polar Flow (401 or 403).
- [ ] That files arrive gzipped, and that the `RateLimit-*` headers are there.

Fitbit
- [ ] That `reconcile` keeps a run's id the same from day to day, and that the TCX export accepts it.
- [ ] The scope text when location is left unticked, and that splits then fill in.
- [ ] A paused run: do `exerciseEvents` and `activeDuration` agree with the watch?
- [ ] A treadmill run, and a run that also came through Health Connect.
- [ ] That a link still works after 8 days. If not, the Google project is still in testing mode.

Garmin, once approved
- [ ] Compare every field in `providers/garmin.js` with the real documents.
- [ ] The reply of `/user/permissions`, which Garmin's own guide prints as invalid JSON.
- [ ] The token host, and the fields of `userPermissionsChange` and `deregistrations`.
- [ ] What `/user/id` answers after a runner removed us at Garmin Connect. `confirmGone` takes any 4xx but 408 and 429 as "gone".
- [ ] Whether pushes are signed or come from fixed addresses. If not, switch activities and sleep to "ping" notices and fetch each
      one from the address it names, on `apis.garmin.com` only, with the runner's own access: then the secret in our address can
      no longer be used to add runs. A ping must be answered within 30 seconds, so the fetch has to happen after the answer.
- [ ] A paused run: do the clock and timer durations in the samples drift apart as expected?
- [ ] The size of a push for a long run, against our 5 MB limit and the host's own.

## Outside this folder

- Garmin's name beside its data and in the export, Polar's credit, and Google's Limited Use statement on the privacy page.
