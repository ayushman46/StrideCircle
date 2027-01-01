# Where to run the site once it holds real runners' data

Vercel can show the sample runner, but not real ones. Its [data agreement](https://vercel.com/legal/dpa) forbids
putting sensitive data in, and heart rate, sleep and pain are exactly that.

`server/serve.js` runs the same site on any computer with Node, and the `Dockerfile` packs it for hosts that run containers.
This page compares hosts, then says how to set one up. Terms and prices were read on 31 December 2026, in US dollars before tax.
Read them again before you sign up. This is a working note, not legal advice.

## Recommendation

**Google Cloud Run in Singapore, with Neon in Singapore as the database.**

- Google's data agreement says in its own definition that it covers special categories of data. No higher plan is needed.
- Neon has no region in India. Singapore is its nearest. Keep the site next to its database: one page asks it several questions, and each
  would cross the sea from Mumbai.
- At this size the site should fit in the free allowance. Neon charges for the hours it is awake (below).
- Fitbit already needs a Google Cloud project, so it is one account fewer.

The price of this choice: your own domain needs a load balancer, about $18 a month. Until then, use the `run.app` address Google gives you.

If you would rather have a flat price and an always-on server, take **AWS Lightsail in Singapore**, after AWS confirms in writing that
health data from a fitness app is fine. **Render is out**: its terms forbid it on ordinary plans.

## Comparison

| | Google Cloud Run | AWS Lightsail containers | Fly.io | Render |
| --- | --- | --- | --- | --- |
| **Health data allowed?** | **Yes, in the agreement.** Personal data covered includes "[any special categories of personal data or sensitive data](https://cloud.google.com/terms/data-processing-addendum)". Only data under US HIPAA rules needs [an extra agreement](https://cloud.google.com/terms/) | **Not forbidden, and not named.** The [data agreement](https://d1.awsstatic.com/legal/aws-dpa/aws-dpa.pdf) covers whatever you upload. We found no ban for Lightsail in the [customer agreement](https://aws.amazon.com/agreement/) or [service terms](https://aws.amazon.com/service-terms/) | **Yes, in writing.** Its [security answers](https://fly.io/legal/security-questionnaire/) say no plan restricts special-category data. That page is not the contract itself | **No.** The [terms](https://render.com/terms) ban US health records and similar data protected by other laws, though its [data agreement](https://render.com/dpa) is looser |
| **Plan needed** | Any billing account | Any account | Any. Sign the data agreement in the dashboard | [Scale, $499 a month plus 20%](https://render.com/pricing), for its health agreement |
| **Price for this site** | [About $0](https://cloud.google.com/run/pricing) in the free allowance (our estimate). Own domain: [$0.025 an hour](https://cloud.google.com/load-balancing/pricing) | [$7 to $10 a month](https://aws.amazon.com/lightsail/pricing/), flat | [About $8.50 a month](https://docs.fly.io/about/pricing) for 1 GB in Singapore | From $7 a month, on a plan that is not allowed |
| **Near India** | Mumbai, Delhi | [Mumbai](https://docs.aws.amazon.com/lightsail/latest/userguide/understanding-regions-and-availability-zones-in-amazon-lightsail.html) | [Singapore](https://docs.fly.io/reference/regions). Mumbai is no longer listed | [Singapore](https://render.com/docs/regions) |
| **Near Europe** | Belgium, Netherlands, Frankfurt and more | Frankfurt and more | Frankfurt, London. Amsterdam, Paris and Stockholm close in 2027 | Frankfurt |
| **Nightly sync** | [Cloud Scheduler](https://cloud.google.com/scheduler/pricing), 3 jobs free, [in Mumbai too](https://docs.cloud.google.com/scheduler/docs/locations) | Built in: `NIGHTLY_SYNC=true` | Built in, if the machine never sleeps | [Cron job](https://render.com/docs/cronjobs), from $1 a month, or built in |

**AWS App Runner**, often recommended for this, [no longer takes new customers](https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html).

### The database matters more than the host

The host passes health data through. Neon keeps it. Read on 1 January 2027:

- **Health data.** [Neon's terms](https://neon.com/terms-of-service) forbid card numbers and do not name health data. They rest on
  [an agreement with Databricks](https://www.databricks.com/legal/mcsa), its owner, which puts the care for health records on you. Health records under US HIPAA
  rules need [the Scale plan and a signed agreement](https://neon.com/docs/security/hipaa). A running site is normally outside those rules. Ask the lawyer to confirm.
- **Region.** [Singapore is the nearest](https://neon.com/docs/introduction/regions). Runners' data then leaves India. The privacy page names Singapore.
- **Price.** [Free](https://neon.com/docs/introduction/plans): 100 compute hours a month, 1 GB, 6 hours of history. Launch: $0.106 a compute hour and $0.35 a GB,
  no fixed fee, up to 7 days of history. The smallest size is a quarter of a unit, so a database that never sleeps costs about $19 a month,
  and one that sleeps most of the day a few dollars (our estimate). Take **Launch** for real runners, and set a spending limit.
- **Sleep.** It sleeps after 5 quiet minutes and wakes with the next question, which then takes a little longer. Asking `/api/status` every
  15 minutes keeps it awake a third of the time: about 60 compute hours a month.

### Not confirmed

- The text of Neon's data processing agreement: it is behind a signing page. Read it before real runners arrive.
- That a new Google Cloud account accepts the data agreement by itself. Look for it in the console and accept it if asked.
- What AWS says when asked directly about health data.
- Whether Lightsail passes the visitor's address on in `X-Forwarded-For`, and how long it waits before it ends a container.
- The address header on a Cloud Run `run.app` address. The test under "Check the proxy setting" settles it.
- Fly.io's exact price for 512 MB in Singapore, and the wording of its data agreement: it is behind a login.
- Tax, invoices in rupees, and whether each host takes your card.
- Rules for runners in the EU or UK whose data is kept in India. That is a question for the lawyer, whichever host you choose.

## Settings

Everything in [LAUNCH.md](LAUNCH.md) still applies. These are extra:

| Name | Value |
| --- | --- |
| `TRUST_PROXY` | How to find the visitor's address. **Set it on every host that puts a proxy in front**, which is all of them. Otherwise all visitors share one limit. See below |
| `NIGHTLY_SYNC` | `true` runs the sync at 01:30 UTC, the same as on Vercel. A time such as `22:00` works too, always UTC. Empty means off |
| `PORT` | 8080 unless the host sets it |
| `HOST` | Leave empty. `127.0.0.1` keeps it on this computer |
| `VITE_CONTACT_EMAIL` | Needed while the image is built (`--build-arg`), because the page is built then |
| `HOSTED_BY` | The company that runs the site, such as `Google Cloud`. The privacy page, the consent text and the download name it. Give it while the image is built (`--build-arg`): the image keeps it for the server too. Do not set another one when it starts, or the pages and the download name two companies. With `STORE=neon` the server does not start without it |
| `API_BASE_URL` | Only for the API on an address of its own, such as `https://api.example.com` ([below](#the-api-on-neon-the-pages-elsewhere)). Each brand's return address starts with it. Leave it empty where one server gives out both |
| `VITE_API_ORIGIN` | The same address, without a slash at the end, for the build of the pages. Leave it empty where one server gives out both |
| `STORE` while the image is built | Only for a site that shows the sample runner alone: `--build-arg STORE=sample` puts the front page into the HTML, so it is read before any script runs. Leave it out for a site with real runners. A site built one way and run the other still works, and says so when it starts |

Settings that are on or off (`NIGHTLY_SYNC`, `DEMO_MODE`) take `true`, `1`, `yes` or `on`, and `false`, `0`, `no`, `off` or nothing, in capitals or not.
Anything else stops the server at the start and names the setting, so a typing mistake never quietly means off.

`CRON_SECRET` is always needed with `STORE=neon`, unless `NIGHTLY_SYNC` is on. Keep it secret: whoever has it can start a sync.

`TRUST_PROXY` is one of these:

- a number: how many proxies add to `X-Forwarded-For`. The address is counted from the end, because a visitor can only write at the start
- a header name, such as `fly-client-ip`, if the host sets that header itself
- empty: headers are ignored

If the number is too high, visitors can invent addresses and get past the limits.

### What the server does

- It refuses to start if a setting is missing or unsafe, or if the pages were not built. It does not check the database. To do that,
  run `VERCEL_ENV=production node scripts/check-deploy.js` with the same settings before each release. It looks for every table, the columns
  that were added later and one function. The image contains it.
- `/health` answers `{"ok":true}`. It does not test the database, so a database fault does not make the host restart the site in a loop.
  `/api/status` does, for you: see [Watching it](#watching-it).
- When told to stop, it takes no new visitors and waits up to 290 seconds for running syncs: the nightly job can take 280. Give it that long if the host allows.
  Cloud Run ends a server [after 10 seconds](https://docs.cloud.google.com/run/docs/container-contract), Fly.io after what you set, up to 300. A
  sync that is cut off is not lost: the next one looks back 14 days.
- It writes no access log. **The host may.** Its log can hold addresses with a one-time sign-in code after the `?`.
- The nightly sync runs only while the server is up. A missed night is caught up by the next one. Two copies, or a job started twice, do not do the work
  twice: the second does nothing while the first is at work.

## Setting up Google Cloud Run

You do these steps. Nothing here has been run yet.

1. Create a project, turn on two-step sign-in, accept the data agreement, and set a budget alert.
2. Build the image and put it in Artifact Registry in `asia-southeast1`:
   `docker build --platform linux/amd64 --build-arg VITE_CONTACT_EMAIL=<address> --build-arg HOSTED_BY="Google Cloud" -t <image> .`
3. Create the service in `asia-southeast1`: 1 processor, 1 GB (see [Memory](#memory-1-gb)), at most 2 instances, public, health check path `/health`.
4. Put the secret settings in Secret Manager, not in plain settings. Set `TRUST_PROXY=1`. Leave `NIGHTLY_SYNC` empty: Cloud Run
   gives a quiet server no processor time, so its own clock cannot be trusted.
5. In Cloud Scheduler, add one job: `GET https://<site>/api/cron/sync` at `30 1 * * *`, UTC, with the header
   `Authorization: Bearer <CRON_SECRET>`. Do not add a Google sign-in token: it would replace that header. The job answers after up to 280
   seconds, so set its attempt deadline to 5 minutes: [the default is 3, the most is 30](https://docs.cloud.google.com/scheduler/docs/reference/rest/v1/projects.locations.jobs).
   Leave the service's request timeout at [its default of 5 minutes](https://docs.cloud.google.com/run/docs/configuring/request-timeout), or longer.
6. In Cloud Logging, exclude request logs for addresses that contain `/callback`. Logs are otherwise [kept for 30 days](https://docs.cloud.google.com/logging/quotas).
7. Check the proxy setting, as below.

For your own domain, use a load balancer. Google calls the simpler domain setting
[not ready for production](https://docs.cloud.google.com/run/docs/mapping-custom-domains). The load balancer
[adds two addresses](https://docs.cloud.google.com/load-balancing/docs/https), so start with `TRUST_PROXY=2` and check again. Then turn the `run.app`
address off, or visitors can go around the load balancer and invent addresses.

**On Fly.io:** `TRUST_PROXY=fly-client-ip`, `kill_signal = "SIGTERM"`, `kill_timeout = 300`, `auto_stop_machines = "off"`, `NIGHTLY_SYNC=true`.
`kill_timeout` is in seconds: [5 when you set nothing, 300 at most](https://docs.fly.io/reference/configuration).
**On Lightsail:** the Micro size, which has 1 GB. `NIGHTLY_SYNC=true`, health check path `/health`, and find the right `TRUST_PROXY` with the check below.

### Check the proxy setting

This sends 61 requests, each claiming to come from somewhere else. The site allows 60 from one address in ten minutes.

```bash
for i in $(seq 61); do
  curl -s -o /dev/null -w '%{http_code}\n' -H "X-Forwarded-For: 192.0.2.$i" "https://<site>/api/accuracy?n=$i"
done | sort | uniq -c
```

- [ ] It shows 60 times `200` and once `429`. If all are `200`, the invented addresses were believed: lower `TRUST_PROXY`.
- [ ] Straight after, open `https://<site>/api/accuracy` on a phone with Wi-Fi off. It must work. If it is refused too, all visitors
      count as one: raise `TRUST_PROXY`.

## Watching it

Nothing pages anybody. [INCIDENTS.md](INCIDENTS.md#is-something-wrong) lists where to look. The least to set up:

- [ ] An uptime check on `https://<site>/health`, once a minute, that sends you a mail. Google Cloud Monitoring has one, free.
- [ ] A second one on `https://<site>/api/status` with the header `Authorization: Bearer <CRON_SECRET>`, every 15 minutes. It answers 503
      when the database is down, when the nightly sync has not finished for 36 hours, or when most links of one brand fail.
      Set `CRON_SECRET` for this even where `NIGHTLY_SYNC` makes it optional: without one the address stays closed.
- [ ] When the server starts, its first lines say whether the nightly sync is on, which brands can be linked and how visitor addresses are read. Read them once after each change of settings.

### Memory: 1 GB

Give the container **1 GB**. What the site really holds is small, under 50 MB with a hundred sample runners. But Node tidies up
late: in rehearsal, pushed far harder than this site will be, the server grew to 450 MB and stayed there. In 512 MB that leaves nothing for
a busy minute, and a host ends a container that goes over without a word to the visitor. The image starts Node with a limit of 640 MB
(`NODE_OPTIONS=--max-old-space-size=640`), so that Node tidies up before the host steps in. On a host with another size, set
`NODE_OPTIONS` yourself to about two thirds of it. The checks on GitHub start the image with 1 GB.

## Going back

**To the version before, in minutes:**

- Vercel: in the project, Deployments, choose the last good one, then **Instant Rollback**. Or `vercel rollback` from the project folder.
  The free plan goes back one version only. Settings are not rolled back: they are read when a version is built.
- Cloud Run: Revisions, choose the last good one, **Manage traffic**, 100%. Keep each image under its own tag, never only `latest`.
- Anywhere else: start the previous image. So keep the previous image.

**The database does not go back.** `sql/001_stride_circle.sql` only moves forward, and an older version of the site may ask for
something a newer script took out. The release that made syncing scale did that: the version before it cannot save race ranges or count
limits on today's database. Every version since runs on it. So:

- Going back is safe as long as the script did not change between the two versions: `git diff <old> <new> -- sql/` shows nothing.
- If it did change, read what it removes. Additions (a new column, table or function) never hurt an older version.
- A release that removes something from the database comes one release after the code stopped using it. A test holds the list of
  removals, so a new one cannot slip in unseen.
- Take a snapshot in Neon before running a changed script. Restoring one loses what runners did since.

## The API on Neon, the pages elsewhere

`server/neon.js` runs the API as a [Neon Function](https://neon.com/docs/compute/functions/overview), next to the database. Neon does not
host websites, so the pages stay on another host and runners' browsers call Neon directly. Tried on 1 January 2027 on a test branch in
Singapore with invented runners. No real watch has been linked this way yet.

- **One domain for both**, such as `example.com` for the pages and `api.example.com` for the API. The session cookie is `SameSite=Lax`, which
  browsers do not send between unrelated addresses. `vercel.app` and `neon.tech` are unrelated.
- **Never pass the API through the host of the pages** with a rewrite. Health data would then go through that host.
- Settings of the function: as in the table above, with `HOSTED_BY=Neon`, `TRUST_PROXY=1`, `APP_BASE_URL` for the pages and `API_BASE_URL`
  for the API, both https. `DATABASE_URL` comes from Neon. `NIGHTLY_SYNC` is not read. An empty `NODE_ENV` means production. If one is
  missing or unsafe, every request is answered with 500 `not_set_up` and the log names the setting.
- Build the pages with `VITE_API_ORIGIN` set to the address of the API, the same `STORE` and the same `HOSTED_BY`.
- **The host of the pages has to allow that address** in its Content-Security-Policy, or browsers refuse every question to the API. With the API
  at `https://api.example.com` the part is `connect-src 'self' https://api.example.com`. Name that one address, without a path or a star. The
  rest of the policy in `vercel.json` stays as it is. `vercel.json` and `server/serve.js` say `connect-src 'self'`, which is right only where
  the pages and the API share an address.
- The night: a schedule trigger with the path `/nightly` and the time `30 1 * * *`. Neon removes `X-Neon-*` headers that visitors send.
- After a new version, the old one can answer for about a minute.
- The free plan pauses at its limits (100 compute hours, 5 GB out, 10 active function hours a month).

## Moving over from Vercel

- [ ] `APP_BASE_URL` is the new address, and each watch brand has the new return address.
- [ ] The image was built with `HOSTED_BY`, and the privacy page names the new host. [DATA.md](DATA.md) says how long its logs are kept.
- [ ] Vercel holds no database or brand keys, and stays on `STORE=sample` or is taken down.
