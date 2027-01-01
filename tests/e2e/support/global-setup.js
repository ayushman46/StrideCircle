import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chooseBrowser, usesChromium, wantedBrowsers } from './browser.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/**
 * One build with these settings and no others, in a process of its own, as on a real host. The build loads React to
 * draw the front page, and one process cannot hold React for visitors together with React for development.
 * envDir: false keeps Vite away from .env, which can hold live keys.
 */
function buildAs(outDir, settings = {}) {
  const script = `import { build } from 'vite'
    await build({ root: ${JSON.stringify(ROOT)}, envDir: false, logLevel: 'error', build: { outDir: ${JSON.stringify(outDir)}, emptyOutDir: true } })`
  const env = { ...process.env, STORE: undefined, NODE_ENV: undefined, ...settings }
  return promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script], { cwd: ROOT, env })
}

/** Builds the site as it is deployed, and makes a throwaway certificate for the fake brand. */
export default async function globalSetup() {
  const wanted = wantedBrowsers()
  // Firefox and WebKit are Playwright's own builds. Only a run that uses Chromium needs a Chrome on this machine.
  const chosen = usesChromium(wanted) ? chooseBrowser() : null
  console.log(`Browsers: ${wanted.join(', ')}${chosen ? ` (Chromium: ${chosen.channel ?? chosen.executablePath})` : ''}`)
  const work = mkdtempSync(join(tmpdir(), 'stride-e2e-'))
  // Three builds, because the build is told what the site will be (vite.config.js, drawnFront):
  //   dist             a site that links watches: every page is drawn in the browser
  //   dist-sample      a site with only the sample runner, as it is online now: the front page stands in the HTML,
  //                    and the build knows an address for the site, so pages have a canonical link
  //   dist-sample-dev  the same with React as it is for development, which says so whenever what it draws differs
  //                    from the HTML it takes over. React as it is for visitors keeps quiet about most of that.
  await Promise.all([
    buildAs(join(work, 'dist')),
    buildAs(join(work, 'dist-sample'), { STORE: 'sample', APP_BASE_URL: 'https://stride.example' }),
    buildAs(join(work, 'dist-sample-dev'), { STORE: 'sample', NODE_ENV: 'development' }),
  ])
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=fake-brand',
    '-keyout', join(work, 'key.pem'), '-out', join(work, 'cert.pem'),
  ], { stdio: 'ignore' })
  process.env.E2E_WORK_DIR = work
  return () => rmSync(work, { recursive: true, force: true })
}
