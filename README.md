# Stride Circle

Link your watch once. Get three plain answers:

1. **How far is safe today?** Your longest run of the past 30 days plus 10%.
2. **Why did that run go that way?** Compared with your own similar runs: hills, heat, effort, stops, sleep.
3. **What can I honestly race?** A time range, and a record of how close past ranges were.

It is a second opinion that works beside any training plan. It is not a coach, a social feed or medical advice.

**Status:** alpha. The site, the calculations and the COROS, Polar, Fitbit and Garmin connections are written and tested
offline. No connection has been tried with a real watch account yet.

## How it works

Code works out every number. If a runner turns on AI wording, a model rewords the finished answer, and the reply is thrown
away if it contains a number the code did not produce. Everything works with AI off.

Raw GPS and second-by-second data are read once during import and discarded. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it

Needs Node 20 or later.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and choose **Try a sample runner**. This uses an in-memory store and needs no keys. Data disappears
when the server stops.

```bash
npm test
npm run lint
npm run build
```

Settings go in `.env.local`; the full list is in [.env.example](.env.example). The dev server does not read `.env`.

## Go live

Follow [docs/LAUNCH.md](docs/LAUNCH.md). If something goes wrong with people's data, follow [docs/INCIDENTS.md](docs/INCIDENTS.md).

## The previous app

The Strava and groups version is kept unchanged in `legacy/`. It is not built or deployed.
