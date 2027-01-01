# Tests on a real Postgres

`npm test` uses the memory store and a small fake of the Supabase client. This folder runs the same tests through the
real database driver against a real Postgres, in two ways: straight to Postgres (`server/store/postgres.js`), as the site
uses Neon, and with supabase-js through a strict stand-in for the Supabase API (PostgREST).

```
POSTGRES_URL=postgres://postgres:secret@127.0.0.1:5432/postgres npm run test:postgres
npm run test:postgres -- contract api        # only some parts: contract, api, browser, supabase
```

- `POSTGRES_URL` must be on this machine (127.0.0.1 or localhost). Anything else is refused: the run creates and drops
  databases and roles. Default: `postgres://postgres@127.0.0.1:5432/postgres`. Postgres 15 or newer.
- It makes the roles `anon`, `authenticated` and `service_role` if they are missing, applies `sql/001_stride_circle.sql`
  twice to a template database, and gives every store and every browser test a database of its own from that template.
- It removes everything it made (`stride_t_*`, `stride_template_*`, the roles it created), also after Ctrl-C.
- The run fails if a test fails, or if the driver sent a request the stand-in does not know.

| File | What it is |
| --- | --- |
| `run.js` | The command |
| `stand-in.js` | Makes and drops the databases, and the Supabase API: one request is one transaction under the role in the key, JSON made by Postgres |
| `wire.js` | A Postgres client in one file, so no driver package is needed (clear, md5 and SCRAM sign-in) |
| `client.js` | Gives a test the database driver on a fresh database (`POSTGRES_TEST_API`) |
| `clock.sql` | Test only: lets a test's clock stand in for `now()` in the script's defaults and functions |

## What the stand-in takes from where

Checked against PostgREST's documentation, changelog, source and own tests (v12.2.12) and postgrest-js, 31 December 2026:

- Filters `eq neq gt gte lt lte like ilike is in`, `not.`, `or=()` / `and=()` with quoted values; `in.()` matches nothing
  (supabase-js sends `.in(column, [''])` that way too).
- `order` with `nullsfirst` / `nullslast`, `limit`, `offset`; reads stop at 1,000 rows, Supabase's default.
  Rows returned by an insert, update or delete are not cut (PostgREST 10 and later).
- Upsert by `Prefer: resolution=merge-duplicates | ignore-duplicates` and `on_conflict`. A key missing from a row is
  stored as NULL, not as the column's default. Rows with different keys and no `columns` give `PGRST102`.
- An update with `{}` changes nothing and gives no rows back.
- `application/vnd.pgrst.object+json` gives 406 `PGRST116` unless there is exactly one row, and the write is undone.
- Functions by named JSON arguments, chosen by those names; a bare value for a scalar, a list for a set; `PGRST202`.
- Status by SQLSTATE: 23503 and 23505 give 409, 42501 gives 401 for anon and 403 otherwise, 42883 and 42P01 give 404,
  08* and 57P01 give 503, the rest 400. An unknown table gives `PGRST205` (PostgREST 13; 12 answers 42P01, also 404).
- Update and delete without a filter are refused with 21000 (pg-safeupdate, which Supabase loads for its API login).

Assumed, not confirmed:

- A function called by POST is cut at 1,000 rows like a read. The documentation says functions are limited, the
  changelog says POST is not. The stricter reading is used.
- The key is not verified: the role is read from an unsigned token.
- The stand-in connects as the given user and sets the role, where PostgREST logs in as `authenticator`.
- No statement timeout, no limit on the length of an address, a pool of 4 connections for each database.

Not modelled, and refused with code `STANDIN` so that it is noticed: embedding, `count`, the `Range` header, JSON
paths, other operators.

What only a real Neon project shows: its certificate and pooler, waking from sleep, and the compute limit.
What only a real Supabase project shows: its gateway limits, real keys, timeouts, a paused project, and the reload of
the API's list of tables and functions after the script.
