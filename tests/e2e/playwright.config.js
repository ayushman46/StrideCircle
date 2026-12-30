import { defineConfig } from '@playwright/test'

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
})
