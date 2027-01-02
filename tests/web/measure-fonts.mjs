// Not a test: a ruler. It prints how wide the site's two fonts set its own sentences, against the system fonts that
// stand in for them until they arrive. Each ratio is the size-adjust of a stand-in in src/styles/tokens.css.
//
//   npm run dev                                  (in another terminal)
//   node tests/web/measure-fonts.mjs             (or pass another address than http://localhost:5173/)
//
// It uses the same browser as the browser tests and downloads nothing. It measures on a canvas, so it writes no
// styles to the page.
import { chromium } from '@playwright/test'
import { chooseBrowser } from '../e2e/support/browser.js'

const BODY =
  'Your longest run in the last 30 days was 10.4 km on 14 Jun. We add 10% to that. Runs more than 10% longer were linked with ' +
  'more overuse injuries in one large study. Link your running watch once and get three plain answers: how far to run ' +
  'today, why a run went the way it did, and what time you can honestly race.'
const VOICE =
  'Up to 11.4 km is a sensible limit today. Your plan says 14 km. Is that too far today? Rest today, or keep any ' +
  'run short and easy. Your training points to a 10 km race in 54:15 to 1:00:25.'

const browser = await chromium.launch(chooseBrowser())
try {
  const page = await browser.newPage()
  await page.goto(process.argv[2] ?? 'http://localhost:5173/')
  await page.locator('h1').waitFor()
  const ratios = await page.evaluate(
    async ({ body, voice }) => {
      const fonts = globalThis.document.fonts
      await Promise.all(['400 100px "Hanken Grotesk"', '650 100px "Hanken Grotesk"', '400 100px "Instrument Serif"'].map((font) => fonts.load(font)))
      const pen = globalThis.document.createElement('canvas').getContext('2d')
      const width = (font, text) => {
        pen.font = font
        return pen.measureText(text).width
      }
      return {
        'Hanken Grotesk 400 over Arial': width('400 100px "Hanken Grotesk"', body) / width('400 100px Arial', body),
        'Hanken Grotesk 650 over Arial Bold': width('650 100px "Hanken Grotesk"', body) / width('700 100px Arial', body),
        'Instrument Serif over Times New Roman': width('400 100px "Instrument Serif"', voice) / width('400 100px "Times New Roman"', voice),
      }
    },
    { body: BODY, voice: VOICE },
  )
  for (const [name, ratio] of Object.entries(ratios)) console.log(`${name}: ${(ratio * 100).toFixed(1)}%`)
} finally {
  await browser.close()
}
