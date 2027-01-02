# Stride Circle architecture and contracts

A runner links a watch account once and gets three plain answers: how far to run today,
why a run went the way it did, and what time they can honestly race.

**Rule one: code works out every number and writes every sentence. No AI is used, and no runner data is sent to an AI service.**

## Layout

| Path | Job |
| --- | --- |
| `shared/engine/` | Pure functions. No I/O, no `Date.now()` (callers pass `nowIso`), no dependencies. |
| `shared/import/` | Readers for run files. They need no Node, so the browser can use them too. |
| `server/` | API: `app.js` (router), `routes/`, `store/`, `providers/`, `import/`, `lib/`. |
| `api/index.js` | The only Vercel function. Hands every request to `server/app.js`. |
| `src/` | React 19 + React Router + TanStack Query. Plain CSS. The build leaves three pages: see [The front page in the HTML](#the-front-page-in-the-html). |
| `scripts/` | Database setup (`setup-database.js`) and the check before a release (`check-deploy.js`). |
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
CheckIn = { id, userId, runId, at, pain, area, side, effort, note, clearedAt }
  // pain: 0 none, 1 a little, 2 sore, 3 made me stop. effort: 1..10 or null. runId may be null.
  // area: 'foot'|'ankle'|'achilles'|'calf'|'shin'|'knee'|'it_band'|'hamstring'|'quad'|'hip'|'glute'|'groin'|'back'|'other'|null
  // area 'chest' is the yes to the form's first question, "Chest pain, trouble breathing or feeling faint?". It is not among
  // the places of pain: the form sends `{ unwell: true }` and the server stores area 'chest' with pain 0. An older check-in
  // that chose "Chest" with a pain level counts the same. A past injury may not be 'chest'.
  // clearedAt: when the runner said a doctor has cleared them, or null. Only a 'chest' check-in has one.
  // side: 'left'|'right'|'both'|null
Profile = { declaredLongestKm, declaredLongestAt, declaredRace: { distanceM, timeSec, date }|null,
            pastInjuries: [area], goalDistanceM, planWanted,
            utcOffsetMin }                     // whole minutes from the device, left out until known. Does not count as onboarded
```

Raw GPS and per-second samples are discarded after import. We keep the calculated efforts and splits only.

### The day of a run

A run belongs to the day on its runner's own clock when it began, never to the day where the person reading is. `startAt` is UTC and
`utcOffsetMin` is how far the watch was ahead of UTC at that moment (whole minutes, -720 to 840), so a journey or a change of the clocks
afterwards moves nothing. Three rules keep every page, every sentence and the download on the same day:

- **One function.** `runClock(startAt, utcOffsetMin)` in `shared/engine/format.js` gives '2026-03-12T00:30', and `runDay` its first ten
  characters. The engine's `formatDay`, the server's `localDay` and the website's `formatRunDay`, `formatRunDayShort`, `formatRunDate`,
  `formatRunMonth` and `formatRunTime` (`src/lib/format.js`) all go through it. The website's plain `formatDay` is for a day the runner typed
  in (a race, a longest run: shown as it is, for everybody) and for a moment that is not a run (today, a check-in, a notice: the reader's own
  day). `tests/web/run-days.test.js` fails when a page gives it the start of a run.
- **The offset travels with the start.** Wherever the API sends the start of a run it sends that run's `utcOffsetMin` beside it: a run, a
  record (`nonstop`, `watch`), a run before a pain (`runsBefore`), a race in the history (`date`), the run a range rests on (`basis.date`)
  and the longest run behind today's distance (`longestAt` with `longestUtcOffsetMin`). Where that field holds a day the runner typed in,
  the offset is null. The download adds `localDay` to every run.
  A range saved before `basis` had the offset differs from today's by that field, so each runner's ranges are saved once more: a row for
  each distance, once.
- **A missing offset is UTC.** `offsetOf` in `shared/engine/util.js` reads anything that is not a whole number from -720 to 840 as 0. That
  is what the server stores when nothing better is known: an import takes the offset from the brand, else from the watch file, else guesses
  it from the longitude and the runner's own offset (`guessOffsetMin`), and `cleanRun` stores 0 for whatever is still missing or impossible.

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
    `nonstopSec` is never less than `watchSec`.
  - Smooth altitude before summing gain (ignore changes under 2 m).
  - **One distance.** `distanceM`, the kilometres and the fastest stretches are counted on the same metres: what the watch
    wrote, less GPS errors. A GPS error is a step faster than 8 m/s, more than 20 m of movement inside one pause, or a first
    reading too far out for its time. So a jump makes no record faster and no longest run longer: a 25 km run with a 2 km
    jump is 25 km, for the distance limit, the week's advice, the plan, the explanation, the records and the race range alike.
    Before, the jump was taken out of the fastest stretches only.
  - **A gap in the signal is not a jump.** In a tunnel or under trees a watch repeats one distance and then writes the missing
    metres in one step. That step counts when the stretch it makes up for is no faster than running: up to 10 s without
    distance at up to 8 m/s (many watches count in steps); longer than that only at the pace of the minute before or after
    the gap, with a quarter to spare; or, after standing still, the metres that fit the last 10 s. The metres are then spread
    evenly over the stretch, which is no pause. Anything else is a jump. Time the watch itself counted as paused is never a gap.
    The error that is left is bounded: a jump right after standing still can count for as far as the runner would have
    run in that time.
  - **A ride stays as the watch wrote it.** A minute or more faster than 8 m/s, when that is also a twentieth of the moving
    time, is no GPS error (one step across a hole in the recording counts as 10 s at most). Cut down to its slower moments a
    ride could pass for a run, so its distance and kilometres are left whole, and the speed has the engine leave it out
    (below). Jumps scattered over a long run stay jumps, however many.
  - At most 1,000 kilometre splits, whatever a broken file says.
- Which recordings count (`usableRuns`, `credibleRuns` in `util.js`; every answer below uses them, so all leave out the same ones):
  - Not possible: under 200 m, quicker than any human over its length, or a tenth or more of its kilometres under 2:05.
  - Not this runner's, once 5 runs of that kind say what is usual: 3 km or more at under 0.6 of the usual pace (a ride),
    a walk (slower than 9:30 a kilometre and 1.5 times the usual pace), or over 50 km and six times the longest ordinary run.
    A marked race is never left out for its speed.
  - **Too fast to place**, with fewer than 5 runs of that kind: 3 km or more, not a marked race, and either within 1.4 times
    the fastest a human could run (10 km in 34:52, about 17 km/h), or within 2 times (10 km in 49:48) and under 0.6 of the
    pace of the quickest other run. A slow bike ride and a fast runner look the same to a watch that counts no steps, so
    the recording is held back and not called a ride: it sets no limit, gives no record and no race range, and each of
    those answers says so (`isUnsure` in `leftOut`, `heldBack` on the records, a sentence in `detail`). Five runs, or
    "This was a race" on the run, settle it. A ride slower than these lines, by somebody with few runs, still counts as a run.
- `safeDistance({ runs, profile, checkIns, nowIso, plannedKm })` -> adds `{ limitKm, held, beyond, shortKm, longestKm, longestRunId, longestAt, longestUtcOffsetMin, basis, planned, rest, painKm }`
  - `painKm` is the distance for today while pain asks for short runs (`shortKm`) or easy ones (`limitKm`), else null.
  - Longest single run in the last 30 days (as shown: rounded down to 10 m), plus 10%, rounded DOWN to 0.1 km. `basis`: 'runs'|'declared'|'none'.
  - **One step a week** (`weekHold` in `safe.js`, `held: true`). When the longest run went up in the last 7 days the limit does not go
    up with it again: it is 10% past the longest run from before those 7 days (from 30 days before the new longest run on), or the longest run already done,
    whichever is further. Without it the limit climbed with every run: 10, 11 and 12.1 km in six days gave 13.3 km. Now that gives
    12.1 km, and 13.3 once the 12.1 km run is 7 days old. With no run in that time (a new runner, or one back from a
    break) the first run of the week stands in for them; a first run alone holds nothing. A typed longest run counts on its own day.
    That start goes by the new longest run and not by today, so the limit never goes down and up again while nobody runs.
    A race counts like any run. Past a marathon there is no limit to hold. `detail` says "Your longest run went up in the
    last 7 days, so we keep the limit at 12.1 km for now: that is our own caution, not a finding of the study."; the study
    behind the 10% did not look at this. `planned.level` is 'over' for a plan past a held limit, and the week does not ask for a
    longer run while it is held. Plan check holds only in the week after one with no run: otherwise it compares each run with the 30 days before it, so a plan
    whose long runs grow faster than this can be within its guide and past Today's limit in the same week.
  - `declaredLongestKm` counts only while `declaredLongestAt` is within 30 days, and only if longer than any imported run.
  - `status`: 'ok' | 'needs_input' (nothing to go on: ask) | 'returning' (older runs exist, none in 30 days: no limit, say start short).
  - `planned`: `{ km, jumpPct, level }`, level 'within' (<=10%), 'over' (10-30%), 'far_over' (>30-100%), 'double' (>100%).
  - What the study found (https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110, 5,205 runners, overuse injuries): against a run no more
    than 10% past the longest of 30 days, the injury rate was 64% higher after a jump of 10 to 30%, 52% after 30 to 100% and 128% past
    100%. So it is a link for any jump past 10%, not a steady climb, and no text may say that risk grows with every step. A run
    1 to 10% longer had 19% more, which could be chance, so staying within 10% is not shown to be without risk. 1,117 of the 1,311
    overuse injuries came with no jump past 10%. The size of our levels below (10, 30, 100%) is the study's; what to do at each is ours.
  - The sentence in the answers is "Runs more than 10% longer were linked with more overuse injuries in one large study." It may not
    be made stronger. Caveat says it is a guide, not a guarantee, and ends "It knows your runs, not your health."; in an answer not to run this is with the working, see "After pain". A recording held back as too fast to place is named with how to settle it, as on Race and Records: "If it was a race, open it and choose “This was a race”."
  - Pain sets the answer by its stage, see "After pain" under `painPattern`. Stage `rest` sets `rest: true`: the headline says
    not to run and the UI hides the distance. `wait: true` is pain at stage `short` with no run in 30 days: there is nothing to
    start on until it has gone, so nothing asks for a first run.
  - On the day after the longest run of the 30 days the headline gives the sum and not a distance for today: "The 10% guide gives
    33.0 km for one run. It does not tell you how soon." The study behind the guide is about how far, not how soon.
  - For the 7 days after a jump (`recentJumps`, what the week's `recover_from_jump` goes by) the headline says what the week and the plan
    say: "You took a big step in the last 7 days. Keep today easy, and well inside 20.0 km." A plan inside the limit gets "8.0 km is inside the
    limit, but keep it easy.", one past it "... is too far today: keep it shorter and easy." The limit itself does not change. Pain, a
    stop and a break keep their own headline, and so does a race far past the limit.
  - Past a marathon (`beyond: true`, the longest run plus 10% is more than 42.2 km) the figure is a sum and no limit, for a
    runner with an account and for a visitor's typed number alike: "Your longest run plus 10% is 68.5 km. This guide cannot
    say if that is safe." The caveat opens with "The study behind this guide was of ordinary training runs. It says nothing
    about distances past a marathon.", the drawer row is "Longest run plus 10%" and the flag on the drawing says "Plus 10%"
    (`flagLabel` in `src/lib/words.js`). Nothing calls it sensible, a limit or a guide. Pain, a stop, a break and the day
    after the longest run keep their own headline. A plan past 42.2 km gets `planned.beyond` and "This guide cannot judge a
    run this long."; a plan up to 42.2 km is only compared with the longest run ("No longer than a marathon: 67% shorter
    than your longest recent run."). `simplePlan` gives no run past 42.2 km and says so.
  - A count of runs says how many it left out when it left any out: "This uses 3 of your 4 runs from the last 30 days", and
    in the week's tip "We counted 3 of your 4 runs from the last 4 weeks". The Runs page counts every recording, so a bare
    "3 runs" beside its "4 times" would read as two answers (`countWords`).
  - A past injury adds a line of caution. It never changes the number.
  - Recordings that cannot be a run (GPS jumps, bike rides, a watch left on) are left out, and `detail` says so. `jumpPct` is a whole number, rounded up just past a boundary.
- `honestRecords({ runs, nowIso })` -> `{ records: [{ distanceM, label, nonstop: { sec, runId, startAt, utcOffsetMin }|null, watch: { sec, pausedSec, runId, startAt, utcOffsetMin }|null, differs }], confidence, sure, heldBack }`
  - `confidence` and `sure` only with a record. `heldBack` only when a recording with timed stretches was too fast to place:
    one sentence that names it, shown on the Records page.
- `raceRange({ runs, profile, distanceM, nowIso })` -> adds `{ distanceM, lowSec, midSec, highSec, basis: { kind, distanceM, sec, date, utcOffsetMin, runId } }`
  - Efforts: `nonstopSec` stretches of 1,500 m or more, official race times (they replace the watch's time for that race) and
    `declaredRace`, from the last 90 days, each at least the target / 4.5 long. A time no human could run is left out; the server
    refuses one where it is typed, with the same test (`isPossibleTime`).
  - Every effort gets its own range for the target (`rangeFrom`), starting from Riegel `t2 = t1 * (d2/d1)^1.06`:
    - Room to go faster, for training runs only: down to a 5 km race at 0.8 of the runner's usual pace of the last 90 days, the effort
      first read as the 5 km pace it is worth. At most 18%; 12% when fewer than 4 runs say what is usual; under 6% when the heart
      rate was 15+ beats above usual. The room ends at what any race on file is worth over that distance, with 1.5% leeway per
      doubling between the two.
    - Middle: the time, less half the room and half of what heat and hills cost that day (at most 6%), plus half of what a break
      costs (0.2% a day from day 10, at most 12%). A target of 30 km or more from an effort under 30 km adds 2% to 12%, by how short
      the longest run is, or what "A marathon from a shorter effort" below adds, whichever is more.
    - Spread: 3.5%, +1.5% per doubling between effort and target, +2% on a treadmill. Fast end: the room comes off first, then
      conditions and spread. Slow end: spread, +1% per 30 days of age, +up to 5% for a short longest run (10 km and up), scaled
      by (1 - 3 x room), plus the whole break cost. A race's age widens its fast end too; a training run's does not.
      The fast end takes half the break cost, as the middle does. Before, a break moved the middle and the slow end only,
      and somebody back from two months off kept the fast end of a runner who never stopped.
  - The answer takes each end from the effort that puts it earliest. `basis` is the effort with the fastest middle. With a race on
    file, a training run's room cannot put the fast end before the race's own.
  - So, with everything else the same: a faster race or training run never moves an end later; a longer target never gets a
    shorter time or a faster pace; a slower effort of the same length in the same conditions changes nothing. One exception: an
    older race can open the fast end as far as that race alone would. `tests/engine/second-sum.test.js` holds these.
  - A recording of the last 90 days that was too fast to place (above) is no basis, and `detail` names it.
  - A marathon from a shorter effort (under 30 km), from a target of 30 km on and in full at 42.2 km:
    - From the paper (Vickers and Vertosick 2016, BMC Sports Sci Med Rehabil 8:26, 2,303 recreational runners): the formula did well
      up to a half marathon, so shorter races keep 1.06. For a marathon from the longest shorter race, with 1.07, it was 10:09
      too fast for the middle one of 156 runners and 10 minutes or more too fast for about half; 8 in 10 finished between 2:53
      quicker and 30:24 slower than it said (Table 4). With the weekly distance added, errors were smaller. Its marathon runners
      typically ran 64 km a week, and three in four ran 48 km or more.
    - So the time is worked out with 1.07 and 5% is added at 64 km a week (10:09 of about 207 minutes; that middle is our estimate,
      as the paper does not give it). The spread grows by 1.5% at the fast end and 3% at the slow end: from a half marathon 6.5%
      and 8%. Laid over Table 4, a half marathon of three weeks ago and about 64 km a week gives a range that
      holds about 83% of its runners, with the middle at 50%. `tests/engine/race.test.js` checks it. Other weekly distances were not
      checked against real results.
    - Our own judgement: 0.135% more for each kilometre a week under 64 and as much less for each over it, kept between 2% and 12%. The
      slope follows the paper's one-race model as another site quotes it; its own file of formulas was not read. Also ours: the weekly
      distance is the average of the last 90 days, or since the first run in them, and 48 km is assumed with under 4 weeks; the change from
      30 to 42.2 km; the wider range from efforts shorter than a half; and that an effort of 30 km or more needs none of this.
    - Confidence is never high. From a half it is medium at best, and low under 48 km a week, with an unknown weekly distance, or from
      an effort more than 1.25 doublings away, such as a 10 km race. The caveat says that time was added.
    - The study asked people who read a news site and its runners were faster than most. Real races will show if the range holds.
    - Ranges already saved stay as they were, with the confidence they had. Each race is scored against what was said before it, so
      results from before and after this change can differ. Nothing is worked out again.
  - The range is meant to hold about 8 in 10 races. `status`: 'ok'|'needs_input'. Room of 6% or more reads "we have not seen you
    run hard" with low confidence. Longest run under half the target distance (10 km and up) lowers confidence and adds a caveat.
- `scorePredictions({ predictions, races })` -> `{ items: [{ raceRunId, distanceM, date, utcOffsetMin, lowSec, highSec, actualSec, inside, missSec, missPct, reconstructed }], hits, total }`
  - Uses the latest prediction made BEFORE the race started. Never one made after.
  - The race's time is the official time, or else the non-stop stretch within 2% of the race distance. A race with neither is not scored.
- `explainRun({ run, runs, checkIns })` -> adds `{ verdict: 'slower'|'faster'|'usual'|'not_enough', deltaSecPerKm, deltaPct, comparedWith, reasons }`
  - Similar runs: same sport, distance within 25%, previous 120 days, excluding this run; need 3. Compare timer pace with the median.
  - 'usual' when the difference is under max(2%, 1.5 x median absolute deviation %): half of all ordinary runs are further from
    the middle than the deviation itself. `deltaSecPerKm` is the gap between the two paces as shown, each rounded to a second.
  - `reasons: [{ kind, strength: 'likely'|'possible', text, numbers }]`, best first. Kinds: `hills`, `heat`, `easier_effort`, `harder_effort`, `day_before`, `stops`, `sleep`.
    A reason must point the same way as the verdict, except `stops`, which explains clock time rather than pace.
    `heat`: this run at least 4 C (apparent) hotter than the similar-run median and at least 22 C. Use the runner's own hot runs for a number if there are 3 or more.
    A reason is named only when it explains a fifth of the change or more, and is 'likely' from 35% (heat: 0.35% per degree, or the runner's own hot runs).
    `sleep`: under 6 h and 60+ min below their median over all runs of the 120 days before, similar or not (3 or more with sleep).
    Not named when 3+ of their own short nights were no slower. Strength is always 'possible', with no number for the effect.
    `easier_effort`: average HR 6+ bpm below the median, or effort <= 3. An easy run is not a bad run: say so. Never call a hard effort "recovery".
  - No matching reason: say plainly that the data does not explain it.
- `painPattern({ checkIns, runs, nowIso, profile })` -> `{ status: 'none'|'watch'|'see_physio'|'stop', area, side, count, headline, detail, runsBefore, care }`
  - `stop`: any check-in with area 'chest' and no `clearedAt`, whatever its pain level (none included) and whatever its date,
    a date after "now" included: two servers' clocks differ. It lasts until the runner says a doctor has cleared them
    (`checkInIds`, `POST /api/checkins/:id/clear`). Then every answer about running stops and says the same thing: `safeDistance`
    and `raceRange` have `status: 'stop'`, `weeklyAction` has kind `medical_stop`, `simplePlan` has `status: 'stop'` and no days,
    and a run's explanation is `{ status: 'stop' }` with no verdict and no reasons, on Today and on the run's page.
    The run's own numbers stay. No physiotherapist, no
    cause, no distance. `detail` is two lines: what to do, alone and first, then the rest. `loadRunner` reads chest check-ins
    whatever their date. A cleared one counts as pain for hard efforts for 21 days from `clearedAt`, and for nothing else.
    For those 21 days the caveat of `safeDistance` opens with "You told us a doctor has cleared you to run. If the doctor
    told you something different from this, go by what the doctor said.", and the week's `keep_going` says the same in
    place of "nothing in your data asks for a change".
  - **After pain.** One table decides what every answer says, so that Today, the week's tip, the plan and the pain card cannot
    disagree. `care.stage` is where the most careful pain stands. Days are counted from the last check-in
    that reported it.

    | Pain | no runs (`rest`) | short and easy (`short`) | easy, nothing long (`easy`) | no hard efforts (`no_hard`) | as usual |
    | --- | --- | --- | --- | --- | --- |
    | 1, a little | never | days 0 to 7 | to day 14 | to day 21 | after |
    | 2, sore | until a check-in without pain | to day 7, and 3 days at least | to day 14, and to day 7 after the check-in | to day 28, and to day 14 after the check-in | after |
    | 3, made me stop, or any `see_physio` pattern | until a check-in without pain | to day 14, and a week at least | to day 21, and a week at least | to day 35, and a week at least | after |

    **Time alone never ends sore pain or pain at level 3.** The answers say "do not run until", and no number of days is what that waits
    for. Before, sore pain gave a distance on day 8 and pain that stopped a run on day 15, without a word from the runner. Both stay at
    `rest`, however old, until a check-in without pain. A pattern is judged at every report, over the 21 days up to it, so a later
    report of less pain cannot take it back: no report of pain ever gives a longer distance than saying nothing. For the same
    reason a rise to sore is judged against any lower report of an earlier day, not against the worst of that day. When the pain is more
    than 7 (sore) or 14 days old (`care.overdue`) every answer adds "You have not told us since that day that it has gone." and "If
    somebody has seen it already, go by what they told you.", and when nothing was said about that place for as long (`care.ask`) the
    answers ask: "Do not run yet. First tell us how your left knee is now." on Today, "How is your left knee now?" on the pain card. Today and Plan
    have a link to Check in beside every answer not to run ("Tell us how it is now"), on Today not on the day of a pain at level 3, when
    an answer would not count yet (`tooSoon`, for any such pain of today and not only the one that is named). "A little" is still pain
    and ends nothing. After the check-in without pain the way back takes time from that check-in too: at least a week for each stage at
    level 3, and 3, 4 and 7 days after sore. So one tap a month later does not turn "do not run" into an ordinary week. `loadRunner`
    reads check-ins from before its 150 days when none in them has answered, not counting those of the first 24 hours.

    For a little pain, time alone moves it on one stage at a time. A check-in without pain, made after
    the pain (see below for which ones count), moves it on by one stage at once and only one; for a little pain it goes straight to `no_hard`. Nothing shortens
    the 21 days without hard efforts. Pain again starts the count again. Of two pains the earlier stage is the one given.
    `rest` says "Do not run until it has settled." (sore) or "Do not run today. Please see a physiotherapist first." (stopped a
    run, or a pattern), in every answer alike, and never "short and easy" beside it. "Short" is one size everywhere: 6 tenths
    of the longest run of the 30 days, or of the usual (median) run of those days when that is less (`shortRunM` in `safe.js`,
    which the plan uses too), so a run longer than the usual one is never "short for you" because one run was twice as long.
    `tests/engine/combinations.test.js` holds all of this for every combination.
    - With pain at `short` and no run in 30 days (`wait`), the pain card says "Wait until it has gone. Then start with short,
      easy runs, and check in after each one.", as Today, the week and the plan do. A longest run the runner typed in counts
      as a run to start from, so `painPattern` takes `profile` too.
    - A rest day of the plan says what the week says: "Do not run." at `rest`, "Do not run until the pain has gone." while
      waiting, "Rest, or a walk if it does not hurt." between the runs of a `short` or `easy` week, and "Rest, or a walk if you
      feel like it." only when no pain asks for care. We do not know what a walk does to a pain, so none is offered then.
    - Until a clinician has decided, the stricter reading holds for what "a check-in without pain" settles:
      - After pain at level 3 (made me stop, or a pattern) it counts only from the runner's next day on, by the clock of
        their newest run, or of their device (`profile.utcOffsetMin`) while no run is recorded. One made the same day changes nothing, and the words promise no more: while that pain is from
        today the answers end "If it has gone tomorrow, check in without pain." and Today says "..., or until it has gone
        and you have checked in without pain, tomorrow at the earliest." After a same-day "None" the pain card, the week and
        the plan say "You checked in without pain today. After pain like this, the same day is too soon to count, so do not
        run today. If it has gone tomorrow, check in without pain again." For sore and a little, one made the same day counts.
      - One that is about a run which is not the runner's newest says how that run felt, not how the body is now, and
        settles nothing. One without a run, or about the newest run, counts, so the Check in page traps nobody. Which run
        is the newest is asked once, when the check-in is saved (`checkInTime` in `pain.js`, called by
        `server/routes/checkins.js`): such a check-in is kept under the start of its run, and the engine leaves out every
        check-in without pain dated at the start of its own run. So a run that arrives later, or the 150 days the server
        loads, cannot change what was settled. A report of pain or a yes to the chest question is always kept under now.
        When the run is deleted later (unlinking a watch does that) the check-in loses its run and counts from that
        run's day; that matters only if the runner ran twice after the pain.
    - When the answer on Today is not to run, nothing stands under it: the guide sentence ("This is a guide, not a
      guarantee. ...") would read as leave to run, so it is in the detail with how the distance was worked out, which the
      page keeps in the numbers drawer. An old injury in the same place is the only caution left there.
    - At `short`, Today names the figure the plan uses: "You reported a little knee pain. Keep today short and easy: 4.8 km
      or less." (`shortKmOf`, rounded down to 0.1 km), never "well under" the full limit. `shortKm` is that figure, and null at
      every other stage; the drawing on Today shows it in place of the limit, and `planned.short` says whether a plan fits it.
    - The race range is an estimate and stays. At `rest`, `short` and `easy` its caveat opens with "You reported knee pain
      today. This range is what your runs point to. It does not say that you should race.", and where it would ask for an
      unbroken run it says "..., so this can wait. Once you are running as usual again, run 5 km or further ...".
  - Pain in a named place says "a physiotherapist"; with any pain of the last 3 weeks in no named place, "a doctor or a physiotherapist".
  - `runsBefore: [{ runId, startAt, utcOffsetMin, distanceM, longestBeforeM, jumpPct }]`
  - `see_physio`: same area, or no area given, with pain >= 1 on 3+ separate days within 21 days, or a named area at >= 2 after a lower report of an earlier day, judged at every report, over the 21 days up to it so that a pattern does not come apart as its first day gets older; or pain 3 on any day. Both until a check-in without pain.
  - `runsBefore` (empty when that place was last reported more than 35 days ago): runs in the 7 days before it first appeared, each with its jump over the then 30-day longest.
- `weeklyAction({ runs, profile, checkIns, nowIso })` -> `{ kind, headline, detail }`. One thing only. Order: medical_stop, see_physio, ease_pain, recover_from_jump, start_short, add_easy_run, stretch_long_run, test_effort, keep_going.
- `simplePlan({ runs, profile, checkIns, nowIso })` -> `{ days: [{ dateIso, kind: 'rest'|'easy'|'long'|'quality', km, note }], note }`. Next 7 days. No run above the sensible limit. Based on the last 4 weeks' frequency (2 to 5 runs). No quality or long run while pain is active, see "After pain"; `{ status: 'stop', days: [], headline, detail }` after a yes to chest pain.
  - A hard effort (`test_effort`, a `quality` day) is offered only to a runner who already runs hard: two hard runs in the last
    42 days. A hard run is a race, a run the runner rated 8 or more, or one at 93% of their usual pace or quicker over at
    least three quarters of their usual distance. One quick kilometre is not a hard run. Never with any pain or a cleared
    chest check-in in the last 21 days, never within 21 days of the first run after a break of 14 days or more, never for a
    run-walk runner, and never in heat: any run of the last 7 days that felt 28 C or more, or a 4-week median of 28 C. When
    this week's runs carry no weather, the advice says "not on a hot day", because we cannot check.
- `mergeRuns(runs)` -> runs with duplicates from two brands removed (same start within 3 min and distance within 5%); keeps the richest `detail`.
- `format.js`: `formatClock(sec)` -> '23:48' / '1:52:03', `formatPace(secPerKm)` -> '5:12 /km', `formatKm(m)` -> '8.2 km', `formatDuration(sec)` -> '6 min 52 s',
  `runClock(startAt, utcOffsetMin)` -> '2026-03-12T00:30', `runDay` -> '2026-03-12', `formatDay(iso, utcOffsetMin)` -> '12 Mar'. See "The day of a run".

### Plan check (`/plan-check`, public, no account)

A plan written somewhere else is pasted in and checked before it is run. Two pure files, kept apart, and one file of words:

- `shared/engine/plan-read.js`, `readPlan(text, { unit, dateOrder, beside, m })` -> `{ text, rows, lines, unit, needsUnit, needsM, needsDateOrder,
  needsWeeks, needsBeside, beside, countdown, restarts, missing, twice, cut, rests }`. It only
  reads. A row with `dist` is a run (`week`, `pos` 0 to 6 or null, `when` for a dated plan, `unit`, `race`, `notes`); a row with
  `dist: null` was not checked and `why` says why (a time, repeats with no total, several parts, not a run, no distance). Nothing is
  guessed: a bare number has `unit: null` and `needsUnit` until the runner answers, and `12/03` is placed by the order of the lines
  or asked about. The input is cut to 20,000 characters, 400 lines and 1,500 runs, always at the end of a whole line; spaces are folded first and no regular
  expression has a repeat inside a repeat. `tests/engine/plan-read.test.js` holds over 100 invented plans with their exact reading, text built
  to be slow, and random plans that are written in 13 shapes and must read the same in all of them.
  Tables come with tabs, bars, commas or semicolons, and with days, weeks or dates across the top, or one run on each line with a
  column for each thing. A comma makes a table only when the header is one and the next line has as many cells. A distance beside a
  week with its runs under it is that week's total, and a distance above the first week or day is a heading: neither is a run, and
  both are listed as not checked. Weeks may count down or start again at 1; many runs with no week, day or date are asked about
  (`needsWeeks`). One distance beside each week, with no word
  that says what it is, may be the long run or the whole week: the page asks (`needsBeside`). `at` of a row is where its distance stands
  in the text as it was pasted, so a changed distance leaves every other character alone.
  A run must not be read shorter than it is, and never longer. A total beside a part ("5 km threshold, total 7 km") is the run;
  beside a run that names no part, or as large as the week, or with "volume" or "mileage", it is the week's. Where it may be
  either, the row is not checked. Laps are not multiplied ("3 laps of 4 km" is not checked, "3 laps of 4 km, 12 km" is 12). Parts are never added: "2 km warm up, 5 km
  tempo, 2 km cool down" is not checked, and the page asks for the total, because such a line may hold the whole as well, or the week.
  A distance before them is the whole run ("10 km tempo: 2 km warm up, 5 km at pace"); if they come to more, it is not checked.
  The last look at every day is `doubtOf`. It only ever takes a distance away: a tempo with its warm-up beside it, two parts of one
  session, repeats after a run, "18/20 km", a drive.
  A word in a language we do not know with 1, 2, 3 behind it, line after line, is a heading (`countedHeads`): a week where the same days
  come back under each, and else only its number is dropped. The name of a race is a race only with a day, a date, a week, a distance or the word
  "race" beside it ("Pune Half Marathon 2027" at the top of a page is not). A race that is not one would hide every jump after it.
  A warm-up or a cool-down on a line of its own takes away only itself, what stands between the two, and the hard run right beside it
  (`partsIn`): never an easy or a long run above or below. A sentence over two lines is joined (`joinWrapped`). "Goal race: ..." is no
  run, unless it is alone in its week, and the last run before it is then training. "T 3, W 5, Th 3" are days only where the days go up along the line
  and can be read in one way (`letterDays`). "Long run every Sunday" above weeks of one distance gives their day.
  Calendar text that is pasted goes the same way as a calendar file (`readCalendar` in `src/lib/planfile.js`), one line for each event with its date.
  `missing` ('times' or 'groups') says why nothing could be read, and `twice` is half of a text that holds one plan two times.
  A plan copied out of a chat or a mail is read without what the app put around it: the stamps with their dates, times,
  names and phone numbers, notices such as "You deleted this message", the head of a mail and its ">" marks
  (`fromChat`). A stamp says when a message was sent, so it is never the day or the distance of a run. Once a stamp is certain, all up to
  the colon is a name, whatever it says ("Week 5 Crew", "Coach 10K", and "Week 3" where it stands before every message).
  Phone numbers in signatures and links go as well. What others tell or ask there ("Did 5 km today",
  "Can I do 10 km instead?", "Sunday 14 km is too much for me", "5k on Saturday was a PB" from somebody
  other than the sender of the plan, a number from somebody who names no day while another sender does) is shown as not
  checked. "04/01/2027, 18:00 - Hyde Park:
  8 km" may be a calendar, so such a stamp is dropped only where the rest of the text shows that it is a chat.
  A distance that belongs to someone or something else is never a run. Two groups, names or levels side by side (on a line, in the
  columns of a table, or as two plans under "Half group" and "Marathon group") are all listed as not checked, because nobody says which one is
  the runner's. So is what follows a condition ("If missed, 10 km on Sunday"), a second thought ("make it 11 miles"), a likeness ("same loop
  as 11 miles"), a distance that is added ("+2 km"), and "Next week: 16 km" under a week whose runs have
  days. Each of these needs proof in the text itself: the word must stand right before or behind the distance, a heading of a group must
  hold nothing but words of groups, races and plans, and only two such headings with the same weeks or days make two plans. One word such as
  "group", "same" or "if" beside a run never takes the run away. A seeded test puts such words into plans whose runs are known.
- `shared/engine/plan-check.js`, `checkPlan({ runs, longest, unit })`. The site's one rule, with safe.js's own sums (`limitFrom`,
  `planLevel`, `MARATHON_KM`): each run against the longest single run of the 30 days before it, plus 10%. The typed longest run
  was `ago` days before the plan's first week (see "The day of the longest run"); runs of the plan count as done as written. Distances stay in the runner's
  unit, so 10 miles plus 10% is 11 miles. `flags` are runs past the guide; a run marked as a race, or the plan's last run where its words do not say that it is training (`training`), goes to
  `races` instead and is never called a mistake; past a marathon a run is `beyond` and not judged; with nothing in the 30 days
  before it a run is `unguided`. `fit` is the plan with each flagged run brought down to its guide, in order (a smaller run lowers
  the guide after it); no run is made longer, none is added, a race keeps its distance. A week with no days gets its longest run
  last. `tests/engine/plan-check.test.js` compares every day of 300 invented plans with `safeDistance` for the same history.
  A flagged run also carries its size: `over` (the distance past the guide), `level` (the band of the study, from `planLevel`: over 10 to
  30%, over 30 to 100%, over 100%) and `near` (past by no more than 0.1, the step the guide is rounded down to, and in the lowest
  band). None of them decides what is flagged: a test counts the flags again by the plain rule in every shape of plan.
- The answer is one run, then the rest (`verdictOf`, drawn by `src/components/PlanVerdict.jsx`). The run named first is the first in
  time and not the largest: the runner meets it first, and the size of each later jump counts on the earlier runs being done
  as written. A `near` run does not lead while another run is further past, but it is then named right under the headline, and
  so is the largest jump when it is another run. Every other run is listed once, by size, under the bands of the study. The `near`
  group is ours, and says so. Clay ground is for over 30%, an edge of clay for over 10%, a plain edge for `near`. The order is never called a ranking
  of risk: the study does not give one. The answer says that it starts from the runner's own number.
- The day of the longest run. "Past 30 days" does not say when, and a run that was 29 days old when the plan began must not count for 30 days
  more. `needsAgo` checks the plan with that run one day and 30 days before it. When the two differ the page asks (`WHEN`: up to 7, 14, 21 days, or
  longer) and gives no answer before that; the oldest day of the choice is used. With the plan's first day known (`daysOf`), the days are the real ones: a run typed
  20 days before the start is at least 20 and up to 50 days old by then, an answer that is younger than that is not taken, and another first day asks again. The same question is asked for the run before week 1 in a plan under way,
  unless run files give the day. Where that run no longer counts on the day of the
  plan's first run, there is nothing to build a distance on, so none is given: not on the page, not in a changed plan, not in the file (`fitState` 'none'). A run that is past the
  guide even from the last day is still flagged, as `old`, in words without a guide. In a plan under way the answer is then the easy restart (`back`). A new distance or another plan clears the answer. For the
  break of 14 days the run still stands on the last day, because others may have followed it. In a plan under way, where two weeks with no run are possible between it and the first run of
  the plan and the answer changes with them, the page asks how long before week 1 the last run was (`asksNear`, `startLast`). An answer that leaves them possible ends the run.
- A run with nothing to compare with is never under a good headline: without a run past the guide it is the headline, and beside one it is
  named right under it.
- What a change costs (`costOf`) stands before the changed runs and before their copy button: the longest run before the race, from and
  to, and the race against it, changed and as written. When the race, or a last run that may be one, is then past the guide
  (`open`), the title says so, the changed plan is not called a fit, and the page names what a runner can do: talk to whoever made the plan, a later race, a shorter one.
  Past the guide by 5% of it or less (`SMALL_STEP`) the page says the plain number in one sentence, with no list and no such title. The 5% is our own choice of
  words, from no study: the flag, the shaded bar and the rule are the same.
- The page is short, and nothing that a runner decides by is left out of it. In sight: the run to look at first with its size, what the guide is, that the answer starts from the runner's own number and does not make the plan wrong, how many others there are (and
  the race, which the drawing shades too), the bars, what the changes cost, what is not checked and what to do when something hurts. One line with its number each:
  the other runs by size, the runs that would change (after three, or all where they do not make the race fit), and the lines we read without a doubt. A line that was
  not read, or read with a note, stays in sight. On paper every drawer is open (`print.css`). A plan that arrives in one piece gets a short box, and one being typed
  does not move. On a phone the box says that the answer is there; nothing scrolls by itself. The example plan is one that can be put right.
- A kept plan that is opened again folds the questions that were answered before ("Weeks 1 to 5 answered"), and never while run files are in the page, a day does not
  fit, or for a week where we gave something else than the plan. A shared plan shows nothing but its one question until that is answered,
  and the header of a page that was opened from a shared link has no sample button (`PublicLinks` in `Shell.jsx`).
- `src/lib/plancheck.js` makes every sentence from that one result: headline, lists, the words of each bar and the copied text
  `planWithChanges(check)` is the runner's own text with only the distances of `fit` put
  in at their `at`: pasted back in, it must have no flags (tested in every shape)
  (`tests/web/plan-check.test.js` reads the drawn page and fails when two of them differ, or when a word such as "safe" appears).
- `src/lib/planfile.js` turns a chosen file into that text, in the browser: CSV and text as they are, a calendar (.ics) as one dated
  line for each event that names a distance or running. PDF, Excel and Word files are refused with what to do instead.
- `src/lib/runfiles.js`, `runsFromFiles(files)` -> `{ runs, skipped }`, reads exported run files in the browser (Plan check uses it, see `planfill.js`, and so does `/my-runs`):
  FIT, TCX and GPX, the same gzipped or in a zip file, and the `activities.csv` of a full export. Nothing is sent. The FIT, TCX and number rules are those of
  a linked watch: `shared/import/`, which needs no Node, and which `server/import/` adds unpacking to. The readers are fetched when a file is
  chosen. Only activities that say they are runs count, and everything left out is in `skipped` with a sentence. The table is read only when
  its own numbers prove the unit of its distances. A GPX file seldom says how far the run was: then it is worked out from the middles of each
  15 seconds (`smoothDistance`), never more than every step added up, and the run is marked `fromPoints`. Limits: 15 MB unpacked and 400,000 points a file, 500 files
  of each choice, no DOCTYPE, one zip in a zip. The start of each file is read before anything else (`runfiles/start.js`), so a limit leaves out the oldest. All of it runs in
  a worker from the site's own address (`runfiles/worker.js`, allowed by `script-src 'self'`), and in the page where that fails. `asks` is what a file leaves to the runner
  (`FileQuestions.jsx`): whether a GPX or TCX file with no sport was a run, and the unit of Garmin Connect's Activities.csv. That table gives days and distances, and a time only
  where it is written with seconds: some exports round it to minutes.
- `src/pages/PlanCheck.jsx` keeps everything in the page's own state. Nothing typed is sent, or put in the address of the page, and nothing is
  stored unless the runner asks for it. A plan is in an address only in a link the runner makes (`planshare.js`, below)
  (`tests/e2e/plan-check.e2e.js` watches the network and every store). The only request is for a signed-in runner: the answer Today
  already asks for, to put their own longest run in the box. A runner who is stopped gets the notice and no distances. Weekly totals
  are not judged, and the page says why.
- `src/lib/plannext.js`: for a plan that came in a link, the longest run of the week that is next, with its day, its distance and the guide, and what to do. The sums are those of `checkPlan`, but
  "Your guide" counts only what the runner told us: the longest run typed, the answered weeks, and run files. No other run of the plan raises it, whether its day is past or to come (`skip`). So it can be
  lower than in the whole check, which takes each run of the plan as done. Without a start day the run is taken on the last day of its week, and "longer before" as too long ago. Where the answer changes with the
  age of the longest run, that is asked. With nothing to count there is no distance. The biggest jump that comes later is always named, and a run that cannot be judged too. All else is one press away.
- A longest run over 60 km, or 40 miles in a plan in miles, is asked about before it counts ("180 km in one run?"): it may be a week's total (`asksOneRun` in `src/lib/format.js`). The limit is our own choice and no
  finding. "Yes, one run" is remembered for that number, with a kept plan too (`oneRun`). Runs from files are not asked about. The box on the front page asks the same.

The rest of a plan that is under way (the same page, "Already started this plan?"):

- `checkPlan({ ..., from, ran })` checks only the weeks from `from` on, against what was really run (`whatWasRun`): `ran[week]` is the
  longest run of a week, or 0. The fitted plan climbs at most one step a week, and runs from before a break of 14 days or more do not
  count. Both are our own caution and not the study's, and the page says so. With nothing left to compare with, `back` is true and the
  page gives no distance.
- `src/lib/planrest.js`, `buildRest(check, { from, past, feeling, start })`, asks for the last five weeks only, never takes a week
  as done without an answer, and makes every sentence. `start` is the longest run of the 30 days before the plan, a question of its
  own. A race, a last run, or a run the guide cannot judge keeps its distance and gets a note; then the headline does not say
  "carry on". A break is counted up to the first run ahead. Once a week is chosen, the answer to the plan as written is not shown. "Still ill, or something hurts" takes every distance off the page. No run is made
  longer and none is moved.
- `src/lib/planfill.js`, `fillFromRuns({ runs, check, from, started, today })`, fills those answers in from run files
  (`src/components/PlanFiles.jsx`). `started` is the day the plan's first week began: asked for, or `starts` of `readPlan` when the plan
  has dates. Weeks are seven whole days from there, counted in calendar days, so a clock change moves nothing. A run belongs to the day
  it began on the runner's own clock; with no time zone in the file it is the clock of the device, and the page says so. A week gets its
  longest single run, rounded down. A week with no run in the files gets no answer, never "No runs" and never "As in the plan".
  Such an answer also carries the runs themselves (`first`, and `runs` as `[day, metres]`), as few as the check needs (`few`), and
  `checkPlan` gets them as `real`: they count on their own days and not as one run on the plan's long run day. Of a typed answer nobody
  knows the day. It counts for 30 days from the first day of its week. Where its day decides whether the time up to the next run is a break, the day of the last run is asked
  for (`openGap`), and "I am not sure" means no distance. Between two weeks behind, the longest gap it can leave counts (`whatWasRun`). A distance the runner changes keeps the days. Metres are kept and turned into the unit of the
  plan each time, so a change of unit cannot turn 11 km into 11 miles. Files read later are joined to what was kept. Runs from before a
  14-day gap inside the 30 days before the plan do not count, and the page names the one it left out. A number the runner typed can be that run: then it does not count
  either (`startLost`, kept with the answers). One that is longer than every run of the files is another run, on a day of its own (`runsWith`): it never takes the day of one of theirs. Which runs count is decided in one
  place, `whatWasRun`, for the page, the card, the copied text and the file; a week begins on the weekday the plan began on (`dayOnCalendar`), there and in `openGap`. With no start day the weeks are
  taken to begin on a Monday. Where any other weekday gives less (`isLess`, `beganOn`), for the answer or for a change further ahead, the page asks for the day and gives no answer until then. Where none does, nothing is asked. With the day known, today counts
  too (`onRealDays`): the next run is never before today, and with whole weeks lost the rest of the plan moves along. When the chosen
  week does not fit the calendar, `dayNotice` says so, and when the week before it has not begun there is no answer at all.
  One rule keeps an answer from outliving what it was about (`standing`, `planNow`): each answer, typed or from files, carries its unit and
  the first day of its week. In another unit it is converted. When its week begins on another day now, by a new start day or a new date in the
  plan, it is gone, the files still in the page are read into the new weeks, and the page says so. Answers from files wait for a valid start day.
  The longest run at the top and a distance put right in a line follow the same rule for units (`typedIn`, `editsIn`). Typed beside a unit, it is
  that distance: a change of unit converts it, rounded down. Typed while the plan gives numbers with no unit and nobody has said which, the
  page shows no unit beside it, and the first choice only says what it meant: 10 stays 10. When that choice is changed, the shorter of the two
  readings stands. A unit written in the box ("9 mi") always counts. The page keeps what was typed and works the rest out from that, so going
  back and forth loses nothing. The start day comes from a column of dates only when it is certain (`starts.is`): "Week ending" is the last
  day of its week, when it is a Saturday or a Sunday; a Saturday or a Sunday under "Date" or "Week" could be either, and the page asks.
  A plan with no dates of its own may say it in words ("Plan starts Mon 4 Jan", `startSaid`). Two days, a day that could be 4 January or
  1 April, or another weekday than the date has give no start day. Every word of that line must be a known one, so the start of an
  injury, a job or a race is never taken. A heading above it may name the plan or its batch (`isPlanHead`),
  and where, when and what to bring may follow in a new sentence (`goesOn`). Where only some lines have a date, each of them must fall in its week by that day.
  Greetings, strength and rest are left out of the lines that were not checked (`isQuiet`).
  The name of a row (`id`) holds its line, week and day, because the runner's corrections are kept by it: one that fits no row any more
  counts nowhere, is in `check.lost`, and the page says so (`src/lib/planedits.js`, also for names of older versions).
  The day a plan without a year gives is held (`heldDay`) while the plan is under way, so the clock does not change it.
  `tests/web/plan-fill.test.js` compares 1,500 invented runners with a simple count by date, and 400 more who change the plan, the day, the
  unit, the week and the clock in between. The runner's own answers win over the files (`withFiles`), and what
  the files say stands beside them. The runs are only in the page's state.
- `shared/engine/plan-ahead.js`, `changeAhead(given, { kind, week, weeks })`, lays the rest of the plan out again for 1 to 3 weeks away, or a
  race 1 to 4 weeks later or sooner, and checks it with `checkPlan`. It only moves, repeats or drops whole weeks of the plan: no run is added or made longer.
  Away: the weeks keep their places, and the answer is the one "No runs" gives once they are behind. Later: a block of as many weeks is done
  twice, where the least has to be shortened, never further on than the week of the longest run. One week held four times was tried
  first: a light week held pushes the long runs behind it out of the 30 days. Sooner: the last weeks before the taper (at most 3 weeks) go, so no step of
  the build is jumped over. These choices are our own convention and the page says so. What does not fit has a `why` and no weeks.
  `src/lib/planahead.js` (`src/components/PlanAhead.jsx`, one closed line under the answer) makes the sentences and the new plan as text, and
  offers that text only when `readPlan` reads the same runs back from it. It needs `given` of `buildRest`, which is there only with an answer that has
  distances, so never for a runner who is ill, hurt or back from a break or an illness. Who is coming back reads why, and when it opens (`waitsWords`).
  A week away in a plan that names no days can be a break or not (`openGap`), and nobody knows that before: no distance is given after it.
- `src/lib/plankeep.js` keeps the plan and the answers in `localStorage`, only after "Keep this plan in this browser". How the runner
  feels is never kept. With a kept plan, this part stands at the top of the page.
- `src/lib/planremind.js` (`src/components/PlanReminder.jsx`) makes a calendar file with a weekly reminder. It is offered only for a kept
  plan, because the link leads to an empty page in any other browser. `reminderDays` gives the last day of each plan week that another
  week follows, from tomorrow on, so never one after the last week, when there is nothing left to check. The weekday comes from the day the plan
  started. With whole weeks lost it moves along as `checkPlan` does. Without that day the runner chooses the weekday, and the first reminder is
  at least three days away. `reminderFile` writes one event with `COUNT`, at 19:00 with no time zone, so a clock change or a journey does
  not move it. Its `UID` is random and kept with the plan, and `SEQUENCE` grows with the clock, so that a calendar can replace the
  event it has. The words avoid "run" and distances, also so that Plan check leaves the event out when it reads a calendar back in.
  The format is tested against RFC 5545. Importing it into Apple Calendar, Google Calendar and Outlook was not tried; a calendar may replace
  the alarm with its own default or tie the time to its own time zone.
- `src/lib/plancalendar.js` (`src/components/PlanCalendar.jsx`) makes a calendar file with one all-day event for each run from today on, as
  the plan is written or with the changes the page shows; each event says which. The page has one place to take the
  plan along (`.plan-take`): the changed text to copy, then the calendar and the link, each folded; under way the weekly reminder too.
  `longAgo` says so when the first day does not go with the answer about how long before the plan the longest run was. Both files are framed, folded and escaped by `src/lib/icsfile.js`. No answer with distances, no file: not when
  stopped, told not to run today, ill, hurt, well again after an illness, or after a break, and not before the start with no run in 30 days. A hard session
  that the answer leaves for later (`leave`) is listed and not in the file. Under way the first day is the page's own `started`, so the answer and the
  file count the same days; when the next run in the file would be 14 days or more after the last (`lastAt`), there is none. The file is
  checked on its own (`checkPlan` with `skip` and `real`), on its own days, and never gives more than the page: a run on a day gone by that nobody told us
  about, and a session left for later, raise no guide and end no break. The same sessions do not count on the page either (`later`). The file ends before the first run after two
  weeks with no run, or with nothing to compare with. `tests/web/plan-calendar.test.js` holds random files against a model that knows only the rule. A race or last run past the guide is called that on the page and in its event. The first day comes from the plan's own dates (`firstDay`; with no year, the next time the plan is not over)
  or from `started`, and is asked for otherwise. A run on a day gone by is counted and left out. With whole weeks lost the rest moves along, as in
  `checkPlan`, and the page says so. Lines not in the file are listed. `UID` is a random name for the plan (`runsId`, kept only with the plan) and
  the run's place in it, so a newer file has the same ones. The help pages of Google, Apple and Outlook do not say what a second import does to
  events that are there (looked up on 2 January 2027, not tried), so the page advises a calendar of its own, deleted before the next file. The words never
  hold a line of the plan. `tests/web/plan-calendar.test.js` reads the file back with `planFromBytes` and expects the same runs on the same days.
- `src/lib/planshare.js` (`src/components/PlanShare.jsx`) puts a plan in a link, `/plan-check#plan=1kw1b5d6g12...z`, for a club or a friend. A
  browser does not send what stands behind "#", so no server and no link preview gets it: the page has the same title and description
  for every link. The link is made from the rows that were read, with the lines the runner put right: unit, weeks, days or dates,
  distances, races. Never from the pasted text, and never the longest run, an answer, a note or a fitted distance. It is not offered
  for a plan under way, for the example, or while the unit, the dates, the weeks or the distance beside each week are open.
  `linkOf` opens each link itself and gives it only when everything `checkPlan` and the headline use is the same there (`basisFor`): the place of each
  run, its distance, race or not, whether the last run is training, and the number of lines not checked. Else the page says that it cannot, as for a plan with
  dates whose first run was left out. So the same longest run gets the same answer on both sides.
  Of a plan with dates the dates are kept. The first day of "Week 1, 4 Jan: Tue 5 km" is not in the link.
  A link can come from anybody, so `planInLink` takes only that one pattern, up to 2,000 characters, and writes the text
  itself: nobody can put words of their own in the box. It is not compressed: it is short enough
  without, anyone can see in the link what it holds, and nothing in it could grow when it is opened. The "z" at the end shows that nothing was cut off. A change in how `write` puts the plan
  must still be read by `readPlan`, and a new pattern needs a new version number. `SharedPlan` takes the plan out of the address at once
  and puts it in the history state of the page, so that a reload or Back brings it again, until another plan stands in the box or this one is kept.
  A kept plan, or a page already in use, stays until the runner presses "Open the shared plan", and what was kept is
  replaced only by "Keep this plan in this browser".
- An answer belongs to its week. When the runner chooses an earlier week, the answers that are ahead by that are put aside (`moveWeek`) and
  come back with their weeks: only in this page, on the same day and while the lines up to there are the same. "I have finished week 3" drops them, so
  week 3 is asked about anew. The longest run of the past 30 days and the one from before the plan are two questions, and neither fills in the other.
- `PlanRest` says each new answer in its own live region. An answer that is already there when that part comes back onto the page (after a
  question about the plan, or once a stop is over), or that only lost a line, is said by the page's `Announce`, which is on the page with a stop and without.
  While the answer is below the window a button at its foot says so; nothing scrolls by itself.
- "Well again, after being ill or hurt": only the easy restart of the week of coming back, with no distance, no long run and no hard session. One line says that the weeks after
  it open when that week is reported: nothing of them is shown, copied or put in a file (`state: 'easy'`). How to begin stands with the headline, above every distance, also after two weeks off.
- After a week with no run the week that follows goes up one step at most (`checkPlan`), as Today holds its limit. Its hard sessions, by the words
  of the plan, are left for later. A session with no distance is in the list as not checked.
- A week with no run in a plan that names no days, or after a week with a typed distance, is 8 to 20 days. Then the day of the last run is asked for (`openGap`, `lastRun`), and "two weeks"
  is said only when that day proves it. Not sure means no distance. Under two weeks the answer names the day up to which it holds.
- A signed-in runner whom Today tells not to run gets that answer here too, and no distance (`OwnToday`, also on `/my-runs`, and
  the card of a kept plan goes by the same `restOf`). So does a runner who should wait until the pain has gone (`wait`). Until Today has
  answered for that runner, or when it cannot, the page shows no distance and says so.
- While a little pain holds the limit of Today down (`painKm`, `painOf`), Plan check, the card of a kept plan and `/my-runs` say so in one line above their answer, with Today's own
  words and a link to it (`PainLine`). Under way, no run of the week that comes next goes past that limit, hard sessions are left for later and the weeks after it wait, also in the copied text; there
  is no changed plan and no file. A plan not begun is still checked as it is written, without its changed text or a file. `/my-runs` shows its own limit only when that is the shorter one.
- The plan can be kept from the first check on. Without that it stays in memory while the site is open (`keepOpen`), and is gone with a reload.
- "Use these changes in my plan" puts the changed distances in the box, so "As in the plan" next week means the changed run.
- "As in the plan" counts the plan's distance only where our own answer for that week was the plan. `told` (`toldBy`, `saidOf` in `planrest.js`) holds the longest run
  we gave for each week ahead, and none where we gave no distance: ill, hurt, after a break, a last day nobody knows, a runner who is stopped, or the week after an empty one, also one that is empty in the plan. Then
  the next question is "What was your longest run in week 6?", and where we gave a shorter run (`choice`) both distances stand there by name: ours (`done`) and the plan's (`plan`). The plan's counts when the runner names it: it is what they ran. A week of which we said
  nothing can be as planned: the question names the distance. An answer given a week late for the same week can only make it shorter. In the browser a week ahead without a distance has no entry,
  like one that was never answered, so the record does not say how the runner felt. A plan kept by an older version has no `told`, and is asked for the distance.
  The answer says which run is the longest one that counts. `tests/web/plan-said.test.js` checks for 600 invented histories that it is never longer than what the runner said or accepted by its number.
- A plan kept before it began has its longest run and the age of it already. Once the plan is under way `carried` (`keptplan.js`) takes them for the run from before the plan, and
  the box says from which day they are. The age is asked for again when the plan began too late for it, and a run over 30 days old by then is not taken.
- Two weeks with no run that are still ahead in the plan are a break too: `checkPlan` with `from` compares nothing after them with a run from before them.
- "Two weeks with no run" is said only where it is certain (`isSureBreak`). Of a week with one typed distance nobody knows the day, so a break that is only possible counts like one and is called possible.
- After midnight the page and the card take the new day within a minute, and ask again how the runner is (`useNewDay`).

The card of a kept plan at the top of the front page (`src/components/KeptPlan.jsx`, words and weeks in `src/lib/keptplan.js`):

- It asks how each week that passed went, one after the other, then how the runner is now, and gives one answer about the week that comes next. It reads
  and writes the record of `plankeep.js` and has no sums of its own: `buildCheck`, `planNow` and `buildRest` answer, as on Plan check.
  `tests/web/kept-plan.test.js` draws Plan check for 400 invented plans after the card's taps and compares the two.
- The week comes from the day the plan started (`weekNow`). The day is asked for when the
  plan is kept (`StartDay.jsx`), and on the card for as long as nobody has said it. It is one value, `started` (with `held` for a day out of the plan), wherever it is
  typed: when keeping, on the card, for the run files or for the calendar. It may be a day to come. Plan check opens a kept plan on that week too (`openedAt`),
  and follows the calendar until the runner chooses a week. When run files have runs in weeks that are said to be ahead, it gives no answer until one of the two is changed
  (`filesNotice`). With no day, and a week that the runner once called next, it is counted from `since`, the day on which the runner last said
  which week comes next, which `keep` writes. That is a guess. The card has a button "Week 5 is not over yet" then, and when only one week has gone by; it holds for that day (`still`). Opening the card changes nothing that is kept.
- The answer shows this week: its runs, the longest run we count, and how to begin after a week off. What is about later weeks, and how the guide is made, is in a drawer under it. While a plan is kept, the
  made-up distance in the front page's own box is left out (`hasOwnPlan` in `Landing.jsx`): it would read as the runner's.
- Ill, hurt, or back after a break: no distance, also not the planned one. A signed-in runner who is stopped gets no card, and one whom Today tells
  not to run gets that answer. Nothing is shown before the account is known.
- After the last week only that week is asked about. "Check your next plan" opens an empty Plan check and deletes nothing: the finished plan goes when the next one is kept (`isForNext`). It hands over the longest run of the past 30 days where the
  answers and the days prove it (`longestKnown`, `openNext`).
- Before the plan begins, and in its first week, the card says what the first check says (`firstLines`): a run past the guide with the distance that fits, and no distance
  where there is nothing to compare with.
- "I have finished week N" and "Use these changes in my plan" name what they did and offer "Undo", until the next such press or until the card is left.
  A new start day takes the plan back to the week of that day when it was further on.
- While the card gives no distance because the runner is ill, hurt or back after a break, the made-up runner and the worked plan under it are left out (`onQuiet`).
- Two tabs: whoever writes first compares what is kept now with what they read (`revision`). When it is not the same they write nothing and take over what is there
  (`useOtherTabs`: the `storage` event, and a look when the tab is shown again), and say so in a line. Plan check writes only after something the runner did, never because it
  was opened or a day went by. A plan that was typed and not kept stays in its tab.
- The HTML of the front page cannot know of a kept plan. `assets/room-*.js`, made by the build from `src/lib/keptroom.js`, stands in its head and runs before the first
  paint: it reads the record and keeps as much room as the card needs in that state of the plan (before, first week, a week to answer, over). It is a file because the
  site allows no script inside a page. `span` in the record is the first and last week. `KeptPlace` holds the room until the card is there. The heights are in
  `landing.css`: when the card grows, measure again (`tests/e2e/kept-plan.e2e.js`). `makeRoom` (`keptkey.js`) does the same later, if that file did not arrive.
- A question that hangs on a typed number comes or goes once nothing was typed for a moment, and the field keeps its place (`useSettled`).
- A visitor without a plan gets none of the card's script.
- "“m” in a plan" may be miles, minutes or metres: the page asks (`needsM`). With lines that could not be read, no headline says that
  the whole plan is inside the guide.

### Your own runs (`/my-runs`, public, no account)

A runner chooses the files their watch or app exported and gets the engine's answers in the browser. There is no second rule anywhere in it.

- `src/lib/runfiles.js` with `{ whole: true }` also gives `facts` for each run: what `shared/import/run.js` makes of the same bytes for a linked watch.
  `tests/web/my-runs.test.js` puts the same files through the server's import, store and routes and compares Today, Records and Race.
- `shared/runs-window.js` says which runs Today and Race look at. `server/lib/runner.js` and `src/lib/myruns.js` both use it.
- A GPX file or a table gives a distance and no time over a distance: neither says when the watch was paused. With no other files the
  page leaves out records and the race range and says why. Weather is not asked for, since that would send places, and the page says so.
- "How are you now?" comes before any distance or time. "Still ill, or something hurts" takes all of them away. The answer is not stored.
  "Ill", here or on the card of the front page, stays in the page's memory for that day (`sayUnwell`): that card stays without a distance, and Plan check opens with the notice alone until the runner says something else. A signed-in sample runner who is stopped, or told not to run on Today, gets the notice alone, as on Plan check.
- `stride-runs` in `localStorage` holds what [DATA.md](DATA.md) says, only after the tick. Kept runs have no heart rate and no climb, so with one of them
  in the last 90 days the race range waits for the files.
- `src/lib/counted.js` says which recordings count, here and for files opened in Plan check. Only those, and the races the runner named, are handed over.
- No sentence says that the runner has no runs in the last 30 days: the page says what it found in the files, and that it may be incomplete when one was not read.
- Tabs share `stride-runs`: each reads it before it writes and listens for `storage`, so no run is lost and "Remove" in one is not undone by another.
- `src/lib/handover.js` carries the runs to Plan check in the page's memory. They stand there until they are removed on either page.
  Sent just now, their longest run comes before one typed earlier; what is typed after that stays.
  Where the plan has dates, the day of that run answers "How long before the plan was that run?" (`whenBefore`). Without dates the page asks, and names the day.

## Store (`server/store/index.js` -> `getStore()`)

`STORE=memory` (dev and test default) or `STORE=neon` (production, with `DATABASE_URL`). `STORE=supabase` still works. The dev server must never pick
a database just because its keys are in `.env`. Both databases are Postgres with the same tables and share one store
(`server/store/supabase.js`). On Neon `server/store/postgres.js` carries its questions straight to Postgres: it offers the calls the
store makes on the Supabase client, sends values only beside the SQL, and tries a connection that has been quiet before using it,
because Neon sleeps after five minutes. Memory and the database pass the same contract test (in `npm test` against a fake client).
`npm run test:postgres` runs that contract, the API suites and the browser suite on a real Postgres through the database driver
(`tests/support/postgres/README.md`). The memory store refuses what Postgres refuses (`server/store/checks.js`): a value that is not
valid text, a number that does not fit its column, an id or a time that is not one. So a test on the memory store fails where the
database would.
`STORE=sample` is the site before it has a database, see below.

```
createUser({ displayName, isDemo }) getUser(id) deleteUser(id)                             // delete cascades to everything
nameUser(id, displayName)                                                                  // after consent, not in createUser
mergeProfile(id, patch, defaults)                                                          // atomic: patch wins, then stored, then defaults
endSessions(id, iso)                                                                       // sessions that began before this are refused
upsertConnection({ userId, provider, providerUserId, tokens, meta }) listConnections(userId, { includeUnlinked }) getConnection(userId, id)
findConnection(provider, providerUserId) updateConnection(id, patch, { linkId }) deleteConnection(userId, id)
listActiveConnections({ limit, dueAt, offset })                                                  // the nightly line, see Sync. No tokens
unlinkConnection(userId, id)                                                               // leaves only the account id, status 'unlinked'
claimSync(connectionId, nowIso, minIntervalSec) -> boolean                                  // atomic
upsertRuns(userId, runs) -> { added, updated } getRun(userId, id) updateRun(userId, id, patch) deleteRuns(userId, ids) deleteRunsByProvider(userId, provider)
listRuns(userId, { sinceIso, beforeIso, limit, outline })                                  // newest first. outline: only what the records need
listRaceRuns(userId)                                                                       // marked races, and any copy that started within 6 minutes
addCheckIn(row, { max }) -> the check-in                                                   // the newest one, not cleared, with the same answers, within a minute: that one again. Fails with `full` at max
listCheckIns(userId, { sinceIso, beforeIso, runIds }) deleteCheckIn(userId, id)
clearCheckIn(userId, id, atIso) -> the check-in or null                                    // sets clearedAt once, and only on a 'chest' check-in
savePrediction(row, { slack }) -> boolean                                                  // saved only when it differs from the last one for that distance
listPredictions(userId) listRangesBefore(userId, [{ startAt, distanceM }])                 // the second: the last range before each race, and nothing else
addConsent({ userId, kind, granted, version, at }) listConsents(userId)                    // append-only
upsertSleep(userId, provider, nights) -> ids listSleep(userId, { sinceIso })               // night: { id, provider, date, minutes }
deleteSleep(userId, ids) deleteSleepByProvider(userId, provider)
countHit(key, windowSec, by = 1) -> number so far deleteLimitsBefore(iso)                  // atomic, see Limits
getHits(keys, nowIso) -> sum of the windows still open                                     // files a brand handed out, see Sync
setWait(key, untilIso) getWait(key) -> iso or null                                         // a brand asked us to wait, see Sync
addNotice({ userId, title, body, at }) markNoticeRead(userId, noticeId, iso)               // no userId: for everybody
listNotices(userId) -> [{ id, title, body, at, isPersonal, readAt }]
markVisit(userId, day)                                                                     // one row per user per day
getProviderClient(key) saveProviderClient(key, value)                                      // COROS client registration
accuracySummary() -> { races, inside, runners }                                            // latest 3 races of each runner, no sample runners. One SQL function
```
`tokens` is always an encrypted string. The store never sees plain tokens. User = `{ id, displayName, isDemo, profile, sessionsValidFrom, createdAt }`.

Connection `status` is `active`, `reconnect` or `unlinked`. An unlinked record is only found by `findConnection` and by
`listConnections` with `includeUnlinked`; it is never synced, and only `upsertConnection` (linking again) brings it back.
`linkId` changes at every link and unlink. A sync passes the one it started with, so it cannot write old tokens over a new link.
Two imports of one run never undo each other: every write gives the run a new `rev`, and an import writes only while `rev` is the one
it read, or else merges again with what is there now. After six tries it fails with `busy`, so nothing is lost in silence.
`coarseIds` are the runs this link already fetched that came without full detail.

The SQL functions (`sc_count_hit`, `sc_merge_profile`, `sc_add_check_in`, `sc_save_prediction`, `sc_ranges_before`, `sc_race_runs`,
`sc_accuracy`, `sc_fastest_sec`) all have a fixed empty `search_path` and can be run by `service_role` only. `sc_accuracy` repeats the rules
of `scorePredictions` in SQL. The tests in this folder run a JavaScript stand-in for each, so after changing one, run the store contract
against a real Postgres too: the functions were last checked that way, and `sc_accuracy` against the engine on 660 invented sets of runners,
on 31 December 2026. A second check that day, on Postgres 15, found what the stand-ins could not: four requests saving the same range at
the same moment added four rows. `sc_save_prediction` now lets one runner's ranges in one at a time, as `sc_add_check_in` does (4 at
once give 1 row, 6 different check-ins racing for 3 places give 3). The Race page and the public figure go by the same range in every
store: the last one before the race that has a fast and a slow end, and the lower id of two saved at the same moment.

The setup script (`sql/001_stride_circle.sql`) is run by hand, on a new database or on one made from an earlier copy of it, and changes
everything or nothing (`begin` to `commit`). A table that is there is left as it is, so **a new column never goes into a table's list**:
it is added below the table with `add column if not exists`, which serves both. What an earlier copy made and this one no longer has is
dropped by name. The version before this rule failed on every older database at the first index that named a new column, and left the
one-range-a-day key on `sc_predictions` in place. `tests/server/schema.test.js` holds the rule. The script was run on databases made from
both earlier copies and gave the same columns, keys, indexes, functions and rights as a new one, 216 lines compared. Adding the
`fast_splits` column rewrites `sc_runs` under a lock: seconds for thousands of runs, so run it in a quiet hour once there are many.

**Changing a function the running server calls takes two releases.** The script and the server are not put live in the same moment.
Run first, a script that drops or reshapes a function leaves the server that is still live calling something that is gone; deployed
first, the new server calls something that is not there yet. `sc_count_hit` went from two arguments to three in one step, which is
safe only while no database has runners. From the first real runner on: add the new form under a new name or with a new argument
list and keep the old one, run the script, deploy the server, and drop the old form in the script of the release after. Both forms can
live side by side: the API picks a function by the names of the arguments it is sent.

### What a page reads

No page reads a runner's whole history except the records and the download. `server/lib/runner.js` has one loader for each need.

| Page | Reads | Why that is enough |
| --- | --- | --- |
| Today, Plan, Race, pain on Check in, saving ranges after a sync | Runs and check-ins of the last 150 days (`loadRunner`) | The distance limit looks back 30 days, the race range 90, and the last run is compared with the 120 days before it and may itself be four weeks old |
| the same, for somebody back from a break | Also the 30 runs before those, when fewer than 30 of the loaded ones are older than 3 weeks | A break is judged by the last 12 starts and 10 distances before it. This is also the cheap check that older runs exist |
| the same, with no check-in without pain in those months that is older than 22 days and not from their first 24 hours | Also every check-in before them | Sore pain, and pain that stopped a run, last until a check-in without pain, however long ago it was. Such a runner has few check-ins |
| the same, with pain that goes on | Also check-ins further back while a spell of pain reaches the oldest one read, and the runs of the 38 days before it began | `painPattern` names the runs from the week before the pain first appeared, however long ago |
| One run | That run, the 123 days before it, the check-ins made on it (`loadRun`) | `explainRun` compares it with the 120 days before |
| Last run on Today, when it is more than 27 days old | As for one run | The 150 days would not hold all it is compared with |
| Runs | One page: the newest runs up to the limit, or as many behind the mark the page before ended at, and the copies of the last one (`loadLatestRuns`) | See "Pages of the Runs list" |
| Records | Every run in outline: no name, weather, heart rate or position, and of the kilometre times only those under 2:05 (`loadOutline`) | A record can be from any year. The kilometre times only decide whether a recording was a bike ride |
| Race history | The marked races with their copies (`sc_race_runs`), and the last range before each (`sc_ranges_before`) | |
| Check in, the list | Every check-in, 2,000 at most | It is the one place to delete them from |
| Download | Everything, 400 runs at a time, sent in pieces | Any size works: one answer may not be over 4.5 MB on Vercel |

### Pages of the Runs list

`GET /api/runs` answers `{ runs, next }`. `next` is a cursor, `<start in milliseconds>_<run id>`: a mark in the order of the list,
latest start first, lower id first where two runs began in the same millisecond. Sent back as `?cursor=`, it gives the runs that stand
behind that mark now. So a run that arrives between two pages moves nothing, two runs with one start are neither repeated nor lost, and
a mark still works after its run was deleted. `next` is null at the end of the list. Rarely it is a cursor although nothing follows (a
page that used up exactly what was read): the next page is then empty, with `next` null.

A run that two watches recorded is placed by the copy that stands last in the list, whichever copy is the one kept, and the mark is
such a copy. A run made of several carries `copyIds`, the ids of the others. This is what keeps the list right when a second watch's
copy arrives between two pages: if that copy stands behind the mark the run is sent again, now with the copy in it, and a run nobody
has seen is never left out because its better copy began before the mark. The website joins the pages by those ids (`listOf` in
`src/lib/runs.js`): a later row replaces the row of the same run or of one of its copies, and the list is put in order again, so a
run that belongs above the end of an earlier page goes there. A copy that arrives wholly in front of the mark changes nothing until
the list is read again.

The stores have no rule of their own for this, so memory, sample and the database cannot differ: `loadLatestRuns` asks them what it always
asked, newest first from a time on (`beforeIso`, `limit`), on the index `(user_id, start_at desc)`. A copy can have started up to six
minutes either side of the mark, so a later page reads from six minutes above it and merges before it cuts. The first page costs what
it did before: two reads, one for a short history. Four or more recordings of about one length that follow each other within minutes
can still be told apart differently on two pages.
`shared/runs-page.js` holds the order and the cursor for the server and the dev mock alike. The website reads 50 at a time
(`useRuns`, an infinite query) and counts "N or more" runs in the past 30 days only while older pages are unread and every run read so
far is inside the 30 days (`pastMonth`). When a next page does not arrive the page says so under the list and tries that page again
(`listTrouble`); "may be out of date" is only for a list that could not be read again.

`tests/server/window.test.js` asks every page for 15 invented runners on 4 days each and compares the answers with what the whole history
gives. One thing differs on purpose: which recordings count as a walk, a ride or a watch left on is judged by the runner's usual pace
and longest run in what was loaded, not over all their years.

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
| `accuracy` | address | 60 in 10 min | Refuses. The figure is added up at most once in ten minutes per server instance (`sc_accuracy`, one statement), and the answer may be cached for an hour. |
| `consent` | runner | 20 times agreeing to storage again, a day | Refuses. |
| `write` | runner | 60 saves in 10 min | Allows. A runner's own words should not be lost because a count failed. Logging out and deleting are never limited. |
| `sync` | runner | 10 in 10 min | Allows. `claimSync` already keeps syncs of one link apart. |
| `read` | runner | 600 pages or answers in 10 min | Allows. One a second for ten minutes: every page opened once a minute with each read tried three times is 210. A read must not cost a database write, so the count goes to the database 20 at a time, and each server instance can let up to 19 more through before it knows what the others counted. |
| `export` | runner | 10 downloads an hour | Allows. The largest answer there is: every run, read a page at a time. Each one also counts as a read. |

A runner can hold 2,000 check-ins. After that `POST /api/checkins` answers 409 `check_ins_full`. The same answers sent again within a
minute, by a double tap or a retry, are answered with the check-in already saved, but only when that one is the newest and nobody has
cleared it. A yes to chest pain after a doctor cleared the first, or sore after "none", is a new report however soon it comes. Both rules are one function in the database
(`sc_add_check_in`), which lets one runner's check-ins in one at a time.
The database gets 8 seconds for each answer, and a read that ran out of time is not tried again.

### STORE=sample

For putting the site online before a database exists. It needs only `SESSION_SECRET` and `APP_BASE_URL`, is allowed in production, and
counts as `DEMO_MODE=true`. `/api/me` says `sampleOnly: true`.

- Only invented runners exist, in this process. No brand is ready, no brand module can be reached, and the store itself refuses real
  runners, brand links and imported runs. Linking answers `/connect?error=not_ready`. Sync, the webhook and the nightly job do nothing.
- A request can reach a server instance that never saw the runner. Their session cookie is marked `sample`. From it that instance builds
  the same runner again, with the same user id and the same run ids: ids are a hash of the user id and the run's own number.
- What a visitor adds stays on the instance that got it, and may be gone on the next request. That is never an error.
  The one exception is a check-in: it travels in the signed cookie, so no instance gives a distance to somebody who has just said
  that it hurts, and every instance gives the stop after a yes to chest pain, trouble breathing or feeling faint. `said` holds the
  newest 8 check-ins about anything else, with area and side. `stop` holds one short row per yes (its time, its run, its pain and effort,
  and when it was cleared) and `gone` those removed after clearing; each request puts the instance's copy in line with the
  cookie before it answers. The note of a check-in does not travel.
- `POST /api/demo { utcOffsetMin }` builds the runner around the visitor's day, not the server's: just after midnight in India it is
  still yesterday in UTC, and the plan would start a day early. The offset is checked like the one on a profile, ignored when it is not
  valid, and carried in the signed cookie so that every instance builds the same runner.
- A sample session lasts one day and is not renewed, so its dates never look old. An instance holds at most 100 runners and lets go of
  the one unseen for longest, who is built again on return.
- Moving to `STORE=neon` needs nothing else: sample cookies match no one there and count as signed out.

## Sync

- The first sync asks for 90 days. Later ones look back 14 days before the last complete sync, because a watch that was offline uploads late.
- Only runs with detail `samples` count as known. Others are asked for again for 3 days, and once after each new link.
- When two brands have a figure for one night, the longest counts. A watch taken off halfway reports too little.
- `fetchRuns` gets the runner's `utcOffsetMin` as a fallback, for files that do not say which time zone they are in.
- A call has 300 seconds (`maxDuration` in `vercel.json`, the most on Vercel's free plan, and only with `"fluid": true`). What a runner
  waits for still fits in 60: the budgets are in `server/app.js`. Only the nightly job uses more: its syncs end after 240 seconds
  (`nightMs`), their last saves get 40 more (`nightSaveMs`), and then it answers whatever the database does. The clock starts with the call,
  so the clean-up before the syncs is inside it. A link still being saved then counts as failed and keeps its place, so its runs come the
  next time. `tests/server/http.test.js` holds these numbers together, and the 290 seconds our own server waits for the job.
- The nightly job (`NIGHT` in `server/lib/sync.js`) runs 40 syncs side by side, each for at most 30 seconds, reads 3,000 links at a time, and
  starts none in the last 30 of its 240 seconds. At 3 seconds a runner that is about 2,800 a night, at 10 seconds 880, at 25 seconds 360,
  when there are two brands or more.
- One brand gets at most 20 of the 40 lanes while another has links waiting (`brandShare`): half is the smallest share with which two brands
  still fill every lane. It never gets more than 30 (`brandLanes`), because no brand says how many requests at once are fine. When runners of
  one brand only are left, a night therefore reaches a quarter fewer: 2,130, 660 and 270. With 900 COROS links in front of 100 of Polar, at 25
  seconds each, all 100 of Polar are reached and not 39. These figures come from the nightly tests' simulated clock.
- The line is ordered by when a link was last brought fully up to date (`caught_up_at`, never first). Only a sync that finished moves a link
  to the back. One that failed or was cut short keeps its place, so nobody loses a round to a bad night. No run is lost by waiting, because
  a sync looks back to 14 days before the last complete one.
- A link that failed is left alone by the nightly job for 5 hours, then 10, 20, 40 and from then on 70 (`sync_retry_at`), so the first
  failures are tried again the next night and a link that never works costs a turn every third night. Within each brand, failed links get
  every fifth turn.
  After 8 failures in a row with nothing working between them, a brand is left alone for the rest of that night, so a brand that is down
  costs 30 seconds and not the night. A sync that works sets all of this back.
- Links the job could not move stay at the front of the line: a brand that is down or asked for a pause, a sync cut short. When they fill
  a whole read, the job reads on behind them (`offset`), up to ten reads while there is time. Before, 3,000 such links in front meant the
  runners of every other brand were not reached for as long as that lasted. Nobody is tried twice in one night.
- Vercel may miss a night or start the job twice. A missed night costs nothing but the day: the line keeps its order. A second start
  while the first is at work does nothing and answers `alreadyRunning: true`: the job begins with a claim in `sc_limits` that only one can
  have, on any instance. It gives the claim back at the end, within the 40 seconds for the last saves. A job that was ended from outside
  cannot, so the claim runs out by itself 300 seconds after it was made (`claimNight` in `server/lib/waits.js`).
- File data from brands is held to 64 MB at once over every sync in a server instance (`FILE_MEMORY_BYTES` in `server/providers/http.js`),
  counted as it arrives and until the file has been read. One file is at most 15 MB, one COROS reply with a file inside at most 40 MB, and
  40 lanes of those would be 1.6 GB before anything is read. Sized for a function with 1 GB: the files that wait are at most 64 MB;
  one reply at a time is turned into text and then into a file, about three times its size, so 120 MB at most; and one file at a time
  is read, because reading does not wait for anything. Reading is the largest part. Measured: a 2 MB file with 100,000 points took
  95 MB, so the most points we accept, 400,000, take about 360 MB. Together about 550 MB. An ordinary file is a few hundred kB, so 40
  lanes hold about 12 MB and never meet the limit. A file that would go over is refused as `temporary`: the run is asked for again at
  the next sync. Replies that are not files have their own limits: 5 MB from a
  brand, 2 MB from the weather service.
- A run that starts more than a day after now is not stored, from a sync or a push (`cleanRun`). One stored earlier is never the last
  run, in no window and no record: the engine leaves out what starts after now.
- After a sync that failed, the runner may try again after 5 minutes instead of the brand's full pause (`sync_free_at`). Not when the brand
  asked us to slow down: then its own pause stands. And not when the brand had answered and the failure was in our own saving: that poll
  was served. Linking again clears these waits, so the runs missed meanwhile come in at once.
- COROS allows one poll of an account an hour, whatever became of it (`strictInterval` in `providers/coros.js`). So for COROS the hour also
  holds after a failure, after linking again, and after unlinking or deleting the account and coming back: it is kept per watch account under
  a keyed hash in `sc_limits`, not on the link. **A runner who unlinks, deletes the runs and links again within the hour sees no runs until
  the hour is over.** The page says so, with the time (`wait`, below). The 5 minutes and the clean slate stay when none of our requests got as far as a tool of COROS: sign-in failed, there was
  no connection, or an HTTP error came back. When we cannot tell, as after a timeout, the hour stands.
- COROS hands out 50 files for one person in 24 hours. A sync books up to 40 of them before it asks for the first, under a keyed hash
  per watch account and hour, and gives back what it did not use. It books first and then looks at the sum of the last 25 hours, so two
  syncs at one moment cannot both take the same files. A sync that is cut off, or a server that dies, leaves too many on the books and never
  too few. A request that is repeated after a failure counts again. A sync that stops there says
  so (`moreToCome`, and a message), and `/api/me` says `moreToCome` on the link until a sync has finished. When the day's files are used
  up, the sync also works out from the booked hours when the next can be had, and keeps that time for the pages (`wait`).
- Race ranges are saved after every sync, after the runner changes an answer or a race time, and when the Race page shows one. Only when
  the range differs from the last one saved for that distance. A range nobody is looking at grows about a second a day as its run gets
  older: that alone is not saved until it adds up to 0.5% of the middle time. What the Race page shows is saved exactly, so "we said" is
  always a range the runner could have seen. Over two invented years that is 0.6 rows a night for a runner who never opens the page and
  2.4 for one who opens it every day, where it was 4.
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
| `HOSTED_BY` | The company that runs the site, such as `Google Cloud`. The privacy page, the consent text and the download name it (`shared/host.js`). Read while the pages are built and again by the server. On Vercel it may stay empty. Anywhere else a site with real runners does not start without it, and a sample site says "Our hosting company" |
| `GARMIN_WEBHOOK_SECRET` | One secret, or two split by a comma while changing it |
| `API_BASE_URL` | Only when the API has an address of its own (`server/neon.js`): that https address. Brands send runners back to it. Empty: `APP_BASE_URL` |
| `VITE_API_ORIGIN` | The same address, read while the pages are built: where they ask the API. Empty: the address of the pages |
| `CRON_SECRET` | Without it the nightly job is refused, and the server says so in the log when it starts |

## HTTP API

JSON. Errors: `{ error: { code, message } }`, message safe to show. Writes need a same-origin `Origin` header. Session cookie `__Host-sc_session`:
HttpOnly, SameSite=Lax, Secure. That name keeps other sites under the same domain from planting one. Outside production it is `sc_session`, without
Secure, and production never reads that name. The cookie of an attempt to link, `__Host-sc_oauth`, follows the same rule.
The session lasts 30 days from the last visit and at most 180 days from signing in.

| Route | Returns |
| --- | --- |
| `GET /api/me` | `{ user: { id, displayName, isDemo, supportCode, profile } or null, connections: [{ id, provider, status, lastSyncAt, needsReconnect, moreToCome, wait }], consents: { storage, adult }, needsConsent, notices, inviteOnly, invited, onboarded, demoAvailable, sampleOnly }`. See below. |
| `GET /api/providers` | `{ providers: [{ id, name, status, note, sendsHistory }] }`, status `ready`, `needs_setup`, `awaiting_approval`, `later` |
| `GET /api/connect/:provider/start?adult=1&storage=1&utcOffsetMin=` | 302 to the brand. Must be opened from one of our pages (`Sec-Fetch-Site`, or `Referer` in older browsers), otherwise it goes to `/connect`. Refusals go to `/connect?error=` `consent`, `too_many`, `not_ready`, `state` or `temporary`; the callback adds `denied`, `already_linked` and `invite`. `utcOffsetMin` is optional (whole number, -720 to 840), ignored when invalid, and saved on the profile before the first sync. |
| `GET /api/connect/:provider/callback` | 302 to `/welcome` (new) or `/today`; errors go to `/connect?error=<code>` |
| `DELETE /api/connections/:id?runs=keep\|delete` | `{ ok, unconfirmed }`. Revokes at the brand first. The account id can stay behind, see Privacy. |
| `POST /api/invite` | body `{ code }` -> `{ ok: true }` and a cookie for one hour. 400 `bad_invite`, 429 `too_many`. |
| `POST /api/notices/:id/read` | `{ ok: true }`. The runner has read that notice. 404 when it is not one of theirs. |
| `POST /api/demo` | body `{ utcOffsetMin }`, optional: the browser's minutes east of UTC. Creates a sample runner whose days are the visitor's. 404 unless `DEMO_MODE=true` (dev default) or `STORE=sample`. |
| `POST /api/logout` | `{ ok, everywhere }`. Signs out every device and every copy of the cookie. `everywhere` is false when only this browser could be signed out (`STORE=sample`, or a database fault). |
| `PUT /api/profile` | body: any Profile fields -> `{ profile }` |
| `PUT /api/consents` | body `{ storage: true }` -> `{ consents, needsConsent }`. Anything else, `storage: false` included, is a 400: stopping means unlinking or deleting. |
| `POST /api/sync` | `{ results: [{ provider, status, added, message, moreToCome, wait }] }`, status `ok`, `too_soon`, `reconnect`, `error`, `push_only`, `needs_consent`. `moreToCome` is true on an `ok` that was cut short, by time or by the brand's files of the day. `wait` as on a link in `/api/me`, on a result that did not bring everything. The message of an `error` says whether the brand or our side failed: ours is our database at any moment, or anything after the brand had answered. The log then says `sync <brand>, on our side` |
| `GET /api/today?plannedKm=` | `{ safe, weekly, pain, lastRun: { run, explanation, checkedIn } or null, sync: { lastSyncAt } }` |
| `GET /api/runs?limit=&cursor=` | `{ runs, next }`, newest first. `limit` is 1 to 500, 50 when left out. `next` is the cursor of the following page, null at the end. 400 for a cursor we did not hand out |
| `GET /api/runs/:id` | `{ run, explanation, checkIn }` |
| `PUT /api/runs/:id` | body `{ isRace, raceDistanceM, officialTimeSec }` -> `{ run }` |
| `GET /api/records` | `{ records }` |
| `GET /api/race?distanceM=` | `{ race, history: scorePredictions result }` |
| `POST /api/checkins` / `GET` / `DELETE /api/checkins/:id` | `{ checkIn, pain }` / `{ checkIns, pain }` / `{ ok }`. The body may be `{ unwell: true }`, the yes to chest pain, trouble breathing or feeling faint. `DELETE` of such a check-in that is not cleared is 409 `needs_doctor` |
| `POST /api/checkins/:id/clear` | body `{ doctor: true }` -> `{ checkIn, pain }`. The runner says a doctor has cleared them. The check-in stays, with `clearedAt`. 400 without `doctor: true`, 404 for any other check-in |
| `GET /api/plan` | `{ plan }` |
| `GET /api/export` | JSON download of everything held on the runner, without tokens. Sent in pieces, `runs` last, each with `localDay`, its day on the runner's clock. If it breaks off half way the connection is cut, so the browser reports a failed download |
| `DELETE /api/me` | body `{ confirm: 'DELETE' }` -> `{ ok, unconfirmed }`. Revokes, then deletes everything. |
| `GET /api/accuracy` | public `{ races, inside, ready }`; `ready` is false and counts are null under 20 races or under 10 different runners. Each runner counts with their latest 3 races. Takes no query: anything after `?` is sent on to the plain address (302, not cached, not counted, nothing added up), so a decorated link still ends at the figure and nobody can fill the shared cache or get past it |
| `POST /api/webhooks/garmin/:secret` | 200 |
| `GET /api/cron/sync` | needs `Authorization: Bearer $CRON_SECRET`. `{ synced, failed, skipped, demosDeleted }`, and `alreadyRunning: true` when another start is still at work |
| `GET /api/status` | needs `Authorization: Bearer $CRON_SECRET`. For the owner: 200 `{ ok: true, problems: [] }`, or 503 with `problems` in plain words when the database does not answer, the nightly sync has not finished for 36 hours, or most links of a brand fail. Also `database`, `nightly.lastFinished`, `links` per brand, `brandsReady`, and `errors`: counts by fixed label since this instance started. Counts and brand names only |

### Invites, consent, notices and unlinking, for the website

- **Invites.** `inviteOnly` is true when `INVITE_CODES` is set. A new account then needs a code: `POST /api/invite { code }` before the brand
  button. `invited` says that this browser holds a valid one. People who already have an account need no code, so the page has to leave them a
  way past the field. Someone new who comes back from the brand without a code lands on `/connect?error=invite`, nothing is stored, and our
  access at the brand is given back. The code is never put in an address.
- **Consent.** `needsConsent` lists the kinds whose wording changed since the runner agreed: `[]` or `['storage']`.
  Until renewed, that kind is false in `consents`. Without `storage`, syncs answer `needs_consent` and pushed runs are dropped.
  Reading, checking in, exporting, unlinking and deleting keep working. Renew with `PUT /api/consents { storage: true }`.
  Linking a watch again renews `storage` too.
- **Notices.** `notices` is `[{ id, title, body, at }]`, unread ones only, newest first, plain text. Usually empty. Always empty for sample
  runners. "I have read this" is `POST /api/notices/:id/read`. [INCIDENTS.md](INCIDENTS.md) says how to send one.
- **Unlinking.** `unconfirmed` lists the brand ids that did not confirm that our access ended, such as `['coros']`, and is `[]` when all did.
  Tell the runner to remove Stride Circle in that brand's own app. Our side is done either way: the tokens are deleted.
- **Export.** `receivers` is `[{ company, received, since? }]`: every company that may have received something of this runner.
- **More to come.** After linking, `connections[].moreToCome` is true while the first sync has not reached the end, for example because
  COROS hands out 50 files a day. Say that more runs will arrive over the next nights.
- **Waiting for a brand.** `wait` is `{ reason, until, runs }` when a brand's own limit holds back the next sync, else null. `reason` is
  `hourly` (one poll an hour), `files` (the files of the day are used up), `asked` (the brand wants a pause) or `unfinished`: the time stands
  as well, but the last check began and did not get to its end, which may have been our fault, so no rule of the brand is given as the
  reason. `until` is when we may ask again. `runs` is what we hold: `none`, `some`, or `all` we know of. On a link in `/api/me` it is there only while runs may be missing:
  after linking again, after a sync that failed, or while `moreToCome`. The page says it with the time on the viewer's clock (`sayWait` in
  `src/lib/sync.js`), and an open page checks by itself 20 seconds after that time, at most once in five minutes (`useCheckAfterWait`).
- **Check-ins.** `GET /api/checkins` lists them all. `pain` there, and everywhere else, is worked out from the last 150 days and from
  the whole of any pain that is still going on.

## Brands

| Brand | How | Notes |
| --- | --- | --- |
| COROS | MCP over streamable HTTP at `https://mcp.coros.com/mcp`, OAuth discovery, client registration, PKCE S256 | Regional redirect. At least 1 hour between syncs. 50 FIT files a day. Text output is not stable: read FIT files. Only call an allow-list of read tools. A file whose start is more than a day from the start in COROS's list (a watch that lost its date) gets the listed start; closer than that, the file's stands. |
| Polar | AccessLink v3 | Must register the user. Only runs uploaded after linking, last 30 days. No refresh token. |
| Fitbit | Google Health API v4 | Pause and resume events. TCX export needs the location scope; work without it. |
| Garmin | OAuth2 PKCE, push webhooks | Off until approved. No past runs. |

Brands that send no history make the two sign-up questions essential.

## Privacy rules in code

- Consent to store runs and being 18 or over are recorded before linking.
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
- A visit is counted once a day (`/api/me` or `/api/today`), as a date only.
- Weather lookups send a position rounded to 0.1 degree and a date, nothing about the runner.
- Garmin sends pushes to an address that contains `GARMIN_WEBHOOK_SECRET`, and Vercel's request log shows addresses. We found nothing better in the
  documents we have, and Garmin's own are for approved developers only. Ask them whether pushes are signed or name the sender. Until then our
  own log only shows `/webhooks/garmin/:secret`, a push only counts for accounts already linked, and
  [INCIDENTS.md](INCIDENTS.md) says how to change the secret without losing a push.
  What somebody who has the secret can and cannot do: they need a runner's Garmin account id as well, which only Garmin and our
  database hold. With both they can add runs and nights to that account or overwrite a run whose Garmin id they know, at most 2,000 a
  push, none dated in the future, and never the race marks, check-ins or anything of another brand. They cannot read anything, and they
  cannot end a link: a push that says a runner left or took activities away is believed only when Garmin, asked with the runner's own
  access (`/user/id` and `/user/permissions`, both in Garmin's public OAuth2 PKCE guide), says the same (`confirmGone`). That also covers
  an old push Garmin sends again after the runner has linked again. While Garmin cannot be asked the link stays and the push is answered
  500, so Garmin sends it again. To close the rest, runs would have to be fetched with the runner's own access instead of taken from the
  push: Garmin's "ping" kind of notice, which names an address to fetch from. Its fields are in the documents for approved developers
  only, so this waits for approval ([BRANDS.md](BRANDS.md)).
- The first name from a brand is stored only after the consent is.
- Access that leads to no link is given back: a new account without an invite, or a watch that belongs to another account. One exception:
  when that other account has a working link at Polar, Fitbit or Garmin. Ending access there counts for the whole watch account, so it would
  break the working link. The new tokens are thrown away, unstored.
- Logs never contain tokens, codes, health values, names or full callback URLs.
- One request exports everything; one request deletes everything.

## Who may see a distance without an account

Plan check, the front page and `/my-runs` give distances to anybody, so they have to know that nobody here was told to stop. `useStopState` in
`src/lib/queries.js` says which of three it is:

- **Nobody has been signed in on this browser.** The page works at once, and goes on working when our server cannot be reached.
- **A runner is signed in.** The stop that came with the account, or the newer one, decides.
- **Nobody can say** (`unsure`): the browser has had a runner (the note of `src/lib/known.js`, see [DATA.md](DATA.md)) and `/api/me` has not
  answered, or the stop, or for a plan or the runner's own files Today's answer, is being asked for again. No distance, no time and no kept plan is shown, and the page says why (`Unsure.jsx`).

After a check-in is saved, removed or cleared, the other open tabs of the browser hear "ask again" (`src/lib/tabs.js`) and drop what they show until the
new answers are in. A tab that comes back into view asks again however new its answers are. A phone and a laptop do not hear each
other: there the four-minute timer and the look on return are all there is.

## The front page in the HTML

Every page is drawn in the browser by its scripts, from one empty page. The front page is the exception, where the site has only the
sample runner: a visitor reads it straight from the HTML, before any script has run.

- **The build** (`vite.config.js`, `drawnFront`) leaves `app.html`, the empty page, `front.html`,
  `plan-check.html` and `my-runs.html`. Built with `STORE=sample` in the
  environment, `front.html` holds the front page as HTML (`src/front.jsx` draws it with `react-dom/static`), a link to its stylesheet and
  to its scripts. Built with any other `STORE`, `front.html` is a copy of `app.html`: what the page says then depends on `/api/me`.
  `plan-check.html` is the empty page with a title, description, picture and address of its own (`PLAN_CHECK` in `src/lib/site.js`),
  because a chat or a search engine reads the HTML without running a script. `my-runs.html` is the same for `/my-runs` (`MY_RUNS`). The body is still drawn in the browser.
  There is no `index.html`, because Vercel would serve it at `/` without looking at the rewrites.
- **The worked plan** on the front page is an invented plan, read and checked by the real code (`src/lib/planexample.js`). The build works
  it out and puts only the finished words in the page (`planExample` in `vite.config.js`), because the reader of plans is larger than the
  page.
- **The host** gives `front.html` only at `/`, and only to a request without a `__Host-sc_session` cookie: `vercel.json` (`missing`), and
  `server/serve.js`, which also falls back to `app.html` when the page was built for another `STORE` than it runs with. Nobody without
  that cookie is signed in, so nobody who is signed in, or was told to stop running, is shown the made-up runner's distance.
  Both hosts give `plan-check.html` at `/plan-check` and `my-runs.html` at `/my-runs`, to everybody. Every other address, and everybody with the cookie at `/`, gets
  `app.html`.
- **The browser** (`src/main.jsx`) finds the page drawn and lets React take it over (`hydrateRoot`), starting from the answer the page was
  drawn with: nobody signed in, linking not open (`assumeStranger`). `/api/me` is still asked and wins; when it agrees, or cannot be
  reached, nothing on the page changes. What `tests/web/session.test.js` compares is that assumption and the server's real answer.
- React must draw exactly what the HTML holds, so what only the visitor's device knows waits for `useInBrowser()`: the calendar days in
  the example (`undated`, since the build cannot know the visitor's day), the note after a delete, and the buttons, which stay unseen in
  their place until a press can be answered. A number typed into a box before the scripts ran is kept (`KmField`).
- No inline script or style is needed: the content security policy is unchanged. `tests/web/front-page.test.js` reads the built HTML,
  and `tests/e2e/front-page.e2e.js` opens it on both hosts, with React as it is for development, which reports any difference.
- **For search engines**, a build that knows the address of the site (`builtOrigin`) also leaves `sitemap.xml` with the public pages, and
  a line in `robots.txt` that names it. Without an address there is neither, and no canonical link.
- After a deployment, check it once from outside: `curl -s https://<site>/ | grep -c '<h1'` says 1, and the same with
  `-H 'Cookie: __Host-sc_session=x'` says 0.

A runner's page still asks for its script only after `/api/me` has answered. Asking for both at once was tried and measured:
Today came about 80 ms later and Runs no sooner, so it was left out.

## Browsers

The oldest browsers the site is built and tested for. `vite.config.js` holds the same list (`OLDEST_BROWSERS`), and a test compares the two.

| Browser | Oldest | Build name | What sets the limit |
| --- | --- | --- | --- |
| Safari on iPhone, iPad and Mac | 16.4 (March 2023) | `safari16.4`, `ios16.4` | The built stylesheet writes its breakpoints as `(width>=45rem)`, and `Sec-Fetch-Site` guards the start of a link. iOS 16 is the last system for iPhone 8 and X |
| Chrome, also on Android, and Edge | 111 (March 2023) | `chrome111`, `edge111` | `color-mix()`, which every tint in a drawing comes from |
| Firefox, also on Android | 121 (December 2023) | `firefox121` | `:has()` |
| Samsung Internet | 22 | follows Chrome 111 | the same |

Older than that, the page still loads but is not promised to look right. What the oldest of these lack is either filled in or
allowed to fall back, and nothing else newer may be used without one of the two:

- `URL.canParse` (Safari 17, Chrome 120): filled in by `src/lib/older-browsers.js`, the first thing `main.jsx` loads.
- `text-wrap: balance` (Safari 17.5) and `pretty` (Safari 26, not in Firefox), `size-adjust` on a stand-in font (Safari 17), a CSS
  shadow on a part of a drawing (not in Safari): lines break a little differently or a shadow is missing. Nothing is hidden.
- `light-dark()` is not used: see `styles/tokens.css`. No CSS nesting, no `@starting-style`, no popover, no `<dialog>`.

Rules that come from phones:

- Every field is 16 px or larger (they are 19 and 22), or Safari zooms the page when it takes the focus.
- Numbers are typed into `type="text"` with `inputmode`, never `type="number"`: an iPhone set to German or French types a comma, and
  `parseKm` takes both.
- The page reaches under the edges of the screen (`viewport-fit=cover`), so the shell and the tab bar add `env(safe-area-inset-*)` on
  the left, right and bottom. Anything new that is fixed to an edge must do the same.
- Back and Forward can bring a page back from memory with its answers. `main.jsx` hears `pageshow` and `returnToPage` drops them.
- Cookies are set by the server only, `SameSite=Lax`, and the way back from a brand is a plain top-level GET, so Safari sends them.
  Nothing is kept in browser storage but a plan the runner asked Plan check to keep, the runs they asked `/my-runs` to keep and the
  note that a runner has been signed in (`known.js`), so private browsing loses only those and the session when the window closes.

On the home screen (`public/manifest.webmanifest`): the icon opens `/today`, which sends a visitor who is not signed in to `/connect`.
There is no service worker and nothing is stored for use without a connection. On an iPhone the icon has cookies of its own, apart
from Safari's, so a runner signs in once more there; a brand's page opens inside the same window and comes back to it.

`E2E_BROWSERS=firefox,webkit,mobile-safari,mobile-chrome npm run test:e2e` runs the browser tests in those too (`all` for every one).
Without it they run in Chromium only. `.github/workflows/browsers.yml` runs the others for pull requests to main.
