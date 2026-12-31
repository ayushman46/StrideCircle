import { defineConfig, devices } from '@playwright/test'
import { wantedBrowsers } from './support/browser.js'

/**
 * Chromium alone in an ordinary run. E2E_BROWSERS adds the others, see support/browser.js. The two phones are a real
 * engine with a phone's screen, touch and name: they show a layout or an engine fault, not what only a phone does
 * (the keyboard, the home indicator, the address bar that comes and goes).
 */
const PROJECTS = {
  chromium: { browserName: 'chromium' },
  firefox: { browserName: 'firefox' },
  webkit: { browserName: 'webkit' },
  'mobile-safari': devices['iPhone 13'],
  'mobile-chrome': devices['Pixel 7'],
}

// Files end in .e2e.js so that `npm test`, which runs every *.test.js, leaves them alone.
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.js',
  outputDir: '../../node_modules/.cache/stride-e2e/results',
  globalSetup: './support/global-setup.js',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0, // A test that only passes the second time has found something.
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    actionTimeout: 10_000, // a click may wait on a busy machine
    navigationTimeout: 15_000,
    ignoreHTTPSErrors: true, // The fake brand has a throwaway certificate.
    locale: 'en-GB',
    timezoneId: 'Europe/Madrid',
    viewport: { width: 1280, height: 800 },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  // GitHub's machines draw slowly in Firefox and WebKit, and one test opens 15 pages. Every single step keeps its own limit above.
  projects: wantedBrowsers().map((name) => ({ name, use: PROJECTS[name], timeout: name.includes('chrom') ? 30_000 : 60_000 })),
})
