import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  '/opt/google/chrome/chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
]

const INSIDE = {
  darwin: [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
}

/** A Chromium that another project already put in Playwright's cache. Nothing is ever downloaded here. */
function cachedChromium() {
  const cache = process.platform === 'darwin'
    ? join(homedir(), 'Library/Caches/ms-playwright')
    : join(homedir(), '.cache/ms-playwright')
  if (!existsSync(cache)) return null
  const builds = readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
  for (const build of builds) {
    const found = (INSIDE[process.platform] ?? []).map((path) => join(cache, build, path)).find(existsSync)
    if (found) return found
  }
  return null
}

/** Installed Google Chrome first. E2E_BROWSER_PATH points at another Chromium-based browser. */
export function chooseBrowser() {
  if (process.env.E2E_BROWSER_PATH) return { executablePath: process.env.E2E_BROWSER_PATH }
  if (CHROME.some(existsSync)) return { channel: 'chrome' }
  const executablePath = cachedChromium()
  if (executablePath) return { executablePath }
  throw new Error('These tests need Google Chrome. Install it, or set E2E_BROWSER_PATH to another Chromium-based browser.')
}

/**
 * The browsers a run uses. Chromium alone, unless E2E_BROWSERS names others: `firefox`, `webkit`, `mobile-safari` (WebKit
 * as an iPhone), `mobile-chrome` (Chromium as an Android phone), or `all`. Firefox and WebKit are Playwright's own builds
 * and have to be there already (`npx playwright install firefox webkit`): a test run never downloads a browser.
 */
export const BROWSERS = ['chromium', 'firefox', 'webkit', 'mobile-safari', 'mobile-chrome']

export function wantedBrowsers(setting = process.env.E2E_BROWSERS) {
  const names = (setting ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean)
  if (names.length === 0) return ['chromium']
  if (names.includes('all')) return BROWSERS
  const unknown = names.filter((name) => !BROWSERS.includes(name))
  if (unknown.length > 0) throw new Error(`E2E_BROWSERS names ${unknown.join(', ')}. It knows ${BROWSERS.join(', ')} and all.`)
  return BROWSERS.filter((name) => names.includes(name))
}

export const usesChromium = (names) => names.some((name) => name === 'chromium' || name === 'mobile-chrome')
