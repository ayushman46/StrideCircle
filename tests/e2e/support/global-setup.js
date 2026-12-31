import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chooseBrowser, usesChromium, wantedBrowsers } from './browser.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Builds the site as it is deployed, and makes a throwaway certificate for the fake brand. */
export default async function globalSetup() {
  const wanted = wantedBrowsers()
  // Firefox and WebKit are Playwright's own builds. Only a run that uses Chromium needs a Chrome on this machine.
  const chosen = usesChromium(wanted) ? chooseBrowser() : null
  console.log(`Browsers: ${wanted.join(', ')}${chosen ? ` (Chromium: ${chosen.channel ?? chosen.executablePath})` : ''}`)
  const work = mkdtempSync(join(tmpdir(), 'stride-e2e-'))
  const dist = join(work, 'dist')
  // envDir: false keeps Vite away from .env, which can hold live keys.
  await build({ root: ROOT, envDir: false, logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=fake-brand',
    '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'),
  ], { stdio: 'ignore' })
  process.env.E2E_WORK_DIR = work
  return () => rmSync(work, { recursive: true, force: true })
}
