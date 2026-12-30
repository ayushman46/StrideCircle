# Stride Circle architecture and contracts

A runner links a watch account once and gets three plain answers: how far is safe today,
why a run went the way it did, and what time they can honestly race.

**Rule one: code works out every number. AI only rewords finished numbers, and only if the runner agreed.**
Everything must work with AI off.

## Layout

| Path | Job |
| --- | --- |
| `shared/engine/` | Pure functions. No I/O, no `Date.now()` (callers pass `nowIso`), no dependencies. |
| `server/` | API: `app.js` (router), `routes/`, `store/`, `providers/`, `lib/`. |
| `api/index.js` | The only Vercel function. Hands every request to `server/app.js`. |
| `src/` | React 19 + React Router + TanStack Query. Plain CSS. |
| `sql/` | Postgres schema. All tables start with `sc_`, so nothing in the old app is touched. |
| `tests/` | `node --test`. No network, no real database, no real user data. |
| `legacy/` | The previous Strava/groups app, archived unchanged. Never imported, linted or deployed. |

ES modules, JavaScript, 2-space indent, single quotes, no semicolons.

## Data shapes

Times are ISO 8601 UTC strings. Distances are metres, durations are whole seconds, unless a name says otherwise.

```js
Run = {
  id, userId, provider, providerRunId,        // provider: 'coros'|'polar'|'fitbit'|'garmin'|'demo'
  startAt, utcOffsetMin, name, sport,         // sport: 'run'|'trail'|'treadmill'
  distanceM,
  elapsedSec,                                 // wall clock, start to finish
  timerSec,                                   // what the watch shows: pauses left out
  pausedSec, pauseCount,                      // null when the source cannot tell
  elevationGainM, avgHr, maxHr,               // null when unknown
  startLat, startLon,                         // rounded to 0.1 degree (about 11 km), or null
  efforts: [{ distanceM, nonstopSec, watchSec, watchPausedSec }],
  splits: [{ km, sec, pausedSec, avgHr }],    // full kilometres, sec is timer time
  detail,                                     // 'samples' | 'splits' | 'summary'
  weather: { tempC, apparentC, dewPointC, humidity } | null,
  sleepMin,                                   // sleep the night before, or null
  isRace, raceDistanceM, officialTimeSec,     // set by the runner; false/null/null by default
}
Track = {                                     // lives only in memory during import, never stored
  points: [{ t, d, alt, hr }],                // t: wall-clock seconds from start, d: cumulative metres
  pauses: [{ startSec, endSec }] | null,      // explicit pause events when the source has them
}
CheckIn = { id, userId, runId, at, pain, area, side, effort, note }
  // pain: 0 none, 1 niggle, 2 sore, 3 made me stop. effort: 1..10 or null. runId may be null.
  // area: 'foot'|'ankle'|'achilles'|'calf'|'shin'|'knee'|'it_band'|'hamstring'|'quad'|'hip'|'glute'|'groin'|'back'|'other'|null
  // side: 'left'|'right'|'both'|null
Profile = { declaredLongestKm, declaredLongestAt, declaredRace: { distanceM, timeSec, date }|null,
            pastInjuries: [area], goalDistanceM, planWanted,
            utcOffsetMin }                     // whole minutes from the device, left out until known. Does not count as onboarded
```

Raw GPS and per-second samples are discarded after import. We keep the calculated efforts and splits only.

## Engine (`shared/engine/index.js` re-exports everything)

Every answer returns `{ status, headline, detail, confidence, numbers, caveat }` plus its own fields.
`confidence` is `'high'|'medium'|'low'`. `headline` is one short sentence with the numbers in it. `numbers` is an ordered
array of `{ label, value }` display strings: this is the "show the numbers" drawer. `caveat` is a string or null.
Plain words, no exclamation marks, never a diagnosis, never "prevents injury".

- `buildRunFacts(track)` -> `{ distanceM, elapsedSec, timerSec, pausedSec, pauseCount, efforts, splits, elevationGainM, avgHr, maxHr, detail: 'samples' }`
  - Pauses: explicit events when given; otherwise infer a gap of >= 10 s in which speed is under 0.5 m/s.
  - Standard distances: 1000, 1609.34, 5000, 10000, 21097.5, 42195.
  - `nonstopSec`: fastest window for the distance containing no pause of 10 s or longer. `watchSec`: fastest window on the timer clock
    (pauses hidden), with `watchPausedSec` = pause time inside that window. Interpolate at window edges. Linear-time two-pointer.
  - Smooth altitude before summing gain (ignore changes under 2 m).
- `safeDistance({ runs, profile, checkIns, nowIso, plannedKm })` -> adds `{ limitKm, longestKm, longestRunId, longestAt, basis, planned, rest }`
  - Longest single run in the last 30 days, plus 10%, rounded DOWN to 0.1 km. `basis`: 'runs'|'declared'|'none'.
  - `declaredLongestKm` counts only while `declaredLongestAt` is within 30 days, and only if longer than any imported run.
  - `status`: 'ok' | 'needs_input' (nothing to go on: ask) | 'returning' (older runs exist, none in 30 days: no limit, say start short).
  - `planned`: `{ km, jumpPct, level }`, level 'within' (<=10%), 'over' (10-30%), 'far_over' (>30-100%), 'double' (>100%).
  - Claims allowed: "A bigger jump was linked with more injuries in one large study." Caveat always says it is a guide, not a guarantee.
  - Pain >= 2 in the last 7 days, or a `see_physio` pattern, sets `rest: true`: the headline says rest and the UI hides the distance.
  - A past injury adds a line of caution. It never changes the number.
  - Recordings that cannot be a run (GPS jumps, bike rides, a watch left on) are left out, and `detail` says so. `jumpPct` is a whole number, rounded up just past a boundary.
- `honestRecords({ runs })` -> `{ records: [{ distanceM, label, nonstop: { sec, runId, startAt }|null, watch: { sec, pausedSec, runId, startAt }|null, differs }] }`
- `raceRange({ runs, profile, distanceM, nowIso })` -> adds `{ distanceM, lowSec, midSec, highSec, basis: { kind, distanceM, sec, date, runId } }`
  - Riegel `t2 = t1 * (d2/d1)^1.06` from `nonstopSec` efforts (official race times when set) and `declaredRace`, last 90 days, effort >= 1500 m
    and target no more than 4.5x the effort. Best (lowest) prediction is `midSec`.
  - Range: fast side 2%, slow side 3%, both widened by 1.5% per doubling between effort and target, 1% per 30 days of age, and slow side
    +2% when the basis is not a race. `status`: 'ok'|'needs_input'. Longest run under half the target distance (10 km and up) lowers confidence and adds a caveat.
- `scorePredictions({ predictions, races })` -> `{ items: [{ raceRunId, distanceM, date, lowSec, highSec, actualSec, inside, missSec, missPct, reconstructed }], hits, total }`
  - Uses the latest prediction made BEFORE the race started. Never one made after.
- `explainRun({ run, runs, checkIns })` -> adds `{ verdict: 'slower'|'faster'|'usual'|'not_enough', deltaSecPerKm, deltaPct, comparedWith, reasons }`
  - Similar runs: same sport, distance within 25%, previous 120 days, excluding this run; need 3. Compare timer pace with the median.
  - 'usual' when the difference is under max(2%, median absolute deviation %).
  - `reasons: [{ kind, strength: 'likely'|'possible', text, numbers }]`, best first. Kinds: `hills`, `heat`, `easier_effort`, `harder_effort`, `stops`, `sleep`.
    A reason must point the same way as the verdict, except `stops`, which explains clock time rather than pace.
    `heat`: this run at least 4 C (apparent) hotter than the similar-run median and at least 22 C. Use the runner's own hot runs for a number if there are 3 or more.
    `sleep`: under 6 h and 60+ min below their median. Strength is always 'possible', with no number for the effect.
    `easier_effort`: average HR 6+ bpm below the median, or effort <= 3. An easy run is not a bad run: say so. Never call a hard effort "recovery".
  - No matching reason: say plainly that the data does not explain it.
- `painPattern({ checkIns, runs, nowIso })` -> `{ status: 'none'|'watch'|'see_physio', area, side, count, headline, detail, runsBefore }`
  - `see_physio`: same area with pain >= 1 on 3+ separate days in 21 days, or pain 3 on any day in 14, or 2+ days rising to >= 2.
  - `runsBefore`: runs in the 7 days before it first appeared, each with its jump over the then 30-day longest.
- `weeklyAction({ runs, profile, checkIns, nowIso })` -> `{ kind, headline, detail }`. One thing only. Order: see_physio, ease_pain, recover_from_jump, start_short, add_easy_run, stretch_long_run, test_effort, keep_going.
- `simplePlan({ runs, profile, checkIns, nowIso })` -> `{ days: [{ dateIso, kind: 'rest'|'easy'|'long'|'quality', km, note }], note }`. Next 7 days. No run above the safe limit. Based on the last 4 weeks' frequency (2 to 5 runs). No quality or long run while pain is active.
- `mergeRuns(runs)` -> runs with duplicates from two brands removed (same start within 3 min and distance within 5%); keeps the richest `detail`.
- `factsForAi(kind, answer)` -> small plain object of finished numbers only: no ids, names, coordinates, notes or dates finer than a day.
- `checkAiText(text, facts)` -> `{ ok, reason }`. Rejects text with any number not present in `facts` (allow rounding shown in facts and words such as "one"), over 600 characters, or medical/diagnostic or guarantee wording.
- `format.js`: `formatClock(sec)` -> '23:48' / '1:52:03', `formatPace(secPerKm)` -> '5:12 /km', `formatKm(m)` -> '8.2 km', `formatDuration(sec)` -> '6 min 52 s'.

## Store (`server/store/index.js` -> `getStore()`)

`STORE=memory` (dev and test default) or `STORE=supabase` (required in production). The dev server must never pick Supabase just because
its keys are in `.env`. Memory and Supabase implement and pass the same contract test (Supabase tested against a fake client).
`STORE=sample` is the site before it has a database, see below.

```
createUser({ displayName, isDemo }) getUser(id) deleteUser(id)                             // delete cascades to everything
nameUser(id, displayName)                                                                  // after consent, not in createUser
mergeProfile(id, patch, defaults)                                                          // atomic: patch wins, then stored, then defaults
endSessions(id, iso)                                                                       // sessions that began before this are refused
upsertConnection({ userId, provider, providerUserId, tokens, meta }) listConnections(userId, { includeUnlinked }) getConnection(userId, id)
findConnection(provider, providerUserId) updateConnection(id, patch, { linkId }) deleteConnection(userId, id) listActiveConnections({ limit })
unlinkConnection(userId, id)                                                               // leaves only the account id, status 'unlinked'
claimSync(connectionId, nowIso, minIntervalSec) -> boolean                                  // atomic
upsertRuns(userId, runs) -> { added, updated } listRuns(userId, { sinceIso, limit }) getRun(userId, id) updateRun(userId, id, patch) deleteRuns(userId, ids) deleteRunsByProvider(userId, provider)
addCheckIn listCheckIns(userId, { sinceIso }) deleteCheckIn(userId, id)
savePrediction (one per user, distance and day) listPredictions(userId)                    // goes with the run it was worked out from
addConsent({ userId, kind, granted, version, at }) listConsents(userId)                    // append-only
upsertSleep(userId, provider, nights) -> ids listSleep(userId, { sinceIso })               // night: { id, provider, date, minutes }
deleteSleep(userId, ids) deleteSleepByProvider(userId, provider)
countHit(key, windowSec) -> number so far deleteLimitsBefore(iso)                          // atomic, see Limits
setWait(key, untilIso) getWait(key) -> iso or null                                         // a brand asked us to wait, see Sync
addNotice({ userId, title, body, at }) markNoticeRead(userId, noticeId, iso)               // no userId: for everybody
listNotices(userId) -> [{ id, title, body, at, isPersonal, readAt }]
markVisit(userId, day)                                                                     // one row per user per day
getProviderClient(key) saveProviderClient(key, value)                                      // COROS client registration
accuracySummary() -> { races, inside, runners }                                            // latest 3 races of each runner, no sample runners
```
`tokens` is always an encrypted string. The store never sees plain tokens. User = `{ id, displayName, isDemo, profile, sessionsValidFrom, createdAt }`.

Connection `status` is `active`, `reconnect` or `unlinked`. An unlinked record is only found by `findConnection` and by
`listConnections` with `includeUnlinked`; it is never synced, and only `upsertConnection` (linking again) brings it back.
`linkId` changes at every link and unlink. A sync passes the one it started with, so it cannot write old tokens over a new link.
Two imports of one run never undo each other: every write gives the run a new `rev`, and an import writes only while `rev` is the one
it read, or else merges again with what is there now. After six tries it fails with `busy`, so nothing is lost in silence.
`coarseIds` are the runs this link already fetched that came without full detail.

### Limits

All limits are in `server/lib/guards.js`. They hold across server instances, because the count is one `insert ... on conflict` in
Postgres (`sc_count_hit`). Each instance also counts for itself first, so someone already refused costs no database write.
The key is an HMAC of the limit's name and the address or runner id, made with `SESSION_SECRET`. The table holds no address and no
account id. The nightly job deletes finished windows. An IPv6 address counts as its /64.

| Limit | Per | Allows | When the database cannot count |
| --- | --- | --- | --- |
| `connect` | address | 30 in 10 min | Refuses (`temporary`). Linking has to write to the database anyway, so going on would only send people to the brand and fail on the way back. |
| `state` | sign-in | 1 in 20 min | Refuses. This is what makes a sign-in work once. Letting it through would allow a copied cookie to be used again. |
| `invite` | address | 10 codes an hour | Refuses. Otherwise codes could be guessed while the database is down. |
| `demo` | address | 10 an hour | Refuses. Every sample runner is some hundred new rows. |
| `accuracy` | address | 60 in 10 min | Refuses. It reads every race, which is the last thing a struggling database needs. |
| `wording` | runner | 20 an hour | Refuses. It costs money, and the runner still gets the text written by code. |
| `consent` | runner | 20 times AI on, a day | Refuses. Turning AI off is never limited. |
| `write` | runner | 60 saves in 10 min | Allows. A runner's own words should not be lost because a count failed. Logging out and deleting are never limited. |
| `sync` | runner | 10 in 10 min | Allows. `claimSync` already keeps syncs of one link apart. |

A runner can hold 2,000 check-ins. After that `POST /api/checkins` answers 409 `check_ins_full`.
The database gets 8 seconds for each answer, and a read that ran out of time is not tried again.

### STORE=sample

For putting the site online before a database exists. It needs only `SESSION_SECRET` and `APP_BASE_URL`, is allowed in production, and
counts as `DEMO_MODE=true`. `/api/me` says `sampleOnly: true`.

- Only invented runners exist, in this process. No brand is ready, no brand module can be reached, and the store itself refuses real
  runners, brand links and imported runs. Linking answers `/connect?error=not_ready`. Sync, the webhook and the nightly job do nothing.
- A request can reach a server instance that never saw the runner. Their session cookie is marked `sample`. From it that instance builds
  the same runner again, with the same user id and the same run ids: ids are a hash of the user id and the run's own number.
- What a visitor adds stays on the instance that got it, and may be gone on the next request. That is never an error.
- A sample session lasts one day and is not renewed, so its dates never look old. An instance holds at most 100 runners and lets go of
  the one unseen for longest, who is built again on return.
- Moving to `STORE=supabase` needs nothing else: sample cookies match no one there and count as signed out.

## Sync

- The first sync asks for 90 days. Later ones look back 14 days before the last complete sync, because a watch that was offline uploads late.
- Only runs with detail `samples` count as known. Others are asked for again for 3 days, and once after each new link.
- When two brands have a figure for one night, the longest counts. A watch taken off halfway reports too little.
- `fetchRuns` gets the runner's `utcOffsetMin` as a fallback, for files that do not say which time zone they are in.
- A call has 60 seconds (`maxDuration` in `vercel.json`). The budgets in `server/app.js` must fit inside it.
- The nightly job runs 15 syncs side by side, each for at most 15 seconds, and starts none in the last 13 of its 45 seconds. That leaves
  32 seconds to start in. At 4 seconds each that is 8 per lane, or 120 a night, so 100 links take one night. At 10 seconds it is about 60,
  so two nights. If every brand hangs it is 3 per lane, or 45, so three nights. Starting a sync puts a link at the back of the line,
  whatever comes of it, so a link waits at most (links / links per night) nights, rounded up. No run is lost by waiting, because a sync looks back to
  14 days before the last complete one. `tests/server/sync.test.js` plays this out with 100 and 200 links.
- The nightly job also renews tokens on links it does not sync: brands that push runs, and runners who have yet to agree to new wording.
  Otherwise they run out for good after some months, and we could no longer ask the brand to end our access. It tries each link once in
  12 hours. A link whose tokens can no longer be renewed is marked `reconnect`. Pushed runs still arrive on it.
- When a brand says how long to wait (`retryAfterSec`), we do not call it before then: no sync, no renewal and no request to end access.
  At most a day. It holds on every server instance (`server/lib/waits.js`). For Polar it covers all our runners, because Polar counts them
  together and counts refused requests too. For the other brands it covers the one watch account. The sync says `too_soon`.
- Check-ins on a run that `mergeRuns` drops as a duplicate are read as check-ins on the run that was kept.

## Settings

`.env.example` lists them all. The server names everything that is missing or wrong in one log line, without the values, and answers 500 `not_set_up`.

| Setting | Meaning |
| --- | --- |
| `INVITE_CODES` | Codes split by commas, 8 characters or more. When set, a new account needs one. Taking a code out also ends invites made with it. Empty: anybody can join |
| `GROQ_MODEL` | `openai/gpt-oss-20b` when empty. It gets low reasoning effort and must not send its reasoning. Other models get no such fields |
| `GARMIN_WEBHOOK_SECRET` | One secret, or two split by a comma while changing it |
| `CRON_SECRET` | Without it the nightly job is refused, and the server says so in the log when it starts |

## HTTP API

JSON. Errors: `{ error: { code, message } }`, message safe to show. Writes need a same-origin `Origin` header. Session cookie `sc_session`:
HttpOnly, SameSite=Lax, Secure in production. It lasts 30 days from the last visit and at most 180 days from signing in.

| Route | Returns |
| --- | --- |
| `GET /api/me` | `{ user: { id, displayName, isDemo, profile } or null, connections: [{ id, provider, status, lastSyncAt, needsReconnect }], consents: { storage, ai, adult }, needsConsent, notices, inviteOnly, invited, onboarded, demoAvailable, sampleOnly }`. See below. |
| `GET /api/providers` | `{ providers: [{ id, name, status, note, sendsHistory }] }`, status `ready`, `needs_setup`, `awaiting_approval`, `later` |
| `GET /api/connect/:provider/start?adult=1&storage=1&utcOffsetMin=` | 302 to the brand. Must be opened from one of our pages (`Sec-Fetch-Site`, or `Referer` in older browsers), otherwise it goes to `/connect`. Refusals go to `/connect?error=` `consent`, `too_many`, `not_ready`, `state` or `temporary`; the callback adds `denied`, `already_linked` and `invite`. `utcOffsetMin` is optional (whole number, -720 to 840), ignored when invalid, and saved on the profile before the first sync. |
| `GET /api/connect/:provider/callback` | 302 to `/welcome` (new) or `/today`; errors go to `/connect?error=<code>` |
| `DELETE /api/connections/:id?runs=keep\|delete` | `{ ok, unconfirmed }`. Revokes at the brand first. The account id can stay behind, see Privacy. |
| `POST /api/invite` | body `{ code }` -> `{ ok: true }` and a cookie for one hour. 400 `bad_invite`, 429 `too_many`. |
| `POST /api/notices/:id/read` | `{ ok: true }`. The runner has read that notice. 404 when it is not one of theirs. |
| `POST /api/demo` | Creates a sample runner. 404 unless `DEMO_MODE=true` (dev default) or `STORE=sample`. |
| `POST /api/logout` | `{ ok, everywhere }`. Signs out every device and every copy of the cookie. `everywhere` is false when only this browser could be signed out (`STORE=sample`, or a database fault). |
| `PUT /api/profile` | body: any Profile fields -> `{ profile }` |
| `PUT /api/consents` | body `{ ai: boolean }`, `{ storage: true }` or both -> `{ consents, needsConsent }`. `storage: false` is a 400: stopping means unlinking or deleting. |
| `POST /api/sync` | `{ results: [{ provider, status, added, message }] }`, status `ok`, `too_soon`, `reconnect`, `error`, `push_only`, `needs_consent` |
| `GET /api/today?plannedKm=` | `{ safe, weekly, pain, lastRun: { run, explanation, checkedIn } or null, sync: { lastSyncAt } }` |
| `GET /api/runs?limit=` | `{ runs }` |
| `GET /api/runs/:id` | `{ run, explanation, checkIn }` |
| `PUT /api/runs/:id` | body `{ isRace, raceDistanceM, officialTimeSec }` -> `{ run }` |
| `POST /api/runs/:id/wording` | `{ text, source: 'ai'\|'code', reason }`. `reason` is null, `demo`, `no_consent`, `brand_rules`, `not_set_up`, `busy`, `failed` or `check_failed` |
| `GET /api/records` | `{ records }` |
| `GET /api/race?distanceM=` | `{ race, history: scorePredictions result }` |
| `POST /api/checkins` / `GET` / `DELETE /api/checkins/:id` | `{ checkIn, pain }` / `{ checkIns, pain }` / `{ ok }` |
| `GET /api/plan` | `{ plan }` |
| `GET /api/export` | JSON download of everything held on the runner, without tokens |
| `DELETE /api/me` | body `{ confirm: 'DELETE' }` -> `{ ok, unconfirmed }`. Revokes, then deletes everything. |
| `GET /api/accuracy` | public `{ races, inside, ready }`; `ready` is false and counts are null under 20 races or under 10 different runners. Each runner counts with their latest 3 races |
| `POST /api/webhooks/garmin/:secret` | 200 |
| `GET /api/cron/sync` | needs `Authorization: Bearer $CRON_SECRET` |

### Invites, consent, notices and unlinking, for the website

- **Invites.** `inviteOnly` is true when `INVITE_CODES` is set. A new account then needs a code: `POST /api/invite { code }` before the brand
  button. `invited` says that this browser holds a valid one. People who already have an account need no code, so the page has to leave them a
  way past the field. Someone new who comes back from the brand without a code lands on `/connect?error=invite`, nothing is stored, and our
  access at the brand is given back. The code is never put in an address.
- **Consent.** `needsConsent` lists the kinds whose wording changed since the runner agreed: `[]`, `['storage']`, `['ai']` or both.
  Until renewed, that kind is false in `consents`. Without `storage`, syncs answer `needs_consent` and pushed runs are dropped. Without
  `ai`, wording answers `no_consent`. Reading, checking in, exporting, unlinking and deleting keep working. Renew with `PUT /api/consents { storage: true }`
  or `{ ai: true }`; decline AI with `{ ai: false }`. Linking a watch again renews `storage` too.
- **Notices.** `notices` is `[{ id, title, body, at }]`, unread ones only, newest first, plain text. Usually empty. Always empty for sample
  runners. "I have read this" is `POST /api/notices/:id/read`. [INCIDENTS.md](INCIDENTS.md) says how to send one.
- **Unlinking.** `unconfirmed` lists the brand ids that did not confirm that our access ended, such as `['coros']`, and is `[]` when all did.
  Tell the runner to remove Stride Circle in that brand's own app. Our side is done either way: the tokens are deleted.
- **Export.** `receivers` is `[{ company, received, since? }]`: every company that may have received something of this runner.

## Brands

| Brand | How | Notes |
| --- | --- | --- |
| COROS | MCP over streamable HTTP at `https://mcp.coros.com/mcp`, OAuth discovery, client registration, PKCE S256 | Regional redirect. At least 1 hour between syncs. 50 FIT files a day. Text output is not stable: read FIT files. Only call an allow-list of read tools. |
| Polar | AccessLink v3 | Must register the user. Only runs uploaded after linking, last 30 days. No refresh token. |
| Fitbit | Google Health API v4 | Pause and resume events. TCX export needs the location scope; work without it. |
| Garmin | OAuth2 PKCE, push webhooks | Off until approved. No past runs. |

Brands that send no history make the two sign-up questions essential.

## Privacy rules in code

- Consent to store runs and being 18 or over are recorded before linking. AI consent is separate, off by default, and withdrawable.
- Tokens are encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`).
- Unlinking deletes the tokens and everything else about the link, but keeps the brand name and the runner's account id there.
  There are no passwords, so this is how the runner gets back in. With `runs=delete` it goes too, unless it is the only way back.
  Deleting the account deletes it. The export lists it with status `unlinked`.
- Unlinking with `runs=delete` deletes that brand's runs and nights, the race ranges worked out from those runs, and the sleep figure other
  runs took from those nights. Check-ins stay: the runner typed them. A run another brand also sent stays as that brand's copy.
  If deleting fails, the link stays, so the runner can try again.
- Why past ranges go too: a range repeats the time, distance and date of the run it came from. The public accuracy figure stays honest without them.
  It only counts pairs of a range and a race that we still hold, a deletion takes hits and misses alike, and nobody can pick single ranges.
  A race that is left may then be scored against an older range, which was also made before the race.
- Nothing that may rest on Garmin data goes to the AI provider until Garmin approves it: the run, any Garmin run from the period
  it is compared with, any Garmin night from that period, or a sleep reason once Garmin was linked. `GARMIN_AI_ALLOWED=true` lifts this. Until then the runner gets the text written by code.
- A visit is counted once a day (`/api/me` or `/api/today`), as a date only.
- Weather lookups send a position rounded to 0.1 degree and a date, nothing about the runner.
- Garmin sends pushes to an address that contains `GARMIN_WEBHOOK_SECRET`, and Vercel's request log shows addresses. We found nothing better in the
  documents we have, and Garmin's own are for approved developers only. Ask them whether pushes are signed or name the sender. Until then our
  own log only shows `/webhooks/garmin/:secret`, a push only counts for accounts already linked, and
  [INCIDENTS.md](INCIDENTS.md) says how to change the secret without losing a push.
- The first name from a brand is stored only after the consent is.
- Access that leads to no link is given back: a new account without an invite, or a watch that belongs to another account. One exception:
  when that other account has a working link at Polar, Fitbit or Garmin. Ending access there counts for the whole watch account, so it would
  break the working link. The new tokens are thrown away, unstored.
- Logs never contain tokens, codes, health values, names or full callback URLs.
- One request exports everything; one request deletes everything.
