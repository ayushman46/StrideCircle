import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

// WCAG 2 contrast for every pair of colours the pages rely on, read from the tokens themselves, in both themes.
const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8')

const hexes = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map(([, name, hex]) => [name, hex]))

// The light theme is the first :root block. The dark theme is the :root block inside the dark media query, and
// changes only what it names.
const darkAt = css.indexOf('@media screen and (prefers-color-scheme: dark)')
const light = hexes(css.slice(0, darkAt))
const dark = { ...light, ...hexes(css.slice(darkAt, css.indexOf('\n}\n', darkAt))) }

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

// Text needs 4.5 to 1. The edge of a control and the marks of a drawing need 3 to 1.
const TEXT = [
  ['ink', 'ground'], ['ink', 'surface'], ['ink', 'sunken'], ['ink', 'accent-soft'], ['ink', 'caution-soft'], ['ink', 'sun-soft'],
  ['muted', 'ground'], ['muted', 'surface'], ['muted', 'sunken'], ['muted', 'accent-soft'], ['muted', 'caution-soft'],
  ['accent', 'ground'], ['accent', 'surface'], ['accent', 'sunken'],
  ['on-accent', 'accent'], ['on-accent', 'accent-press'],
  ['accent-ink', 'accent-soft'], ['accent-ink', 'sunken'],
  ['caution', 'ground'], ['caution', 'surface'], ['caution', 'sunken'], ['caution', 'caution-soft'],
  ['on-sun', 'sun'], ['surface', 'ink'], ['on-panel', 'panel'], ['panel-ink', 'on-panel'],
]
const MARKS = [
  ['control', 'surface'], ['control', 'ground'],
  ['accent', 'accent-soft'], ['accent', 'sunken'],
  ['caution-solid', 'surface'], ['caution-solid', 'sunken'], ['caution-solid', 'caution-soft'],
]

describe('the colours', () => {
  for (const [name, theme] of [['light', light], ['dark', dark]]) {
    it(`have enough contrast for text in the ${name} theme`, () => {
      for (const [front, back] of TEXT) {
        assert.ok(theme[front] && theme[back], `${front} and ${back} are both colours`)
        const got = ratio(theme[front], theme[back])
        assert.ok(got >= 4.5, `${front} on ${back} is ${got.toFixed(2)} to 1 in the ${name} theme`)
      }
    })

    it(`have enough contrast for edges and drawings in the ${name} theme`, () => {
      for (const [front, back] of MARKS) {
        const got = ratio(theme[front], theme[back])
        assert.ok(got >= 3, `${front} on ${back} is ${got.toFixed(2)} to 1 in the ${name} theme`)
      }
    })
  }

  it('are all given again for the dark theme', () => {
    // The words on the sun are the one colour that is the same by day and by night: the sun stays bright.
    const same = ['on-sun']
    const again = hexes(css.slice(darkAt, css.indexOf('\n}\n', darkAt)))
    for (const name of Object.keys(light)) assert.ok(again[name] || same.includes(name), `--${name} has a dark value`)
  })

  it('never use light-dark(), which older browsers do not know', () => {
    assert.ok(!/light-dark\(/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
  })
})
