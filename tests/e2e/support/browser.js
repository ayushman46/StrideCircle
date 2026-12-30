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
