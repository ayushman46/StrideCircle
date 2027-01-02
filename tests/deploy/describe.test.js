import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { createSite } from '../../server/serve.js'

const distDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'describe-test-'))
for (const page of ['app.html', 'front.html', 'plan-check.html', 'my-runs.html']) fs.writeFileSync(path.join(distDir, page), '<!doctype html><title>Stride Circle</title>')
after(() => fs.rmSync(distDir, { recursive: true, force: true }))

const secrets = {
  NODE_ENV: 'production',
  APP_BASE_URL: 'https://stride.example',
  SESSION_SECRET: randomBytes(48).toString('base64'),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  SUPABASE_URL: 'https://db.example',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key-value',
  CRON_SECRET: randomBytes(32).toString('hex'),
  VITE_CONTACT_EMAIL: 'help@stride.example',
  HOSTED_BY: 'Google Cloud',
  GROQ_API_KEY: 'groq-key-value', // left over from the old app: nothing reads it, and nothing may show it
  POLAR_CLIENT_ID: 'polar-id-value',
  POLAR_CLIENT_SECRET: 'polar-secret-value',
}
const linesFor = async (env) => (await createSite({ env, distDir })).describe()

describe('what the server says when it starts', () => {
  it('names what is on, and never a value', async () => {
    const lines = await linesFor({ ...secrets, STORE: 'supabase', NIGHTLY_SYNC: '22:05', TRUST_PROXY: '1' })
    assert.deepEqual(lines, [
      'Nightly sync: on, at 22:05 UTC.',
      'Brands that can be linked: COROS, Polar.',
      'Visitor addresses: read as TRUST_PROXY says.',
    ])
    for (const value of Object.values(secrets).filter((text) => text.length > 12)) assert.equal(lines.join(' ').includes(value), false)
  })

  it('says that a scheduler has to run the nightly sync when the server does not', async () => {
    const lines = await linesFor({ ...secrets, STORE: 'supabase' })
    assert.match(lines[0], /^Nightly sync: off here: a scheduler has to call \/api\/cron\/sync every night\.$/)
    assert.match(lines[2], /^Visitor addresses: TRUST_PROXY is empty/)
  })

  it('says so when the front page was built for a site with only the sample, and this is not one', async () => {
    const drawnDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'describe-test-'))
    after(() => fs.rmSync(drawnDir, { recursive: true, force: true }))
    fs.writeFileSync(path.join(drawnDir, 'app.html'), '<div id="root"></div>')
    for (const page of ['plan-check.html', 'my-runs.html']) fs.writeFileSync(path.join(drawnDir, page), '<div id="root"></div>')
    fs.writeFileSync(path.join(drawnDir, 'front.html'), '<div id="root"><h1>Linking is not open</h1></div>')
    const lines = (await createSite({ env: { ...secrets, STORE: 'supabase' }, distDir: drawnDir })).describe()
    assert.match(lines.at(-1), /^The front page was built with STORE=sample, and this site runs with another STORE\./)
    const sample = { NODE_ENV: 'production', STORE: 'sample', APP_BASE_URL: secrets.APP_BASE_URL, SESSION_SECRET: secrets.SESSION_SECRET }
    assert.equal((await createSite({ env: sample, distDir: drawnDir })).describe().some((line) => line.includes('front page')), false)
    assert.equal((await linesFor({ ...secrets, STORE: 'supabase' })).some((line) => line.includes('front page')), false)
  })

  it('says that the sample-only site links no watch', async () => {
    const lines = await linesFor({ NODE_ENV: 'production', STORE: 'sample', APP_BASE_URL: secrets.APP_BASE_URL, SESSION_SECRET: secrets.SESSION_SECRET })
    assert.deepEqual(lines.slice(0, 2), ['Nightly sync: off.', 'Sample runner only: no watch can be linked.'])
  })
})
