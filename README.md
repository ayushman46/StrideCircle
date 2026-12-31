# Stride Circle

Link your watch once. Get three plain answers:

1. **How far is safe today?** Your longest run of the past 30 days plus 10%.
2. **Why did that run go that way?** Compared with your own similar runs: hills, heat, effort, stops, sleep.
3. **What can I honestly race?** A time range, and a record of how close past ranges were.

It is a second opinion that works beside any training plan. It is not a coach, a social feed or medical advice.

**Status:** alpha. The site, the calculations and the COROS, Polar, Fitbit and Garmin connections are written and tested
offline. No connection has been tried with a real watch account yet.

## Run it on your computer

Needs Node 20 or later. No accounts and no keys.

```bash
npm install
npm run dev
```

Open http://localhost:5173 and choose **Try a sample runner**. Everything is kept in memory and is gone when the server stops.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the site and its server |
| `npm test` | Runs the tests. They use no network and no real data |
| `npm run test:postgres` | Runs the store, API and browser tests on a Postgres on this computer (`POSTGRES_URL`) |
| `npm run lint` | Checks the code style |
| `npm run build` | Builds the site into `dist/` |

To change a setting, copy [.env.example](.env.example) to `.env.local`. The server on your computer reads only that file, never `.env`.

## How it works

1. A runner agrees to the storage terms and signs in on their watch brand's own page.
2. The server fetches their runs and works out splits, stops and fastest distances. GPS routes and second-by-second data are then
   thrown away.
3. Code turns those numbers into the three answers. Each answer can show the numbers behind it.
4. If the runner turns on AI wording, a model rewords the finished explanation of a run. The reply is thrown away if it
   contains a number the code did not produce. Everything works with AI off.

## Where things are

| Folder | What is in it |
| --- | --- |
| `shared/engine/` | The calculations. Plain functions with no network or database |
| `server/` | The API: `routes/`, watch brands in `providers/`, file reading in `import/`, storage in `store/` |
| `api/index.js` | The one Vercel function. It passes every request to `server/app.js` |
| `src/` | The website, in React |
| `sql/` | The database tables |
| `scripts/check-deploy.js` | Stops a production build that could not work |
| `tests/` | The tests |
| `legacy/` | The previous Strava and groups app. Kept unchanged, never built or published |

## Read next

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the rules, data shapes and API
- [docs/DATA.md](docs/DATA.md): what is stored about a runner, why, and for how long
- [docs/LAUNCH.md](docs/LAUNCH.md): how to put the site online
- [docs/HOSTING.md](docs/HOSTING.md): where to run the site once it holds real runners' data, and how
- [docs/BRANDS.md](docs/BRANDS.md): our code against each watch brand's documentation
- [docs/INCIDENTS.md](docs/INCIDENTS.md): what to do if runners' data may have leaked
