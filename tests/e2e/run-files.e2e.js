import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { makeFit, makeTcx, makeZip } from '../providers/helpers.js'
import { listen } from './support/asked.js'
import { expect, test } from './support/fixtures.js'

// src/lib/runfiles.js in a real browser, on a page of the built site and under its security policy. Built
// here on its own, for the same browsers, so that it is tested apart from Plan check. Every run is invented.
test.use({ siteEnv: { STORE: 'sample' } })

let out
test.beforeAll(async () => {
  const { OLDEST_BROWSERS } = await import('../../vite.config.js')
  out = await mkdtemp(join(tmpdir(), 'stride-run-files-'))
  await build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'error', root: fileURLToPath(new URL('../../', import.meta.url)), base: '/run-files/', worker: { format: 'es' },
    build: {
      outDir: out, target: OLDEST_BROWSERS,
      rolldownOptions: {
        input: 'src/lib/runfiles.js', preserveEntrySignatures: 'strict',
        output: { entryFileNames: 'entry.js', chunkFileNames: '[name].js' },
      },
    },
  })
})
test.afterAll(() => rm(out, { recursive: true, force: true }))

const START = Date.parse('2026-12-20T06:00:00Z')
const gpx = `<?xml version="1.0"?><gpx creator="Invented" version="1.1"><trk><type>running</type><trkseg>${Array.from({ length: 1201 }, (_, s) =>
  `<trkpt lat="${(-40 + (s * 3) / 111_195).toFixed(7)}" lon="-20"><time>${new Date(START + 86_400_000 + s * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`
const csv = 'Activity Date,Activity Type,Distance,Distance,Moving Time\n"Dec 20, 2026, 6:01:00 AM",Run,4.50,4500,1500\n"Dec 24, 2026, 6:00:00 AM",Run,8.00,8001,2500\n"Dec 25, 2026, 6:00:00 AM",Ride,20.00,20001,2500\n'

test('run files: chosen in the browser, read there, and nothing is sent', async ({ page }) => {
  await page.route('**/run-files/**', async (route) => {
    const name = new URL(route.request().url()).pathname.slice('/run-files/'.length)
    await route.fulfill({ contentType: 'text/javascript', body: await readFile(join(out, name), 'utf8') })
  })
  // The page asks who is signed in by itself. That has to be over before we listen for what the files cause.
  const who = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/me')
  const response = await page.goto('/plan-check')
  expect(response.headers()['content-security-policy']).toContain("script-src 'self'")
  await expect(page.getByRole('main')).toBeVisible()
  await who
  const asked = listen(page)

  await page.evaluate(async () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: 'run-files' })
    document.body.append(input)
    window.library = await import('/run-files/entry.js')
  })
  expect(asked.filter((line) => /(read|fit|tcx|gpx|xml)\.js$/.test(line)), 'the readers wait for files').toEqual([])

  const files = [
    ['a.zip', makeZip({ 'a.fit': makeFit() })], ['b.tcx.gz', gzipSync(makeTcx({ start: '2026-12-22T06:00:00Z' }))], ['c.gpx', gpx], ['activities.csv', csv],
    ['ride.fit', makeFit({ sport: 2 })], ['export.zip', 'PK\u0003\u0004'], ['bomb.gz', gzipSync(Buffer.alloc(40_000_000))], ['cut.fit.gz', gzipSync(makeFit()).subarray(0, 500)],
  ].map(([name, content]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) }))
  await page.locator('#run-files').setInputFiles(files)
  const { runs, skipped } = await page.evaluate(() => window.library.runsFromFiles(document.getElementById('run-files').files))

  expect(runs.map((run) => [run.startAt, run.utcOffsetMin, Math.round(run.distanceM / 10) * 10, run.source])).toEqual([
    ['2026-12-20T06:00:00.000Z', 330, 4500, 'a.zip'],
    ['2026-12-21T06:00:00.000Z', null, 3600, 'c.gpx'],
    ['2026-12-22T06:00:00.000Z', null, 4500, 'b.tcx.gz'],
    ['2026-12-24T06:00:00.000Z', null, 8000, 'activities.csv'],
  ])
  expect(runs[0].movingSec).toBe(1500)
  expect(skipped).toEqual([
    { name: 'activities.csv', why: '1 activity in this file is not a run.' },
    { name: 'ride.fit', why: 'This is not a run.' },
    { name: 'export.zip', why: 'This zip file could not be opened here. Unpack it first, then choose the run files that were inside it.' },
    { name: 'bomb.gz', why: 'This file is too big to be one run. The limit is 15 MB.' },
    { name: 'cut.fit.gz', why: 'This file is damaged or cut short, so it could not be read.' },
  ])
  expect(asked.some((line) => /\/worker-[\w-]+\.js$/.test(line)), 'they are read beside the page').toBe(true)
  expect(asked.some((line) => /\/fit-[\w-]+\.js$/.test(line)), asked.join(', ')).toBe(true)
  expect(asked.every((line) => /^GET \/run-files\/(assets\/)?[\w.-]+\.js$/.test(line)), asked.join(', ')).toBe(true)
})
