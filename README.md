# Stride Circle

[![checks](https://github.com/ayushman46/StrideCircle/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ayushman46/StrideCircle/actions/workflows/ci.yml)

**Stride Circle gives runners a plain second opinion on their training.** Paste a training plan
and see which runs jump too far, free and with no account. Once watches can be linked, it also says how far to run today, why a
run went the way it did, and what time you can honestly race.

**Try it:** [stridecircle.vercel.app](https://stridecircle.vercel.app)

[![Your plan says 14 km. Is that too far today? A lane shows the limit at 11.4 km and the plan past it.](public/social.png)](https://stridecircle.vercel.app)

> **Status: alpha.** The live site works with an invented sample runner, and **Plan check** works with your own training plan.
> Linking a real watch is not open yet.

## The problem

Running watches are rich in numbers and thin on answers. A runner can see training load, heart rate and pace, and still not know
whether Sunday's long run is a sensible step or a big jump.

That question matters. A [study of 5,205 runners](https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110) in the British Journal of
Sports Medicine (2025) followed them for 18 months, and 35% were injured. Overuse injuries were more common when a single run was
more than 10% longer than the longest run of the past 30 days. Changes from week to week showed no such link.

The study shows a link, not a cause. Stride Circle uses it as a guide and says so beside the answer.

## What it does

| Question | Answer |
| --- | --- |
| **Is today's run too far?** | A sensible limit, not a promise: the longest run of the past 30 days plus 10%, raised at most once in 7 days. Type in the distance your plan asks for and see how big a jump it is |
| **Why did that run go that way?** | Compares a run with your own similar runs and names the likely reasons, such as hills, heat, effort, stops or short sleep. If the data does not explain it, it says that |
| **What can I honestly race?** | A time range, not a single hopeful number. Each range is saved, so it can be compared with the real result later |

Around those three answers:

- **Plan check:** paste a training plan from any app, book or coach. It shows which runs jump too far and the smallest change that
  would fit. Already started, or missed some weeks? Say what you really ran, and the rest of your own plan is checked against that.
  Calendar files can put the runs in your calendar and remind you to come back each week.
  It needs no account, and the plan never leaves your browser. [Open Plan check](https://stridecircle.vercel.app/plan-check)
- **Your own runs:** choose the files your watch or running app exported and get how far today, your records and a race range. It
  needs no account, and your browser reads the files: nothing in them is sent.
- **Honest records:** your fastest time without stopping, beside the time your watch shows when it hides pauses.
- **Check-ins:** a quick note on pain and effort after a run. Pain makes every answer more careful, and pain that is
  sore or stopped a run gets no distance until you check in without pain. Chest pain, trouble breathing or
  feeling faint stops all running advice until you say a doctor has cleared you.
- **One thing to do this week,** and a simple plan for the next seven days.

## The aim

We want any runner, with any watch, to get a clear and honest answer before a run, after a run and before a race.

1. **Work with every watch brand.** The same answers, whichever watch you own.
2. **Work beside any plan.** Stride Circle checks the plan you already follow. It does not try to replace it.
3. **Show whether the advice was right.** A public page will compare our race ranges with real results. It opens once there are
   20 races from at least 10 runners.

**What it will not become:** a social feed, an AI chat, a readiness score or a medical service. It does not diagnose, and it does not
claim to prevent injuries.

## What we hold ourselves to

- **Every number can be checked.** Each answer opens to show the figures behind it and says how sure it is.
- **No AI.** Ordinary code works out every number and writes every sentence. No runner data goes to an AI service.
- **No guessing.** When something is unclear or missing, the site says so.
- **Little data.** GPS routes and second-by-second recordings are thrown away once a run has been read. Runners can download or delete
  everything held about them.

## What works today

| Part | State |
| --- | --- |
| Front page, sample runner and Plan check | Live |
| COROS, Polar and Fitbit links | Written and tested against stand-ins. Not switched on, and never tried with a real watch |
| Garmin link | Written from public documents. Needs Garmin's approval |
| Suunto, Amazfit and Apple Watch | Not built |
| Database for real runners | Works on Neon Postgres. Not connected to the live site |

**Before real runners can link a watch,** the site needs a host whose terms allow health data, a clinician's review of the pain advice,
a legal review of the privacy and terms pages, and tests with real watches. The full list is in [docs/LAUNCH.md](docs/LAUNCH.md).

## How it works

1. A runner confirms they are 18 or over, agrees to storage, and signs in on the watch brand's own page.
2. The server fetches their runs and works out distances, stops, splits and fastest stretches. The raw recording is then discarded.
3. The calculation engine turns those figures into answers. It is plain JavaScript with no network, no database and no outside packages.
4. The website shows one sentence, a drawing, and the numbers for anyone who wants them.
5. Once a day, a job fetches new runs.

**Built with** React, React Router, TanStack Query and Vite for the website, Node.js for the server, Postgres for storage, and
Node's test runner and Playwright for tests. The live site runs on Vercel, and a [Dockerfile](Dockerfile) lets it run elsewhere.

## Run it on your computer

You need Node.js 22.13 or later (our checks use 24). No accounts and no keys.

```bash
git clone https://github.com/ayushman46/StrideCircle.git
cd StrideCircle
npm install
npm run dev
```

Open http://localhost:5173 and choose **Try a sample runner**. Everything is kept in memory and is gone when the server stops.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the site and its server |
| `npm test` | Runs the unit and API tests, with invented data only |
| `npm run test:e2e` | Runs the site in a real browser. Needs Google Chrome |
| `npm run test:postgres` | Runs the storage, API and browser tests on a Postgres on this computer (`POSTGRES_URL`) |
| `npm run lint` | Checks the code style |
| `npm run build` | Builds the site into `dist/` |
| `npm run db:setup` | Creates or updates the tables in the database named by `DATABASE_URL` |

To change a setting, copy [.env.example](.env.example) to `.env.local`. The server on your computer reads only that file, never `.env`.

## Find your way around

| Folder | What is in it |
| --- | --- |
| [`shared/engine/`](shared/engine) | The calculations |
| [`server/`](server) | The API, watch brands, file reading and storage |
| [`src/`](src) | The website |
| [`api/`](api) | The one Vercel function. It passes every request to `server/app.js` |
| [`sql/`](sql) | The database tables |
| [`scripts/`](scripts) | Database setup, and a check that stops a release that could not work |
| [`tests/`](tests) | The tests |
| [`legacy/`](legacy) | The earlier Strava groups app. Kept for reference, never built or published |

| Guide | What it covers |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | Every rule, data shape and API route |
| [Data](docs/DATA.md) | What is stored about a runner, why, and for how long |
| [Brands](docs/BRANDS.md) | Our code against each watch brand's documentation |
| [Launch](docs/LAUNCH.md) | What has to be true before real runners use it |
| [Hosting](docs/HOSTING.md) | Where to run the site once it holds real data |
| [Incidents](docs/INCIDENTS.md) | What to do if something breaks or data may have leaked |

## Good to know

Stride Circle is a guide, not medical advice. If something hurts, see a doctor or a physiotherapist.

This repository has no licence yet, so please ask before reusing the code.
