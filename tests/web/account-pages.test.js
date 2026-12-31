import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// Link your watch, the first questions, the check-in page and Settings, with the pieces only they use.
const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')

const SHEETS = { connect: 'connect-page', welcome: 'welcome-page', 'check-in': 'check-in-page', settings: 'settings-page' }
const MARKUP = [
  'pages/Connect.jsx', 'pages/Welcome.jsx', 'pages/CheckIn.jsx', 'pages/Settings.jsx',
  'components/InviteForm.jsx', 'components/ConsentRenewal.jsx', 'components/Notices.jsx', 'components/Unconfirmed.jsx',
  'components/HealthData.jsx', 'components/CheckInForm.jsx', 'components/InjuriesForm.jsx', 'components/LongestForm.jsx',
  'components/PainAnswer.jsx', 'components/SampleButton.jsx', 'components/SyncButton.jsx', 'components/FormError.jsx',
]

/** Every selector of a stylesheet, with comments, at-rule lines and declarations taken out. */
function selectors(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...bare.matchAll(/([^{}]+)\{/g)]
    .map((match) => match[1].trim())
    .filter((head) => head && !head.startsWith('@'))
    .flatMap((head) => head.split(',').map((selector) => selector.trim()))
}

describe('the stylesheets of the account pages', () => {
  for (const [name, root] of Object.entries(SHEETS)) {
    const css = read(`styles/pages/${name}.css`)

    it(`${name}.css starts every selector with .${root}, so nothing leaks into the next page`, () => {
      const found = selectors(css)
      assert.ok(found.length > 0)
      for (const selector of found) assert.ok(selector.startsWith(`.${root}`), selector)
    })

    it(`${name}.css takes every colour and size from the tokens`, () => {
      const values = css.replace(/\/\*[\s\S]*?\*\//g, '')
      assert.doesNotMatch(values, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i)
    })
  }
})

describe('the markup of the account pages', () => {
  for (const path of MARKUP) {
    const source = read(path)

    it(`${path} has no style attribute, which the content security policy would block`, () => {
      assert.doesNotMatch(source, /\bstyle=|<style\b/)
    })

    it(`${path} uses none of the old class names`, () => {
      const classes = [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{[^}]*\})/g)].map((match) => match[0])
      for (const text of classes) {
        assert.doesNotMatch(text, /(?<![\w-])(section|question|answer-line|answer-detail|answer-sure|row-link|row-main|row-figure|row-sub|row-head|linked)(?![\w-])/, text)
        assert.doesNotMatch(text, /button plain/, text)
      }
    })
  }
})
